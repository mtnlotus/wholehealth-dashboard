import type { fhirR4 } from "@smile-cdr/fhirts";
import {
  activityRequestIds,
  carePlansForGoals,
  readServiceRequests,
  searchCarePlans,
} from "./ehrCarePlans";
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
  /** The patient's CarePlans; only those for one of the plan's PCO goals join the plan. */
  carePlans?: fhirR4.CarePlan[];
  /** ServiceRequests read for those CarePlans' activities (their action steps). */
  serviceRequests?: fhirR4.ServiceRequest[];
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
 *   e.g. a PHQ-9 screening years before any goal, are left out;
 * - CarePlans whose goals include one of those PCO goals (a care plan only for other goals stays
 *   out), so they are shared with the plan and count as its action plan in the quality measures;
 * - the ServiceRequests those CarePlans list as activities, which are the plan's action steps.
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

  const carePlans = carePlansForGoals(inputs.carePlans ?? [], goalIds);
  const activityIds = new Set(activityRequestIds(carePlans));
  const serviceRequests = (inputs.serviceRequests ?? []).filter(
    (sr) => sr.id && activityIds.has(sr.id) && sr.status !== "entered-in-error",
  );

  if (goals.length === 0 && kept.length === 0) return null;
  const resources: fhirR4.Resource[] = [
    ...(inputs.patient ? [minimalPatient(inputs.patient)] : []),
    ...goals,
    ...kept,
    ...carePlans,
    ...serviceRequests,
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
  /** Read the patient's CarePlans (needs a CarePlan scope). */
  carePlans?: boolean;
  /** Read the ServiceRequests those CarePlans list as activities (needs a ServiceRequest scope). */
  serviceRequests?: boolean;
  /** The EHR's FHIR base URL, for its search quirks (e.g. Epic's CarePlan categories). */
  iss?: string;
}

/**
 * Query the EHR for the inputs of buildEhrPlanBundle: the patient's Goals, their survey
 * Observations, the Observations of every outcome measure the EHR's or the notes' goals
 * target, and, when the EHR has PCO goals, the patient's CarePlans (any status) and the
 * ServiceRequests that the CarePlans for those goals list as activities. A failed search leaves
 * its part empty, so the notes alone still make a plan.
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

  let carePlans: fhirR4.CarePlan[] = [];
  let serviceRequests: fhirR4.ServiceRequest[] = [];
  const pcoGoalIds = new Set(goals.filter(isPcoGoal).flatMap((g) => (g.id ? [g.id] : [])));
  if (options.carePlans && pcoGoalIds.size > 0) {
    try {
      carePlans = await searchCarePlans(fetchPage, options.iss, patientId, false);
    } catch (err) {
      console.warn("[ehrPlan] CarePlan search failed:", err);
    }
    // Action steps: the activities of the CarePlans that will join the plan
    const ids = activityRequestIds(carePlansForGoals(carePlans, pcoGoalIds));
    if (options.serviceRequests && ids.length > 0) {
      serviceRequests = await readServiceRequests(
        fetchPage as (url: string) => Promise<unknown>,
        ids,
      );
    }
  }

  return { goals, observations, carePlans, serviceRequests, notesGoals };
}

/** The EHR's plan for a patient (see buildEhrPlanBundle), and the patient as the EHR records it. */
export interface EhrPlan {
  bundle: fhirR4.Bundle | null;
  patient?: fhirR4.Patient;
}

/**
 * Read the patient and the plan resources the EHR records for them, as far as the granted scopes
 * allow. `notesGoals` are goals from coaching notes, whose outcome measures decide which PROM
 * scores belong in the plan; with no notes, pass none. Doesn't depend on any notes being found.
 */
export async function fetchEhrPlan(
  fetchJson: (url: string) => Promise<unknown>,
  patientId: string,
  notesGoals: fhirR4.Goal[],
  hasResourceScope: (type: string) => boolean,
  iss: string | undefined,
): Promise<EhrPlan> {
  let patient: fhirR4.Patient | undefined;
  try {
    patient = (await fetchJson(`Patient/${patientId}`)) as fhirR4.Patient;
  } catch {
    // Non-fatal: the plan's resources still load
  }
  const inputs = await fetchEhrPlanInputs(fetchJson as FetchPage, patientId, notesGoals, {
    goals: hasResourceScope("Goal"),
    observations: hasResourceScope("Observation"),
    carePlans: hasResourceScope("CarePlan"),
    serviceRequests: hasResourceScope("ServiceRequest"),
    iss,
  });
  return { bundle: buildEhrPlanBundle({ ...inputs, patient }), patient };
}
