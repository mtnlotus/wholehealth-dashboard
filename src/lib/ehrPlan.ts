import type { fhirR4 } from "@smile-cdr/fhirts";
import { goalMeasureCodes, observationInGoalWindow } from "./fhirPlanMerge";
import { searchAll } from "./fhirSearch";
import { isEnteredInError, isGasObservation, isPcoGoal, observationKind } from "./sharePlan";

/**
 * Plan resources recorded in the EHR, to be merged with the plan parsed from coaching notes.
 *
 * In production the coaching notes come from the EHR (DocumentReference), but so may parts of the
 * plan itself: PCO Goals written by another app, and assessments such as a GAD-7 or PHQ-9 recorded
 * as Observations. These are gathered here into a plan bundle that `combinePlan` merges with the
 * notes, EHR resources first, so a measurement recorded in both keeps the EHR's copy.
 */

/** Most Observations to load per search, across all result pages. */
export const MAX_EHR_OBSERVATIONS = 200;

const LOINC_SYSTEM = "http://loinc.org";

export interface EhrPlanInputs {
  /** The EHR Patient; only its id, name, gender and birth date are kept. */
  patient?: fhirR4.Patient;
  /** The patient's Goals; only PCO goals become part of the plan. */
  goals: fhirR4.Goal[];
  /** Survey Observations, and Observations of the goals' outcome measures. */
  observations: fhirR4.Observation[];
  /**
   * Goals from the coaching notes. Their outcome measures (and time spans) also decide which
   * PROM scores from the EHR belong in the plan.
   */
  notesGoals?: fhirR4.Goal[];
}

/**
 * The EHR Patient, minimized to what a shared plan and the quality measures need: no MRN,
 * address or contacts.
 */
export function minimalPatient(p: fhirR4.Patient): fhirR4.Patient {
  const out: fhirR4.Patient = { resourceType: "Patient" } as fhirR4.Patient;
  if (p.id) out.id = p.id;
  if (p.name) out.name = p.name;
  if (p.gender) out.gender = p.gender;
  if (p.birthDate) out.birthDate = p.birthDate;
  // Kept for the quality measures' exclusion of patients who died in the measurement period
  if (p.deceasedBoolean !== undefined) out.deceasedBoolean = p.deceasedBoolean;
  if (p.deceasedDateTime) out.deceasedDateTime = p.deceasedDateTime;
  return out;
}

const refId = (ref: string | undefined, type: string): string | undefined => {
  if (!ref) return undefined;
  const parts = ref.split("/");
  const i = parts.lastIndexOf(type);
  return i >= 0 ? parts[i + 1] : undefined;
};

/**
 * A plan bundle of the EHR's plan resources, or null if there are none:
 * - the Patient, minimized;
 * - PCO Goals (see isPcoGoal);
 * - MAP, Well-Being Signs and What Matters Observations, and the members of their panels;
 * - readiness assessments, goal barriers and GAS scores that focus on one of those goals;
 * - PROM scores that focus on one of those goals, or that measure a target of one of those goals
 *   or of a goal from the notes, within that goal's time span. Other PROM-coded Observations,
 *   e.g. a PHQ-9 screening years before any goal, are left out.
 * Anything entered in error is left out.
 */
export function buildEhrPlanBundle(inputs: EhrPlanInputs): fhirR4.Bundle | null {
  const goals = inputs.goals.filter((g) => !isEnteredInError(g) && isPcoGoal(g));
  const goalIds = new Set(goals.flatMap((g) => (g.id ? [g.id] : [])));
  const focusesOnGoal = (obs: fhirR4.Observation) =>
    (obs.focus ?? []).some((f) => goalIds.has(refId(f.reference, "Goal") ?? ""));
  const measuredGoals = [...goals, ...(inputs.notesGoals ?? [])];
  const measuresAGoal = (obs: fhirR4.Observation) =>
    measuredGoals.some((g) => observationInGoalWindow(obs, g));

  // Each Observation once, even if both searches returned it
  const byId = new Map<string, fhirR4.Observation>();
  const observations: fhirR4.Observation[] = [];
  for (const obs of inputs.observations) {
    if (obs.status === "entered-in-error") continue;
    if (obs.id) {
      if (byId.has(obs.id)) continue;
      byId.set(obs.id, obs);
    }
    observations.push(obs);
  }

  const kept: fhirR4.Observation[] = [];
  const members = new Set<string>();
  for (const obs of observations) {
    let keep: boolean;
    switch (observationKind(obs)) {
      case "map":
      case "wbs":
      case "whatMatters":
        keep = true;
        break;
      case "readiness":
      case "barrier":
        keep = focusesOnGoal(obs);
        break;
      case "outcome":
        // A GAS score is about the goal it focuses on; a PROM score may instead be matched to
        // a goal by measure
        keep = focusesOnGoal(obs) || (!isGasObservation(obs) && measuresAGoal(obs));
        break;
      default:
        // A goal's measure outside the PCO PROM value set (its binding is extensible)
        keep = measuresAGoal(obs);
    }
    if (!keep) continue;
    kept.push(obs);
    for (const m of obs.hasMember ?? []) {
      const id = refId(m.reference, "Observation");
      if (id) members.add(id);
    }
  }
  // Panel members (e.g. a Why Statement's text) come with their panel
  for (const obs of observations) {
    if (obs.id && members.has(obs.id) && !kept.includes(obs)) kept.push(obs);
  }

  if (goals.length === 0 && kept.length === 0) return null;
  const resources: fhirR4.Resource[] = [
    ...(inputs.patient ? [minimalPatient(inputs.patient)] : []),
    ...goals,
    ...kept,
  ];
  return {
    resourceType: "Bundle",
    type: "collection",
    entry: resources.map((resource) => ({ resource })),
  } as fhirR4.Bundle;
}

type FetchPage = (url: string) => Promise<{ resourceType: "Bundle" }>;

export interface EhrPlanFetchOptions {
  /** Read the patient's Goals (needs a Goal scope). */
  goals: boolean;
  /** Read the patient's Observations (needs an Observation scope). */
  observations: boolean;
}

/**
 * Query the EHR for the inputs of buildEhrPlanBundle: the patient's Goals, their survey
 * Observations, and the Observations of every outcome measure the EHR's or the notes' goals
 * target. A failed search leaves its part empty, so the notes alone still make a plan.
 */
export async function fetchEhrPlanInputs(
  fetchPage: FetchPage,
  patientId: string,
  notesGoals: fhirR4.Goal[],
  options: EhrPlanFetchOptions,
): Promise<EhrPlanInputs> {
  const search = async <T extends fhirR4.Resource>(url: string, type: string): Promise<T[]> => {
    try {
      const found = await searchAll(fetchPage as never, url, MAX_EHR_OBSERVATIONS);
      return found.filter((r): r is T => r.resourceType === type);
    } catch (err) {
      console.warn(`[ehrPlan] ${url} failed:`, err);
      return [];
    }
  };

  const goals = options.goals ? await search<fhirR4.Goal>(`Goal?patient=${patientId}`, "Goal") : [];

  let observations: fhirR4.Observation[] = [];
  if (options.observations) {
    const codes = [
      ...new Set([...goals.filter(isPcoGoal), ...notesGoals].flatMap(goalMeasureCodes)),
    ];
    const codeParam = codes.map((c) => encodeURIComponent(`${LOINC_SYSTEM}|${c}`)).join(",");
    const [survey, measured] = await Promise.all([
      search<fhirR4.Observation>(`Observation?patient=${patientId}&category=survey`, "Observation"),
      codes.length
        ? search<fhirR4.Observation>(
            `Observation?patient=${patientId}&code=${codeParam}`,
            "Observation",
          )
        : Promise.resolve([]),
    ]);
    observations = [...survey, ...measured];
  }

  return { goals, observations, notesGoals };
}
