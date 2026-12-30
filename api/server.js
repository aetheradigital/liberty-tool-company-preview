// Liberty Tool Company API (ltc-api on Render)
// Keeps third-party secrets server-side. No npm dependencies: Node 20+ built-ins only.

const http = require("node:http");
const crypto = require("node:crypto");
const BP = require("./calendar-blueprint");
const HL = require("./highlevel");
const PORTAL = require("./portal");
const { provision, V: PROVISION_V } = require("./calendar-provision");
const MEETING = Object.fromEntries(BP.MEETINGS.map((m) => [m.key, m]));
const CAL_PROVISION = (process.env.CAL_PROVISION || "off").toLowerCase(); // off | check | apply
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || "";

const PORT = process.env.PORT || 10000;
const CAL_BASE = process.env.CAL_BASE_URL || "https://api.cal.com/v2";
const CAL_API_KEY = process.env.CAL_API_KEY || "";
const CAL_WEBHOOK_SECRET = process.env.CAL_WEBHOOK_SECRET || "";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Cal.com pins a version per endpoint family. Missing this header = 404 or old behavior.
const CAL_VERSIONS = {
  eventTypes: "2024-06-14",
  slots: "2024-09-04",
  bookings: process.env.CAL_BOOKINGS_VERSION || "2026-02-25",
};

// The public "Book A Call" event on libertytoolcompany.com
// https://liberty-tool-company.cal.com/brandon/website-outreach
const WEBSITE_EVENT = {
  slug: process.env.CAL_EVENT_SLUG || "website-outreach",
  username: process.env.CAL_USERNAME || "brandon",
  orgSlug: process.env.CAL_ORG_SLUG || "liberty-tool-company",
};
const SALES_TZ = "America/Los_Angeles"; // the site shows times in Pacific

// ---------- helpers ----------

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Authorization",
      Vary: "Origin",
    };
  }
  return {};
}

function send(req, res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders(req) });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function cal(path, { method = "GET", version, body } = {}) {
  if (!CAL_API_KEY || CAL_API_KEY.startsWith("PASTE_")) {
    const err = new Error("CAL_API_KEY is not set on the server");
    err.status = 503;
    throw err;
  }
  const r = await fetch(`${CAL_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${CAL_API_KEY}`,
      ...(version ? { "cal-api-version": version } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data?.error?.message || `Cal.com error ${r.status}`);
    err.details = data?.error?.details || data?.message;
    err.status = r.status;
    throw err;
  }
  return data;
}

// ---------- website event ----------

let websiteEventId = null; // resolved once, then cached
const fieldCache = new Map(); // eventTypeId -> booking questions

async function loadWebsiteFields(id) {
  if (!id) return [];
  if (fieldCache.has(id)) return fieldCache.get(id);
  let fields = [];
  try {
    const ev = await cal(`/event-types/${id}`, { version: CAL_VERSIONS.eventTypes });
    fields = (ev.data && ev.data.bookingFields) || [];
    fieldCache.set(id, fields);
    const custom = fields.filter((f) => f.required && !STANDARD_FIELDS.has(f.slug || f.name));
    console.log(
      `[cal] booking fields for ${id}:`,
      JSON.stringify(custom.length ? custom.map((f) => ({ slug: f.slug || f.name, type: f.type, options: f.options })) : "standard only")
    );
  } catch (e) {
    console.warn(`[cal] booking fields lookup failed for ${id}:`, e.message);
  }
  return fields;
}

// Answer any required custom questions on the event from what the site form collected.
const STANDARD_FIELDS = new Set(["name", "email", "attendeePhoneNumber", "notes", "guests", "rescheduleReason", "location", "title", "attendeeName", "attendeeEmail"]);
const TOPIC_WORDS = {
  "crew tools": ["crew", "installer", "contractor", "tool", "flooring", "myself"],
  "become a dealer": ["dealer", "retail", "store", "distribut", "stock", "resell", "supplier"],
  "company account / po": ["company", "enterprise", "account", "po", "business", "corporate", "purchas"],
  affiliate: ["affiliate", "ambassador", "influencer", "creator", "partner"],
};
function optionText(o) {
  return typeof o === "string" ? o : (o && (o.value || o.label)) || "";
}
function bestOption(options, topic) {
  const list = (options || []).map(optionText).filter(Boolean);
  if (!list.length) return null;
  const t = topic.toLowerCase();
  const words = TOPIC_WORDS[t] || t.split(/\W+/).filter((w) => w.length > 2);
  let best = null, score = 0;
  for (const o of list) {
    const ol = o.toLowerCase();
    const sc = (ol === t ? 100 : 0) + words.filter((w) => ol.includes(w)).length;
    if (sc > score) (best = o), (score = sc);
  }
  return best || list.find((o) => /other/i.test(o)) || list[0];
}
function customResponses(fields, info) {
  const out = {};
  for (const f of fields) {
    const slug = f.slug || f.name;
    if (!slug || STANDARD_FIELDS.has(slug) || !f.required || f.hidden) continue;
    const label = `${f.label || ""} ${slug}`.toLowerCase();
    const summary = [info.topic, info.company].filter(Boolean).join(" · ") || info.name;
    switch (f.type) {
      case "select":
      case "radio": {
        const v = bestOption(f.options, info.topic || "");
        if (v) out[slug] = v;
        break;
      }
      case "multiselect":
      case "checkbox": {
        const v = bestOption(f.options, info.topic || "");
        if (v) out[slug] = [v];
        break;
      }
      case "boolean":
        out[slug] = true;
        break;
      case "phone":
        if (info.phone) out[slug] = info.phone;
        break;
      case "email":
        out[slug] = info.email;
        break;
      case "number":
        out[slug] = 1;
        break;
      default:
        out[slug] = /compan|business|organi/.test(label) && info.company ? info.company : summary;
    }
  }
  return out;
}

async function resolveWebsiteEvent() {
  if (websiteEventId) return websiteEventId;
  // 1) Event types owned by the API key's account
  try {
    const own = await cal("/event-types", { version: CAL_VERSIONS.eventTypes });
    const hit = (own.data || []).find((e) => e.slug === WEBSITE_EVENT.slug);
    if (hit) return (websiteEventId = hit.id);
  } catch (e) {
    console.warn("[cal] own event-types lookup failed:", e.message);
  }
  // 2) Public lookup by username + slug (+ organization)
  try {
    const qs = new URLSearchParams({
      username: WEBSITE_EVENT.username,
      eventSlug: WEBSITE_EVENT.slug,
      orgSlug: WEBSITE_EVENT.orgSlug,
    });
    const pub = await cal(`/event-types?${qs}`, { version: CAL_VERSIONS.eventTypes });
    const d = Array.isArray(pub.data) ? pub.data[0] : pub.data;
    if (d && d.id) return (websiteEventId = d.id);
  } catch (e) {
    console.warn("[cal] public event-type lookup failed:", e.message);
  }
  return null; // fall back to slug-based calls
}

function websiteEventParams(id) {
  return id
    ? { eventTypeId: id }
    : {
        eventTypeSlug: WEBSITE_EVENT.slug,
        username: WEBSITE_EVENT.username,
        organizationSlug: WEBSITE_EVENT.orgSlug,
      };
}

// US numbers -> E.164; anything unclear is left out of phoneNumber (still kept in notes)
function toE164(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}

// Light spam guard: 5 bookings per IP per 10 minutes
const hits = new Map();
function rateLimited(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 5;
}

function originAllowed(req) {
  const o = req.headers.origin;
  return !o || ALLOWED_ORIGINS.includes(o);
}

// TODO: verify the signed-in user's portal session here once portal logins are built.
// Until then, booking creation is open to anyone who can reach the allowed origins.
async function requireUser(_req) {
  return true;
}

// ---------- Shopify variant lookup ----------
// The website builds a Shopify cart permalink (/cart/VARIANT:QTY,...) for checkout. Browsers can't
// read Shopify's /products/<handle>.js across sites, so the API looks the variant IDs up server-side.
const SHOP_DOMAIN = process.env.SHOP_DOMAIN || "thetapecaddy.myshopify.com";
const shopCache = new Map(); // handle -> { at, value }
const SHOP_TTL = 10 * 60 * 1000;
const SHOP_MISS_TTL = 60 * 1000;

async function shopVariantFor(handle) {
  const hit = shopCache.get(handle);
  if (hit && Date.now() - hit.at < (hit.value ? SHOP_TTL : SHOP_MISS_TTL)) return hit.value;
  let value = null;
  try {
    const r = await fetch(`https://${SHOP_DOMAIN}/products/${encodeURIComponent(handle)}.js`, {
      headers: { Accept: "application/json", "User-Agent": "ltc-api" },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const j = await r.json();
      const vs = Array.isArray(j.variants) ? j.variants : [];
      const v = vs.find((x) => x.available) || vs[0];
      if (v) value = { id: v.id, available: !!v.available, price: v.price };
    } else {
      console.warn(`[shop] ${handle}: HTTP ${r.status}`);
    }
  } catch (e) {
    console.warn(`[shop] ${handle}: ${e.message}`);
  }
  shopCache.set(handle, { at: Date.now(), value });
  return value;
}

// ---------- team meetings (calendar-blueprint.js) ----------

let meetingIds = {}; // key -> Cal.com event type id
let meetingsAt = 0;
let calOrgId = null;

async function listAll(path, version) {
  // Some list endpoints accept ?take=, some reject unknown params; try with, then without.
  try {
    return await cal(`${path}${path.includes("?") ? "&" : "?"}take=250`, { version });
  } catch (e) {
    if (e.status !== 400) throw e;
    return cal(path, { version });
  }
}

async function loadMeetings(force) {
  if (!force && meetingsAt && Date.now() - meetingsAt < 10 * 60 * 1000) return meetingIds;
  meetingsAt = Date.now();
  try {
    if (!calOrgId) {
      const me = (await cal("/me", {})).data || {};
      calOrgId = me.organizationId || (me.organization && me.organization.id) || null;
    }
    if (!calOrgId) return meetingIds;
    const r = await listAll(`/organizations/${calOrgId}/teams/event-types`, PROVISION_V.eventTypes);
    const items = Array.isArray(r.data) ? r.data : [];
    const map = {};
    for (const m of BP.MEETINGS) {
      const teamSlug = BP.TEAMS.find((t) => t.key === m.team).slug;
      const ev = items.find((e) => (e.slug === m.slug || (m.was && e.slug === m.was)) && (!e.team || !e.team.slug || e.team.slug === teamSlug));
      if (ev) map[m.key] = ev.id;
    }
    meetingIds = map;
  } catch (e) {
    console.warn("[cal] team meetings lookup failed:", e.message);
  }
  return meetingIds;
}

// Which Cal.com event to use. Website requests fall back to Website Outreach when the
// team meeting isn't set up yet, so the site never breaks.
// The website used to fall back to Brandon's personal Website Outreach event. Brandon no longer takes
// calls, so that is off unless CAL_WEBSITE_FALLBACK=on; with no open team times the site says call/text.
const WEBSITE_FALLBACK = (process.env.CAL_WEBSITE_FALLBACK || "off").toLowerCase() === "on";

async function bookingTarget(key, websiteFallback) {
  websiteFallback = websiteFallback && WEBSITE_FALLBACK;
  key = { ambassador: "affiliate", "ambassador-check-in": "affiliate-check-in" }[key] || key; // names pages used before Dec 30, 2026
  const m = key && MEETING[key];
  if (m && m.audience !== "invite") {
    const id = (await loadMeetings())[key];
    if (id) return { key, meeting: m, id, params: { eventTypeId: id } };
  }
  if (!websiteFallback) return null;
  const id = await resolveWebsiteEvent();
  return { key: "website-outreach", meeting: null, id, params: websiteEventParams(id) };
}

async function slotsFor(params, days) {
  const start = new Date();
  const end = new Date(start.getTime() + days * 86400000);
  const qs = new URLSearchParams({ ...params, start: start.toISOString(), end: end.toISOString(), timeZone: SALES_TZ });
  const data = await cal(`/slots?${qs}`, { version: CAL_VERSIONS.slots });
  // Normalize to [{ date: "2026-11-19", slots: ["2026-11-19T16:00:00.000Z", ...] }]
  const out = Object.keys(data.data || {})
    .sort()
    .map((date) => ({
      date,
      slots: (data.data[date] || [])
        .map((s) => new Date(s.start || s.time || s).toISOString())
        .filter((iso) => new Date(iso) > start),
    }))
    .filter((d) => d.slots.length);
  return { timeZone: SALES_TZ, days: out };
}

async function bookFor(target, b, source) {
  const name = String(b.name || "").trim().slice(0, 120);
  const email = String(b.email || "").trim().slice(0, 200);
  const start = String(b.start || "");
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || isNaN(Date.parse(start))) {
    return { status: 400, body: { error: "Name, a valid email and a time are required." } };
  }
  const company = String(b.company || "").trim().slice(0, 160);
  const account = String(b.account || "").trim().slice(0, 160);
  const topic = String(b.topic || (target.meeting && target.meeting.topic) || "").trim().slice(0, 80);
  const phoneRaw = String(b.phone || "").trim().slice(0, 40);
  const phone = toE164(phoneRaw);
  const notesText = [
    topic && `Topic: ${topic}`,
    account && `Account: ${account}`,
    company && `Company: ${company}`,
    phoneRaw && `Cell: ${phoneRaw}`,
    `Booked from: ${source}`,
    String(b.notes || "").trim().slice(0, 2000),
  ]
    .filter(Boolean)
    .join("\n");
  let tz = String(b.timeZone || SALES_TZ);
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { tz = SALES_TZ; }

  const fields = await loadWebsiteFields(target.id);
  const extra = customResponses(fields, { topic, company: company || account, name, email, phone });
  const metadata = { source, meeting: target.key };
  if (topic) metadata.topic = topic;
  if (company || account) metadata.company = company || account;
  const data = await cal("/bookings", {
    method: "POST",
    version: CAL_VERSIONS.bookings,
    body: {
      ...target.params,
      start: new Date(start).toISOString(),
      attendee: { name, email, timeZone: tz, language: "en", ...(phone ? { phoneNumber: phone } : {}) },
      bookingFieldsResponses: { ...extra, ...(notesText ? { notes: notesText } : {}) },
      metadata,
    },
  });
  const bk = data.data || {};
  console.log(`[booking] ${target.key} ${bk.uid} ${bk.start} ${source}`);
  return { status: 201, body: { ok: true, uid: bk.uid, start: bk.start || start, meeting: target.key } };
}

// ---------- HighLevel: see highlevel.js (no-op until HIGHLEVEL_TOKEN + HIGHLEVEL_LOCATION_ID are set) ----------
function highLevelFromBooking(event) { return HL.fromCalEvent(event, BP.MEETINGS, BP.TEAMS); }

// UTMs for a booking: the body's utm object, or what the page wrote into the notes.
function bookingUtm(b) {
  if (b && b.utm && typeof b.utm === "object") return b.utm;
  const n = String((b && b.notes) || ""), u = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) { const m = n.match(new RegExp(k + "=([^\\s·]+)")); if (m) u[k] = m[1]; }
  const l = n.match(/(?:Landing page:|landing) (\/[^\s·]*)/); if (l) u.landing = l[1];
  return u;
}

// ---------- routes ----------


// ---------- Email to sales (Postmark) ----------
// Every website booking and every website form sends a notification to SALES_NOTIFY_EMAIL.
const SALES_NOTIFY_EMAIL = process.env.SALES_NOTIFY_EMAIL || "sales@libertytoolcompany.com";
const MAIL_FROM = process.env.MAIL_FROM || "Liberty Tool Company <portal@libertytoolcompany.com>";

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function mailHtml(title, rows, footer) {
  const tr = rows
    .filter((r) => r && r[1] != null && String(r[1]).trim() !== "")
    .map((r) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #E6EAF4;color:#5A6478;vertical-align:top;white-space:nowrap">${esc(r[0])}</td><td style="padding:8px 12px;border-bottom:1px solid #E6EAF4;color:#071A52;white-space:pre-wrap">${esc(r[1])}</td></tr>`)
    .join("");
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto"><div style="background:#0A35C8;color:#fff;padding:18px 22px;font-size:18px;font-weight:bold">${esc(title)}</div><table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff">${tr}</table><p style="color:#5A6478;font-size:12px;padding:12px 4px">${esc(footer || "Sent automatically from libertytoolcompany.com.")}</p></div>`;
}
function mailText(title, rows) {
  return [title, "", ...rows.filter((r) => r && r[1] != null && String(r[1]).trim() !== "").map((r) => `${r[0]}: ${r[1]}`), "", "Sent automatically from libertytoolcompany.com."].join("\n");
}
async function sendSalesMail(subject, title, rows, replyTo) {
  if (!process.env.POSTMARK_SERVER_TOKEN) { console.warn("[mail] POSTMARK_SERVER_TOKEN not set; skipped:", subject); return false; }
  try {
    const r = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": process.env.POSTMARK_SERVER_TOKEN },
      body: JSON.stringify({
        From: MAIL_FROM,
        To: SALES_NOTIFY_EMAIL,
        ...(replyTo && /^\S+@\S+\.\S+$/.test(replyTo) ? { ReplyTo: replyTo } : {}),
        Subject: String(subject).slice(0, 200),
        HtmlBody: mailHtml(title, rows),
        TextBody: mailText(title, rows),
        MessageStream: "outbound",
        Tag: "website",
      }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j.ErrorCode && j.ErrorCode !== 0)) { console.warn(`[mail] failed HTTP ${r.status}: ${j.Message || ""}`); return false; }
    console.log(`[mail] sent to sales: ${subject}`);
    return true;
  } catch (e) {
    console.warn("[mail] error:", e.message);
    return false;
  }
}
function utmRows(u) {
  u = u && typeof u === "object" ? u : {};
  const parts = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].filter((k) => u[k]).map((k) => `${k}=${String(u[k]).slice(0, 120)}`);
  return [["Landing page", u.landing ? String(u.landing).slice(0, 200) : ""], ["Ad tracking", parts.join(" · ")]];
}
function bookingMail(target, b, out, source) {
  const start = out.body && out.body.start;
  const when = start ? new Date(start).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: SALES_TZ }) + " PT" : "";
  const title = (target.meeting && target.meeting.title) || (target.key === "website-outreach" ? "Website Outreach" : target.key);
  const name = String(b.name || "").trim().slice(0, 120);
  const rows = [
    ["Meeting", title],
    ["When", when],
    ["Topic", String(b.topic || "").slice(0, 80)],
    ["Name", name],
    ["Email", String(b.email || "").slice(0, 200)],
    ["Phone", String(b.phone || "").slice(0, 40)],
    ["Company", String(b.company || b.account || "").slice(0, 160)],
    ["Their time zone", String(b.timeZone || "").slice(0, 60)],
    ["Notes", String(b.notes || "").slice(0, 2000)],
    ["Booked from", source],
    ["Cal.com booking", out.body && out.body.uid ? out.body.uid : ""],
  ];
  return sendSalesMail(`New booking: ${title}${name ? " · " + name : ""}${when ? " · " + when : ""}`, `New ${title} booked`, rows, b.email);
}

// ---------- Integration check (Postmark + R2) ----------
// GET /health/integrations -> which services are configured and whether a live call works. Never returns key values.
const POSTMARK_TOKEN = process.env.POSTMARK_SERVER_TOKEN || "";
const R2 = {
  account: process.env.R2_ACCOUNT_ID || "",
  keyId: process.env.R2_ACCESS_KEY_ID || "",
  secret: process.env.R2_SECRET_ACCESS_KEY || "",
  bucket: process.env.R2_BUCKET || "",
};
let integrationCache = null;

function sha256Hex(s) { return crypto.createHash("sha256").update(s).digest("hex"); }
function hmacRaw(k, s) { return crypto.createHmac("sha256", k).update(s).digest(); }


// Accept R2_ACCOUNT_ID as the bare account ID, a host or the full S3 endpoint URL (including EU/FedRAMP jurisdictions).
function r2Host() {
  const raw = String(R2.account).trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (/\.r2\.cloudflarestorage\.com$/i.test(raw)) return raw.toLowerCase();
  return `${raw}.r2.cloudflarestorage.com`;
}

// Minimal AWS Signature V4 request to Cloudflare R2 (S3 API, region "auto").
async function r2Request(method, key, body = "") {
  const host = r2Host();
  const path = "/" + [R2.bucket, ...key.split("/")].map(encodeURIComponent).join("/");
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonical = [method, path, "", `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`, signedHeaders, payloadHash].join("\n");
  const scope = `${day}/auto/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
  let k = hmacRaw("AWS4" + R2.secret, day); k = hmacRaw(k, "auto"); k = hmacRaw(k, "s3"); k = hmacRaw(k, "aws4_request");
  const signature = crypto.createHmac("sha256", k).update(toSign).digest("hex");
  return fetch(`https://${host}${path}`, {
    method,
    headers: { "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash, Authorization: `AWS4-HMAC-SHA256 Credential=${R2.keyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` },
    body: method === "PUT" ? body : undefined,
  });
}

async function checkIntegrations() {
  if (integrationCache && Date.now() - integrationCache.at < 60000) return integrationCache.out;
  const out = { checkedAt: new Date().toISOString() };
  // Postmark: GET /server with the server token
  if (!POSTMARK_TOKEN) out.postmark = { configured: false, missing: ["POSTMARK_SERVER_TOKEN"] };
  else {
    try {
      const r = await fetch("https://api.postmarkapp.com/server", { headers: { Accept: "application/json", "X-Postmark-Server-Token": POSTMARK_TOKEN } });
      const j = await r.json().catch(() => ({}));
      out.postmark = r.ok ? { configured: true, ok: true, server: j.Name || null, color: j.Color || null } : { configured: true, ok: false, status: r.status, error: j.Message || "Postmark rejected the token" };
    } catch (e) { out.postmark = { configured: true, ok: false, error: "Could not reach Postmark" }; }
  }
  // R2: write a tiny file, then delete it
  const missing = Object.entries({ R2_ACCOUNT_ID: R2.account, R2_ACCESS_KEY_ID: R2.keyId, R2_SECRET_ACCESS_KEY: R2.secret, R2_BUCKET: R2.bucket }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) out.r2 = { configured: false, missing };
  else {
    try {
      const put = await r2Request("PUT", "health/check.txt", "ok " + out.checkedAt);
      if (!put.ok) {
        const t = await put.text().catch(() => "");
        out.r2 = { configured: true, ok: false, step: "write", status: put.status, error: (t.match(/<Code>([^<]+)<\/Code>/) || [])[1] || "R2 refused the write" };
      } else {
        const del = await r2Request("DELETE", "health/check.txt");
        out.r2 = { configured: true, ok: true, bucket: R2.bucket, write: true, delete: del.ok };
      }
    } catch (e) {
      const acct = String(R2.account).trim();
      out.r2 = { configured: true, ok: false, error: "Could not reach R2", detail: (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || null, host: r2Host().replace(/^[^.]+/, (m) => (m.length > 6 ? "…" + m.slice(-4) : m)),
        accountIdLooksRight: /^[0-9a-f]{32}$/i.test(acct.replace(/^https?:\/\//i, "").split(".")[0]) };
    }
  }
  integrationCache = { at: Date.now(), out };
  return out;
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { pathname, searchParams } = url;

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(req));
    return res.end();
  }

  // Health check for Render
  if (req.method === "GET" && pathname === "/health/integrations") {
    return send(req, res, 200, await checkIntegrations());
  }

  if (req.method === "GET" && pathname === "/health/highlevel") {
    return send(req, res, 200, await HL.check());
  }
  if (req.method === "GET" && pathname === "/health") {
    return send(req, res, 200, { ok: true, calConfigured: !!CAL_API_KEY && !CAL_API_KEY.startsWith("PASTE_") });
  }

  // ----- Website cart: Shopify variant IDs by product handle -----
  // GET /api/shop/variants?handles=a,b,c -> { variants: { a: { id, available, price } | null, ... } }
  if (req.method === "GET" && pathname === "/api/shop/variants") {
    if (!originAllowed(req)) return send(req, res, 403, { error: "Origin not allowed" });
    const handles = [...new Set(String(searchParams.get("handles") || "").split(",").map((s) => s.trim()).filter((s) => /^[a-z0-9-]{1,120}$/i.test(s)))].slice(0, 30);
    if (!handles.length) return send(req, res, 400, { error: "handles required" });
    const out = {};
    await Promise.all(handles.map(async (h) => { out[h] = await shopVariantFor(h); }));
    return send(req, res, 200, { shop: SHOP_DOMAIN, variants: out });
  }

  // ----- Booking: website "Book A Call" and portal meetings -----

  // Meetings a page can offer: /api/cal/meetings?audience=partner
  if (req.method === "GET" && pathname === "/api/cal/meetings") {
    const audience = searchParams.get("audience") || "website";
    const ids = await loadMeetings();
    const items = BP.MEETINGS.filter((m) => m.audience === audience && m.audience !== "invite").map((m) => ({
      key: m.key,
      title: m.title,
      lengthInMinutes: m.length,
      description: m.description,
      team: BP.TEAMS.find((t) => t.key === m.team).name,
      available: !!ids[m.key],
    }));
    return send(req, res, 200, { audience, meetings: items });
  }

  // Open times grouped by Pacific date
  //   /api/cal/website/slots?days=14&meeting=dealer   (meeting optional; falls back to Website Outreach)
  //   /api/cal/meetings/<key>/slots?days=14
  const slotRoute = pathname.match(/^\/api\/cal\/meetings\/([a-z0-9-]+)\/slots$/);
  if (req.method === "GET" && (pathname === "/api/cal/website/slots" || slotRoute)) {
    const target = await bookingTarget(slotRoute ? slotRoute[1] : searchParams.get("meeting"), !slotRoute);
    if (!target) return send(req, res, 404, { error: "Unknown meeting" });
    const days = Math.min(Math.max(Number(searchParams.get("days")) || 14, 1), 30);
    let out = await slotsFor(target.params, days);
    let used = target.key;
    // Website: if a team meeting has no open times (e.g. no host availability yet), offer the
    // Website Outreach calendar instead. The page books whichever meeting it was shown.
    if (!slotRoute && target.meeting && !out.days.length && WEBSITE_FALLBACK) {
      const fb = await bookingTarget(null, true);
      out = await slotsFor(fb.params, days);
      used = fb.key;
    }
    return send(req, res, 200, { meeting: used, ...out });
  }

  // Book it. Body: { start, name, email, phone?, company?, topic?, notes?, account?, meeting?, timeZone?, website? (honeypot) }
  const bookRoute = pathname.match(/^\/api\/cal\/meetings\/([a-z0-9-]+)\/bookings$/);
  if (req.method === "POST" && (pathname === "/api/cal/website/bookings" || bookRoute)) {
    if (!originAllowed(req)) return send(req, res, 403, { error: "Origin not allowed" });
    if (rateLimited(req)) return send(req, res, 429, { error: "Too many requests. Please call or text 626-339-5555." });
    let b;
    try {
      b = JSON.parse((await readBody(req, 20000)).toString("utf8"));
    } catch {
      return send(req, res, 400, { error: "Invalid JSON" });
    }
    if (b && b.website) return send(req, res, 200, { ok: true }); // bot filled the hidden field
    const target = await bookingTarget(bookRoute ? bookRoute[1] : b.meeting, !bookRoute);
    if (!target) return send(req, res, 404, { error: "Unknown meeting" });
    const source = bookRoute ? "portal" : "libertytoolcompany.com";
    const out = await bookFor(target, b, source);
    if (out.status === 201) {
      bookingMail(target, b, out, source); // fire and forget; the booking already exists
      if (source !== "portal") {
        PORTAL.fromWebsiteBooking({ uid: out.body.uid, start: out.body.start, target, b, utm: bookingUtm(b) }).catch((e) => console.warn("[portal]", e.message));
        const when = out.body.start ? new Date(out.body.start).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: SALES_TZ }) + " PT" : "";
        HL.fromWebsiteBooking({ meetingKey: target.key, meetingTitle: (target.meeting && target.meeting.title) || "Website Outreach", when, b, utm: bookingUtm(b) });
      }
    }
    return send(req, res, out.status, out.body);
  }

  // Website forms (affiliate application, careers, data sheet, where-to-buy) -> email to sales
  // Body: { form, fields: [[label, value], ...], page?, utm?, website? (honeypot) }
  if (req.method === "POST" && pathname === "/api/forms/lead") {
    if (!originAllowed(req)) return send(req, res, 403, { error: "Origin not allowed" });
    if (rateLimited(req)) return send(req, res, 429, { error: "Too many requests. Please call or text 626-339-5555." });
    let b;
    try {
      b = JSON.parse((await readBody(req, 30000)).toString("utf8"));
    } catch {
      return send(req, res, 400, { error: "Invalid JSON" });
    }
    if (b && b.website) return send(req, res, 200, { ok: true }); // bot filled the hidden field
    const form = String((b && b.form) || "Website form").trim().slice(0, 100);
    const fields = (Array.isArray(b && b.fields) ? b.fields : [])
      .filter((f) => Array.isArray(f) && f.length >= 2)
      .slice(0, 40)
      .map((f) => [String(f[0] || "Field").trim().slice(0, 80), String(f[1] == null ? "" : f[1]).trim().slice(0, 3000)])
      .filter((f) => f[1]);
    if (!fields.length) return send(req, res, 400, { error: "The form was empty." });
    const email = (fields.find((f) => /^\S+@\S+\.\S+$/.test(f[1])) || [])[1] || "";
    const name = (fields.find((f) => /name/i.test(f[0])) || [])[1] || "";
    const rows = [...fields, ["Page", String((b && b.page) || "").slice(0, 200)], ...utmRows(b && b.utm), ["Received", new Date().toLocaleString("en-US", { timeZone: SALES_TZ }) + " PT"]];
    const ok = await sendSalesMail(`Website: ${form}${name ? " · " + name : ""}`, form, rows, email);
    console.log(`[lead] ${form} ${ok ? "emailed" : "NOT emailed"}`);
    HL.fromWebsiteForm({ form, fields, utm: b && b.utm, page: b && b.page });
    PORTAL.fromWebsiteForm({ form, fields, utm: b && b.utm, page: b && b.page }).catch((e) => console.warn("[portal]", e.message));
    return send(req, res, ok ? 200 : 502, ok ? { ok: true } : { error: "We couldn't send that. Please call or text 626-339-5555." });
  }

  // List the account's event types (e.g. "Partner Intro Call")
  if (req.method === "GET" && pathname === "/api/cal/event-types") {
    const data = await cal("/event-types", { version: CAL_VERSIONS.eventTypes });
    const items = (data.data || []).map((e) => ({
      id: e.id,
      slug: e.slug,
      title: e.title,
      lengthInMinutes: e.lengthInMinutes,
      description: e.description,
    }));
    return send(req, res, 200, { data: items });
  }

  // Available slots: /api/cal/slots?eventTypeId=123&start=2026-11-20&end=2026-11-27&timeZone=America/New_York
  if (req.method === "GET" && pathname === "/api/cal/slots") {
    const eventTypeId = searchParams.get("eventTypeId");
    const start = searchParams.get("start");
    const end = searchParams.get("end");
    if (!eventTypeId || !start || !end) {
      return send(req, res, 400, { error: "eventTypeId, start and end are required" });
    }
    const qs = new URLSearchParams({ eventTypeId, start, end });
    const tz = searchParams.get("timeZone");
    if (tz) qs.set("timeZone", tz);
    const data = await cal(`/slots?${qs}`, { version: CAL_VERSIONS.slots });
    return send(req, res, 200, data);
  }

  // Create a booking
  // Body: { eventTypeId, start (ISO UTC), name, email, timeZone, phone?, notes? }
  if (req.method === "POST" && pathname === "/api/cal/bookings") {
    await requireUser(req);
    const raw = await readBody(req);
    let b;
    try {
      b = JSON.parse(raw.toString("utf8"));
    } catch {
      return send(req, res, 400, { error: "Invalid JSON" });
    }
    const { eventTypeId, start, name, email, timeZone, phone, notes } = b || {};
    if (!eventTypeId || !start || !name || !email || !timeZone) {
      return send(req, res, 400, { error: "eventTypeId, start, name, email and timeZone are required" });
    }
    const data = await cal("/bookings", {
      method: "POST",
      version: CAL_VERSIONS.bookings,
      body: {
        eventTypeId: Number(eventTypeId),
        start,
        attendee: { name, email, timeZone, ...(phone ? { phoneNumber: phone } : {}) },
        ...(notes ? { bookingFieldsResponses: { notes } } : {}),
      },
    });
    return send(req, res, 201, data);
  }

  // Cal.com webhook (booking created / cancelled / rescheduled)
  if (req.method === "POST" && pathname === "/api/cal/webhook") {
    const raw = await readBody(req);
    if (CAL_WEBHOOK_SECRET) {
      const expected = crypto.createHmac("sha256", CAL_WEBHOOK_SECRET).update(raw).digest("hex");
      const got = String(req.headers["x-cal-signature-256"] || "");
      const ok =
        got.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
      if (!ok) return send(req, res, 401, { error: "Bad signature" });
    }
    const event = JSON.parse(raw.toString("utf8") || "{}");
    const p = event.payload || {};
    console.log("[cal webhook]", event.triggerEvent, p.type || "-", p.uid || "-", (p.metadata && p.metadata.source) || "-");
    highLevelFromBooking(event); // no-op until HIGHLEVEL_TOKEN + HIGHLEVEL_LOCATION_ID are set
    if (CAL_WEBHOOK_SECRET) PORTAL.fromCalEvent(event, BP.MEETINGS, WEBSITE_EVENT.slug).catch((e) => console.warn("[portal]", e.message)); // signed events only
    return send(req, res, 200, { received: true });
  }

  return send(req, res, 404, { error: "Not found" });
}

http
  .createServer((req, res) => {
    route(req, res).catch((err) => {
      console.error(err);
      send(req, res, err.status && err.status < 600 ? err.status : 500, { error: err.message || "Server error" });
    });
  })
  .listen(PORT, () => {
    console.log(`ltc-api listening on ${PORT}`);
    checkIntegrations().then((r) => console.log('[startup] integrations ' + JSON.stringify(r))).catch(() => {});
    // Startup check, visible in the Render logs
    if (!CAL_API_KEY || CAL_API_KEY.startsWith("PASTE_")) return console.warn("[startup] CAL_API_KEY not set");
    resolveWebsiteEvent()
      .then(async (id) => (await loadWebsiteFields(id), id))
      .then((id) =>
        console.log(
          id
            ? `[startup] Cal.com OK: "${WEBSITE_EVENT.slug}" event id ${id}`
            : `[startup] Cal.com key works, but "${WEBSITE_EVENT.slug}" was not found by id; using slug lookup`
        )
      )
      .catch((e) => console.warn("[startup] Cal.com check failed:", e.message))
      .then(async () => {
        if (CAL_PROVISION === "check" || CAL_PROVISION === "apply") {
          try {
            await provision(cal, {
              mode: CAL_PROVISION,
              webhookUrl: PUBLIC_URL ? `${PUBLIC_URL.replace(/\/$/, "")}/api/cal/webhook` : null,
              webhookSecret: CAL_WEBHOOK_SECRET || undefined,
            });
          } catch (e) {
            console.warn("[provision] stopped:", e.message);
          }
        }
        const ids = await loadMeetings(true);
        console.log(`[startup] team meetings found: ${Object.keys(ids).length}/${BP.MEETINGS.length}`, JSON.stringify(ids));
      });
  });
