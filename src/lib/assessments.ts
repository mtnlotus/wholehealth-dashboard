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
/** Mountain Lotus WellBeing "Why Statement" panel; its member carries the statement text. */
const REFLECTION_SYSTEM = "http://mtnlotus.com/fhir/mlw/CodeSystem/reflection";
const WHY_STATEMENT_CODE = "visionForHealth";
/** GAS scores: practitioner and patient follow-up (coach-notes), and the GAS baseline. */
const GAS_LOINC_CODES = new Set([
  GAS_FOLLOWUP_CODES.practitioner.code,
  GAS_FOLLOWUP_CODES.patient.code,
  "112296-9",
]);

const isWhyStatement = (obs: fhirR4.Observation) =>
  (obs.code?.coding ?? []).some(
    (c) => c.system === REFLECTION_SYSTEM && c.code === WHY_STATEMENT_CODE,
  );

/**
 * Whether a survey Observation is already shown on another tab, by its code: readiness
 * (importance / confidence) and GAS scores on the goals, Well-Being Signs on their own tab, and
 * the Why Statement.
 */
export function isShownElsewhere(obs: fhirR4.Observation): boolean {
  return (
    isWhyStatement(obs) ||
    (obs.code?.coding ?? []).some(
      (c) =>
        c.system === PCO_READINESS_SYSTEM ||
        c.system === WBS_SYSTEM ||
        (c.system === LOINC_SYSTEM && !!c.code && GAS_LOINC_CODES.has(c.code)),
    )
  );
}

/**
 * A panel with no result of its own: it only groups other Observations through hasMember.
 * Panels that carry a value or component values (e.g. an instrument's total score) are kept.
 */
export const isEmptyPanel = (obs: fhirR4.Observation) =>
  (obs.hasMember?.length ?? 0) > 0 && ownValue(obs) === undefined;

/** Keys a reference to `obs` may use; by default "Observation/{id}". */
export type ReferenceKeys = (obs: fhirR4.Observation) => string[];
const defaultKeys: ReferenceKeys = (obs) => (obs.id ? [`Observation/${obs.id}`] : []);

/** A reference's lookup keys: as written, and its trailing "Type/id" if it is an absolute URL. */
function refKeys(ref: string): string[] {
  const parts = ref.split("/");
  return parts.length > 2 ? [ref, parts.slice(-2).join("/")] : [ref];
}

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
 * tabs (see `isShownElsewhere`), panels with no value of their own, and the members of a Why
 * Statement panel, which hold the statement text. Groups are ordered by label, with
 * Observations that only carry the survey category last.
 *
 * `keysOf` gives the keys other Observations' hasMember references can use for an Observation;
 * pass it when references are bundle fullUrls rather than "Observation/{id}".
 */
export function groupAssessments(
  observations: fhirR4.Observation[],
  keysOf: ReferenceKeys = defaultKeys,
): AssessmentGroup[] {
  const whyStatementMembers = new Set(
    observations
      .filter(isWhyStatement)
      .flatMap((p) => p.hasMember ?? [])
      .flatMap((m) => (m.reference ? refKeys(m.reference) : [])),
  );
  const isWhyStatementMember = (obs: fhirR4.Observation) =>
    keysOf(obs).some((k) => whyStatementMembers.has(k));

  const groups = new Map<string, AssessmentGroup>();
  for (const obs of observations) {
    if (!isSurvey(obs) || isShownElsewhere(obs) || isEmptyPanel(obs) || isWhyStatementMember(obs)) {
      continue;
    }
    const { key, label } = secondaryCategory(obs) ?? { key: SURVEY, label: "Survey" };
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
  return conceptText(obs.code) ?? "Unknown assessment";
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
