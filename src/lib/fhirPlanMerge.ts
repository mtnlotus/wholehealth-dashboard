import type { fhirR4 } from "@smile-cdr/fhirts";
import {
  type FhirBundle,
  type Goal,
  type Patient,
  type PhpData,
  bundleToPhpData,
} from "coach-notes";
import type { ParsedNoteResult } from "./noteProcessingPipeline";
import { isGasObservation, observationKind } from "./sharePlan";

const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";

type Resource = fhirR4.Resource & Record<string, unknown>;

/**
 * Whether a resource belongs in a Personal Health Plan: the Patient, Goals, Observations
 * (MAP, Well-Being Signs, readiness, GAS, ...), CarePlans and ServiceRequests tied to a goal
 * (action plans and steps; see planEntryFilter for requests a CarePlan lists),
 * and the Conditions and medications the plan can be shared with. Other resources in an EHR
 * export, such as lab orders, are not part of the plan.
 */
export function isPlanResource(r: fhirR4.Resource | undefined): boolean {
  switch (r?.resourceType) {
    case "Patient":
    case "Goal":
    case "Observation":
    case "Condition":
    case "MedicationRequest":
    case "Medication":
    case "CarePlan":
      return true;
    case "ServiceRequest":
      return ((r as fhirR4.ServiceRequest).extension ?? []).some((e) => e.url === PERTAINS_TO_GOAL);
    default:
      return false;
  }
}

/**
 * A test for which of a bundle's entries belong in a plan: plan resources (isPlanResource), and
 * ServiceRequests that a CarePlan in the bundle lists as an activity, which need not say which
 * goal they pertain to since the CarePlan does.
 */
export function planEntryFilter(bundle: fhirR4.Bundle | null | undefined) {
  const activities = new Set<string>();
  for (const e of bundle?.entry ?? []) {
    if (e.resource?.resourceType !== "CarePlan") continue;
    for (const a of (e.resource as fhirR4.CarePlan).activity ?? []) {
      const ref = a.reference?.reference;
      if (!ref) continue;
      activities.add(ref);
      const parts = ref.split("/");
      if (parts.length > 2) activities.add(parts.slice(-2).join("/"));
    }
  }
  return (e: fhirR4.BundleEntry) =>
    isPlanResource(e.resource) ||
    (e.resource?.resourceType === "ServiceRequest" && entryKeys(e).some((k) => activities.has(k)));
}

/** Whether a bundle carries plan content beyond a bare Patient. */
export function hasPlanResources(bundle: fhirR4.Bundle | null | undefined): boolean {
  return (bundle?.entry ?? []).some(
    (e) => e.resource?.resourceType === "Goal" || e.resource?.resourceType === "Observation",
  );
}

/** A bundle of only the plan resources in `bundle`, or null if it has no plan content. */
export function extractPlanBundle(bundle: fhirR4.Bundle): fhirR4.Bundle | null {
  if (!hasPlanResources(bundle)) return null;
  return {
    resourceType: "Bundle",
    type: "collection",
    entry: (bundle.entry ?? []).filter(planEntryFilter(bundle)),
  } as fhirR4.Bundle;
}

const normText = (s: string | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Keys an entry can be referenced by: its fullUrl and "Type/id". */
function entryKeys(e: fhirR4.BundleEntry): string[] {
  const keys: string[] = [];
  if (e.fullUrl) keys.push(e.fullUrl);
  if (e.resource?.id) keys.push(`${e.resource.resourceType}/${e.resource.id}`);
  return keys;
}

/** Resolve a reference as written, or by its trailing "Type/id" when it is an absolute URL. */
function resolve(map: Map<string, number>, ref: string): number | undefined {
  const direct = map.get(ref);
  if (direct !== undefined) return direct;
  const parts = ref.split("/");
  return parts.length > 2 ? map.get(parts.slice(-2).join("/")) : undefined;
}

/** Rewrite every `reference` in a resource that points into the merged bundle to `resource:N`. */
function rewriteReferences(node: unknown, map: Map<string, number>): void {
  if (Array.isArray(node)) {
    for (const item of node) rewriteReferences(item, map);
  } else if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(obj)) {
      if (key === "reference" && typeof value === "string") {
        const idx = resolve(map, value);
        if (idx !== undefined) obj[key] = `resource:${idx}`;
      } else {
        rewriteReferences(value, map);
      }
    }
  }
}

// ─── Outcome measures ─────────────────────────────────────────────────────────

/** How long before a goal's start a score of its measure still counts, as its baseline. */
export const BASELINE_WINDOW_DAYS = 90;

const LOINC_SYSTEM = "http://loinc.org";

/** The LOINC codes of a goal's target measures (its PROMs). */
export function goalMeasureCodes(goal: fhirR4.Goal): string[] {
  return (goal.target ?? []).flatMap((t) =>
    (t.measure?.coding ?? []).flatMap((c) => (c.system === LOINC_SYSTEM && c.code ? [c.code] : [])),
  );
}

/** When an Observation was made: its effective date/time or period start, else when issued. */
export function observationDate(obs: fhirR4.Observation): string | undefined {
  return (
    (obs.effectiveDateTime as string | undefined) ??
    (obs.effectivePeriod?.start as string | undefined) ??
    (obs.issued as string | undefined)
  );
}

/**
 * Whether an Observation measures one of a goal's targets, within the goal's time span: from
 * BASELINE_WINDOW_DAYS before it started (so a baseline score counts), with no end, since scores
 * after a due date still show how the goal went. A goal with no start date has no lower bound.
 */
export function observationInGoalWindow(obs: fhirR4.Observation, goal: fhirR4.Goal): boolean {
  const measured = (goal.target ?? []).some((t) =>
    (t.measure?.coding ?? []).some((m) =>
      (obs.code?.coding ?? []).some(
        (c) => !!c.code && c.code === m.code && (c.system ?? "") === (m.system ?? ""),
      ),
    ),
  );
  if (!measured) return false;
  const start = goal.startDate as string | undefined;
  const date = observationDate(obs);
  if (!start || !date) return true;
  const from = new Date(`${start.slice(0, 10)}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - BASELINE_WINDOW_DAYS);
  return date.slice(0, 10) >= from.toISOString().slice(0, 10);
}

/** An Observation's value, as text for comparing two copies of a measurement. */
function valueKey(obs: fhirR4.Observation): string {
  if (obs.valueQuantity) return `${obs.valueQuantity.value}`;
  if (obs.valueInteger !== undefined) return `${obs.valueInteger}`;
  if (obs.valueString !== undefined) return obs.valueString;
  if (obs.valueBoolean !== undefined) return `${obs.valueBoolean}`;
  if (obs.valueCodeableConcept) {
    const cc = obs.valueCodeableConcept;
    return (cc.coding ?? []).map((c) => `${c.system}|${c.code}`).join(",") || (cc.text ?? "");
  }
  return "";
}

/**
 * Whether an Observation is about one particular goal (a readiness rating, goal barrier or GAS
 * score), so that the same code, day and value on another goal is a different measurement. A PROM
 * score measures the person, whichever goal it is recorded against.
 */
function isGoalSpecific(obs: fhirR4.Observation): boolean {
  const kind = observationKind(obs);
  return kind === "readiness" || kind === "barrier" || isGasObservation(obs);
}

function codeKey(r: fhirR4.Observation): string {
  return (r.code?.coding ?? [])
    .map((c) => `${c.system}|${c.code}`)
    .sort()
    .join(",");
}

/**
 * Merge plan bundles into one bundle, earlier bundles winning on duplicates:
 * - one Patient is kept (the first), and references to the others point at it;
 * - Goals with the same description text are merged into the first one;
 * - a CarePlan for the same goals, status, intent and title as one already kept is dropped;
 * - a ServiceRequest with the same code, status, intent and authored date as one already kept is
 *   dropped, and references to it point at the one kept;
 * - an Observation with the same code, day and value as one already kept is dropped, e.g. a score
 *   restated in a coaching note that the EHR also recorded. For an Observation about one goal
 *   (readiness, barrier, GAS) the goal must match too;
 * - an outcome score with no focus that measures a target of exactly one goal, within that goal's
 *   time span, is linked to it (Observation.focus), as PCO PROM scores in an EHR rarely say which
 *   goal they measure.
 * Entries are renumbered `resource:0..N-1` and references rewritten to match, since bundles
 * from different sources (e.g. two coach-notes builds) reuse the same `resource:N` fullUrls.
 */
export function mergePlanBundles(bundles: (fhirR4.Bundle | null | undefined)[]): fhirR4.Bundle {
  const kept: Resource[] = [];
  const keptSource: number[] = [];
  const refMaps = bundles.map(() => new Map<string, number>());
  const keep = (r: fhirR4.Resource, src: number) => {
    keptSource.push(src);
    return kept.push(structuredClone(r) as Resource) - 1;
  };

  // Pass 1 — Patients and Goals, which other resources point at.
  let patientIdx: number | undefined;
  const goalIdxByText = new Map<string, number>();
  const rest: { src: number; entry: fhirR4.BundleEntry }[] = [];
  bundles.forEach((bundle, src) => {
    const inPlan = planEntryFilter(bundle);
    for (const entry of bundle?.entry ?? []) {
      const r = entry.resource;
      if (!r || !inPlan(entry)) continue;
      let idx: number;
      if (r.resourceType === "Patient") {
        idx = patientIdx ??= keep(r, src);
      } else if (r.resourceType === "Goal") {
        const text = normText((r as fhirR4.Goal).description?.text);
        const existing = text ? goalIdxByText.get(text) : undefined;
        idx = existing ?? keep(r, src);
        if (text && existing === undefined) goalIdxByText.set(text, idx);
      } else {
        rest.push({ src, entry });
        continue;
      }
      for (const k of entryKeys(entry)) refMaps[src].set(k, idx);
    }
  });

  // Pass 2 — everything else, dropping Observations already recorded by an earlier bundle.
  // A panel member's key includes its panel's, so e.g. the "now" ratings of two What Matters
  // areas stay distinct, while the members of a duplicate panel are dropped with it.
  const panelOf = bundles.map((bundle) => {
    const panels = new Map<string, fhirR4.BundleEntry>();
    for (const e of bundle?.entry ?? []) {
      if (e.resource?.resourceType !== "Observation") continue;
      for (const m of (e.resource as fhirR4.Observation).hasMember ?? []) {
        if (m.reference) panels.set(m.reference, e);
      }
    }
    return panels;
  });
  const observationKey = (
    entry: fhirR4.BundleEntry,
    src: number,
    depth = 0,
  ): string | undefined => {
    const obs = entry.resource as fhirR4.Observation;
    const date = observationDate(obs)?.slice(0, 10);
    if (!date || !codeKey(obs)) return undefined;
    const focus = isGoalSpecific(obs)
      ? (obs.focus ?? [])
          .map((f) => (f.reference ? (resolve(refMaps[src], f.reference) ?? f.reference) : ""))
          .join(",")
      : "";
    const key = `${codeKey(obs)}@${date}=${valueKey(obs)}>${focus}`;
    const panel = entryKeys(entry)
      .map((k) => panelOf[src].get(k))
      .find((p) => p !== undefined);
    if (!panel || depth > 3) return key;
    return `${key}<${observationKey(panel, src, depth + 1) ?? ""}`;
  };
  const carePlanKey = (cp: fhirR4.CarePlan, src: number) => {
    const goals = (cp.goal ?? [])
      .map((g) => (g.reference ? (resolve(refMaps[src], g.reference) ?? g.reference) : ""))
      .sort()
      .join(",");
    return `${cp.status}|${cp.intent}|${normText(cp.title)}|${goals}`;
  };
  const serviceRequestKey = (sr: fhirR4.ServiceRequest) => {
    const code = (sr.code?.coding ?? []).map((c) => `${c.system}|${c.code}`).sort().join(",");
    return `${code || normText(sr.code?.text)}|${sr.status}|${sr.intent}|${sr.authoredOn ?? ""}`;
  };
  const seenObservations = new Set<string>();
  const seenCarePlans = new Set<string>();
  const seenServiceRequests = new Map<string, number>();
  for (const { src, entry } of rest) {
    const r = entry.resource as fhirR4.Resource;
    if (r.resourceType === "Observation") {
      const key = observationKey(entry, src);
      if (key && seenObservations.has(key)) continue;
      if (key) seenObservations.add(key);
    } else if (r.resourceType === "CarePlan") {
      const key = carePlanKey(r as fhirR4.CarePlan, src);
      if (seenCarePlans.has(key)) continue;
      seenCarePlans.add(key);
    } else if (r.resourceType === "ServiceRequest") {
      // A request already kept takes this one's references, e.g. from its CarePlan
      const key = serviceRequestKey(r as fhirR4.ServiceRequest);
      const existing = seenServiceRequests.get(key);
      if (existing !== undefined) {
        for (const k of entryKeys(entry)) refMaps[src].set(k, existing);
        continue;
      }
      const idx = keep(r, src);
      seenServiceRequests.set(key, idx);
      for (const k of entryKeys(entry)) refMaps[src].set(k, idx);
      continue;
    }
    const idx = keep(r, src);
    for (const k of entryKeys(entry)) refMaps[src].set(k, idx);
  }

  kept.forEach((r, i) => rewriteReferences(r, refMaps[keptSource[i]]));
  linkOutcomesToGoals(kept);

  return {
    resourceType: "Bundle",
    type: "collection",
    entry: kept.map((resource, i) => ({ fullUrl: `resource:${i}`, resource })),
  } as fhirR4.Bundle;
}

/**
 * Give each outcome score with no focus the goal whose target it measures (see
 * observationInGoalWindow), when exactly one goal matches. References use the merged bundle's
 * `resource:N` fullUrls.
 */
function linkOutcomesToGoals(resources: Resource[]): void {
  const goals = resources.flatMap((r, i) =>
    r.resourceType === "Goal" ? [{ goal: r as unknown as fhirR4.Goal, i }] : [],
  );
  if (goals.length === 0) return;
  for (const r of resources) {
    if (r.resourceType !== "Observation") continue;
    const obs = r as unknown as fhirR4.Observation;
    if ((obs.focus ?? []).length > 0 || isGoalSpecific(obs)) continue;
    const matches = goals.filter(({ goal }) => observationInGoalWindow(obs, goal));
    if (matches.length === 1) obs.focus = [{ reference: `resource:${matches[0].i}` }];
  }
}

/** `b`'s defined fields laid over `a`. */
function overlay<T extends object>(a: T, b: T): T {
  const out = { ...a };
  for (const [k, v] of Object.entries(b))
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];

/** A plan combined from notes and loaded FHIR resources, with anything the user should check. */
export interface CombinedPlan extends ParsedNoteResult {
  warnings?: string[];
}

function describePatient(p: Patient): string {
  const name = [...p.given, p.family].filter(Boolean).join(" ") || "an unnamed patient";
  return p.birth_date ? `${name} (born ${p.birth_date})` : name;
}

/**
 * Whether two patients look like different people: family name, first given name or birth date
 * differ. A field missing on either side (notes are often de-identified) is not a mismatch.
 */
export function patientsDiffer(a: Patient | undefined, b: Patient | undefined): boolean {
  if (!a || !b) return false;
  const differs = (x: string | undefined, y: string | undefined) =>
    !!normText(x) && !!normText(y) && normText(x) !== normText(y);
  return (
    differs(a.family, b.family) ||
    differs(a.given[0], b.given[0]) ||
    differs(a.birth_date, b.birth_date)
  );
}

/**
 * Combine a plan parsed from coaching notes with plan resources loaded from a FHIR bundle.
 *
 * The two FHIR bundles are merged (loaded resources first) and read back with coach-notes'
 * `bundleToPhpData`, so scores and dates from both sources resolve the same way, most recent
 * first. Fields the merged bundle does not carry (values, strengths, vision, discharge plan,
 * ruler notes, and a goal's end date when it has no Goal.target.dueDate) are filled in from the
 * notes.
 *
 * The plan keeps the loaded Patient. If the notes name a different patient, the plan still
 * combines both and `warnings` says so, since the result may mix two people's records.
 *
 * With no loaded plan resources the notes result is returned unchanged.
 */
export function combinePlan(
  notes: ParsedNoteResult | null,
  loaded: fhirR4.Bundle | null,
): CombinedPlan | null {
  if (!loaded || !hasPlanResources(loaded)) return notes;

  const fhirBundle = mergePlanBundles([loaded, notes?.fhirBundle]);
  const fromFhir = bundleToPhpData(fhirBundle as unknown as FhirBundle);
  if (!notes) return { phpData: fromFhir, fhirBundle };

  const notesPhp = notes.phpData;
  const goals: Goal[] = fromFhir.goals.map((g) => {
    const fromNotes = notesPhp.goals.find((n) => normText(n.text) === normText(g.text));
    return fromNotes ? overlay(fromNotes, g) : g;
  });
  const phpData: PhpData = {
    ...overlay(notesPhp, fromFhir),
    goals,
    values: union(notesPhp.values, fromFhir.values),
    strengths: union(notesPhp.strengths, fromFhir.strengths),
    is_final_session: notesPhp.is_final_session || fromFhir.is_final_session,
  };

  const warnings: string[] = [];
  if (notesPhp.patient && fromFhir.patient && patientsDiffer(notesPhp.patient, fromFhir.patient)) {
    warnings.push(
      `Patient mismatch: the coaching notes are for ${describePatient(notesPhp.patient)}, but the ` +
        `loaded FHIR data is for ${describePatient(fromFhir.patient)}. This plan combines both ` +
        "under the FHIR patient; confirm they are the same person before sharing it.",
    );
  }
  return { phpData, fhirBundle, warnings };
}
