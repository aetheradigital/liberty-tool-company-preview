# Liberty Tool Company — Client Preview Portal

Static preview of libertytoolcompany.com and the launch materials, for client review only (pages are `noindex`).

- `/` — Preview portal (start here)
- `/option-1/` — Homepage, Option 1 (Classic)
- `/option-2/` — Homepage, Option 2 (Fun / Logo Blue)
- `/approvals/` — Social Posting Calendar (Nov 2, 2026 – Jan 1, 2027, 61 posts incl. Sunday silent how-to videos, one-click copy for every post and platform) for LTC to post from and mark posts as posted. Progress saves in the browser (localStorage).
- `/contractors/`, `/dealers/`, `/ambassadors/`, `/bundles/` — campaign landing pages for the paid ads (one per campaign; glass hero that matches the ad). Shared files in `public/assets/lp/` (`lp.css`, `lp.js`). Buy buttons go straight to Shopify checkout (cart permalink, variant IDs from the LTC API) with the ad's UTMs saved as cart attributes; booking blocks use the LTC API's Cal.com meetings (`installer`, `dealer`, `enterprise`, `ambassador`) and put the UTMs in the booking notes. They push `lp_buy_click` and `lp_booking_complete` to the dataLayer for GTM. The release adds GTM to them and keeps them noindex.
- `/ads/` — Paid ad creative gallery (9 glass-style ads for the Contractors, Distributor & Enterprise, Affiliate and Bundles campaigns) with each ad's text and a PNG download. Images in `public/assets/ads/`.
- `/partner-portal/option-2/` — Partner portal mockup for distributors and enterprise buyers (sign-in with invite links, password resets, lockout and Account Admin password tools; Distributor Agreement e-signing on first sign-in with the signed copy in Files; phone layout with a hamburger menu; orders incl. multi-store, order approvals, change and cancel requests, returns and claims with photos, billing with invoices, statements and pay, reports with CSV export, profile and notification settings, files, messages, booking, price sheet). `/partner-portal/option-1/` redirects here.
- `/admin/option-1/`, `/admin/option-2/` — LTC admin mockup (order queue, partner logins with reset links, temporary passwords and unlock, requests for order changes, cancels, returns and claims, billing, accounts, pricing, messages, calendar, files). Shares data with the partner portal through the browser's localStorage, so orders placed in the portal appear in the admin on the same browser.

Plain HTML, no build step. `public/runtime.js` renders each page's template and runs the interactive pieces. Forms, booking, Quote List and checkout are front-end only until wired to HighLevel and Shopify.

Deploy: Render static site, publish directory `public`.

## Preview and release sites

All LTC services are in the **Liberty Tool Company** Render workspace.

- **Preview** — https://ltc-preview-weii.onrender.com (Render `ltc-preview`) deploys every push to `main`. Keep using it for client review.
- **Release** — https://ltc-release-yq66.onrender.com (Render `ltc-release`) deploys the `release` branch only. Custom domains (libertytoolcompany.com, partner.libertytoolcompany.com) attach to this site.
- To publish what's on `main` to the release site: `tools/publish_release.sh`. It runs `tools/make_release.py` on a copy of `main` and force-pushes the result to `release`: the website becomes the home page at `/` (and `/option-2/` forwards there), the preview bar is removed, `partner.*` visitors to `/` go to the partner portal, the reviews section is left out while it still holds placeholder quotes, and Google Tag Manager (`GTM-N4DHV9J6`) is added to the website, privacy, terms and ambassador-terms pages (release only, not on partner.*; GA4 is configured inside the GTM container).
- SEO/AI search (release only): `make_release.py` sets the title ("Liberty Tool Company | Jobsite Tools for Installers"), meta description, Open Graph/Twitter tags (share image `assets/og-home.jpg`) and Organization/WebSite JSON-LD, and writes `llms.txt`. Then `tools/prerender.mjs` renders the home page in headless Chrome so crawlers and AI assistants get the full text without JavaScript (runtime.js hydrates over it), moves the template into a `<script type="text/template">` so no `{{...}}` text shows, and adds FAQPage, Product and VideoObject JSON-LD from the page's `FAQS`, `TOOLS` and `ACADEMY`. Publishing needs Playwright and Chrome/Chromium (`CHROME_PATH` to point at one); it stops if they're missing rather than ship an empty page.
- The Where We Ship map draws real state outlines from us-atlas (jsDelivr, `states-albers-10m.json`); if that file can't load, the state tile grid shows instead.

## Backend API (`api/`)

- **Service** — Render web service `ltc-api` (https://ltc-api-z2o9.onrender.com), Node 20+, no npm dependencies. Deploys every push to `main`; build `cd api && npm install`, start `cd api && npm start`. Health check: `/health`.
- **Why it exists** — static sites can't hold secrets. Every third-party key (Cal.com now; Stripe, R2, Postmark, R&L later) lives only in `ltc-api`'s Render environment, never in `public/`.
- **Environment** — `CAL_API_KEY` (paste in the Render dashboard; never commit it), `CAL_WEBHOOK_SECRET` (signs the Cal.com org webhook), `CAL_PROVISION` (`off` / `check` / `apply`), `HIGHLEVEL_TOKEN` + `HIGHLEVEL_LOCATION_ID` (optional), `ALLOWED_ORIGINS` (comma-separated sites allowed to call the API; currently the preview and release sites plus libertytoolcompany.com and www.libertytoolcompany.com). Optional overrides: `CAL_EVENT_SLUG` (default `website-outreach`), `CAL_USERNAME` (default `brandon`), `CAL_ORG_SLUG` (default `liberty-tool-company`), `CAL_BOOKINGS_VERSION` (default `2026-02-25`).
- **Calendar system (Cal.com organization liberty-tool-company.cal.com)** — `api/calendar-blueprint.js` is the single source of truth for LTC's scheduling: 5 teams (LTC Sales, LTC Training, LTC Admin & Operations, LTC Finance, LTC Hiring), 16 meetings and 26 automations (24-hour email reminder, 1-hour text reminder, cancellation rebook email, no-show email and per-meeting follow-ups). Every meeting is round robin across all members of its team, so adding a person to a team in Cal.com puts them into rotation with no code change. Kristin leads every team for now (`CAL_DEFAULT_HOSTS`, default `kristin`); Brandon is kept off all teams (`CAL_REMOVE_HOSTS`, default `brandon`, applied with `CAL_PROVISION=apply`, which first makes a lead the team owner). Cal.com's own confirmation and host emails still go out as usual.
  - **Create or update in Cal.com:** set `CAL_PROVISION=check` on `ltc-api` in Render, read the `[provision]` log lines, then `CAL_PROVISION=apply`, then back to `off`. It only creates what's missing (matched by slug or name) and never edits or deletes. Needs a Cal.com key from an org owner/admin. It also registers an org webhook to `/api/cal/webhook`.
  - **Where each meeting is booked:** website topics → Talk To An Installer, Become A Dealer: Intro Call, Company Account / PO Call, Ambassador Welcome Call (`MEETING_FOR` in `public/option-2/`). Partner portal Book Time → Account Review, Staff Training / Demo, Reorder Planning, New Store Rollout, Onboarding & Portal Walkthrough, Order & Shipping Help, Billing & Invoices (`PORTAL_MEETINGS`). Affiliate portal Book Time → Ambassador Check-In, Commission & Payout Questions. Sales rep portal Book Time → Rep Check-In With LTC, Book A Store Demo, Commission & Payout Questions. Interview is hidden and invite-only (send the Cal.com link after reviewing an application).
  - **Fallbacks:** the old fallback to Brandon's personal Website Outreach event is off (`CAL_WEBSITE_FALLBACK=on` brings it back); if a meeting has no open times or the API can't be reached, pages tell people to call or text 239-744-8403. The admin portal calendar and the partner "Upcoming" list are still demo data until the portal's own logins are built.
  - `GET /api/cal/meetings?audience=website|partner|affiliate|rep` — meetings a page can offer
  - `GET /api/cal/meetings/<key>/slots?days=14` and `GET /api/cal/website/slots?days=14&meeting=<key>` — open times grouped by Pacific date
  - `POST /api/cal/meetings/<key>/bookings` and `POST /api/cal/website/bookings` — `{ start, name, email, phone?, company?, account?, topic?, notes?, meeting?, timeZone? }`; 5 per visitor per 10 minutes, hidden spam field, allowed sites only. The API answers any required custom questions on the event from the topic/company.
  - **HighLevel (optional):** set `HIGHLEVEL_TOKEN` (private integration token) and `HIGHLEVEL_LOCATION_ID` and every Cal.com booking, reschedule, cancel, completed meeting and no-show creates/updates the contact with tags (`cal booked: <meeting>`, `team: <team>`, `buyer: <topic>`, `source: <page>`).
- **Cal.com endpoints (general)**
  - `GET /api/cal/event-types` — list event types
  - `GET /api/cal/slots?eventTypeId=&start=&end=&timeZone=` — open times
  - `POST /api/cal/bookings` — `{ eventTypeId, start, name, email, timeZone, phone?, notes? }`
  - `POST /api/cal/webhook` — Cal.com webhook target; verifies `X-Cal-Signature-256` when `CAL_WEBHOOK_SECRET` is set
- **Sign-in** — the portals use their own logins, built into the portal app (no outside sign-in service such as Clerk).
- **Text messages** — no Twilio for now. Cal.com sends its own booking text reminders, and the site's Text Us button goes through HighLevel.
- **File storage (Cloudflare R2)** — bucket and access keys set up Dec 1, 2026 (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`). Signed agreements and uploads will go there.
- **Integration check** — `GET /health/integrations` reports whether Postmark (token works) and R2 (can write and delete a test file) are connected, without showing any key. The same result is printed in the Render logs at startup as `[startup] integrations`.
- **Email (Postmark)** — server and sender domain set up Dec 1, 2026; token in `POSTMARK_SERVER_TOKEN`. Invites, password resets and order notifications will go through it.
- **Search engines** — every page stays `noindex` for now, on purpose. Remove it only when LTC says the site should be found.
- **To do** — require a portal login on portal bookings and turn on the live partner Upcoming list and admin calendar once portal logins exist; daily agenda emails once an email service (Postmark) is set up.

- Installer Academy videos live in `public/assets/academy/` (720p H.264 MP4 + a .webp cover each), listed in `ACADEMY` in the website page. Encode new ones with: `ffmpeg -i in.mp4 -vf scale=720:-2 -c:v libx264 -preset veryfast -crf 28 -maxrate 2200k -bufsize 4400k -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart out.mp4`.
