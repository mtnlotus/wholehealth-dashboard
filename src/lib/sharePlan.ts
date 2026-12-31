import type { fhirR4 } from "@smile-cdr/fhirts";
import { GAS_FOLLOWUP_CODES, promMeasureByCode } from "coach-notes";

// ─── Sections a coach can choose to share ─────────────────────────────────────

export interface SectionSelections {
  patient: boolean;
  map: boolean;
  wbs: boolean;
  whatMatters: boolean;
  goals: boolean;
  actionSteps: boolean;
  readiness: boolean;
  outcomes: boolean;
  barriers: boolean;
  otherAssessments: boolean;
  ehrGoals: boolean;
  conditions: boolean;
  medications: boolean;
}

/** Plan sections come from the coach's plan; EHR sections from the patient's health record. */
export type SectionGroup = "plan" | "ehr";

export interface SectionDef {
  key: keyof SectionSelections;
  label: string;
  description: string;
  group: SectionGroup;
  required?: boolean;
  /** Shared only when this other section is too, e.g. readiness needs the goals. */
  requires?: keyof SectionSelections;
}

export const SECTIONS: SectionDef[] = [
  {
    key: "patient",
    label: "Patient Information",
    description: "Name, date of birth, and identifiers",
    group: "plan",
    required: true,
  },
  {
    key: "map",
    label: "Sense of Purpose (aka MAP)",
    description: "What matters most — your personal why statement",
    group: "plan",
  },
  {
    key: "wbs",
    label: "Well-Being Signs",
    description: "Well-being assessment scores",
    group: "plan",
  },
  {
    key: "whatMatters",
    label: "What Matters Assessments",
    description: "Ratings and reasons for the areas of life that matter most",
    group: "plan",
  },
  {
    key: "goals",
    label: "PCO Goals",
    description: "Person-centered goals and desired outcomes",
    group: "plan",
  },
  {
    key: "actionSteps",
    label: "Action Steps",
    description: "Short-term commitments and next steps",
    group: "plan",
  },
  {
    key: "readiness",
    label: "Readiness Assessments",
    description: "Importance and confidence ratings for each goal (shared with PCO goals)",
    group: "plan",
    requires: "goals",
  },
  {
    key: "outcomes",
    label: "Outcome Assessments",
    description:
      "Goal attainment (GAS) and patient-reported outcome (PROM) scores (shared with PCO goals)",
    group: "plan",
    requires: "goals",
  },
  {
    key: "barriers",
    label: "Goal Barriers",
    description: "Obstacles to reaching each goal (shared with PCO goals)",
    group: "plan",
    requires: "goals",
  },
  {
    key: "otherAssessments",
    label: "Other Assessments",
    description: "Other survey answers and observations, such as check-in reflections",
    group: "plan",
  },
  {
    key: "ehrGoals",
    label: "Patient Goals",
    description: "Other goals in the patient's health record",
    group: "ehr",
  },
  {
    key: "conditions",
    label: "Health Conditions",
    description: "Problems and diagnoses",
    group: "ehr",
  },
  {
    key: "medications",
    label: "Medications",
    description: "Medication requests and prescriptions",
    group: "ehr",
  },
];

export const ALL_SELECTED: SectionSelections = {
  patient: true,
  map: true,
  wbs: true,
  whatMatters: true,
  goals: true,
  actionSteps: true,
  readiness: true,
  outcomes: true,
  barriers: true,
  otherAssessments: true,
  ehrGoals: true,
  conditions: true,
  medications: true,
};

/**
 * What the share dialog starts with: everything but Other Assessments, which can be many free-text
 * answers (e.g. a question set per check-in) and rarely fit in a QR code with the rest of the plan.
 */
export const DEFAULT_SELECTED: SectionSelections = { ...ALL_SELECTED, otherAssessments: false };

/** Whether a section will actually be shared: selected, and so is any section it requires. */
export function isShared(sel: SectionSelections, def: SectionDef): boolean {
  return sel[def.key] && (!def.requires || sel[def.requires]);
}

// ─── Observation kinds ────────────────────────────────────────────────────────

const PCO = "http://hl7.org/fhir/us/pco/StructureDefinition/";
const LOINC_SYSTEM = "http://loinc.org";
const SNOMED_SYSTEM = "http://snomed.info/sct";
const MAP_CODE = "247751003"; // Sense of purpose (Mission, Aspiration, Purpose)
const WBS_SYSTEM = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/well-being-signs";
// A Why Statement panel (written by a companion wellbeing app); its text lives in its members
const WHY_STATEMENT_SYSTEM = "http://mtnlotus.com/fhir/mlw/CodeSystem/reflection";
const WHY_STATEMENT_CODE = "visionForHealth";
const READINESS_SYSTEM =
  "http://hl7.org/fhir/us/pco/CodeSystem/readiness-assessment-concepts-temporary";
// PCO category for What Matters assessments (temporary code pending official assignment)
const PCO_CONCEPTS_SYSTEM = "http://hl7.org/fhir/us/pco/CodeSystem/pco-concepts-temporary";
const WHAT_MATTERS_CATEGORY = "what-matters";
const BARRIER_CODE = "811791000000103"; // Identifying barriers to goal achievement
// Categories in the PCO concepts CodeSystem that mark a person-centered goal
const PCO_GOAL_CATEGORIES = new Set(["person-centered", "what-matters", "wellbeing"]);
const PCO_GOAL_PROFILES = ["pco-goal-profile", "pco-gas-goal-profile", "pco-prom-goal-profile"];
// coach-notes tags each Goal it builds as long-term or short-term with this system
const GOAL_TYPE_SYSTEM = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/goal-type";
// GAS follow-up (practitioner, patient) and baseline scores
const GAS_CODES = new Set([
  GAS_FOLLOWUP_CODES.practitioner.code,
  GAS_FOLLOWUP_CODES.patient.code,
  "112296-9",
]);

export type ObservationKind =
  | "map"
  | "wbs"
  | "whatMatters"
  | "readiness"
  | "outcome"
  | "barrier"
  | "other";

const hasProfile = (r: fhirR4.Observation | fhirR4.Goal, name: string) =>
  r.meta?.profile?.some((p: string) => p === `${PCO}${name}`) ?? false;

const codings = (obs: fhirR4.Observation) => obs.code?.coding ?? [];

/** Whether an Observation is a Goal Attainment Scaling score (follow-up or baseline). */
export function isGasObservation(obs: fhirR4.Observation): boolean {
  return (
    hasProfile(obs, "pco-gas-score-observation") ||
    codings(obs).some((c) => c.system === LOINC_SYSTEM && GAS_CODES.has(c.code ?? ""))
  );
}

/**
 * Which share section an Observation belongs to. Checked in order, so the Sense of Purpose
 * (which PCO also categorizes as What Matters) stays with the MAP.
 */
export function observationKind(obs: fhirR4.Observation): ObservationKind {
  const cs = codings(obs);
  if (
    cs.some((c) => c.system === SNOMED_SYSTEM && c.code === MAP_CODE) ||
    cs.some((c) => c.system === WHY_STATEMENT_SYSTEM && c.code === WHY_STATEMENT_CODE)
  ) {
    return "map";
  }
  if (cs.some((c) => c.system === WBS_SYSTEM)) return "wbs";
  if (
    hasProfile(obs, "pco-readiness-assessment") ||
    cs.some((c) => c.system === READINESS_SYSTEM)
  ) {
    return "readiness";
  }
  if (
    hasProfile(obs, "pco-gas-score-observation") ||
    hasProfile(obs, "pco-prom-score-observation") ||
    cs.some(
      (c) =>
        c.system === LOINC_SYSTEM && (GAS_CODES.has(c.code ?? "") || !!promMeasureByCode(c.code)),
    )
  ) {
    return "outcome";
  }
  if (
    hasProfile(obs, "pco-goal-barrier") ||
    cs.some((c) => c.system === SNOMED_SYSTEM && c.code === BARRIER_CODE)
  ) {
    return "barrier";
  }
  if (
    hasProfile(obs, "pco-what-matters-assessment") ||
    obs.category?.some((cat) =>
      cat.coding?.some((c) => c.system === PCO_CONCEPTS_SYSTEM && c.code === WHAT_MATTERS_CATEGORY),
    )
  ) {
    return "whatMatters";
  }
  return "other";
}

// ─── Goals and EHR records ────────────────────────────────────────────────────

/**
 * EHR goal categories that belong in a Personal Health Plan, matched by name (case ignored) against
 * a category's text or a coding's display, since EHRs code them locally (e.g. Epic's patient goals).
 */
const LIFESTYLE_GOAL_CATEGORIES = new Set(["lifestyle", "diet", "exercise"]);

const isLifestyleCategory = (cat: fhirR4.CodeableConcept) =>
  [cat.text, ...(cat.coding ?? []).map((c) => c.display)].some(
    (name) => !!name && LIFESTYLE_GOAL_CATEGORIES.has(name.trim().toLowerCase()),
  );

/**
 * Whether a Goal is a Person-Centered Outcomes goal, i.e. part of the plan: it claims a PCO goal
 * profile, has a category from the PCO concepts CodeSystem (person-centered, what-matters or
 * wellbeing), was built by coach-notes (which tags it with its goal-type CodeSystem), or has a
 * lifestyle, diet or exercise category (by text or display). Such goals join the plan from the
 * EHR, are shared as PCO Goals, and are counted by the quality measures.
 */
export function isPcoGoal(goal: fhirR4.Goal): boolean {
  return (
    PCO_GOAL_PROFILES.some((name) => hasProfile(goal, name)) ||
    (goal.category ?? []).some(
      (cat) =>
        isLifestyleCategory(cat) ||
        (cat.coding ?? []).some(
          (c) =>
            (c.system === PCO_CONCEPTS_SYSTEM && PCO_GOAL_CATEGORIES.has(c.code ?? "")) ||
            c.system === GOAL_TYPE_SYSTEM,
        ),
    )
  );
}

/** Whether a Goal, Condition or MedicationRequest was recorded in error; these are never shared. */
export function isEnteredInError(r: fhirR4.Resource | undefined): boolean {
  switch (r?.resourceType) {
    case "Goal":
      return (r as fhirR4.Goal).lifecycleStatus === "entered-in-error";
    case "Condition":
      return ((r as fhirR4.Condition).verificationStatus?.coding ?? []).some(
        (c) => c.code === "entered-in-error",
      );
    case "MedicationRequest":
      return (r as fhirR4.MedicationRequest).status === "entered-in-error";
    default:
      return false;
  }
}

// ─── Bundle filter ────────────────────────────────────────────────────────────

const refKeys = (e: fhirR4.BundleEntry): string[] => {
  const keys: string[] = [];
  if (e.fullUrl) keys.push(e.fullUrl);
  if (e.resource?.id) keys.push(`${e.resource.resourceType}/${e.resource.id}`);
  return keys;
};

const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";
const INACTIVE_GOAL = new Set([
  "on-hold",
  "completed",
  "cancelled",
  "rejected",
  "entered-in-error",
]);
const INACTIVE_REQUEST = new Set(["on-hold", "revoked", "completed", "entered-in-error"]);

/**
 * The entries a shared plan leaves out because they are not active, matching the Personal Health
 * Plan tab's "Active only" view:
 * - Goals that are on hold, completed, cancelled or rejected;
 * - ServiceRequests and CarePlans that are on hold, revoked or completed, and a CarePlan, or a
 *   ServiceRequest by its pertainsToGoal extensions, whose goals are all left out;
 * - Observations about a goal left out, i.e. all of whose focus references are such goals
 *   (readiness, barriers, GAS and PROM scores for that goal).
 */
function inactiveEntries(entries: fhirR4.BundleEntry[]): Set<fhirR4.BundleEntry> {
  const out = new Set<fhirR4.BundleEntry>();
  const outKeys = new Set<string>();
  const leaveOut = (e: fhirR4.BundleEntry) => {
    out.add(e);
    for (const k of refKeys(e)) outKeys.add(k);
  };
  const isOut = (ref: fhirR4.Reference | undefined) => {
    const value = ref?.reference;
    if (!value) return false;
    const parts = value.split("/");
    return outKeys.has(value) || (parts.length > 2 && outKeys.has(parts.slice(-2).join("/")));
  };
  for (const e of entries) {
    const r = e.resource;
    if (r?.resourceType === "Goal" && INACTIVE_GOAL.has((r as fhirR4.Goal).lifecycleStatus ?? "")) {
      leaveOut(e);
    } else if (
      (r?.resourceType === "ServiceRequest" || r?.resourceType === "CarePlan") &&
      INACTIVE_REQUEST.has((r as fhirR4.ServiceRequest | fhirR4.CarePlan).status ?? "")
    ) {
      leaveOut(e);
    }
  }
  for (const e of entries) {
    const r = e.resource;
    if (out.has(e)) continue;
    if (r?.resourceType === "CarePlan") {
      const goals = (r as fhirR4.CarePlan).goal ?? [];
      if (goals.length > 0 && goals.every(isOut)) out.add(e);
    } else if (r?.resourceType === "ServiceRequest") {
      const goals = ((r as fhirR4.ServiceRequest).extension ?? [])
        .filter((x) => x.url === PERTAINS_TO_GOAL)
        .map((x) => x.valueReference);
      if (goals.length > 0 && goals.every(isOut)) out.add(e);
    } else if (r?.resourceType === "Observation") {
      const focus = (r as fhirR4.Observation).focus ?? [];
      if (focus.length > 0 && focus.every(isOut)) out.add(e);
    }
  }
  return out;
}

/** References to the members of MAP panels (the Why Statement's text), which follow the MAP. */
function mapMemberRefs(entries: fhirR4.BundleEntry[]): Set<string> {
  const refs = new Set<string>();
  for (const e of entries) {
    const r = e.resource;
    if (r?.resourceType === "Observation" && observationKind(r as fhirR4.Observation) === "map") {
      for (const m of (r as fhirR4.Observation).hasMember ?? []) {
        if (m.reference) refs.add(m.reference);
      }
    }
  }
  return refs;
}

/**
 * The sections an entry belongs to; it is shared if any of them is. Empty if it is shared whatever
 * is selected. A PCO goal is in PCO Goals, and in Patient Goals too when it came from the EHR query;
 * any other Goal is an EHR goal.
 */
function entrySections(
  entry: fhirR4.BundleEntry,
  mapMembers: Set<string>,
  ehrEntries: Set<string>,
): (keyof SectionSelections)[] {
  const r = entry.resource;
  switch (r?.resourceType) {
    case "Patient":
      return ["patient"];
    case "Goal": {
      if (!isPcoGoal(r as fhirR4.Goal)) return ["ehrGoals"];
      return entry.fullUrl && ehrEntries.has(entry.fullUrl) ? ["goals", "ehrGoals"] : ["goals"];
    }
    case "ServiceRequest":
    case "CarePlan":
      return ["actionSteps"];
    case "Condition":
      return ["conditions"];
    case "MedicationRequest":
    case "Medication":
      return ["medications"];
    case "Observation": {
      if (refKeys(entry).some((k) => mapMembers.has(k))) return ["map"];
      const obs = r as fhirR4.Observation;
      switch (observationKind(obs)) {
        case "map":
          return ["map"];
        case "wbs":
          return ["wbs"];
        case "whatMatters":
          return ["whatMatters"];
        case "readiness":
          return ["readiness"];
        case "outcome":
          return ["outcomes"];
        case "barrier":
          return ["barriers"];
        default:
          return (obs.focus ?? []).length > 0 ? ["goals"] : ["otherAssessments"];
      }
    }
    default:
      return [];
  }
}

/** The sections a bundle has data for; the dialog offers only these. */
export function sectionsWithData(
  bundle: fhirR4.Bundle,
  ehrEntries: Set<string> = new Set(),
): Set<keyof SectionSelections> {
  const entries = bundle.entry ?? [];
  const mapMembers = mapMemberRefs(entries);
  const inactive = inactiveEntries(entries);
  const found = new Set<keyof SectionSelections>(["patient"]);
  for (const e of entries) {
    if (isEnteredInError(e.resource) || inactive.has(e)) continue;
    for (const section of entrySections(e, mapMembers, ehrEntries)) found.add(section);
  }
  return found;
}

/**
 * The plan bundle with only the selected sections. Readiness and outcome assessments and goal
 * barriers are about goals, so they are shared only with the PCO goals; so is any other
 * Observation focused on one. The members of a Why Statement panel follow the MAP; a
 * MedicationRequest's Medication follows the medications. Goals, Conditions and
 * MedicationRequests entered in error are dropped, and so are goals, action steps and CarePlans
 * that are not active, with the assessments about those goals (see inactiveEntries). An
 * Observation of no other kind, about no goal, is in Other Assessments. Any other resource not
 * recognized is kept.
 *
 * `ehrEntries` holds the fullUrls of entries added from the EHR query (see withEhrResources).
 */
export function filterBundle(
  bundle: fhirR4.Bundle,
  sel: SectionSelections,
  ehrEntries: Set<string> = new Set(),
): fhirR4.Bundle {
  const entries = bundle.entry ?? [];
  const mapMembers = mapMemberRefs(entries);
  const byKey = new Map(SECTIONS.map((def) => [def.key, def]));
  const inactive = inactiveEntries(entries);

  const keep = (entry: fhirR4.BundleEntry): boolean => {
    if (!entry.resource || isEnteredInError(entry.resource) || inactive.has(entry)) return false;
    const sections = entrySections(entry, mapMembers, ehrEntries);
    if (sections.length === 0 || sections.includes("patient")) return true;
    return sections.some((key) => {
      const def = byKey.get(key);
      return def ? isShared(sel, def) : true;
    });
  };

  return { ...bundle, entry: entries.filter(keep) };
}

// ─── EHR resources ────────────────────────────────────────────────────────────

/** A plan bundle with EHR resources added, and the fullUrls of the entries that came from the EHR. */
export interface ShareSource {
  bundle: fhirR4.Bundle;
  ehrEntries: Set<string>;
}

/**
 * The plan bundle with EHR resources (the patient's goals, conditions and medications) added, so
 * they can be shared with it. Resources already in the bundle (same Type/id) are skipped. Each
 * added resource is copied: references to a Patient point at the plan's Patient, and references
 * to anything else outside the bundle keep only their display, so the bundle stays
 * self-contained. A MedicationRequest's medication, when it is a reference outside the bundle,
 * becomes a CodeableConcept with its display.
 */
export function withEhrResources(bundle: fhirR4.Bundle, resources: fhirR4.Resource[]): ShareSource {
  const entries = bundle.entry ?? [];
  if (resources.length === 0) return { bundle, ehrEntries: new Set() };

  const known = new Set(entries.flatMap(refKeys));
  const patientEntry = entries.find((e) => e.resource?.resourceType === "Patient");
  const patientRef =
    patientEntry?.fullUrl ??
    (patientEntry?.resource?.id ? `Patient/${patientEntry.resource.id}` : undefined);

  const added = resources
    .filter((r) => !(r.id && known.has(`${r.resourceType}/${r.id}`)))
    .map((r, i) => {
      const copy = structuredClone(r) as fhirR4.Resource & Record<string, unknown>;
      if (copy.resourceType === "MedicationRequest") {
        const mr = copy as unknown as fhirR4.MedicationRequest;
        const ref = mr.medicationReference;
        if (ref && !(ref.reference && known.has(ref.reference))) {
          const text =
            (mr.medicationCodeableConcept as fhirR4.CodeableConcept | undefined)?.text ??
            ref.display;
          mr.medicationReference = undefined;
          mr.medicationCodeableConcept = { text } as fhirR4.CodeableConcept;
        } else if (ref) {
          mr.medicationCodeableConcept = undefined;
        }
      }
      localizeReferences(copy, known, patientRef);
      return { fullUrl: `resource:${entries.length + i}`, resource: copy as fhirR4.Resource };
    });

  return {
    bundle: { ...bundle, entry: [...entries, ...added] },
    ehrEntries: new Set(added.map((e) => e.fullUrl)),
  };
}

/**
 * A copy of a bundle whose references all resolve within it, as a shared bundle must stand on its
 * own: a reference to an entry (by fullUrl or Type/id) points at its fullUrl, as SMART Health
 * Cards require; a reference to a Patient points at the bundle's Patient; and any other reference
 * to something not in the bundle (e.g. a Practitioner, or a section left out of the share) keeps
 * only its display. Contained references (`#id`) are kept.
 */
export function withoutDanglingReferences(bundle: fhirR4.Bundle): fhirR4.Bundle {
  const copy = structuredClone(bundle);
  const entries = copy.entry ?? [];
  const fullUrlFor = new Map<string, string>();
  for (const e of entries) {
    if (!e.fullUrl) continue;
    for (const k of refKeys(e)) fullUrlFor.set(k, e.fullUrl);
  }
  for (const e of entries) pointAtFullUrls(e.resource, fullUrlFor);
  const known = new Set(entries.flatMap(refKeys));
  const patientEntry = entries.find((e) => e.resource?.resourceType === "Patient");
  const patientRef =
    patientEntry?.fullUrl ??
    (patientEntry?.resource?.id ? `Patient/${patientEntry.resource.id}` : undefined);
  for (const e of entries) localizeReferences(e.resource, known, patientRef);
  return copy;
}

/** Rewrite references to bundle entries as the entries' fullUrls, in place. */
function pointAtFullUrls(node: unknown, fullUrlFor: Map<string, string>): void {
  if (Array.isArray(node)) {
    for (const item of node) pointAtFullUrls(item, fullUrlFor);
  } else if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(obj)) {
      if (key === "reference" && typeof value === "string" && fullUrlFor.has(value)) {
        obj[key] = fullUrlFor.get(value);
      } else {
        pointAtFullUrls(value, fullUrlFor);
      }
    }
  }
}

/** Point or drop references in place (see withEhrResources); prunes elements left empty. */
function localizeReferences(node: unknown, known: Set<string>, patientRef?: string): void {
  const isEmpty = (v: unknown) =>
    v !== null &&
    typeof v === "object" &&
    (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);

  if (Array.isArray(node)) {
    for (const item of node) localizeReferences(item, known, patientRef);
    const kept = node.filter((item) => !isEmpty(item));
    node.splice(0, node.length, ...kept);
    return;
  }
  if (!node || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  const ref = obj.reference;
  if (typeof ref === "string" && !ref.startsWith("#") && !known.has(ref)) {
    if (patientRef && /(^|\/)Patient\/[^/]+$/.test(ref)) obj.reference = patientRef;
    else Reflect.deleteProperty(obj, "reference");
  }
  for (const [key, value] of Object.entries(obj)) {
    // A Reference's own reference string, handled above. An element named "reference" can also
    // be a Reference itself (CarePlan.activity.reference), so that one is walked like any other.
    if (key === "reference" && typeof value === "string") continue;
    if (value === undefined) {
      Reflect.deleteProperty(obj, key);
      continue;
    }
    localizeReferences(value, known, patientRef);
    // An extension whose only value was a dropped reference is left with just its url
    if ((key === "extension" || key === "modifierExtension") && Array.isArray(value)) {
      const kept = value.filter((ext: Record<string, unknown>) =>
        Object.keys(ext).some((k) => k.startsWith("value") || k === "extension"),
      );
      value.splice(0, value.length, ...kept);
    }
    if (isEmpty(value)) Reflect.deleteProperty(obj, key);
  }
}
