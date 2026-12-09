# Durante Equipment Service — CLAUDE.md
## Project Intelligence & Build Guide
> Version 2.0 | Standalone App | Built with Claude Code

---

## What We Are Building

A fully standalone web application for Durante Equipment that manages service requests
from submission through completion. No external workflow tools. The app owns everything:
entry form, data storage, notifications, tech field interface, office dashboard, and
customer tracking page.

---

## System Architecture

```
[/submit]        → Service request entry form (DE employee submits)
      │
      ▼
[Express Backend /server]
      ├── Google Sheets API       → All data storage (3 sheets)
      ├── Microsoft Graph API     → Email notifications via Outlook
      └── RingCentral API         → SMS notifications
      │
[React Frontend /client]
      ├── /submit   → Entry form (DE employee, any device)
      ├── /tech     → Tech mobile interface (field use)
      ├── /office   → Office dashboard (Eddie, Nestor, management)
      └── /track    → Public customer tracking page (no login required)
```

---

## Folder Structure

```
durante-service/
├── CLAUDE.md                          ← This file — read first every session
├── .env                               ← All secrets (NEVER commit to git)
├── .env.example                       ← Variable names only, no values
├── .gitignore                         ← Must include .env and service account JSON
├── package.json                       ← Root workspace config
├── netlify.toml                       ← Netlify deployment config
│
├── /server
│   ├── index.js                       ← Express entry point (port 3001)
│   ├── /routes
│   │   ├── submit.js                  ← POST /api/submit — new service request
│   │   ├── serviceRequests.js         ← GET/PATCH service request CRUD
│   │   ├── techs.js                   ← Tech user management
│   │   ├── track.js                   ← GET /api/track/:id — public endpoint
│   │   └── notifications.js           ← POST /api/notify — manual re-send
│   ├── /services
│   │   ├── sheets.js                  ← Google Sheets read/write
│   │   ├── ringcentral.js             ← SMS via RingCentral
│   │   ├── outlook.js                 ← Email via Microsoft Graph
│   │   ├── notifications.js           ← Template engine + dispatch logic
│   │   └── pdf.js                     ← Completion report PDF (pdfkit)
│   ├── /middleware
│   │   └── auth.js                    ← JWT verification middleware
│   └── /utils
│       ├── idGenerator.js             ← Generates SR IDs
│       ├── statusFlow.js              ← Valid status transitions
│       └── emailDeriver.js            ← Builds @duranteequip.com email from name
│
└── /client
    ├── /submit                        ← React app — entry form
    ├── /tech                          ← React app — mobile field interface
    ├── /office                        ← React app — desktop dashboard
    └── /track                         ← React app — public tracking page
```

Each React app uses: Vite + React 18 + Tailwind CSS + React Router v6 + Axios

---

## Environment Variables

File: `.env` in project root — never commit this file.

```bash
# ─── GOOGLE SHEETS ───────────────────────────────────────────
GOOGLE_SPREADSHEET_ID=1zzEem4pzLERoA--qFotF5e0o02Xe2alKpLz-AWUQ1qw
GOOGLE_SERVICE_ACCOUNT_EMAIL=durante-service-app@durante-equipment-service.iam.gserviceaccount.com
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n[from JSON file]\n-----END PRIVATE KEY-----\n"

# ─── RINGCENTRAL SMS ─────────────────────────────────────────
RINGCENTRAL_SERVER_URL=https://platform.ringcentral.com
RINGCENTRAL_CLIENT_ID=W4vtdmigkReeEhY8NngShk
RINGCENTRAL_CLIENT_SECRET=[your client secret]
RINGCENTRAL_JWT_TOKEN=[your JWT token]
RINGCENTRAL_FROM_NUMBER=[Durante RingCentral number e.g. +19545550000]

# ─── MICROSOFT GRAPH / OUTLOOK ───────────────────────────────
AZURE_TENANT_ID=df34f6ba-91ac-4f8c-b3a5-a77fb6fcab63
AZURE_CLIENT_ID=4ad4c177-899c-4d7f-a4a0-642c8a272833
AZURE_CLIENT_SECRET=[your Azure client secret value]
OUTLOOK_FROM_EMAIL=jirwin@duranteequip.com

# ─── APP CONFIG ──────────────────────────────────────────────
PORT=3001
BASE_URL=https://service.duranteequip.com
JWT_SECRET=[generate a long random string — 64+ chars]
JWT_EXPIRES_IN=8h
NODE_ENV=production

# ─── DURANTE BUSINESS INFO ───────────────────────────────────
DURANTE_OFFICE_PHONE=954-XXX-XXXX
DURANTE_OFFICE_EMAIL=service@duranteequip.com
```

---

## Google Sheets Data Model

Spreadsheet ID: `1zzEem4pzLERoA--qFotF5e0o02Xe2alKpLz-AWUQ1qw`
Shared with: `durante-service-app@durante-equipment-service.iam.gserviceaccount.com`

### Sheet 1: `ServiceRequests`

Row 1 is the header row. Data starts at Row 2.
NEVER insert columns — only append to the right.

| Col | Header | Description |
|-----|--------|-------------|
| A | SR_ID | Auto-generated e.g. SR-2026-0001 |
| B | Submitted_On | ISO timestamp of form submission |
| C | Company_Name | Customer company name |
| D | Contact_Name | Person to notify at the customer |
| E | Contact_Phone | Customer phone — SMS target |
| F | Contact_Email | Customer email — email target |
| G | Site_Address | Job site address |
| H | Customers_Need | What the customer needs |
| I | Asset_Number | Equipment asset number from form |
| J | Unit_Number | Tech fills in from field |
| K | Equipment_Description | Description of the equipment |
| L | Problem_Description | Description of the issue |
| M | Submitter_Name | DE employee who submitted |
| N | Submitter_Phone | DE employee mobile — SMS notifications |
| O | Photo_1 | Google Drive URL of uploaded photo |
| P | Photo_2 | Google Drive URL of uploaded photo |
| Q | Photo_3 | Google Drive URL of uploaded photo |
| R | Photo_4 | Google Drive URL of uploaded photo |
| S | Assigned_Tech | Tech assigned by office |
| T | Current_Status | Machine-readable status |
| U | Status_Updated_At | ISO timestamp of last status change |
| V | Status_Updated_By | Name of tech or office staff |
| W | ETA | Free text e.g. "Between 2–4 PM" |
| X | Scheduled_Date | Scheduled service date/time |
| Y | Tech_Notes | Field notes added by tech |
| Z | Completion_Photo_URL | Google Drive URL of completion photo |
| AA | Tracking_URL | BASE_URL/track/SR_ID |
| AB | Satisfaction_Rating | 1–5 from customer after completion |
| AC | Escalation_Flag | TRUE if overdue alert has fired |
| AD | PDF_Report_URL | Google Drive URL of completion PDF |
| AE | Internal_Notes | Office notes — never shown to customer |
| AF | Operator_Issue | TRUE if issue was operator error |
| AG | Customer_Charged | TRUE if customer was charged |
| AH | Amount_Charged | Dollar amount charged |
| AI | Service_Completed | TRUE when status = COMPLETE |
| AM | SMS_Consent | "Yes" or "No" — TCPA opt-in captured at submit |

### Sheet 2: `StatusHistory`

Append-only. Never modify existing rows.

| Col | Header | Description |
|-----|--------|-------------|
| A | SR_ID | Links to ServiceRequests |
| B | Status | Status at this point in time |
| C | Notes | Tech or office notes |
| D | Updated_By | Full name |
| E | Role | "Tech" or "Manager" |
| F | Timestamp | ISO timestamp |
| G | Customer_Notified | TRUE/FALSE |
| H | Submitter_Notified | TRUE/FALSE |
| I | SMS_Sent | TRUE/FALSE |
| J | Email_Sent | TRUE/FALSE |

### Sheet 3: `Techs`

| Col | Header | Description |
|-----|--------|-------------|
| A | Tech_ID | e.g. TECH-001 |
| B | Full_Name | Full name |
| C | Email | @duranteequip.com email |
| D | Phone | Mobile number for SMS |
| E | PIN | bcrypt hashed 4-digit PIN |
| F | Role | "Tech" or "Manager" |
| G | Active | TRUE/FALSE |
| H | Created_At | ISO timestamp |

Seed data already in sheet:
- TECH-001 | Eddie Rivera | erivera@duranteequip.com | Tech | TRUE
- TECH-002 | Nestor Balmaseda | nbalmaseda@duranteequip.com | Tech | TRUE

---

## SR ID Generation

Format: `SR-YYYY-NNNN` (zero-padded sequential per year)
Example: `SR-2026-0042`

Logic in `/server/utils/idGenerator.js`:
1. Read all rows from ServiceRequests
2. Find highest existing SR number for current year
3. Increment by 1, zero-pad to 4 digits
4. Start at 0001 if no SRs exist for current year

---

## Submitter Email Derivation

```javascript
// /server/utils/emailDeriver.js
// Format: first initial + last name
// "Jason Irwin" → "jirwin@duranteequip.com"
// "Eddie Rivera" → "erivera@duranteequip.com"
function deriveSubmitterEmail(fullName) {
  const parts = fullName.trim().toLowerCase().split(/\s+/)
  if (parts.length < 2) return null
  return `${parts[0][0]}${parts[parts.length - 1]}@duranteequip.com`
}
```

---

## Status Reference

```javascript
const STATUSES = {
  RECEIVED:            'Received',           // Auto on form submit
  ACKNOWLEDGED:        'Acknowledged',       // Manager confirms receipt
  SCHEDULED:           'Scheduled',          // Manager sets date/time
  DISPATCHED:          'Dispatched',         // Tech or Manager
  ON_SITE:             'On Site',            // Tech arrival tap
  DIAGNOSING:          'Diagnosing',         // Tech actively diagnosing
  IN_PROGRESS:         'In Progress',        // Tech working
  PARTS_ORDERED:       'Parts Ordered',      // Tech or Manager
  PARTS_ARRIVED:       'Parts Arrived',      // Manager confirms parts in
  COMPLETE:            'Complete',           // Tech — triggers PDF + rating
  FOLLOW_UP_REQUIRED:  'Follow-Up Required', // Manager
  CANNOT_REPAIR:       'Cannot Repair',      // Manager
  CANCELLED:           'Cancelled',          // Manager only
}

// Tech can set:
TECH_STATUSES = ['Dispatched','On Site','Diagnosing','In Progress','Parts Ordered','Complete']

// Manager can set all statuses
```

Notification rule: Every status change → Customer (email + SMS) + Submitter (email + SMS)
Exception: ACKNOWLEDGED → Submitter only, NOT customer

---

## Notification SMS Templates

```javascript
const SMS = {
  RECEIVED:           (sr) => `Durante Equipment received SR-${sr.id} for ${sr.equipment}. Track: ${sr.trackingUrl}`,
  ACKNOWLEDGED:       (sr) => `SR-${sr.id} acknowledged. A tech will be scheduled shortly.`,
  SCHEDULED:          (sr) => `Service scheduled for ${sr.scheduledDate}. SR-${sr.id}. Track: ${sr.trackingUrl}`,
  DISPATCHED:         (sr) => `Tech ${sr.techFirstName} is on the way. ETA: ${sr.eta}. SR-${sr.id}`,
  ON_SITE:            (sr) => `Your Durante technician has arrived on site. SR-${sr.id}`,
  DIAGNOSING:         (sr) => `Our tech is diagnosing your equipment. SR-${sr.id}`,
  IN_PROGRESS:        (sr) => `Work is underway on your equipment. SR-${sr.id}`,
  PARTS_ORDERED:      (sr) => `Parts ordered. Est. arrival: ${sr.eta}. SR-${sr.id}`,
  PARTS_ARRIVED:      (sr) => `Parts arrived — rescheduling your service. SR-${sr.id}`,
  COMPLETE:           (sr) => `Service complete on ${sr.equipment}. Issue: ${sr.summary}. Rate us: ${sr.ratingUrl}`,
  FOLLOW_UP_REQUIRED: (sr) => `A follow-up visit is needed: ${sr.notes}. We will be in touch. SR-${sr.id}`,
  CANNOT_REPAIR:      (sr) => `Unable to complete repair on SR-${sr.id}. Please call: ${process.env.DURANTE_OFFICE_PHONE}`,
  CANCELLED:          (sr) => `SR-${sr.id} has been cancelled. Questions? Call ${process.env.DURANTE_OFFICE_PHONE}`,
}
```

Email templates: HTML files in `/server/templates/emails/` — one per status.
Variables: `{{SR_ID}}` `{{COMPANY_NAME}}` `{{CONTACT_NAME}}` `{{EQUIPMENT}}`
`{{TECH_NAME}}` `{{ETA}}` `{{SCHEDULED_DATE}}` `{{SUMMARY}}` `{{TECH_NOTES}}`
`{{TRACKING_URL}}` `{{RATING_URL}}` `{{OFFICE_PHONE}}`

---

## Auth System

- Name dropdown + 4-digit PIN
- Server validates: find by Full_Name in Techs sheet, bcrypt.compare
- Returns JWT: `{ techId, name, role, email }` — expires 8h
- Stored in localStorage, sent as `Authorization: Bearer <token>`
- Adding techs: office form → auto-generate PIN → SMS to tech's phone

---

## The Four Interfaces

### /submit — Entry Form (no login)
Fields: Company Name, Contact Name, Contact Phone, Contact Email, Site Address,
Customers Need, Asset Number, Equipment Description, Problem Description,
Submitter Name, Submitter Phone, Photos (up to 4)
On submit: generate SR_ID, derive submitter email, write to sheets,
fire RECEIVED notifications, show confirmation with tracking URL

### /tech — Tech Mobile App (login required, Role: Tech)
- My Requests list (assigned to me)
- SR detail with status buttons (TECH_STATUSES only)
- Unit number field, notes field
- Mark Complete: notes required + optional photo
- Mobile-first, large tap targets

### /office — Office Dashboard (login required, Role: Manager)
- All SRs table, sortable, color-coded by age (green/yellow/red)
- Full SR detail + StatusHistory timeline
- Assign tech, override any status, internal notes
- Manual re-send notifications, Add Tech form
- Escalation view (overdue SRs highlighted red)
- Filters: status, tech, date range, company

### /track — Public Tracking Page (no login)
- URL: /track/SR-2026-0042
- Shows: current status, timeline, equipment info, tech first name, ETA
- Does NOT show: internal notes, charges, operator issue flag
- Durante branded, mobile-friendly
- Rate-limited public endpoint

---

## Completion Flow

1. Tech taps Mark Complete → must enter Tech Notes (required)
2. Optional completion photo uploaded to Google Drive
3. Status COMPLETE written to sheets
4. Fires: customer email (with PDF) + customer SMS + submitter email + submitter SMS
5. PDF generated (pdfkit): Durante header, SR details, issue, resolution, tech, timestamps
6. PDF saved to Google Drive → URL written to sheet
7. Rating link: /rate/SR-ID/TOKEN (one-time token, writes 1–5 to sheet)

---

## Automation

Escalation cron (daily 8 AM ET):
- SRs not Complete/Cancelled/Cannot Repair AND Status_Updated_At > 3 days ago
- Alert email to: erivera, nbalmaseda, jirwin @duranteequip.com
- Set Escalation_Flag = TRUE

Daily digest cron (daily 7 AM ET):
- To: erivera@duranteequip.com, nbalmaseda@duranteequip.com
- Open SRs by status, completed yesterday, new today, escalated SRs

---

## Dependencies

Server: express, googleapis, @microsoft/microsoft-graph-client, isomorphic-fetch,
@ringcentral/sdk, pdfkit, jsonwebtoken, bcryptjs, node-cron, multer, cors, dotenv, uuid

Client (all 4 apps): react 18, vite 5, tailwindcss 3, react-router-dom 6, axios

---

## Durante Branding

Primary: #E31837 (red) | Secondary: #1A1A1A | Accent: #FFFFFF
Font: system sans-serif | Tagline: "Old School Values. New School Speed."

---

## Phased Build Plan

### PHASE 1 — Foundation & Data Layer
- [ ] Monorepo init (root package.json with workspaces)
- [ ] Express server setup with dotenv, cors, basic routes
- [ ] .env.example and .gitignore
- [ ] sheets.js — read rows, append rows, update by SR_ID
- [ ] idGenerator.js — SR-YYYY-NNNN format
- [ ] emailDeriver.js — firstinitial+lastname@duranteequip.com
- [ ] statusFlow.js — valid statuses and role permissions
- [ ] POST /api/submit — validate, generate ID, write to both sheets
- [ ] GET /api/track/:id — public, reads SR + StatusHistory
- [ ] GET /api/requests — protected, returns all SRs
- [ ] PATCH /api/requests/:id/status — protected, updates status

Verify: Submit creates rows in both sheets, SR_ID correct, tracking URL written ✓

### PHASE 2 — Notifications
- [ ] ringcentral.js — JWT auth, send SMS
- [ ] outlook.js — Microsoft Graph, send email
- [ ] /server/templates/emails/ — 13 HTML templates
- [ ] notifications.js — template engine + dispatch
- [ ] Wire to /api/submit (RECEIVED fires on entry)
- [ ] Wire to /api/requests/:id/status (all status changes)

Verify: Submit → customer + submitter get email + SMS. ACKNOWLEDGED → submitter only ✓

### PHASE 3 — Tech Mobile App (/client/tech)
- [ ] Vite + React + Tailwind setup
- [ ] Login (name dropdown + PIN)
- [ ] JWT auth (store + attach to requests)
- [ ] My Requests list (assigned SRs only)
- [ ] SR detail page
- [ ] Status buttons (TECH_STATUSES only)
- [ ] Unit number + notes fields
- [ ] Mark Complete flow (notes required, photo optional)
- [ ] Mobile-first design

Verify: Login works, status update fires notifications, cannot set office-only statuses ✓

### PHASE 4 — Office Dashboard (/client/office)
- [ ] Vite + React + Tailwind setup
- [ ] Login (Role: Manager)
- [ ] SR table with age color coding
- [ ] SR detail + StatusHistory timeline
- [ ] Assign tech, override status, internal notes
- [ ] Manual re-send notification
- [ ] Add Tech form (generates + SMS PIN)
- [ ] Escalation view
- [ ] Filters

Verify: All SRs visible, assign tech works, internal notes not in notifications ✓

### PHASE 5 — Entry Form & Public Tracking (/client/submit + /client/track)
- [ ] /submit: Vite + React + Tailwind, full form, photo upload, confirmation screen
- [ ] /track: Vite + React + Tailwind, status badge, timeline, Durante branding

Verify: Form submission creates SR, tracking page shows correct data, mobile-friendly ✓

### PHASE 6 — Completion PDF & Satisfaction Rating
- [ ] pdf.js — pdfkit, Durante header, full SR summary
- [ ] Save PDF to Google Drive, write URL to sheet
- [ ] Attach PDF to completion email
- [ ] Rating endpoint + page (/rate/:id/:token)
- [ ] One-time token logic
- [ ] Write rating to sheet

Verify: Complete fires PDF email, rating link works once, score saved ✓

### PHASE 7 — Automation, Polish & Deployment
- [ ] Escalation cron (8 AM ET daily)
- [ ] Daily digest cron (7 AM ET daily)
- [ ] Rate limiting on public endpoints
- [ ] Input sanitization
- [ ] netlify.toml config
- [ ] Environment variables in Netlify dashboard
- [ ] Full end-to-end test: submit → complete → PDF → rating
- [ ] Mobile device test

Verify: Full workflow passes, escalation fires, deployed to production URL ✓

---

## Standing Rules for Every Claude Code Session

1. Read this file first before writing any code
2. Work one Phase at a time — never skip ahead
3. Pass all verification items before starting next phase
4. Never hardcode credentials, phone numbers, emails, or URLs
5. Always use environment variables for all config values
6. Never commit .env or Google service account JSON
7. Google Sheet columns: append only — never insert or reorder
8. StatusHistory is append-only — never update existing rows
9. Techs sheet is source of truth for all user management
10. Keep .env.example updated when new variables are added
11. **IMPORTANT: The Techs sheet Role column uses 'Manager' for office staff and 'Tech' for field technicians. Never use 'Office' as a role value anywhere in the codebase.**

## Email look (12/2/2026, Jason: "update all the service emails to what the others look like now")
All service emails use the Durante look shared with the Quote Tracker, Web Quotes and Rep Revenue:
black header with the logo, red rule, title in caps, Durante red #D42027 buttons, the tagline footer.
- Templates in server/templates/emails were restyled in place (same placeholders and wording).
  Customer emails have no label on the black bar; office emails say "Service".
- server/services/emailBrand.js: open() / button() / close() for emails built in code
  (cron/escalation.js overdue alert, routes/sr.js "reopened" notice).
- Logo: assets/durante-logo-email.png, sent as an inline attachment (cid:durante-logo).
  services/outlook.js adds it automatically (sendEmail, sendEmailWithAttachment, sendRich)
  whenever the HTML uses it.
- Subjects: no long dashes or emoji ("Service Request SR-2026-0809: Received",
  "Unacknowledged service request: SR, Company", "Escalation: N overdue service requests",
  "Service daily digest: N open requests", "Customer rating: SR, 5/5 stars").
- Not changed: the Safety Training emails (routes/safety.js) keep their own certificate design.

## POR service calls become service requests (12/4/2026)
Service calls are R-contracts in POR on the "service call" customer account (POR API contract Status is "Open" like any other; the CustomerName "service call" is what marks them; work order Type "Internal Service", which the Repair Tracker skips). server/services/porServiceCalls.js checks POR every 10 minutes and creates a service request for each open service call created since SERVICE_CALLS_START that is not already linked (POR_Work_Order on an active or completed request).
- Mapping: Company_Name = PO Number (the real customer), contact and phone from the contract's first contact, Site_Address from its addresses, Equipment from the first line item, Problem from ContractInformation, POR_Work_Order = the r-number, Submitter "POR", Customers_Need "Service call".
- Notifications: office only. Contact_Email blank and SMS_Consent "No", Submitter "POR" (no phone, no derivable email), so no customer or submitter messages. service@ gets the new-request email, the alert list gets the text. The POR contact email goes in Internal_Notes.
- SERVICE_CALLS_SYNC: off | preview (default, logs only) | on. SERVICE_CALLS_START default 2026-12-04 12:00 PM ET. SERVICE_CALLS_EVERY_MIN default 10.
- Manager endpoints: GET /api/por/service-calls, POST /api/por/service-calls/preview, POST /api/por/service-calls/run.
- Logs: search Railway for [service-calls].

## Request form: equipment on rent, test page /new (12/4/2026)
- The live form (client/submit/src/App.jsx) is unchanged. client/submit/src/NewForm.jsx is a test version served at /new (main.jsx picks it by path).
- NewForm: "Find equipment on rent" asks the employee's name + People PIN (POST /api/submit/staff-check, same check as the dashboard login, 8 wrong tries per 10 min per IP), which returns a 12-hour token. GET /api/submit/on-rent?customer= then lists the customer's units out on rent (server/services/onRent.js: POR /contracts, skip Q/R/L/W/T contracts and repair/service-call accounts, line items Status "Out"; refreshed every 15 min). Picking a unit fills Equipment and Asset Number (number after # in the POR key).
- NewForm makes Asset Number required unless "Not sure / not listed" is ticked; the server enforces it only for formVersion "new" and stores "Not sure / not listed".
- Built with VITE_API_URL=https://durante-service-production.up.railway.app into ../service-request-dist-2026-12-04 (drag to Netlify). When the test is done, make NewForm the main form.

## Dashboard: "Open service call in POR" (12/4/2026)
- Button in a request's POR Work Order section (client/office SRDetailPanel.jsx) -> POST /api/por/service-calls/open/:srId (Manager) -> server/services/porOpenServiceCall.js.
- Finds the unit from the request's Asset Number among units on rent or called off (services/onRent.js findUnit: full key, or the number after # if unique), then POST /workOrders: StockId, DepotId, CustomerId = the "service call" account (SERVICE_CALL_CUSTOMER_ID, else the account seen on POR's open service calls), RelatedContractId = the rental contract, Type "Internal Service", Status Open, due tomorrow, Complaint/ReportedIssue = the problem, OtherComments = customer, contact, site, SR number.
- POR's create API has no PO Number, contacts or job-site address (OpenAPI spec), so those are in the text; the office fills PO/contact in POR if wanted.
- The new r-number is linked to the request right away; the importer also skips any work order whose Complaint/OtherComments says "Service request SR-...".
- Office dashboard build: ../office-dashboard-dist-2026-12-04.zip (VITE_API_URL=https://durante-service-production.up.railway.app). Test on a separate Netlify site before replacing dashboard.duranteops.com.

## Assigned tech both ways with POR (12/4/2026)
- POR users: services/porUsers.js learns id + name from every contract the import reads (AdditionalFields.AssignedToId / AssignedToName). Names match the Techs tab ignoring case, accents and spaces.
- Dashboard -> POR: PATCH /api/requests/:id with Assigned_Tech on a request linked to a POR work order sets the work order's AssignedRemoteUserId (services/porAssign.js pushAssignment, read back; the Operation is restored if it moved). The dashboard keeps the change either way; problems come back as porWarning.
- POR -> dashboard: porAssign.syncFromPor() runs after each import (SERVICE_CALLS_SYNC=on, every 10 min). New ServiceRequests column POR_Assigned_Seen (col 52, "none" = unassigned) holds the POR assignee last seen or set; only a change since then moves the dashboard, and the first look only records it.

## Assign Tech list from the People page (12/4/2026)
- People page list "svc.assignable" (Service: "Can be assigned requests") decides who shows in the dashboard's Assign Tech dropdown. On first connection it is filled with everyone whose Role is Tech.
- Dashboard loads GET /api/auth/techs?app=assign; the server filters active Techs-tab people by that list (people.assignableTest, matched by email or name). Until the list exists everyone active shows, as before.
- It is not one of the Techs tab lists: people.js leaves it out of the Techs tab sync, and peopleClient skips lists the People page doesn't have yet, so either side can deploy first.
- A request already assigned to someone not on the list still shows that name in its dropdown.

## PO Number and Job Number on service calls (12/4/2026)
- Jason: PO Number = the customer, Job Number = "From Cntr #<rental contract>", the way the office fills service calls in POR.
- porOpenServiceCall.setPoJob runs after "Open service call in POR". POR's API spec has PO Number and Customer Job Number read-only on contracts and missing from the work order update, so it tries the work order's AdditionalFields (CustomerPurchaseOrder / CustomerJobNumber, then other key names), then plain fields, then the contract; checks GET /contracts/:id after each; restores the Operation and tech if POR moved them; never fails the open. Blank values are never sent, so nothing is cleared.
- Live result on r16964 (12/4/2026): every work order PATCH answered 200 but POR kept nothing; the contract PATCH says UseWorkOrderEndpoint. The contract does have AdditionalFields.CustomerPurchaseOrder / CustomerJobNumber (read-only). So the backfill was taken out, and the values are now also sent with the new service call (POST /workOrders: AdditionalFields.CustomerPurchaseOrder / CustomerJobNumber and PONumber). If POR answers 400 it opens the call without them; a length error trims the field and retries.
- Logs: search Railway for [po-job] ("already in POR" = it worked at creation). The [open-service-call] line also shows RelatedContractId and the work order's AdditionalFields (r16964 came back with RelatedContractId null).

## Site address from the unit's contract (12/6/2026)
- services/onRent.js gives each unit `site`: the contract's address of type Delivery / Job Site / Ship (else the first address with a street or city), as "Line1, Line2, City, ST Zip". The [on-rent] log line lists the contract address types seen.
- NewForm (/new): the unit list shows the site under each unit; picking a unit fills Site Address unless someone typed a different one (a site filled by an earlier pick is replaced).
- Build: ../service-request-dist-2026-12-06.zip.

## Service calls open automatically from the request form (12/6/2026)
- routes/submit.js: a request from the new form (formVersion "new") with an asset number (not "Not sure") calls porOpenServiceCall.autoOpen in the background after the response. AUTO_OPEN_SERVICE_CALLS=off turns it off. Response has porAuto.
- autoOpen uses openServiceCall (same as the dashboard button, by "<submitter> (automatic)", history Role System). If it can't (unit not on rent, ambiguous number, account not learned yet), a history note says so and the office uses the button.
- New ServiceRequests column POR_Rent_Contract (53): the rental contract the unit came from, set when this app opens the call; cleared on Unlink.
- PO / Job Number: POR ignores them on update and on create (tested 12/4/2026). They are still sent on create; [po-job] logs whether POR kept them. The setPoJob patch tries and the backfill were removed. The dashboard's POR Work Order section shows "Type these into the service call in POR": PO Number (customer) and Job Number ("From Cntr #<POR_Rent_Contract>") with Copy buttons.
- Office build: ../office-dashboard-dist-2026-12-06.zip.

## Go live (12/6/2026)
- client/submit/src/main.jsx: NewForm (equipment on rent, required asset number, automatic POR service call) is the main form at every path; the previous form (App.jsx) stays at /old as a fallback.
- Live form build: ../service-request-LIVE-2026-12-06.zip (live form Netlify site). Live dashboard build: ../office-dashboard-dist-2026-12-06.zip (dashboard.duranteops.com).
- porAssign.syncFromPor: when the dashboard has no tech and POR has one, the dashboard takes POR's (also on a first look). Unmatched POR users are logged once per request per server start.

## Dashboard statuses = POR 700-series operations (12/7/2026, testing)
- utils/statusFlow.js: DASHBOARD_STATUSES (the office list: Acknowledged 700 ... Service Canceled 799), POR_OPERATIONS (status -> POR Work Order Operation name), BEHAVES_LIKE / behaviorOf: new names behave like the old status they replace (Work Started = In Progress, Service Paused = Service is on hold, Unit Needs to be Swapped = Unit to be Swapped, Service Canceled = Cancelled) for notifications, clock and archiving. Old names still work (live dashboard, tech app).
- services/porStatusOps.js setStatusOperation: PATCH /workOrders/:wo Operation with POR's spelling (lookup, matched by number), read back, restore the previous Operation / tech if POR didn't keep it. Logs: [status->POR].
- routes/serviceRequests.js PATCH /:id/status: POR is updated when the body has porSync:true (the new dashboard build sends it) or SERVICE_STATUS_TO_POR=on. Response: porUpdated, porWarning. Manager-picked Pending Approval now gets an approval token.
- Test build: ../office-dashboard-TEST-statuses-2026-12-07.zip (test dashboard site only). Tech app unchanged (no POR updates).
- Test dashboard is quiet: the test build sends quiet:true with each status change, so the server sends no customer, submitter or approval notifications (history says "Test dashboard: no notifications sent"). REMOVE body.quiet in SRDetailPanel.jsx handleStatusUpdate before building for go-live. Test build: ../office-dashboard-TEST-statuses-2026-12-07b.zip.
- POR -> dashboard status (services/porStatusSync.js, 12/7/2026): porAssign.syncFromPor (every ~10 min, SERVICE_CALLS_SYNC=on) passes each open linked request's work order Operation to check(). New column POR_Op_Seen (54): Operation number last seen, or set by the dashboard (routes/serviceRequests.js writes it after a successful porStatusOps update). Only a change in POR since then counts; a first look only records it. An Operation that matches a dashboard status is applied through PATCH /api/requests/:id/status as user "POR" (fromPor: same notifications, history "Status changed in POR (...)", clock, archive; nothing goes back to POR).
- SERVICE_STATUS_FROM_POR: off | preview (default: logs "[status<-POR] PREVIEW ... would set") | on. Turn on at go-live together with SERVICE_STATUS_TO_POR=on and the dashboard build without quiet.
- Go-live build (12/7/2026): client SRDetailPanel.jsx no longer sends quiet. ../office-dashboard-LIVE-statuses-2026-12-07.zip = statuses + POR both ways, normal notifications. The test site keeps the quiet build (..-07c.zip).

## Tech app: POR statuses and Directions (12/7/2026)
- client/tech SRDetail.jsx: buttons Dispatched, On Site, Work Started (was Diagnosing), Service Paused (was In Progress), Parts Needed, Left Site - Will Schedule Return, Mark Complete (server turns a tech's Complete into Pending Approval, POR 740). Every button sends porSync, so it updates the dashboard and the POR Operation. Directions button under Site Address (Google Maps directions, same as Driver Photos). Spanish labels for all POR statuses in components/Bi.jsx.
- Server: TECH_STATUSES allow Work Started / Service Paused (old names still allowed); POR push allowed for Tech as well as Manager; clock: Work Started resumes, Service Paused pauses (like Left Site).
- Build: ../tech-app-dist-2026-12-07.zip (VITE_API_URL=https://durante-service-production.up.railway.app). Deploy with the dashboard go-live.

## People: Driver Photos Yard team (12/7/2026)
- services/people.js registers photos.yard (People page: Driver Photos > Yard team) and keeps a Techs column Yard_Access TRUE/FALSE (adds the column header if missing). Used by Driver Photos for the yard check. Lists the People page doesn't have yet are left out of the Techs sync instead of holding it up.

## Service calls linked to the rental contract (12/8/2026)
- The office makes service calls in POR from the rental contract: Modify, right-click the unit, "Create Service Call". Read-only check (services/porDump.js, SERVICE_CALL_DUMP) on r16998 made that way: same "service call" account (CustomerId 1370), Type Internal Service, IsCustomerWO false; the link is the work order's AdditionalFields.RelatedContractId = rental contract (142598); the contract gets PONumber = customer cut to 20 characters and AdditionalFields.CustomerJobNumber "From Cntr #142598"; POR's screen also adds a "SERVICE REQUIRED" line (REP-SERVICE), which the API can't add.
- porOpenServiceCall.js now sends AdditionalFields.RelatedContractId with the new call (plus PO 20 chars / Job), and if POR didn't keep it, PATCHes the work order's AdditionalFields.RelatedContractId (Operation restored if it moved). Logs: [link] r...: rental contract ... linked (via create / update) or NOT linked.

## Field tech day for the Daily Tech Summary (12/8/2026)
GET /api/reports/tech-day?date=YYYY-MM-DD (services/techDay.js), used by the Repair
Tracker's 7 AM "Daily Tech Summary" email. Header X-App-Key must equal TECH_REPORT_KEY
(or PEOPLE_APP_KEY if that isn't set). Read-only: StatusHistory + both request tabs.
Time per job follows the dashboard clock (Dispatched / On Site / Work Started start it;
Service Paused / Left Site pause it; Pending Approval / Complete stop it; canceled
stops it here). Completed = Pending Approval, Complete or Resolved via the Phone that day.

## Tech app works with no signal (12/9/2026)
- client/tech/src/outbox.js: every tech update (status buttons, Mark Complete, unit
  number) goes through sendUpdate(). With signal it is sent at once; otherwise it is
  saved in localStorage (durante_tech_outbox) with clientAt = the time it was tapped,
  and sent oldest first when the phone is online again (online event, every 30 s,
  app opened). A server "no" (4xx) drops it into durante_tech_outbox_failed; a 401
  keeps it and the bar asks the tech to sign in again (sends after login). Items are
  per tech name, so another person signing in on the phone doesn't send them.
- The last job list and the 30 latest jobs are kept on the phone (durante_tech_cache);
  with no signal the app shows them with a "No signal: showing ... as of" line, and
  the newest saved-but-unsent status on each job. components/OfflineBar.jsx shows
  No signal / Waiting to send N / Sign in again.
- public/sw.js keeps the app files (index.html + the built /assets files) so it opens
  with no signal; never caches the API. An expired sign-in still opens the app
  offline (AuthContext).
- Server, PATCH /api/requests/:id/status: clientAt (last 7 days, not future) is used as
  the time for the history, notes stamp and clock. The same tap (same time, person,
  status) is saved once. 2+ min late: history note "Saved on the tech's phone with no
  signal at ..., received ...". 15+ min late: no customer/submitter texts or emails
  ("Customer not notified (late)"; the approval email still goes). If the job's
  Status_Updated_At is after the tap, it is history only (current status, clock, POR,
  archive unchanged) with "Not made the current status: the job was updated after".
- Deploy: push (Railway) first, then drag tech-app-dist-2026-12-09-offline.zip to the
  tech app's Netlify site. Build with VITE_API_URL=https://durante-service-production.up.railway.app.
