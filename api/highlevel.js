// HighLevel (LeadConnector API v2) for ltc-api.
// Every website booking and website form becomes (or updates) a HighLevel contact with tags,
// a note with everything they sent, and, for sales leads, an opportunity in the matching pipeline.
// Does nothing until HIGHLEVEL_TOKEN (private integration token) and HIGHLEVEL_LOCATION_ID are set.
//
// Pipelines are found by name, so they can be built in HighLevel without code changes:
//   contains "Contractor"              -> contractor leads (installer demo bookings)
//   contains "Distribut…" or "Dealer"  -> distributor / store leads (and enterprise, if no Enterprise pipeline)
//   (LTC's account: Contractors, Distribution, Enterprise Big Box Retail, Affiliate Marketing)
//   contains "Enterprise"              -> multi-location / company-account leads
//   contains "Affiliate"               -> affiliate applications and calls
// The new opportunity goes in the first stage whose name matches the step (e.g. "Booked", "Applied"),
// otherwise the pipeline's first stage. An open opportunity for the same contact in that pipeline is reused.

const BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";
const TOKEN = () => process.env.HIGHLEVEL_TOKEN || "";
const LOCATION = () => process.env.HIGHLEVEL_LOCATION_ID || "";
const enabled = () => !!(TOKEN() && LOCATION());

// The Stallings Group, Inc. rep territory: MI, IN, OH, Western PA, WV, KY.
const STALLINGS = { MI: "Michigan", IN: "Indiana", OH: "Ohio", PA: "Pennsylvania", WV: "West Virginia", KY: "Kentucky" };

async function hl(path, opts = {}) {
  const r = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { Authorization: `Bearer ${TOKEN()}`, Version: VERSION, Accept: "application/json", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`HighLevel ${opts.method || "GET"} ${path.split("?")[0]}: HTTP ${r.status} ${j.message || j.error || ""}`.trim());
    e.status = r.status;
    throw e;
  }
  return j;
}

let pipeCache = null;
async function pipelines() {
  if (pipeCache && Date.now() - pipeCache.at < 10 * 60 * 1000) return pipeCache.list;
  const j = await hl(`/opportunities/pipelines?locationId=${encodeURIComponent(LOCATION())}`);
  pipeCache = { at: Date.now(), list: j.pipelines || [] };
  return pipeCache.list;
}

function pickPipeline(list, kind) {
  const by = (re) => list.find((p) => re.test(p.name || ""));
  if (kind === "contractor") return by(/contractor|installer/i);
  if (kind === "distributor") return by(/distribut|dealer/i);
  if (kind === "enterprise") return by(/enterprise|multi.?location|company account/i) || by(/distribut|dealer/i);
  if (kind === "affiliate") return by(/affiliate|ambassador/i);
  return null;
}
function pickStage(p, words) {
  const stages = (p && p.stages) || [];
  for (const w of words) {
    const s = stages.find((x) => new RegExp(w, "i").test(x.name || ""));
    if (s) return s;
  }
  return stages[0] || null;
}

function stateCode(text) {
  const t = String(text || "");
  for (const [code, name] of Object.entries(STALLINGS)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(t) || new RegExp(`(^|[\\s,(])${code}($|[\\s,.)])`).test(t)) return code;
  }
  return "";
}

function splitName(full) {
  const [firstName, ...rest] = String(full || "").trim().split(/\s+/);
  return { firstName: firstName || undefined, lastName: rest.join(" ") || undefined };
}

function sourceTags(utm) {
  const u = utm || {};
  const tags = [];
  const src = String(u.utm_source || "").toLowerCase();
  const paid = /paid|cpc|ppc/i.test(u.utm_medium || "");
  tags.push(src ? `src: ${paid ? "paid-" : ""}${src}` : "src: website");
  if (u.utm_campaign) tags.push(`campaign: ${String(u.utm_campaign).toLowerCase()}`);
  if (u.utm_content) tags.push(`ad: ${String(u.utm_content).toLowerCase()}`);
  if (u.landing) tags.push(`landing: ${String(u.landing).replace(/^\/|\/$/g, "") || "home"}`);
  return tags;
}

async function upsertContact({ email, name, phone, company, source }) {
  const body = { locationId: LOCATION(), email, ...splitName(name), source: source || "libertytoolcompany.com" };
  if (phone) body.phone = phone;
  if (company) body.companyName = company;
  const j = await hl("/contacts/upsert", { method: "POST", body });
  return (j.contact && j.contact.id) || j.id || null;
}
async function addTags(contactId, tags) {
  const clean = [...new Set(tags.filter(Boolean).map((t) => String(t).slice(0, 60)))];
  if (clean.length) await hl(`/contacts/${contactId}/tags`, { method: "POST", body: { tags: clean } });
}
async function addNote(contactId, text) {
  if (text) await hl(`/contacts/${contactId}/notes`, { method: "POST", body: { body: String(text).slice(0, 5000) } });
}
// moveExisting: a booking moves an existing open opportunity (e.g. an affiliate who applied) to the booked stage.
async function openOpportunity(contactId, kind, stageWords, name, source, moveExisting) {
  const p = pickPipeline(await pipelines(), kind);
  if (!p) return null;
  const stage = pickStage(p, stageWords);
  try {
    const q = `/opportunities/search?location_id=${encodeURIComponent(LOCATION())}&contact_id=${encodeURIComponent(contactId)}&pipeline_id=${encodeURIComponent(p.id)}&status=open`;
    const found = await hl(q);
    const o = (found.opportunities || [])[0];
    if (o) {
      const ix = (s) => (p.stages || []).findIndex((x) => x.id === s);
      if (moveExisting && stage && o.pipelineStageId !== stage.id && ix(stage.id) > ix(o.pipelineStageId)) {
        await hl(`/opportunities/${o.id}`, { method: "PUT", body: { pipelineStageId: stage.id } }).catch((e) => console.warn("[highlevel] stage move failed:", e.message));
      }
      return o.id;
    }
  } catch (e) { /* search is best-effort; create below */ }
  const j = await hl("/opportunities/", {
    method: "POST",
    body: { locationId: LOCATION(), pipelineId: p.id, pipelineStageId: stage && stage.id, name: String(name).slice(0, 120), status: "open", contactId, source: source || "libertytoolcompany.com" },
  });
  return (j.opportunity && j.opportunity.id) || null;
}

const KIND_FOR_MEETING = { installer: "contractor", dealer: "distributor", enterprise: "enterprise", affiliate: "affiliate", ambassador: "affiliate" };
const LABEL = { contractor: "Contractor", distributor: "Distributor", enterprise: "Enterprise", affiliate: "Affiliate", retail: "Retail Shopper", candidate: "Job Candidate" };

// A booking made from the website (main site, distributor pop-up, landing pages).
async function fromWebsiteBooking({ meetingKey, meetingTitle, when, b, utm }) {
  if (!enabled()) return;
  try {
    const email = String(b.email || "").trim();
    if (!email) return;
    let kind = KIND_FOR_MEETING[meetingKey] || "";
    if (!kind) { const t = String(b.topic || ""); kind = /dealer|distributor/i.test(t) ? "distributor" : /enterprise|company|po\b/i.test(t) ? "enterprise" : /affiliate|ambassador/i.test(t) ? "affiliate" : "contractor"; }
    const st = stateCode(String(b.notes || "").split("\n").filter((l) => /state/i.test(l)).join(" "));
    const id = await upsertContact({ email, name: b.name, phone: b.phone, company: b.company || b.account, source: "Website booking" });
    if (!id) return;
    await addTags(id, [
      `buyer-type: ${kind}`,
      "cal booked",
      `meeting: ${String(meetingTitle || meetingKey).toLowerCase()}`,
      ...sourceTags(utm),
      st && "territory: stallings",
      st === "PA" && "territory: check western pa",
    ]);
    await addNote(id, [`Booked: ${meetingTitle || meetingKey}`, when && `When: ${when}`, b.topic && `Topic: ${b.topic}`, b.company && `Company: ${b.company}`, b.notes].filter(Boolean).join("\n"));
    const opp = await openOpportunity(id, kind, ["book", "scheduled", "intro", "new"], `${b.company || b.name} · ${LABEL[kind]}`, "Website booking", true);
    console.log(`[highlevel] booking ${kind} ${email}: contact ${id}${opp ? ", opportunity " + opp : ""}${st ? ", Stallings " + st : ""}`);
  } catch (e) {
    console.warn("[highlevel] booking sync failed:", e.message);
  }
}

// A website form that doesn't book (affiliate application, careers, data sheet, where-to-buy).
async function fromWebsiteForm({ form, fields, utm, page }) {
  if (!enabled()) return;
  try {
    const get = (re) => (fields.find((f) => re.test(f[0])) || [])[1] || "";
    const email = (fields.find((f) => /^\S+@\S+\.\S+$/.test(f[1])) || [])[1] || "";
    const phone = get(/phone|cell|mobile/i);
    if (!email && !phone) return; // HighLevel needs an email or a phone
    const name = get(/name/i);
    const kind = /affiliate|ambassador/i.test(form) ? "affiliate" : /job|career/i.test(form) ? "candidate" : /where to buy/i.test(form) ? "retail" : /data sheet/i.test(form) ? "contractor" : "";
    const st = stateCode(fields.filter((f) => /state|city|location/i.test(f[0])).map((f) => f[1]).join(" "));
    const formTag = /affiliate|ambassador/i.test(form) ? "affiliate applied" : /job|career/i.test(form) ? "careers application" : /data sheet/i.test(form) ? "data sheet request" : /where to buy/i.test(form) ? "where to buy" : "website form";
    const body = { email: email || undefined, name, phone, source: `Website form: ${form}` };
    let id;
    if (email) id = await upsertContact(body);
    else id = (await hl("/contacts/upsert", { method: "POST", body: { locationId: LOCATION(), phone, ...splitName(name), source: body.source } })).contact.id;
    if (!id) return;
    await addTags(id, [kind && `buyer-type: ${kind}`, formTag, ...sourceTags(utm), st && kind !== "candidate" && "territory: stallings", st === "PA" && kind !== "candidate" && "territory: check western pa"]);
    await addNote(id, [`Website form: ${form}`, page && `Page: ${page}`, ...fields.map((f) => `${f[0]}: ${f[1]}`)].join("\n"));
    let opp = null;
    if (kind === "affiliate") opp = await openOpportunity(id, "affiliate", ["appl", "new"], `${name || email} · Affiliate`, "Website form");
    console.log(`[highlevel] form "${form}" ${email || phone}: contact ${id}${opp ? ", opportunity " + opp : ""}`);
  } catch (e) {
    console.warn("[highlevel] form sync failed:", e.message);
  }
}

// Cal.com lifecycle (webhook): tag the contact; never replaces tags.
async function fromCalEvent(event, meetings, teams) {
  if (!enabled()) return;
  const p = event.payload || {};
  const a = (p.attendees || [])[0] || {};
  if (!a.email) return;
  const m = meetings.find((x) => x.slug === p.type || (x.was && x.was === p.type)) || null;
  const team = m ? teams.find((t) => t.key === m.team) : null;
  const meta = p.metadata || {};
  const action = { BOOKING_CREATED: "booked", BOOKING_RESCHEDULED: "rescheduled", BOOKING_CANCELLED: "cancelled", MEETING_ENDED: "met", BOOKING_NO_SHOW_UPDATED: "no-show" }[event.triggerEvent];
  if (!action) return;
  try {
    const id = await upsertContact({ email: a.email, name: a.name, phone: a.phoneNumber, company: meta.company, source: meta.source || "Cal.com booking" });
    if (!id) return;
    await addTags(id, [`cal ${action}: ${p.title || p.type || "meeting"}`, team && `team: ${team.name}`, meta.topic && `buyer: ${meta.topic}`]);
    console.log(`[highlevel] cal ${action} ${a.email}: contact ${id}`);
  } catch (e) {
    console.warn("[highlevel] cal event sync failed:", e.message);
  }
}

// GET /health/highlevel: is it connected, and which LTC pipelines will be used. No keys shown.
async function check() {
  if (!enabled()) return { configured: false, missing: [!TOKEN() && "HIGHLEVEL_TOKEN", !LOCATION() && "HIGHLEVEL_LOCATION_ID"].filter(Boolean) };
  try {
    pipeCache = null;
    const list = await pipelines();
    const use = {};
    for (const k of ["contractor", "distributor", "enterprise", "affiliate"]) {
      const p = pickPipeline(list, k);
      use[k] = p ? { pipeline: p.name, stages: (p.stages || []).map((s) => s.name) } : null;
    }
    return { configured: true, ok: true, pipelines: list.map((p) => p.name), uses: use };
  } catch (e) {
    return { configured: true, ok: false, error: e.message };
  }
}

module.exports = { enabled, fromWebsiteBooking, fromWebsiteForm, fromCalEvent, check, stateCode, sourceTags };
