import type { fhirR4 } from "@smile-cdr/fhirts";
import { GAS_LEVELS, promMeasureByCode } from "coach-notes";
import { goalMeasureCodes, observationDate } from "./fhirPlanMerge";
import { isEnteredInError, isGasObservation, isPcoGoal } from "./sharePlan";

/**
 * NCQA Person-Centered Outcome (PCO) measures for one patient, following the PCO IG's CQL
 * (HL7/pco-ig input/cql: GoalAttainmentLogic, GoalIdentificationMeasure, GoalFollowUpMeasure).
 *
 * The measures report a percentage across a population. For one patient each measure is Met,
 * Not met, Not yet due, Missing data, Excluded or Not applicable, with the reasons behind it.
 *
 * Where this differs from the CQL:
 * - An action plan is a CarePlan listing the goal (the CQL's rule), a ServiceRequest whose
 *   pertainsToGoal extension points at it, or any short-term goal in the plan. Short-term goals
 *   (coach-notes' action steps) may carry no link to a long-term goal, so their presence is
 *   taken as the plan for every goal.
 * - GAS scores are told apart by code, as the CQL's dates alone don't: only a score coded as the
 *   GAS baseline (LOINC 112296-9) is a baseline, and every other GAS score is a follow-up. PROM
 *   scores have no baseline code, so the date decides, as in the CQL.
 * - A GAS baseline score is optional. When a GAS goal has none, its baseline is taken to be -1
 *   (Less than expected) on the goal's start date, so a GAS goal never lacks a baseline. A goal
 *   measured only by PROM still needs a PROM score before follow-up opens.
 * - Measure 3 has no CQL. A goal is achieved when its latest follow-up score is GAS 0 (Expected)
 *   or better, from either rater, or a PROM value that meets the goal's target.
 * - Complex care need, hospice and long-term care can't be told from this data and aren't checked.
 */

export type MeasureStatus =
  | "met"
  | "not-met"
  | "not-yet-due"
  | "missing-data"
  | "excluded"
  | "not-applicable";

export interface MeasureResult {
  id: 1 | 2 | 3;
  name: string;
  status: MeasureStatus;
  /** One line for the measure's row. */
  summary: string;
  /** What's missing or why it isn't met, for the detail view. */
  reasons: string[];
}

export interface ScoreSummary {
  date: string;
  /** e.g. "GAS 0 (Expected outcome)" or "GAD-7 9". */
  label: string;
  /** No score was recorded; this is the assumed GAS baseline of -1. */
  assumed?: boolean;
}

/** The GAS baseline assumed when a GAS goal has no baseline score. */
export const ASSUMED_GAS_BASELINE = -1;

/** How one person-centered (long-term) goal fares against each measure's data elements. */
export interface GoalEvaluation {
  text: string;
  startDate?: string;
  startsInPeriod: boolean;
  /** "GAS", "PROM", "GAS and PROM", or undefined when the goal has neither. */
  method?: string;
  /** What counts as its action plan, e.g. "CarePlan" or "2 short-term goals". */
  actionPlan?: string;
  windowStart?: string;
  windowEnd?: string;
  baseline?: ScoreSummary;
  followUp?: ScoreSummary;
  /** Whether the latest follow-up score meets the goal; undefined without a follow-up score. */
  achieved?: boolean;
  /** Why achievement couldn't be decided, e.g. "PROM target value". */
  achievementMissing?: string;
}

export interface PcoMeasureReport {
  period: { start: string; end: string };
  age?: number;
  measures: MeasureResult[];
  goals: GoalEvaluation[];
  /** Criteria this data can't show, assumed to be met (or not to exclude the patient). */
  notChecked: string[];
}

const PCO = "http://hl7.org/fhir/us/pco/StructureDefinition/";
const LOINC = "http://loinc.org";
const GOAL_TYPE_SYSTEM = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/goal-type";
const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";
const GAS_TARGET_MEASURE = "107332-9";
/** LOINC code of a GAS baseline score; every other GAS score is a follow-up. */
export const GAS_BASELINE_CODE = "112296-9";
/** Follow-up opens 2 weeks after a goal starts and closes 26 weeks after (the CQL's default). */
export const FOLLOW_UP_START_DAYS = 14;
export const FOLLOW_UP_END_DAYS = 182;
/** The measurement periods a user can choose, in months ending today. NCQA reports 12 months. */
export const MEASUREMENT_PERIODS = [
  { months: 6, label: "6 months" },
  { months: 12, label: "1 year" },
  { months: 24, label: "2 years" },
  { months: 36, label: "3 years" },
] as const;

/**
 * The default measurement period: 3 years, which keeps the de-identified test notes, dated over a
 * longer span than NCQA's 12 months, inside the period.
 */
export const MEASUREMENT_PERIOD_MONTHS = 36;

export const MEASURE_NAMES = {
  1: "Goal Identification",
  2: "Goal Follow-up",
  3: "Goal Achievement",
} as const;

export const NOT_CHECKED = [
  "Complex care need (assumed)",
  "Hospice (assumed not enrolled)",
  "Long-term institutional care (assumed not resident)",
];

// ─── Dates (YYYY-MM-DD strings, compared as UTC days) ─────────────────────────

const day = (s: string) => s.slice(0, 10);

function toDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(s: string, n: number): string {
  const d = new Date(`${day(s)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return toDay(d);
}

function ageAt(birthDate: string, on: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [y, m, d] = on.split("-").map(Number);
  let age = (y ?? 0) - (by ?? 0);
  if ((m ?? 1) < (bm ?? 1) || ((m ?? 1) === (bm ?? 1) && (d ?? 1) < (bd ?? 1))) age--;
  return age;
}

const within = (s: string, start: string, end: string) => s >= start && s <= end;

/** A day for display, e.g. "Jul 9, 2026", as elsewhere in the dashboard. */
export function formatDay(s: string | undefined): string {
  if (!s) return "";
  return new Date(`${day(s)}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// ─── Bundle access ────────────────────────────────────────────────────────────

/** Resolves a reference by the bundle's fullUrls or by Type/id. */
function referenceResolver(bundle: fhirR4.Bundle) {
  const byRef = new Map<string, fhirR4.Resource>();
  for (const e of bundle.entry ?? []) {
    const r = e.resource;
    if (!r) continue;
    if (e.fullUrl) byRef.set(e.fullUrl, r);
    if (r.id) byRef.set(`${r.resourceType}/${r.id}`, r);
  }
  return (ref: fhirR4.Reference | undefined) =>
    ref?.reference ? byRef.get(ref.reference) : undefined;
}

const codings = (cc: fhirR4.CodeableConcept | undefined) => cc?.coding ?? [];

const isShortTermGoal = (goal: fhirR4.Goal) =>
  (goal.category ?? []).some((cat) =>
    codings(cat).some((c) => c.system === GOAL_TYPE_SYSTEM && c.code === "short-term"),
  );

function isPromObservation(obs: fhirR4.Observation, goal: fhirR4.Goal): boolean {
  const targets = new Set(goalMeasureCodes(goal));
  return (
    (obs.meta?.profile ?? []).includes(`${PCO}pco-prom-score-observation`) ||
    codings(obs.code).some(
      (c) => c.system === LOINC && !!c.code && (!!promMeasureByCode(c.code) || targets.has(c.code)),
    )
  );
}

const GAS_LEVEL_BY_CODE = new Map(
  Object.entries(GAS_LEVELS).map(([level, { code }]) => [code, Number(level)]),
);

function gasLevel(obs: fhirR4.Observation): number | undefined {
  if (typeof obs.valueInteger === "number") return obs.valueInteger;
  for (const c of codings(obs.valueCodeableConcept)) {
    const level = GAS_LEVEL_BY_CODE.get(c.code ?? "");
    if (level !== undefined) return level;
  }
  return undefined;
}

function promValue(obs: fhirR4.Observation): number | undefined {
  if (typeof obs.valueQuantity?.value === "number") return obs.valueQuantity.value;
  if (typeof obs.valueInteger === "number") return obs.valueInteger;
  return undefined;
}

interface Score {
  obs: fhirR4.Observation;
  date: string;
  kind: "GAS" | "PROM";
}

const isGasBaseline = (s: Score) =>
  s.kind === "GAS" &&
  codings(s.obs.code).some((c) => c.system === LOINC && c.code === GAS_BASELINE_CODE);

function scoreLabel(s: Score): string {
  if (s.kind === "GAS") {
    const level = gasLevel(s.obs);
    if (level === undefined) return "GAS score";
    const sign = level > 0 ? "+" : "";
    const display = GAS_LEVELS[level]?.display;
    return `GAS ${sign}${level}${display ? ` (${display})` : ""}`;
  }
  const coding = codings(s.obs.code).find((c) => c.code);
  const name = promMeasureByCode(coding?.code)?.short ?? coding?.display ?? "PROM";
  const value = promValue(s.obs);
  return value === undefined ? name : `${name} ${value}`;
}

const summarize = (s: Score | undefined): ScoreSummary | undefined =>
  s ? { date: s.date, label: scoreLabel(s) } : undefined;

/** Whether one score meets its goal, or why that can't be told. */
function scoreAchieves(s: Score, goal: fhirR4.Goal): boolean | string {
  if (s.kind === "GAS") {
    const level = gasLevel(s.obs);
    return level === undefined ? "GAS score value" : level >= 0;
  }
  const value = promValue(s.obs);
  if (value === undefined) return "PROM score value";
  const code = codings(s.obs.code).find((c) => c.code)?.code;
  const target = (goal.target ?? []).find((t) => codings(t.measure).some((c) => c.code === code));
  const goalValue = target?.detailQuantity?.value;
  if (typeof goalValue !== "number") return "PROM target value";
  switch (target?.detailQuantity?.comparator) {
    case "<":
      return value < goalValue;
    case "<=":
      return value <= goalValue;
    case ">":
      return value > goalValue;
    case ">=":
      return value >= goalValue;
    default:
      return "PROM target comparator (<, <=, >= or >)";
  }
}

const shortText = (t: string) => (t.length > 48 ? `${t.slice(0, 47)}…` : t);

/**
 * The day `months` calendar months before `day` (YYYY-MM-DD), on the same day of the month or, if
 * that month is shorter, its last day: 6 months before Dec 31 is Jun 30, not Jul 1.
 */
function monthsBefore(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const lastDay = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return toDay(first);
}

// ─── Evaluation ───────────────────────────────────────────────────────────────

export function evaluatePcoMeasures(
  bundle: fhirR4.Bundle,
  today: Date = new Date(),
  periodMonths: number = MEASUREMENT_PERIOD_MONTHS,
): PcoMeasureReport {
  const end = toDay(today);
  const period = { start: monthsBefore(end, periodMonths), end };

  const resources = (bundle.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
  const resolve = referenceResolver(bundle);
  const patient = resources.find((r): r is fhirR4.Patient => r.resourceType === "Patient");
  const goals = resources.filter(
    (r): r is fhirR4.Goal => r.resourceType === "Goal" && !isEnteredInError(r),
  );
  const measured = goals.filter((g) => isPcoGoal(g) && !isShortTermGoal(g));
  // Any short-term goal (action step) confirms an action plan; goals entered in error are gone
  const steps = goals.filter((g) => isPcoGoal(g) && isShortTermGoal(g)).length;
  const observations = resources.filter(
    (r): r is fhirR4.Observation =>
      r.resourceType === "Observation" && (r as fhirR4.Observation).status !== "entered-in-error",
  );
  const carePlans = resources.filter(
    (r): r is fhirR4.CarePlan =>
      r.resourceType === "CarePlan" && (r as fhirR4.CarePlan).status !== "entered-in-error",
  );
  const serviceRequests = resources.filter(
    (r): r is fhirR4.ServiceRequest =>
      r.resourceType === "ServiceRequest" &&
      (r as fhirR4.ServiceRequest).status !== "entered-in-error",
  );

  const evaluations = measured.map((goal) => {
    const text = goal.description?.text ?? "Untitled goal";
    const start = goal.startDate ? day(goal.startDate as string) : undefined;
    const windowStart = start ? addDays(start, FOLLOW_UP_START_DAYS) : undefined;
    const windowEnd = start ? addDays(start, FOLLOW_UP_END_DAYS) : undefined;

    const scores: Score[] = observations
      .filter((o) => (o.focus ?? []).some((f) => resolve(f) === goal))
      .flatMap((obs): Score[] => {
        const date = observationDate(obs);
        if (!date) return [];
        if (isGasObservation(obs)) return [{ obs, date: day(date), kind: "GAS" }];
        if (isPromObservation(obs, goal)) return [{ obs, date: day(date), kind: "PROM" }];
        return [];
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    const hasGAS =
      (goal.meta?.profile ?? []).includes(`${PCO}pco-gas-goal-profile`) ||
      (goal.extension ?? []).some((x) => x.url === `${PCO}pco-goal-attainment-scaling`) ||
      (goal.target ?? []).some((t) =>
        codings(t.measure).some((c) => c.system === LOINC && c.code === GAS_TARGET_MEASURE),
      ) ||
      scores.some((s) => s.kind === "GAS");
    const hasPROM =
      (goal.target ?? []).some((t) =>
        codings(t.measure).some((c) => c.system === LOINC && !!promMeasureByCode(c.code)),
      ) || scores.some((s) => s.kind === "PROM");
    const method =
      hasGAS && hasPROM ? "GAS and PROM" : hasGAS ? "GAS" : hasPROM ? "PROM" : undefined;

    const plans: string[] = [];
    if (carePlans.some((cp) => (cp.goal ?? []).some((g) => resolve(g) === goal))) {
      plans.push("CarePlan");
    }
    if (
      serviceRequests.some((sr) =>
        (sr.extension ?? []).some(
          (x) => x.url === PERTAINS_TO_GOAL && resolve(x.valueReference) === goal,
        ),
      )
    ) {
      plans.push("ServiceRequest");
    }
    if (steps > 0) plans.push(`${steps} short-term goal${steps === 1 ? "" : "s"}`);

    const inPeriod = (s: Score) => within(s.date, period.start, period.end);
    // A GAS baseline must carry the baseline code; any other GAS score is a follow-up
    const baseline = windowStart
      ? scores.find(
          (s) => inPeriod(s) && s.date < windowStart && (s.kind === "PROM" || isGasBaseline(s)),
        )
      : undefined;
    const followUps =
      windowStart && windowEnd
        ? scores.filter(
            (s) => inPeriod(s) && within(s.date, windowStart, windowEnd) && !isGasBaseline(s),
          )
        : [];
    const latest = followUps.at(-1);

    const evaluation: GoalEvaluation = {
      text,
      startDate: start,
      startsInPeriod: !!start && within(start, period.start, period.end),
      method,
      actionPlan: plans.length ? plans.join(", ") : undefined,
      windowStart,
      windowEnd,
      baseline:
        summarize(baseline) ??
        (hasGAS && start
          ? {
              date: start,
              label: `GAS ${ASSUMED_GAS_BASELINE} (${GAS_LEVELS[ASSUMED_GAS_BASELINE]?.display}), assumed`,
              assumed: true,
            }
          : undefined),
      followUp: summarize(latest),
    };
    if (latest) {
      // Both raters may score on the latest day: either one meeting the goal counts.
      const results = followUps
        .filter((s) => s.date === latest.date)
        .map((s) => scoreAchieves(s, goal));
      if (results.includes(true)) evaluation.achieved = true;
      else if (results.every((r) => r === false)) evaluation.achieved = false;
      else evaluation.achievementMissing = results.find((r) => typeof r === "string") as string;
    }
    return evaluation;
  });

  const report: PcoMeasureReport = {
    period,
    measures: [],
    goals: evaluations,
    notChecked: NOT_CHECKED,
  };
  const all = (status: MeasureStatus, summary: string, reasons: string[] = []) => {
    report.measures = ([1, 2, 3] as const).map((id) => ({
      id,
      name: MEASURE_NAMES[id],
      status,
      summary,
      reasons,
    }));
    return report;
  };

  // Initial population: 18 or older at the start of the measurement period
  if (!patient?.birthDate) {
    return all("missing-data", "Patient birth date is needed to check age 18 or older.", [
      "Patient birth date",
    ]);
  }
  report.age = ageAt(patient.birthDate as string, period.start);
  if (report.age < 18) return all("not-applicable", "Applies only to patients 18 or older.");

  // Denominator exclusion: died during the measurement period
  const died =
    patient.deceasedBoolean === true ||
    (!!patient.deceasedDateTime &&
      within(day(patient.deceasedDateTime as string), period.start, period.end));
  if (died) return all("excluded", "Excluded: the patient died during the measurement period.");

  report.measures = [measure1(evaluations, period), ...followUpMeasures(evaluations, period)];
  return report;
}

const identified = (g: GoalEvaluation) =>
  g.startsInPeriod && !!g.method && !!g.actionPlan && !!g.baseline;

function missingForIdentification(g: GoalEvaluation, period: { start: string }): string[] {
  const missing: string[] = [];
  if (!g.startDate) missing.push("goal start date");
  else if (!g.startsInPeriod)
    missing.push(`goal start date on or after ${formatDay(period.start)}`);
  if (!g.method) missing.push("a GAS or PROM measure for the goal");
  if (!g.actionPlan) missing.push("an action plan (CarePlan, ServiceRequest or short-term goal)");
  // A GAS goal always has a baseline (recorded, or assumed to be -1), so only a goal measured by
  // PROM alone can lack one
  if (!g.baseline) {
    const what = g.method === "PROM" ? "a baseline PROM score" : "a baseline GAS or PROM score";
    missing.push(g.windowStart ? `${what} before ${formatDay(g.windowStart)}` : what);
  }
  return missing;
}

function measure1(goals: GoalEvaluation[], period: { start: string }): MeasureResult {
  const base = { id: 1 as const, name: MEASURE_NAMES[1] };
  const met = goals.filter(identified);
  if (met.length > 0) {
    const g = met[0] as GoalEvaluation;
    return {
      ...base,
      status: "met",
      summary: `"${shortText(g.text)}" has ${g.method}, a baseline score and an action plan.`,
      reasons: [],
    };
  }
  if (goals.length === 0) {
    return {
      ...base,
      status: "missing-data",
      summary: "No person-centered goal recorded.",
      reasons: ["a person-centered (PCO) goal"],
    };
  }
  // Report the goal that is closest to meeting the measure.
  const closest = goals
    .map((g) => ({ g, missing: missingForIdentification(g, period) }))
    .sort((a, b) => a.missing.length - b.missing.length)[0] as {
    g: GoalEvaluation;
    missing: string[];
  };
  const onlyOutsidePeriod = goals.every((g) => g.startDate && !g.startsInPeriod);
  return {
    ...base,
    status: onlyOutsidePeriod ? "not-met" : "missing-data",
    summary: onlyOutsidePeriod
      ? "No person-centered goal started in the measurement period."
      : `"${shortText(closest.g.text)}" is missing ${closest.missing.length} element${
          closest.missing.length === 1 ? "" : "s"
        }.`,
    reasons: closest.missing.map((m) => `Missing ${m}`),
  };
}

function followUpMeasures(
  goals: GoalEvaluation[],
  period: { end: string },
): [MeasureResult, MeasureResult] {
  const today = period.end;
  const m2 = { id: 2 as const, name: MEASURE_NAMES[2] };
  const m3 = { id: 3 as const, name: MEASURE_NAMES[3] };
  const candidates = goals.filter(identified);

  if (candidates.length === 0) {
    const r: Omit<MeasureResult, "id" | "name"> = {
      status: "missing-data",
      summary: "Needs a goal that meets Goal Identification first.",
      reasons: ["A goal that meets Goal Identification"],
    };
    return [
      { ...m2, ...r },
      { ...m3, ...r },
    ];
  }

  const open = (g: GoalEvaluation) => !!g.windowEnd && g.windowEnd >= today;
  const followedUp = candidates.filter((g) => g.followUp);

  // Measure 2: a follow-up score within 2 weeks to 6 months of the goal's start
  let measure2: MeasureResult;
  if (followedUp.length > 0) {
    const g = followedUp[0] as GoalEvaluation;
    measure2 = {
      ...m2,
      status: "met",
      summary: `Follow-up ${g.followUp?.label} on ${formatDay(g.followUp?.date)} for "${shortText(g.text)}".`,
      reasons: [],
    };
  } else {
    const waiting = candidates.filter(open);
    if (waiting.length > 0) {
      const g = waiting[0] as GoalEvaluation;
      const opens = (g.windowStart ?? "") > today;
      measure2 = {
        ...m2,
        status: "not-yet-due",
        summary: opens
          ? `Follow-up window opens ${formatDay(g.windowStart)}.`
          : `No follow-up score yet; window open until ${formatDay(g.windowEnd)}.`,
        reasons: [
          `A GAS or PROM score from ${formatDay(g.windowStart)} to ${formatDay(g.windowEnd)}`,
        ],
      };
    } else {
      measure2 = {
        ...m2,
        status: "not-met",
        summary: "No GAS or PROM score within 2 weeks to 6 months of the goal's start.",
        reasons: candidates.map(
          (g) =>
            `"${shortText(g.text)}": no score from ${formatDay(g.windowStart)} to ${formatDay(g.windowEnd)}`,
        ),
      };
    }
  }

  // Measure 3: the latest follow-up score meets the goal
  let measure3: MeasureResult;
  if (measure2.status !== "met") {
    measure3 = {
      ...m3,
      status: measure2.status,
      summary: "Needs a follow-up score (Goal Follow-up).",
      reasons: measure2.reasons,
    };
  } else {
    const achieved = followedUp.find((g) => g.achieved === true);
    const undecided = followedUp.filter((g) => g.achievementMissing);
    if (achieved) {
      measure3 = {
        ...m3,
        status: "met",
        summary: `Achieved: ${achieved.followUp?.label} on ${formatDay(achieved.followUp?.date)} for "${shortText(achieved.text)}".`,
        reasons: [],
      };
    } else if (undecided.length > 0) {
      measure3 = {
        ...m3,
        status: "missing-data",
        summary: `Can't tell if "${shortText((undecided[0] as GoalEvaluation).text)}" was achieved.`,
        reasons: undecided.map((g) => `"${shortText(g.text)}": missing ${g.achievementMissing}`),
      };
    } else {
      const g = followedUp[0] as GoalEvaluation;
      const stillOpen = followedUp.some(open);
      measure3 = {
        ...m3,
        status: stillOpen ? "not-yet-due" : "not-met",
        summary: stillOpen
          ? `Latest follow-up ${g.followUp?.label} is below the goal; window open until ${formatDay(g.windowEnd)}.`
          : `Latest follow-up ${g.followUp?.label} on ${formatDay(g.followUp?.date)} is below the goal.`,
        reasons: followedUp.map(
          (f) =>
            `"${shortText(f.text)}": latest follow-up ${f.followUp?.label} on ${formatDay(f.followUp?.date)}`,
        ),
      };
    }
  }
  return [measure2, measure3];
}
