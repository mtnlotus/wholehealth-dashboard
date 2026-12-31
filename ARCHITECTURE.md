# Architecture

## Role in the platform

`wholehealth-dashboard` is the clinician/coach-facing surface of Whole Health Cards. It doesn't
sign health cards with the hosted issuer's key itself — it orchestrates the two services that do
(cards can also be [self-signed in the browser](#signing-in-the-browser-a-second-per-user-signer)):

```
EHR (Epic / Oracle Health/ VA) ──SMART launch──▶ wholehealth-dashboard
                                                    │
                              DocumentReference (coach's note) fetched via FHIR
                                                    │
                                                    ▼
                                    coach-notes (in-process library call)
                                       NoteParser → mergeNotes → buildBundleFromNotes
                                                    │
                                        PhpData ─────┴───── FHIR Bundle (PCO IG)
                                          │                        │
                                          ▼                        ▼
                                 rendered PHP summary      POST to shc-services
                                    (in-app tabs)          (with the EHR session's
                                                             ID token as bearer auth)
                                                                    │
                                                                    ▼
                                                        signed SMART Health Card
                                                        (QR code + file download)
```

## Launch modes are the top-level branch

The app has five entry routes (`src/App.tsx`) instead of one home page, because "how was this
opened" determines everything else about what data is available:

- **`/launch`** — a practitioner SMART launch from inside the EHR. `src/config/fhirServers.ts`
  decides per-server whether to use the standard Authorization Code flow (`smartLaunch()`,
  redirects to the EHR) or SMART Backend Services / client credentials
  (`smartBackendLaunch()`, token exchange happens in-page — used for automated/no-redirect
  contexts).
- **`/patient`** — a standalone patient launch. Always Authorization Code; the user supplies the
  FHIR server URL themselves rather than receiving it as a launch parameter.
- **`/callback`** — the OAuth redirect target for both flows above; completes the token exchange
  and stores the resulting `smartClient` in `appStore`, then routes to `/app`.
- **`/app`** — the real dashboard, tab-driven via `?tab=`. Requires a `smartClient`.
  Every feature must handle "no notes yet," "notes fetched but not parsed," and "parsed" states.
- **`/dev`** — a standalone mode with no EHR at all. `appStore.launchMode` is set to
  `"standalone"`, and data comes from either a loaded FHIR bundle (`SampleBundleLoader`) or
  manually uploaded files (`FileUploadFallback`). A bundle's plan resources are kept in
  `appStore.loadedPlanBundle` and read into the plan directly; notes parsed afterwards are merged
  with them (`src/lib/fhirPlanMerge.ts`). This exists so the
  note-parsing → PHP → SHC pipeline can be exercised and demoed without any EHR sandbox access,
  and it's what CI/local verification should use by default.

`appStore` (Zustand) is what lets the rest of the app stay indifferent to which of these modes is
active — everything downstream reads `launchMode`, `smartClient`, `phpData`, and `fhirBundle` from
one place rather than threading launch-mode logic through every feature.

## EHR vendor differences are isolated, not scattered

Different EHRs disagree on details of the same FHIR APIs — e.g. Oracle/Cerner requires a
`charset` parameter on a `DocumentReference` attachment's `contentType`; Epic rejects it if
present. Rather than branch on vendor throughout the codebase, `ehrVendorForIss()`
(`src/config/fhirServers.ts`) classifies the launch `iss` once, and vendor-specific behavior is
kept behind that single function. Adding a new EHR is a config entry in `FHIR_SERVERS`, not a
sweep through feature code.

## Note processing happens client-side, in-process

`noteProcessingPipeline.ts` calls `coach-notes` directly as a library (not over HTTP) —
`NoteParser` → `mergeNotes` / `sortNotes` → `buildBundleFromNotes`. Both a merged `PhpData` (for
the in-app PHP summary) and a per-session FHIR Bundle (for FHIR-native consumers and for
`shc-services`) are produced from the same parse pass, mirroring the CLI pipeline in
`coach-notes` itself — see that repo's [ARCHITECTURE.md](https://github.com/mtnlotus/coach-notes/blob/main/ARCHITECTURE.md)
for why two artifacts come out of one parse.

## A plan merges the notes with what the EHR already records

In production the coaching notes come from the EHR (`DocumentReference`), but parts of the plan
may already be there as structured data: PCO Goals written by another app, and assessments such
as a GAD-7 or PHQ-9 recorded as Observations. So in an EHR launch the dashboard queries the
patient's Goals, CarePlans, survey Observations, and Observations of every outcome measure the
goals target (`fetchEhrPlan` in `src/lib/ehrPlan.ts`). This happens at launch, whatever tab opens
and whether or not the patient has coaching notes (`src/hooks/useEhrPlan.ts`), so the plan, its
sharing and the quality measures never depend on finding notes; parsing notes queries it again
and merges it with them. These become an EHR plan bundle that `combinePlan` merges with the notes
(`src/lib/fhirPlanMerge.ts`), the EHR's copy first. A /dev bundle loaded with `SampleBundleLoader`
goes through the same merge, so selection works the same in both modes, by what a resource is
rather than where it came from:

- **Goals:** only PCO goals join the plan (a PCO goal profile, a `person-centered`,
  `what-matters` or `wellbeing` category from the PCO concepts CodeSystem, built by
  coach-notes, or an EHR goal whose category text or display is "lifestyle", "diet" or
  "exercise", as Epic codes patient goals locally). Goals with the same description are merged. Other EHR goals can still be shared
  as "Patient Goals", under "Clinical Data".
- **Assessments about a goal** (readiness, barriers, GAS scores) join only with their goal.
- **CarePlans** join when their `goal` list includes one of the plan's PCO goals from the EHR (a
  care plan only for other goals stays out). They are then shared with the action steps and
  count as that goal's action plan in the quality measures. Epic requires a `category` on
  CarePlan searches, so it is searched once per category (`carePlanSearchUrls` in
  `src/config/fhirServers.ts`). The ServiceRequests a joining CarePlan lists as activities are
  read by id (EHRs restrict ServiceRequest searches) and become the plan's action steps. The
  Health Records tab lists all of the patient's care plans.
- **PROM scores** rarely say which goal they measure (`focus` is optional in the PCO IG), so one
  joins if it focuses on a goal or measures one of a goal's `target.measure` codes, from 90 days
  before the goal started (its baseline) onward. The merge then links it to that goal, when only
  one goal matches. A PHQ-9 screening from years before any goal stays out.
- **Action steps** are short-term goals and `ServiceRequest`s for the plan's goals: a request
  whose `pertainsToGoal` extension points at a goal, or one a `CarePlan` for a goal lists as an
  activity (`src/lib/actionSteps.ts`). The Summary and Personal Health Plan tabs list them
  together as "Action Steps (Short-Term Goals)"; a request shows its code, status, dates,
  frequency and the goals it supports.
- **Duplicates:** an Observation with the same code, day and value as one already kept is
  dropped, e.g. a score a note restates. Goal-specific assessments must also match on the goal,
  and panel members on their panel. A CarePlan for the same goals, or a ServiceRequest with the
  same code, status, intent and date, is kept once.
- The EHR Patient is minimized to name, gender and birth date. Anything `entered-in-error` is
  left out.

When a plan is shared, references to anything not in the shared bundle (a Practitioner, or a
section left out) keep only their display (`withoutDanglingReferences` in `src/lib/sharePlan.ts`).

## Running the parser in-browser

Running the parser in-browser (rather than shipping notes to a server to parse) keeps clinical
note text inside the authenticated EHR session boundary until the point the user explicitly
chooses to generate a shareable artifact.

## Authenticating to shc-services: reuse the EHR session, not a new credential

`useCreateSHC` sends `shc-services` the **SMART on FHIR ID token** already obtained during launch
— not the FHIR access token, and not a separate Azure credential. This is a deliberate mirror of
`shc-services`' own auth design (see that repo's ARCHITECTURE.md): ID tokens are OIDC-signed with
each EHR's standard published keys and carry a `iss` that supports JWKS discovery, whereas some
EHRs' access tokens (e.g. Epic's) use unpublished signing keys that `shc-services` couldn't
verify. Practically, this means a user never has to separately authenticate to get a health card
— the EHR launch is the only login.

## Signing in the browser: a second, per-user signer

`useCreateSHC` takes a signer. `"service"` posts to `shc-services`, which signs with the Mountain
Lotus issuer key. `"local"` signs in the page (`services/localShcSigner.ts`, using the same
`kill-the-clipboard` `SHCIssuer` as `shc-services`) with a key from `lib/localSigningKey.ts`.

The local key is generated per browser and stored in IndexedDB as a non-extractable `CryptoKey`.
That keeps the trust boundary intact: no key ships in the bundle, and a browser's key can sign
only what that browser's user chooses to sign. The tradeoff is trust, not secrecy. Verifiers
trust the card only as far as they trust the issuer URL the user entered and the `jwks.json`
hosted there, so a self-signed card proves it hasn't been altered, not that the hosted
service's issuer issued it. Reading a card (`lib/shcFile.ts`) is the reverse: decode each credential's bundle,
check its signature against this browser's key or the issuer's JWKS, and load the plan either
way, with a warning when it isn't verified. The browser signer is the default. The service is
offered as a second choice when `VITE_SHC_CREATE_URL` is set, and not at all without it.

## Quality measures follow the PCO IG's CQL

`lib/pcoMeasures.ts` evaluates NCQA's Person-Centered Outcome measures for the loaded patient,
following the PCO IG's CQL (`GoalAttainmentLogic`, `GoalIdentificationMeasure`,
`GoalFollowUpMeasure` in HL7/pco-ig `input/cql`). The measures report percentages across a
population. For one patient, each measure gets a status and the data elements behind it, so a
coach can see what to record next rather than just a failing score.

Where it departs from the CQL, and why:

- **Action plans.** The CQL counts only a `CarePlan` that lists the goal. coach-notes writes action
  steps as short-term `Goal`s that may carry no link to a long-term goal, so any short-term goal in
  the plan counts as the action plan for every goal, whatever its dates or status. A
  `ServiceRequest` whose `pertainsToGoal` extension points at the goal also counts. Short-term
  goals are action steps, not measured goals.
- **GAS baseline vs follow-up is decided by code.** Only a GAS score coded as the baseline
  (LOINC 112296-9) counts as a baseline, and every other GAS score (practitioner, patient or
  caregiver follow-up) counts as a follow-up, whatever its date. The CQL tells them apart by
  date alone. PROM scores have no baseline code, so for them the date still decides.
- **A GAS baseline score is optional.** A GAS goal with no baseline score is taken to start at -1
  (Less than expected) on its start date, so it never lacks a baseline; the goal checklist shows
  it as assumed. A goal measured only by PROM still needs a PROM score before follow-up opens.
  This matters for coach-notes, which codes every GAS rating as a follow-up.
- **Goal Achievement has no CQL.** Following the IG's GAS guidance ("Expected (0) or better by the
  follow-up visit"), a goal is achieved when its latest follow-up score is GAS 0 or better from
  either rater, or a PROM value that meets the goal's target and comparator. A PROM goal with no
  target value is reported as missing data.
- **Not checked:** complex care need (a TODO in the CQL too), hospice and long-term care can't be
  told from plan data and are assumed. Death in the period is checked from `Patient.deceased[x]`,
  which `minimalPatient` keeps for this reason.
- **Measurement period:** a chosen period ending today (6 months, 1 year, 2 years or 3 years,
  `MEASUREMENT_PERIODS`), rather than a reporting year, so the dashboard always shows current
  status. NCQA uses 12 months; the default is 3 years (`MEASUREMENT_PERIOD_MONTHS`) to keep the
  test data's dates in range.

## Data fetching: React Query over `fhirclient`

Each FHIR resource type has one hook (`usePatient`, `useGoals`, `useConditions`,
`useMedications`, `useDocumentReferences`, …) wrapping a `fhirclient` request in TanStack Query,
giving caching and loading/error states for free. Hooks read the active `smartClient` from
`appStore` rather than taking it as a prop, so any component can fetch data without threading the
client through the tree.

## Known gaps / in progress

- Production EHR onboarding (adding real Epic/Oracle production orgs to `FHIR_SERVERS` and to
  `shc-services`' `SMART_TRUSTED_ISSUERS`) is ongoing.
- The PDF generation function (`VITE_PDF_FUNCTION_URL`) is a separate deployed service outside
  this workspace's three repos — its source isn't here.
- UI is functional but not yet visually finished — see the `design/` assets in the
  `wholehealth-workspace` meta-repo for target styling.
