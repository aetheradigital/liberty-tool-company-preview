// Liberty Tool Company calendar system (Cal.com organization: liberty-tool-company.cal.com)
//
// One source of truth for the teams, meetings and automations the provisioner creates.
// Hosts: every meeting uses all members of its team (round robin), so adding a person to a
// team in Cal.com puts them into rotation with no code change. Until rosters are filled in,
// the API key's owner (Brandon) is the only member of each team.
//
// `key` is the stable name the website and portals use; `slug` is the Cal.com URL slug.

const TZ = "America/Los_Angeles";

const SIGNOFF = `<p>The Liberty Tool Company Team<br>626-339-5555 (Text Or Call) · <a href="mailto:sales@libertytoolcompany.com">sales@libertytoolcompany.com</a><br>Veteran-Owned · Family-Operated · Made In The USA</p>`;

// Where people meet. Cal Video always works; "attendeePhone" = we call the number they give.
const CALL_OR_VIDEO = [{ type: "attendeePhone" }, { type: "integration", integration: "cal-video" }];
const VIDEO_OR_CALL = [{ type: "integration", integration: "cal-video" }, { type: "attendeePhone" }];

const COMMON = {
  minimumBookingNotice: 120, // minutes
  afterEventBuffer: 10,
  bookingWindow: { type: "calendarDays", value: 30, rolling: true },
};

// Who takes the calls (Cal.com usernames or emails in the org). Brandon is the front-line salesperson for every meeting (Dec 16, 2026);
// sales hires are added to the LTC Sales team in Cal.com and join the rotation automatically.
// Teams are created without the API key's account, then these people are added to every team.
const DEFAULT_HOSTS = (process.env.CAL_DEFAULT_HOSTS || "brandon").split(",").map((x) => x.trim()).filter(Boolean);
// People to take OFF every team (Kristin is no longer with LTC). Applied only with CAL_PROVISION=apply.
const REMOVE_HOSTS = (process.env.CAL_REMOVE_HOSTS || "kristin").split(",").map((x) => x.trim()).filter(Boolean);

const TEAMS = [
  {
    key: "sales",
    name: "LTC Sales",
    slug: "ltc-sales",
    bio: "Liberty Tool Company sales: installers, dealers, company accounts, affiliates and partner accounts.",
    roster: "Brandon Szymanski (front line), territory reps",
  },
  {
    key: "training",
    name: "LTC Training",
    slug: "ltc-training",
    bio: "Tool demos and staff training for stores, distributors and crews.",
    roster: "Brandon / Dick Szymanski (installers who run demos)",
  },
  {
    key: "operations",
    name: "LTC Admin & Operations",
    slug: "ltc-operations",
    bio: "Partner onboarding, portal help, orders and shipping.",
    roster: "In-house admin, California office (orders and shipping)",
  },
  {
    key: "finance",
    name: "LTC Finance",
    slug: "ltc-finance",
    bio: "Billing, invoices, statements, commissions and payouts.",
    roster: "OakGrove Business Consulting",
  },
  {
    key: "hiring",
    name: "LTC Hiring",
    slug: "ltc-hiring",
    bio: "Interviews for Liberty Tool Company roles.",
    roster: "Hiring manager(s)",
  },
];

// audience: website = public booking on libertytoolcompany.com; partner/affiliate/rep/admin = portal; invite = link sent by LTC
const MEETINGS = [
  // ----- Sales: website -----
  {
    key: "installer",
    team: "sales",
    slug: "talk-to-an-installer",
    title: "Talk To An Installer",
    length: 30,
    hidden: false,
    audience: "website",
    topic: "Crew Tools",
    locations: CALL_OR_VIDEO,
    description: "Crew tools, the Tape Caddy, trowels and kits. Talk to someone who installs floors for a living.",
  },
  {
    key: "dealer",
    team: "sales",
    slug: "dealer-intro-call",
    title: "Become A Dealer: Intro Call",
    length: 30,
    hidden: false,
    audience: "website",
    topic: "Become A Dealer",
    locations: CALL_OR_VIDEO,
    description: "For paint stores, flooring and coating suppliers and tool retailers: pricing, margins, freight, displays and terms.",
  },
  {
    key: "enterprise",
    team: "sales",
    slug: "company-account-call",
    title: "Company Account / PO Call",
    length: 45,
    hidden: false,
    audience: "website",
    topic: "Company Account / PO",
    locations: VIDEO_OR_CALL,
    description: "Equip every location and crew: volume pricing, POs, vendor setup, store lists and drop-ship.",
  },
  {
    key: "affiliate",
    team: "sales",
    slug: "affiliate-welcome-call",
    was: "ambassador-welcome-call", // its address in Cal.com before the rename; provisioning renames it in place
    title: "Affiliate Welcome Call",
    length: 20,
    hidden: false,
    audience: "website",
    topic: "Affiliate",
    locations: VIDEO_OR_CALL,
    description: "Join the affiliate program: your link, commissions, payouts and content tips.",
  },
  // ----- Sales: portals -----
  {
    key: "account-review",
    team: "sales",
    slug: "partner-account-review",
    title: "Account Review",
    length: 30,
    hidden: true,
    audience: "partner",
    locations: VIDEO_OR_CALL,
    description: "Pricing, terms and what's selling. For LTC partner accounts.",
  },
  {
    key: "reorder-planning",
    team: "sales",
    slug: "partner-reorder-planning",
    title: "Reorder Planning",
    length: 30,
    hidden: true,
    audience: "partner",
    locations: VIDEO_OR_CALL,
    description: "Plan stock for the season. For LTC partner accounts.",
  },
  {
    key: "store-rollout",
    team: "sales",
    slug: "partner-store-rollout",
    title: "New Store Rollout",
    length: 60,
    hidden: true,
    audience: "partner",
    locations: VIDEO_OR_CALL,
    description: "Displays, planograms and opening orders for a new location. Tell us in the notes if you want us on site.",
  },
  {
    key: "affiliate-check-in",
    team: "sales",
    slug: "affiliate-check-in",
    was: "ambassador-check-in",
    title: "Affiliate Check-In",
    length: 20,
    hidden: true,
    audience: "affiliate",
    locations: VIDEO_OR_CALL,
    description: "Links, content, sales and payouts. For LTC affiliates.",
  },
  {
    key: "store-demo",
    team: "sales",
    slug: "in-store-demo",
    title: "In-Store Demo",
    length: 60,
    hidden: true,
    audience: "rep",
    locations: VIDEO_OR_CALL,
    description: "A rep books an LTC demo for a store or distributor. Put the store name and address in the notes.",
  },
  {
    key: "rep-check-in",
    team: "sales",
    slug: "rep-check-in",
    title: "Rep Check-In With LTC",
    length: 30,
    hidden: true,
    audience: "rep",
    locations: VIDEO_OR_CALL,
    description: "Pipeline, accounts, samples and support for LTC sales reps.",
  },
  // ----- Training -----
  {
    key: "staff-training",
    team: "training",
    slug: "staff-training-demo",
    title: "Staff Training / Demo",
    length: 60,
    hidden: true,
    audience: "partner",
    locations: VIDEO_OR_CALL,
    description: "We show your counter staff or crew the tools. Tell us in the notes if you want us on site.",
  },
  // ----- Admin & Operations -----
  {
    key: "onboarding",
    team: "operations",
    slug: "partner-onboarding",
    title: "Onboarding & Portal Walkthrough",
    length: 30,
    hidden: true,
    audience: "partner",
    locations: VIDEO_OR_CALL,
    description: "Agreements, pricing, logins and placing your first order in the LTC partner portal.",
  },
  {
    key: "order-help",
    team: "operations",
    slug: "order-shipping-help",
    title: "Order & Shipping Help",
    length: 15,
    hidden: true,
    audience: "partner",
    locations: CALL_OR_VIDEO,
    description: "Questions about an order, ship date, tracking, freight or a return. Add your PO or order number in the notes.",
  },
  // ----- Finance -----
  {
    key: "billing",
    team: "finance",
    slug: "billing-invoices",
    title: "Billing & Invoices",
    length: 20,
    hidden: true,
    audience: "partner",
    locations: CALL_OR_VIDEO,
    description: "Invoices, statements, terms and payments. Add the invoice number in the notes.",
  },
  {
    key: "commissions",
    team: "finance",
    slug: "commissions-payouts",
    title: "Commission & Payout Questions",
    length: 20,
    hidden: true,
    audience: "affiliate",
    locations: CALL_OR_VIDEO,
    description: "Commission statements and payouts for affiliates and sales reps.",
  },
  // ----- Hiring -----
  {
    key: "interview",
    team: "hiring",
    slug: "interview",
    title: "Interview With Liberty Tool Company",
    length: 30,
    hidden: true,
    audience: "invite",
    locations: VIDEO_OR_CALL,
    description: "Interview for a Liberty Tool Company role. Booked by invite after we review your application.",
  },
];

// ---------- Automations (Cal.com workflows, one set per team) ----------
// Cal.com already sends booking confirmations and host notifications. These add reminders,
// follow-ups and recovery messages.

const reminder24 = (sender) => ({
  name: "Reminder: 24 Hours Before (Email)",
  trigger: { type: "beforeEvent", offset: { value: 24, unit: "hour" } },
  steps: [
    {
      action: "email_attendee",
      stepNumber: 1,
      recipient: "attendee",
      template: "reminder",
      sender,
      includeCalendarEvent: true,
      message: {
        subject: "Tomorrow: {EVENT_NAME} With Liberty Tool Company",
        html: `<p>Hi {ATTENDEE},</p><p>Quick reminder: <b>{EVENT_NAME}</b> is {EVENT_DATE_ddd, MMM D, YYYY h:mma} ({TIMEZONE}) with {ORGANIZER}.</p><p>Where: {LOCATION} {MEETING_URL}</p><p>Need a different time? Use the reschedule link in your confirmation email, or text 626-339-5555.</p>${SIGNOFF}`,
      },
    },
  ],
});

const reminder1hText = (sender) => ({
  name: "Reminder: 1 Hour Before (Text)",
  trigger: { type: "beforeEvent", offset: { value: 1, unit: "hour" } },
  steps: [
    {
      action: "sms_attendee",
      stepNumber: 1,
      recipient: "attendee",
      template: "reminder",
      sender: "LibertyTool",
      phoneRequired: false,
      message: {
        subject: "{EVENT_NAME} in 1 hour",
        text: "Liberty Tool Co: {EVENT_NAME} with {ORGANIZER} starts at {START_TIME_h:mma} {TIMEZONE}. Need to move it? Text 626-339-5555.",
      },
    },
  ],
});

const cancelled = (sender, rebook) => ({
  name: "Cancelled: Invite To Rebook",
  trigger: { type: "eventCancelled" },
  steps: [
    {
      action: "email_attendee",
      stepNumber: 1,
      recipient: "attendee",
      template: "custom",
      sender,
      includeCalendarEvent: false,
      message: {
        subject: "Let's Find Another Time",
        html: `<p>Hi {ATTENDEE},</p><p>Your <b>{EVENT_NAME}</b> was cancelled. No problem. ${rebook}</p>${SIGNOFF}`,
      },
    },
  ],
});

const noShow = (sender, rebook) => ({
  name: "No-Show: Sorry We Missed You",
  trigger: { type: "bookingNoShowUpdated" },
  steps: [
    {
      action: "email_attendee",
      stepNumber: 1,
      recipient: "attendee",
      template: "custom",
      sender,
      includeCalendarEvent: false,
      message: {
        subject: "Sorry We Missed You",
        html: `<p>Hi {ATTENDEE},</p><p>Looks like we missed each other for <b>{EVENT_NAME}</b>. ${rebook}</p>${SIGNOFF}`,
      },
    },
  ],
});

const followUp = (name, sender, subject, body, eventKeys, was) => ({
  name,
  was, // the name it had in Cal.com, when it has been renamed
  eventKeys, // resolved to event type IDs by the provisioner; omitted = all of the team's meetings
  trigger: { type: "afterEvent", offset: { value: 2, unit: "hour" } },
  steps: [
    {
      action: "email_attendee",
      stepNumber: 1,
      recipient: "attendee",
      template: "custom",
      sender,
      includeCalendarEvent: false,
      skipNoShowAttendees: true,
      message: { subject, html: `<p>Hi {ATTENDEE},</p>${body}${SIGNOFF}` },
    },
  ],
});

const SENDER = "Liberty Tool Company";
const REBOOK_PUBLIC = `Pick a new time at <a href="https://libertytoolcompany.com/#schedule">libertytoolcompany.com</a>, or text 626-339-5555 and we'll set one up.`;
const REBOOK_PORTAL = `Book a new time from the Book Time page in your LTC portal, or text 626-339-5555 and we'll set one up.`;
const REBOOK_INVITE = `Reply to this email or text 626-339-5555 and we'll find a new time.`;

const WORKFLOWS = {
  sales: [
    reminder24(SENDER),
    reminder1hText(SENDER),
    cancelled(SENDER, REBOOK_PUBLIC),
    noShow(SENDER, REBOOK_PUBLIC),
    followUp(
      "Follow-Up: Installer Call",
      SENDER,
      "Thanks For Talking Tools With Us",
      `<p>Thanks for the call about <b>{EVENT_NAME}</b>. Everything we talked about is at <a href="https://libertytoolcompany.com/#tools">libertytoolcompany.com</a>. The Tool Finder will match the right Tape Caddy to your work.</p><p>Questions on the jobsite? Text 626-339-5555 any time.</p>`,
      ["installer"]
    ),
    followUp(
      "Follow-Up: Dealer Intro",
      SENDER,
      "Next Steps To Carry Liberty Tool Company",
      `<p>Thanks for taking the time to talk about carrying LTC tools. Next steps:</p><ol><li>We'll send your dealer intro packet and pricing within one business day.</li><li>Pick your opening order and display.</li><li>Sign the reseller agreement and we'll set up your partner portal login.</li></ol><p>Questions before then? Reply here or text 626-339-5555.</p>`,
      ["dealer"]
    ),
    followUp(
      "Follow-Up: Company Account",
      SENDER,
      "Your Liberty Tool Company Account: Next Steps",
      `<p>Thanks for the conversation about outfitting your crews. Within one business day we'll send:</p><ul><li>Volume pricing for the tools and quantities we discussed</li><li>Vendor setup paperwork (W-9, COI on request)</li><li>How POs, store lists and drop-ship work with us</li></ul><p>Reply with your store list or PO contact any time.</p>`,
      ["enterprise"]
    ),
    followUp(
      "Follow-Up: Affiliate",
      SENDER,
      "Welcome To The LTC Affiliate Program",
      `<p>Great talking with you. Here's what happens next:</p><ul><li>Read the <a href="https://libertytoolcompany.com/affiliate-terms/">affiliate terms</a>.</li><li>We'll send your personal link and code.</li><li>Post your work with the tools and earn on every eligible sale, paid monthly.</li></ul>`,
      ["affiliate"],
      "Follow-Up: Ambassador"
    ),
    followUp(
      "Follow-Up: Partner And Rep Meetings",
      SENDER,
      "Recap: {EVENT_NAME}",
      `<p>Thanks for meeting with us for <b>{EVENT_NAME}</b>. We'll send a short recap and anything we owe you within one business day. You can also find documents, orders and messages in your LTC portal.</p>`,
      ["account-review", "reorder-planning", "store-rollout", "affiliate-check-in", "store-demo", "rep-check-in"]
    ),
  ],
  training: [
    reminder24(SENDER),
    reminder1hText(SENDER),
    cancelled(SENDER, REBOOK_PORTAL),
    noShow(SENDER, REBOOK_PORTAL),
    followUp(
      "Follow-Up: Training",
      SENDER,
      "Thanks For Training With Us",
      `<p>Thanks for having us for <b>{EVENT_NAME}</b>. Short how-to videos for your team are in the <a href="https://libertytoolcompany.com/#academy">Installer Academy</a>. The Store Guide is in your LTC portal.</p>`
    ),
  ],
  operations: [
    reminder24(SENDER),
    reminder1hText(SENDER),
    cancelled(SENDER, REBOOK_PORTAL),
    noShow(SENDER, REBOOK_PORTAL),
    followUp(
      "Follow-Up: Operations",
      SENDER,
      "Recap: {EVENT_NAME}",
      `<p>Thanks for meeting with us for <b>{EVENT_NAME}</b>. Anything we promised to check or send will come within one business day. Orders, tracking and documents are always in your LTC portal.</p>`
    ),
  ],
  finance: [
    reminder24(SENDER),
    cancelled(SENDER, REBOOK_PORTAL),
    followUp(
      "Follow-Up: Finance",
      SENDER,
      "Recap: {EVENT_NAME}",
      `<p>Thanks for meeting with us. Any corrected invoice, statement or payout detail we discussed will be sent within one business day.</p>`
    ),
  ],
  hiring: [
    reminder24(SENDER),
    reminder1hText(SENDER),
    cancelled(SENDER, REBOOK_INVITE),
    followUp(
      "Follow-Up: Interview",
      SENDER,
      "Thanks For Interviewing With Liberty Tool Company",
      `<p>Thanks for taking the time to interview with us. We'll be in touch about next steps within a few business days.</p>`
    ),
  ],
};

// Cal.com sends every booking event here; ltc-api logs it and (when configured) updates HighLevel.
const WEBHOOK_TRIGGERS = ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED", "MEETING_ENDED", "BOOKING_NO_SHOW_UPDATED"];

module.exports = { TZ, COMMON, DEFAULT_HOSTS, REMOVE_HOSTS, TEAMS, MEETINGS, WORKFLOWS, WEBHOOK_TRIGGERS };
