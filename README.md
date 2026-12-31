# Whole Health Dashboard

Your health and wellbeing improve when you have a clear understanding of your personal goals, why they are important to you, and a plan to achieve them. Whether you're working toward better fitness, managing a condition, reducing stress, or simply feeling more balanced day to day, clarity matters. When you can see where you are, where you want to go, and how your health data supports that journey, it's easier to stay engaged, make adjustments, and build healthy habits that last.

Whole Health Dashbard is a [SMART on FHIR](https://build.fhir.org/ig/HL7/smart-app-launch/) app for Health & Wellness
Coaches and other care team members, embedded in EHR systems such as Epic or Oracle Health
Millennium. It turns a coach's progress notes into a **Personal Health Plan (PHP)** conforming to the 
[Person-Centered Outcomes (PCO) FHIR IG](https://build.fhir.org/ig/HL7/pco-ig) and lets a patient
leave with a verifiable [SMART Health Card](https://build.fhir.org/ig/HL7/smart-health-cards-and-links),
or download the plan as a FHIR Bundle for another health app or EHR.

See [ARCHITECTURE.md](ARCHITECTURE.md) for what's built and what's not.

## Specifications

* [HL7 FHIR R4](https://hl7.org/fhir/R4)
* [SMART Health Cards and Links](https://build.fhir.org/ig/HL7/smart-health-cards-and-links)
* [Person-Centered Outcomes (PCO)](https://build.fhir.org/ig/HL7/pco-ig) — FHIR profiles used for coaching goals and observations

## Prerequisites

- Node.js 20+
- [pnpm](https://pnpm.io/) — this repo uses pnpm exclusively; do not use npm or yarn

## Setup

```bash
pnpm install
cp .env.example .env.local
# fill in .env.local — see Configuration below
pnpm dev
```

Open `http://localhost:5173/dev` for the standalone developer view, which runs the full pipeline
(sample FHIR bundle or uploaded notes → PHP → SMART Health Card) without a live EHR connection or
any SMART launch parameters. The example notes are de-identified and have no birth date; tick
**Add a test birth date** on `/dev` to give such a patient one (today, 45 years ago) so the
age-based quality measures can be scored. It never applies to an EHR launch.

To generate a SMART Health Card from `/dev` with no service at all, choose **Signed by: This
browser (self-signed)** in **Share Health Plan** (see [Signing cards in the browser](#signing-cards-in-the-browser)).
To use the **Hosted service** signer instead: without an EHR launch there is no token for
`shc-services`, so run `shc-services` locally with `pnpm dev:noauth` (token checks off, refused outside
`NODE_ENV=development`) and point `VITE_SHC_CREATE_URL` at it (`http://localhost:3000`). Only the
dev server sends tokenless requests; production builds require an EHR session. The FHIR Bundle
option of **Share Health Plan** needs no service at all.

A loaded FHIR bundle may hold coaching notes (`DocumentReference` + `Binary`), Personal Health Plan
resources (`Patient`, `Goal`, `Observation`, and `ServiceRequest`s with `pertainsToGoal`), or
both. Plan resources are read with coach-notes' `bundleToPhpData`; notes are parsed and merged
into the same plan (one Patient, goals matched by text, most recent score wins). `Condition`s and
`MedicationRequest`s (with their `Medication`s) are kept so they can be shared with the plan; other
resources, such as EHR lab orders, are ignored. If the notes name a different patient than the FHIR data
(family name, first given name or birth date), the plan keeps the FHIR patient and the dashboard
shows a warning banner. coach-notes' `clinical-notes/fhir/MyLotusData_JohnDoe.json`
is a synthetic plan-resource bundle to try.

**Share Health Plan** lets the coach choose which sections to include. Plan sections: MAP,
Well-Being Signs, What Matters, PCO goals, action steps, readiness and outcome (GAS / PROM)
assessments, and goal barriers. Readiness, outcome and barrier observations are shared only along
with the PCO goals. A Goal is a PCO goal if it claims a PCO goal profile, has a `person-centered`,
`what-matters` or `wellbeing` category from the PCO concepts CodeSystem, was built by
coach-notes, or has a category whose text or display is "lifestyle", "diet" or "exercise" (case
ignored; e.g. Epic patient goals). These goals are also counted by the quality measures. Under **Clinical Data**: patient goals (goals that are not PCO goals), conditions and
medications. In an EHR launch these come from the patient's Goals (any status), active problem
list and active `MedicationRequest`s, when those scopes are granted. Only sections with data are
offered, anything marked `entered-in-error` is never shared, and references to anything left out
of the share keep only their display.

In an EHR launch, the plan resources the EHR already records (PCO Goals, CarePlans for those
goals and the ServiceRequests they list as action steps, assessments, and outcome scores for the
goals' measures) load as soon as the dashboard opens, with or without coaching notes. Parsing
notes reads them again and merges them with the notes, the EHR's copy winning.
Reading these needs the `patient/CarePlan.read` and `patient/ServiceRequest.read` scopes, which
the EHR app registration must allow (e.g. Epic's CarePlan.Search (R4) and ServiceRequest.Read
(R4) APIs). See [ARCHITECTURE.md](ARCHITECTURE.md) for the selection rules.

## Scripts

```bash
pnpm dev                # Vite dev server
pnpm build               # tsc -b && vite build → dist/
pnpm start               # serve the built dist/ (via npx serve)
pnpm preview              # Vite preview of the production build
pnpm test                 # Vitest, single run (unit tests only)
pnpm test:watch           # Vitest, watch mode
pnpm test:integration     # Vitest, *.integration.test.ts only
pnpm typecheck             # tsc --noEmit
pnpm lint                  # Biome check src/ test/
pnpm lint:fix               # Biome check --write
pnpm format                  # Biome format --write
```

## Configuration

Copy [`.env.example`](.env.example) to `.env.local` and fill in the values for your environment.

| Variable | Purpose |
|---|---|
| `VITE_SMART_CLIENT_ID` | SMART on FHIR client ID registered with the EHR (or vendor sandbox). |
| `VITE_SMART_PRIVATE_KEY_JWK` | Set to use the SMART Backend Services (client credentials) flow — token exchange happens in-page, no EHR redirect. Leave empty to use the standard Authorization Code flow instead (`smartLaunch()` redirects to the EHR; `CallbackPage` completes it). |
| `VITE_FHIR_ISS` | Default FHIR server base URL, used by `/dev` and `/patient` when no `iss` launch parameter is present. |
| `VITE_SHC_CREATE_URL` | Base URL of a running [`shc-services`](https://github.com/mtnlotus/shc-services) instance. In dev, the Vite proxy also forwards `/api/shc` → `http://localhost:3000/shc`, so `VITE_SHC_CREATE_URL=/api` uses a local instance with no CORS setup. Optional: when unset, cards can only be signed in the browser. |
| `VITE_SHC_SERVICE_NAME` | Name of the hosted service's issuer, shown under **Hosted service** in **Share Health Plan** ("Signed by the *name* issuer"). Optional. |
| `VITE_AZURE_CLIENT_ID` / `VITE_AZURE_TENANT_ID` / `VITE_AZURE_CLIENT_SECRET` | Azure Entra ID app registration used to obtain the bearer token `shc-services` expects. |
| `VITE_SHC_SCOPE` | OAuth scope requested for the `shc-services` token, e.g. `api://<client-id>/.default`. |
| `VITE_PDF_FUNCTION_URL` | URL of the PDF-generation function used to render the Personal Health Plan PDF (a separate deployed service — not part of this repo). |

**Local monorepo development:** if you have `coach-notes` checked out as a sibling directory
(`../coach-notes`, as in the [`wholehealth-workspace`](https://github.com/mtnlotus/wholehealth-workspace)
layout), Vite automatically aliases the `coach-notes` import to that local source instead of the
published `github:mtnlotus/coach-notes` dependency — see `vite.config.ts` / `vitest.config.ts`.
No setup needed; it's detected by file existence.

## Quality measures

The Summary tab scores the plan against NCQA's three Person-Centered Outcome measures, over a
measurement period ending today: 6 months, 1 year, 2 years or 3 years, chosen on the card (NCQA
uses 1 year; the default, 3 years, fits the test data):

1. **Goal Identification:** a person-centered goal started in the period, with a GAS or PROM
   measure, a baseline score and an action plan.
2. **Goal Follow-up:** a GAS or PROM score 2 weeks to 6 months after that goal started.
3. **Goal Achievement:** the latest follow-up score is GAS 0 (Expected) or better, or meets the
   goal's PROM target.

Each measure shows Met, Not met, Not yet due, Missing data, Excluded or N/A, with what's missing
and a per-goal checklist. The logic is in `src/lib/pcoMeasures.ts` and follows the PCO IG's CQL;
see [ARCHITECTURE.md](ARCHITECTURE.md#quality-measures-follow-the-pco-igs-cql) for where it differs.

## Signing cards in the browser

**Share Health Plan** signs a SMART Health Card with a key held only in the current browser (the
default) or, when `VITE_SHC_CREATE_URL` is set, with a **Hosted service** (`shc-services`), named
in the dialog by `VITE_SHC_SERVICE_NAME`.
The browser option needs no service, token or EHR session.

- **The key.** On first use the dashboard generates an ES256 (P-256) key pair with WebCrypto and
  stores it in IndexedDB. The private key is non-extractable: the browser can sign with it, but no
  script can read it out. Clearing the site's data deletes it. **New key** replaces it.
- **The issuer URL.** A card's `iss` is the issuer URL you enter (https; http only for
  localhost). It's remembered in this browser. Until you enter one it is the spec's example
  issuer, `https://spec.smarthealth.cards/examples/issuer`, which is fine for trying cards out;
  that issuer serves only the spec's keys, so cards signed under it read as unverified.
- **Verification.** SMART Health Card readers fetch `<issuer URL>/.well-known/jwks.json` to check
  the signature. Download this browser's `jwks.json` from the dialog and host it there with
  `Access-Control-Allow-Origin: *`. Until it's hosted, a card scans and shows its contents but
  reads as unverified. Readers that rely on a trust directory (such as the VCI directory) will
  also show a self-signed issuer as untrusted.
- **Several browsers, one issuer.** Each browser has its own key. To sign from more than one under
  the same issuer, host one `jwks.json` whose `keys` array holds each browser's key. Keep an old
  key there after **New key**, or cards signed with it stop verifying.

**Loading a card back in.** The `/dev` bundle picker and the Clinical Notes tab's **Upload Notes**
button also accept `.smart-health-card` files. A card holds a plan, not notes, so its resources
are loaded as plan resources and merged with any notes and EHR data. Each card's signature is
checked against this browser's key (for cards it signed) or the issuer's published `jwks.json`.
A card that can't be verified still loads, with a plan warning that says why. Signing a card
strips `meta` (including profiles) to fit a QR code, as the SMART Health Card spec requires.

## Launch modes

The app has no single "home page" — where it lands depends on how it was opened:

| Route | Used for |
|---|---|
| `/launch` | Practitioner SMART launch from an EHR (Authorization Code or Backend Services flow, chosen per-server — see `src/config/fhirServers.ts`) |
| `/patient` | Standalone patient-initiated launch — prompts for a FHIR server URL, then runs the Authorization Code flow |
| `/callback` | OAuth redirect target; completes the token exchange and routes to `/app` |
| `/app` | The main tab-based dashboard (`?tab=` — `summary`, `php`, `wbs`, `assessments`, `records`, `inventory`, `notes`) |
| `/dev` | Standalone developer/demo view — sample bundle or manual file upload, no EHR required |

## Testing

```bash
pnpm test              # unit tests (jsdom)
pnpm test:integration  # integration tests, e.g. the full note-parsing pipeline
```

Sample FHIR data for manual testing lives in `test/sample-data/`.

## Deployment

Deployed as an Azure Static Web App via GitHub Actions
([`.github/workflows/main_wholehealth-dashboard.yml`](.github/workflows/main_wholehealth-dashboard.yml))
on push to `main` — runs tests, builds with the `VITE_*` secrets injected at build time (Vite
inlines env vars into the static bundle), and deploys `dist/`.

## Project layout

```
src/
├── App.tsx                    # Route table (launch modes → pages)
├── auth/                       # SMART on FHIR launch flows (code, backend services, callback)
├── config/fhirServers.ts        # Per-EHR client config, vendor quirks (Epic/Cerner), scopes
├── pages/                        # Route-level pages (Launch, PatientLaunch, Callback, Dev)
├── features/
│   ├── dashboard/                  # Tab shell + the six dashboard tabs
│   ├── notes/                       # Clinical note upload / sample bundle loading
│   ├── php/                          # Personal Health Plan summary rendering
│   └── sharing/                       # Share Health Plan: SMART Health Card or FHIR Bundle
├── hooks/                          # React Query hooks over the FHIR client (Patient, Goal, …)
├── services/                        # HTTP clients for shc-services and the PDF function
├── store/appStore.ts                # Zustand store — launch mode, SMART client, loaded PHP data
└── components/                     # Shared presentational components
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how these pieces fit together, and
[AGENTS.md](AGENTS.md) for guidance if you're an AI agent working in this repo.

## Related

- [`coach-notes`](https://github.com/mtnlotus/coach-notes) — note parsing and PHP generation
- [`shc-services`](https://github.com/mtnlotus/shc-services) — SMART Health Card signing
- [SMART App Launch IG](https://build.fhir.org/ig/HL7/smart-app-launch/)
- [Person-Centered Outcomes (PCO) IG](https://build.fhir.org/ig/HL7/pco-ig)

## License

[MIT](LICENSE)
