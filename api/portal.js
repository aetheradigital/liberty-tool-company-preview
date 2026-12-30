// Sends website leads and public sales bookings to the Sales Rep Portal's pipeline.
// Off until PORTAL_URL and PORTAL_LEADS_KEY are set. The portal needs the same key as LEADS_API_KEY and CAL_WEBHOOK_SECRET.
// A failure here never affects the visitor: the sales email has already gone out.

const crypto = require("crypto");

const URL_ = () => (process.env.PORTAL_URL || "").replace(/\/$/, "");
const KEY = () => process.env.PORTAL_LEADS_KEY || "";
const enabled = () => !!(URL_() && KEY());

async function post(path, body, headers) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(URL_() + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body, signal: AbortSignal.timeout(15000) });
      if (r.ok) return true;
      const j = await r.json().catch(() => ({}));
      if (r.status < 500 || attempt === 2) { console.warn(`[portal] ${path} HTTP ${r.status}: ${j.error || ""}`); return false; }
    } catch (e) {
      if (attempt === 2) { console.warn(`[portal] ${path} failed: ${e.message}`); return false; }
    }
    await new Promise((ok) => setTimeout(ok, 3000));
  }
}

// Every website form becomes a contact in the portal, including forms added to new landing pages later.
// Job applications and "where to buy" (retail shoppers) are kept as contacts only; everything else starts a deal.
const typeOf = (t) => (/ambassador|affiliate/i.test(t) ? "affiliate" : /enterprise|company account|franchise/i.test(t) ? "enterprise" : /dealer|distribut|wholesale|carry|stock/i.test(t) ? "distributor" : /general contractor|\bgc\b/i.test(t) ? "general_contractor" : "subcontractor");

// "Ad: facebook / paid". The portal reads this line, with Page and Campaign, to show where a contact came from.
const adLine = (utm) => { const p = utm && [utm.utm_source, utm.utm_medium].filter(Boolean).map((x) => String(x).slice(0, 60)); return p && p.length ? `Ad: ${p.join(" / ")}` : ""; };

async function fromWebsiteForm({ form, fields, utm, page }) {
  if (!enabled()) return false;
  const list = /job|career/i.test(form) ? "applicant" : /where to buy/i.test(form) ? "retail" : undefined;
  const get = (re, not) => (fields.find((f) => re.test(f[0]) && !(not && not.test(f[0]))) || [])[1] || "";
  const email = (fields.find((f) => /^\S+@\S+\.\S+$/.test(f[1])) || [])[1] || "", company = get(/business|company|(store|shop) name/i, /type/i);
  const kind = [form, page, get(/business type|client type|i am|who are you|role/i)].join(" ");
  const lead = {
    list, form, email, company, clientType: typeOf(kind), phone: get(/phone|cell|mobile/i),
    name: (get(/^first/i) && [get(/^first/i), get(/^last/i)].filter(Boolean).join(" ")) || get(/name/i, /business|company|user|handle|store|shop/i) || company || email || "Website visitor",
    notes: [`Website form: ${form}`, page && `Page: ${page}`, ...fields.map((f) => `${f[0]}: ${f[1]}`), adLine(utm), utm && utm.utm_campaign && `Campaign: ${String(utm.utm_campaign).slice(0, 120)}`].filter(Boolean).join("\n").slice(0, 3900),
  };
  const ok = await post("/api/crm/leads-in", JSON.stringify(lead), { "X-Leads-Key": KEY() });
  if (ok) console.log(`[portal] form "${form}" saved as a ${list || "lead"}`);
  return ok;
}

const MEETING_TYPE = { installer: "subcontractor", dealer: "distributor", enterprise: "enterprise", affiliate: "affiliate" };
async function sendBooking(triggerEvent, p) {
  const raw = JSON.stringify({ triggerEvent, payload: p });
  return post("/api/crm/cal-webhook", raw, { "X-Cal-Signature-256": crypto.createHmac("sha256", KEY()).update(raw).digest("hex") });
}

// A booking made on the website or a landing page. Sent straight away with everything the visitor typed; Cal.com's own
// notice about the same booking is recognized by its uid and doesn't repeat it.
async function fromWebsiteBooking({ uid, start, target, b, utm }) {
  if (!enabled() || !uid) return false;
  const title = (target.meeting && target.meeting.title) || "Website Outreach", company = String(b.company || b.account || "").trim();
  const ok = await sendBooking("BOOKING_CREATED", {
    uid, title: b.topic && !target.meeting ? `${title}: ${String(b.topic).slice(0, 80)}` : title, startTime: start || b.start, ltcClientType: MEETING_TYPE[target.key] || typeOf(String(b.topic || "")),
    attendees: [{ name: b.name, email: b.email, phoneNumber: b.phone }], responses: company ? { company } : {},
    additionalNotes: [b.topic && `Topic: ${b.topic}`, b.notes, utm && utm.landing && `Landing page: ${utm.landing}`, adLine(utm), utm && utm.utm_campaign && `Campaign: ${utm.utm_campaign}`].filter(Boolean).join("\n").slice(0, 2900),
  });
  if (ok) console.log(`[portal] website booking ${target.key} saved`);
  return ok;
}

// Cal.com events, already checked against Cal.com's signature: bookings made outside the website, moves and cancellations.
// Only the public sales meetings: partner, affiliate, hiring and finance calls aren't leads.
async function fromCalEvent(event, meetings, websiteSlug) {
  if (!enabled() || !["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"].includes(event.triggerEvent)) return false;
  const p = event.payload || {}, m = meetings.find((x) => x.slug === p.type || (x.was && x.was === p.type));
  if (!(m && m.audience === "website") && p.type !== websiteSlug) return false;
  const company = p.metadata && p.metadata.company;
  const ok = await sendBooking(event.triggerEvent, { ...p, title: m ? m.title : p.title, ltcClientType: m ? MEETING_TYPE[m.key] : typeOf(String((p.metadata && p.metadata.topic) || "")), responses: { ...(p.responses || {}), ...(company ? { company } : {}) } });
  if (ok) console.log(`[portal] ${event.triggerEvent} ${p.type} saved`);
  return ok;
}

module.exports = { fromWebsiteForm, fromWebsiteBooking, fromCalEvent, enabled };
