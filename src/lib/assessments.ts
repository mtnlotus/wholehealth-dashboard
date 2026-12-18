import type { fhirR4 } from "@smile-cdr/fhirts";
import { GAS_FOLLOWUP_CODES } from "coach-notes";
import { WBS_SYSTEM } from "../hooks/useWbsObservations";

const OBSERVATION_CATEGORY_SYSTEM = "http://terminology.hl7.org/CodeSystem/observation-category";
const SURVEY = "survey";

/** A group of survey Observations sharing a second category, e.g. functional-status. */
export interface AssessmentGroup {
  /** The second category's code, or "survey" for Observations categorized only as survey. */
  key: string;
  label: string;
  observations: fhirR4.Observation[];
}

const isSurveyCoding = (c: fhirR4.Coding) =>
  c.code === SURVEY && (!c.system || c.system === OBSERVATION_CATEGORY_SYSTEM);

const LOINC_SYSTEM = "http://loinc.org";
const PCO_READINESS_SYSTEM =
  "http://hl7.org/fhir/us/pco/CodeSystem/readiness-assessment-concepts-temporary";
const SNOMED_SYSTEM = "http://snomed.info/sct";
/**
 * SNOMED CT 247751003 |Sense of purpose|: the Mission, Aspiration, Purpose (MAP), a.k.a. Why
 * Statement or What Matters Most.
 */
const MAP_CODE = "247751003";
const MAP_DISPLAY = "Sense of purpose";
/** GAS scores: practitioner and patient follow-up (coach-notes), and the GAS baseline. */
const GAS_LOINC_CODES = new Set([
  GAS_FOLLOWUP_CODES.practitioner.code,
  GAS_FOLLOWUP_CODES.patient.code,
  "112296-9",
]);

/**
 * Whether a survey Observation is already shown on another tab, by its code: readiness
 * (importance / confidence) and GAS scores on the goals, Well-Being Signs on their own tab.
 */
export function isShownElsewhere(obs: fhirR4.Observation): boolean {
  return (obs.code?.coding ?? []).some(
    (c) =>
      c.system === PCO_READINESS_SYSTEM ||
      c.system === WBS_SYSTEM ||
      (c.system === LOINC_SYSTEM && !!c.code && GAS_LOINC_CODES.has(c.code)),
  );
}

/**
 * A panel with no result of its own: it only groups other Observations through hasMember.
 * Panels that carry a value or component values (e.g. an instrument's total score) are kept.
 */
export const isEmptyPanel = (obs: fhirR4.Observation) =>
  (obs.hasMember?.length ?? 0) > 0 && ownValue(obs) === undefined;

/** Whether an Observation is categorized as a survey (assessment). */
export function isSurvey(obs: fhirR4.Observation): boolean {
  return (obs.category ?? []).some((cat) => (cat.coding ?? []).some(isSurveyCoding));
}

/** "functional-status" → "Functional Status" */
function humanize(code: string): string {
  return code
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** The first category other than survey, as a grouping key and label. */
function secondaryCategory(obs: fhirR4.Observation): { key: string; label: string } | undefined {
  for (const cat of obs.category ?? []) {
    for (const c of cat.coding ?? []) {
      if (isSurveyCoding(c) || !c.code) continue;
      return { key: c.code, label: c.display ?? cat.text ?? humanize(c.code) };
    }
    if (!(cat.coding ?? []).some(isSurveyCoding) && cat.text) {
      return { key: cat.text, label: cat.text };
    }
  }
  return undefined;
}

/** When the assessment was made: effectiveDateTime, else the period start or issued time. */
export function assessmentDate(obs: fhirR4.Observation): string | undefined {
  const d =
    obs.effectiveDateTime ?? obs.effectivePeriod?.start ?? obs.effectiveInstant ?? obs.issued;
  if (d === undefined) return undefined;
  return typeof d === "string" ? d : d.toISOString();
}

const byDateDesc = (a: fhirR4.Observation, b: fhirR4.Observation) =>
  String(assessmentDate(b) ?? "").localeCompare(String(assessmentDate(a) ?? ""));

/**
 * Group survey Observations by their second category (e.g. functional-status,
 * cognitive-status), most recent first within each group. Left out: Observations shown on other
 * tabs (see `isShownElsewhere`) and panels with no value of their own. Groups are ordered by
 * label, with Observations that only carry the survey category last, labeled "Other".
 */
export function groupAssessments(observations: fhirR4.Observation[]): AssessmentGroup[] {
  const groups = new Map<string, AssessmentGroup>();
  for (const obs of observations) {
    if (!isSurvey(obs) || isShownElsewhere(obs) || isEmptyPanel(obs)) continue;
    const { key, label } = secondaryCategory(obs) ?? { key: SURVEY, label: "Other" };
    let group = groups.get(key);
    if (!group) {
      group = { key, label, observations: [] };
      groups.set(key, group);
    }
    group.observations.push(obs);
  }
  for (const g of groups.values()) g.observations.sort(byDateDesc);
  return [...groups.values()].sort((a, b) =>
    a.key === SURVEY ? 1 : b.key === SURVEY ? -1 : a.label.localeCompare(b.label),
  );
}

function conceptText(cc: fhirR4.CodeableConcept | undefined): string | undefined {
  return cc?.text ?? cc?.coding?.[0]?.display ?? cc?.coding?.[0]?.code;
}

/** Description of what was assessed, from Observation.code. */
export function assessmentDescription(obs: fhirR4.Observation): string {
  const code = obs.code;
  if (code?.text) return code.text;
  const codings = code?.coding ?? [];
  const display = codings.find((c) => c.display)?.display;
  if (display) return display;
  // Codes our own data uses without a display
  if (codings.some((c) => c.system === SNOMED_SYSTEM && c.code === MAP_CODE)) return MAP_DISPLAY;
  return codings[0]?.code ?? "Unknown assessment";
}

type Valued = Partial<
  Pick<
    fhirR4.Observation,
    | "valueQuantity"
    | "valueCodeableConcept"
    | "valueString"
    | "valueBoolean"
    | "valueInteger"
    | "valueDateTime"
    | "valueTime"
    | "valuePeriod"
    | "valueRatio"
    | "valueRange"
  >
>;

/** A value[x] as text, or undefined if there is none. */
function valueText(v: Valued): string | undefined {
  if (v.valueQuantity?.value !== undefined) {
    const unit = v.valueQuantity.unit ?? v.valueQuantity.code;
    return unit ? `${v.valueQuantity.value} ${unit}` : String(v.valueQuantity.value);
  }
  if (v.valueCodeableConcept) return conceptText(v.valueCodeableConcept);
  if (v.valueString !== undefined) return v.valueString;
  if (v.valueBoolean !== undefined) return v.valueBoolean ? "Yes" : "No";
  if (v.valueInteger !== undefined) return String(v.valueInteger);
  if (v.valueDateTime !== undefined) return String(v.valueDateTime);
  if (v.valueTime !== undefined) return String(v.valueTime);
  if (v.valuePeriod) return `${v.valuePeriod.start ?? "…"} – ${v.valuePeriod.end ?? "…"}`;
  if (v.valueRatio) {
    return `${v.valueRatio.numerator?.value ?? "?"} / ${v.valueRatio.denominator?.value ?? "?"}`;
  }
  if (v.valueRange) return `${v.valueRange.low?.value ?? "…"} – ${v.valueRange.high?.value ?? "…"}`;
  return undefined;
}

/** The Observation's own result: its value[x], else its components as "Label: value" pairs. */
function ownValue(obs: fhirR4.Observation): string | undefined {
  const direct = valueText(obs as Valued);
  if (direct !== undefined) return direct;
  const parts = (obs.component ?? [])
    .map((c) => {
      const v = valueText(c as Valued);
      return v === undefined ? undefined : `${conceptText(c.code) ?? "Value"}: ${v.trim()}`;
    })
    .filter((p): p is string => !!p);
  return parts.length > 0 ? parts.join("; ") : undefined;
}

/**
 * The assessment's result as text: its value; else its components as "Label: value" pairs;
 * else, for a panel, how many items it groups.
 */
export function assessmentValue(obs: fhirR4.Observation): string {
  const own = ownValue(obs);
  if (own !== undefined) return own;

  const members = obs.hasMember?.length ?? 0;
  if (members > 0) return `Panel · ${members} item${members === 1 ? "" : "s"}`;
  return obs.dataAbsentReason ? (conceptText(obs.dataAbsentReason) ?? "—") : "—";
}

/** Who made the assessment: performer display names, or references when there are none. */
export function assessmentPerformer(obs: fhirR4.Observation): string {
  const names = (obs.performer ?? [])
    .map((p) => p.display ?? p.reference)
    .filter((n): n is string => !!n);
  return names.length > 0 ? names.join(", ") : "—";
}

/** Finds a resource by reference: as written, else by its trailing "Type/id". */
export type ResourceLookup = (reference: string) => fhirR4.Resource | undefined;

/** A lookup over bundle entries, keyed by fullUrl and "Type/id". */
export function indexResources(
  entries: { fullUrl?: string; resource?: fhirR4.Resource }[],
): ResourceLookup {
  const byKey = new Map<string, fhirR4.Resource>();
  for (const { fullUrl, resource } of entries) {
    if (!resource) continue;
    if (fullUrl) byKey.set(fullUrl, resource);
    if (resource.id) byKey.set(`${resource.resourceType}/${resource.id}`, resource);
  }
  return (reference) => {
    const direct = byKey.get(reference);
    if (direct) return direct;
    const typeId = reference.match(/([A-Za-z]+\/[^/]+)$/)?.[1];
    return typeId ? byKey.get(typeId) : undefined;
  };
}

/** A short description of a resource: a goal's text, an Observation's code, a name, ... */
function describeResource(r: fhirR4.Resource): string | undefined {
  const any = r as fhirR4.Resource & {
    code?: fhirR4.CodeableConcept;
    name?: fhirR4.HumanName[] | string;
    title?: string;
  };
  switch (r.resourceType) {
    case "Goal":
      return (r as fhirR4.Goal).description?.text ?? conceptText((r as fhirR4.Goal).description);
    case "Observation":
      return assessmentDescription(r as fhirR4.Observation);
  }
  if (any.code) return conceptText(any.code);
  if (typeof any.name === "string") return any.name;
  const name = any.name?.[0];
  if (name) return name.text ?? [...(name.given ?? []), name.family].filter(Boolean).join(" ");
  return any.title;
}

export interface AssessmentFocus {
  /** Resource type, e.g. "Goal"; "Resource" when neither the reference nor a lookup says. */
  type: string;
  description: string;
}

/**
 * What each Observation.focus is about: its resource type and a description, from the resolved
 * resource when the lookup finds it, else the reference's display, identifier or id.
 */
export function assessmentFocus(
  obs: fhirR4.Observation,
  lookup?: ResourceLookup,
): AssessmentFocus[] {
  return (obs.focus ?? []).map((f) => {
    const resolved = f.reference ? lookup?.(f.reference) : undefined;
    const typeId = f.reference?.match(/([A-Za-z]+)\/([^/]+)$/);
    const type = resolved?.resourceType ?? f.type ?? typeId?.[1] ?? "Resource";
    const description =
      (resolved && describeResource(resolved)) ??
      f.display ??
      f.identifier?.value ??
      typeId?.[2] ??
      f.reference ??
      "";
    return { type, description };
  });
}
