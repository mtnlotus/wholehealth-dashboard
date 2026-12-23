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
  conditions: boolean;
  medications: boolean;
}

export interface SectionDef {
  key: keyof SectionSelections;
  label: string;
  description: string;
  required?: boolean;
  /** Shared only when this other section is too, e.g. readiness needs the goals. */
  requires?: keyof SectionSelections;
}

export const SECTIONS: SectionDef[] = [
  {
    key: "patient",
    label: "Patient Information",
    description: "Name, date of birth, and identifiers",
    required: true,
  },
  {
    key: "map",
    label: "Mission, Aspiration & Purpose (MAP)",
    description: "What matters most — your personal why statement",
  },
  {
    key: "wbs",
    label: "Well-Being Signs",
    description: "VA Whole Health well-being assessment scores",
  },
  {
    key: "whatMatters",
    label: "What Matters Assessments",
    description: "Ratings and reasons for the areas of life that matter most",
  },
  {
    key: "goals",
    label: "Whole Health Goals",
    description: "Long-term goals and desired outcomes",
  },
  {
    key: "actionSteps",
    label: "Action Steps",
    description: "Short-term commitments and next steps",
  },
  {
    key: "readiness",
    label: "Readiness Assessments",
    description: "Importance and confidence ratings for each goal (shared with goals)",
    requires: "goals",
  },
  {
    key: "outcomes",
    label: "Outcome Assessments",
    description:
      "Goal attainment (GAS) and patient-reported outcome (PROM) scores (shared with goals)",
    requires: "goals",
  },
  {
    key: "barriers",
    label: "Goal Barriers",
    description: "Obstacles to reaching each goal (shared with goals)",
    requires: "goals",
  },
  {
    key: "conditions",
    label: "Health Conditions",
    description: "Problems and diagnoses",
  },
  {
    key: "medications",
    label: "Medications",
    description: "Medication requests and prescriptions",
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
  conditions: true,
  medications: true,
};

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
// Mountain Lotus WellBeing app's Why Statement panel; its text lives in its members
const WHY_STATEMENT_SYSTEM = "http://mtnlotus.com/fhir/mlw/CodeSystem/reflection";
const WHY_STATEMENT_CODE = "visionForHealth";
const READINESS_SYSTEM =
  "http://hl7.org/fhir/us/pco/CodeSystem/readiness-assessment-concepts-temporary";
const WHAT_MATTERS_CATEGORY = "what-matters";
const BARRIER_CODE = "811791000000103"; // Identifying barriers to goal achievement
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

const hasProfile = (r: fhirR4.Observation, name: string) =>
  r.meta?.profile?.some((p: string) => p === `${PCO}${name}`) ?? false;

const codings = (obs: fhirR4.Observation) => obs.code?.coding ?? [];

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
    obs.category?.some((cat) => cat.coding?.some((c) => c.code === WHAT_MATTERS_CATEGORY))
  ) {
    return "whatMatters";
  }
  return "other";
}

// ─── Bundle filter ────────────────────────────────────────────────────────────

const refKeys = (e: fhirR4.BundleEntry): string[] => {
  const keys: string[] = [];
  if (e.fullUrl) keys.push(e.fullUrl);
  if (e.resource?.id) keys.push(`${e.resource.resourceType}/${e.resource.id}`);
  return keys;
};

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

/** The section an entry belongs to, or null if it is shared whatever is selected. */
function entrySection(
  entry: fhirR4.BundleEntry,
  mapMembers: Set<string>,
): keyof SectionSelections | null {
  const r = entry.resource;
  switch (r?.resourceType) {
    case "Patient":
      return "patient";
    case "Goal":
      return "goals";
    case "ServiceRequest":
      return "actionSteps";
    case "Condition":
      return "conditions";
    case "MedicationRequest":
    case "Medication":
      return "medications";
    case "Observation": {
      if (refKeys(entry).some((k) => mapMembers.has(k))) return "map";
      const obs = r as fhirR4.Observation;
      switch (observationKind(obs)) {
        case "map":
          return "map";
        case "wbs":
          return "wbs";
        case "whatMatters":
          return "whatMatters";
        case "readiness":
          return "readiness";
        case "outcome":
          return "outcomes";
        case "barrier":
          return "barriers";
        default:
          return (obs.focus ?? []).length > 0 ? "goals" : null;
      }
    }
    default:
      return null;
  }
}

/** The sections a bundle has data for; the dialog offers only these. */
export function sectionsWithData(bundle: fhirR4.Bundle): Set<keyof SectionSelections> {
  const entries = bundle.entry ?? [];
  const mapMembers = mapMemberRefs(entries);
  const found = new Set<keyof SectionSelections>(["patient"]);
  for (const e of entries) {
    const section = entrySection(e, mapMembers);
    if (section) found.add(section);
  }
  return found;
}

/**
 * The plan bundle with only the selected sections. Readiness and outcome assessments and goal
 * barriers are about goals, so they are shared only with the goals; so is any other Observation
 * focused on one. The members of a Why Statement panel follow the MAP; a MedicationRequest's
 * Medication follows the medications. Anything not recognized is kept.
 */
export function filterBundle(bundle: fhirR4.Bundle, sel: SectionSelections): fhirR4.Bundle {
  const entries = bundle.entry ?? [];
  const mapMembers = mapMemberRefs(entries);
  const byKey = new Map(SECTIONS.map((def) => [def.key, def]));

  const keep = (entry: fhirR4.BundleEntry): boolean => {
    if (!entry.resource) return false;
    const section = entrySection(entry, mapMembers);
    if (section === "patient" || section === null) return true;
    const def = byKey.get(section);
    return def ? isShared(sel, def) : true;
  };

  return { ...bundle, entry: entries.filter(keep) };
}

// ─── EHR resources ────────────────────────────────────────────────────────────

/**
 * The plan bundle with EHR resources (e.g. the patient's conditions and medications) added, so
 * they can be shared with it. Resources already in the bundle (same Type/id) are skipped. Each
 * added resource is copied: references to a Patient point at the plan's Patient, and references
 * to anything else outside the bundle keep only their display, so the bundle stays
 * self-contained. A MedicationRequest's medication, when it is a reference outside the bundle,
 * becomes a CodeableConcept with its display.
 */
export function withEhrResources(
  bundle: fhirR4.Bundle,
  resources: fhirR4.Resource[],
): fhirR4.Bundle {
  const entries = bundle.entry ?? [];
  if (resources.length === 0) return bundle;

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

  return { ...bundle, entry: [...entries, ...added] };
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
  if (typeof ref === "string" && !known.has(ref)) {
    if (patientRef && /(^|\/)Patient\/[^/]+$/.test(ref)) obj.reference = patientRef;
    else Reflect.deleteProperty(obj, "reference");
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === "reference") continue;
    if (value === undefined) {
      Reflect.deleteProperty(obj, key);
      continue;
    }
    localizeReferences(value, known, patientRef);
    if (isEmpty(value)) Reflect.deleteProperty(obj, key);
  }
}
