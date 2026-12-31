import type { fhirR4 } from "@smile-cdr/fhirts";
import type { Goal, PhpData } from "coach-notes";

const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";

/**
 * One action step in a plan: a short-term goal, or a ServiceRequest for one of the plan's goals.
 * A ServiceRequest is shown as a short-term goal (its code as the text, its status and dates),
 * with `details` saying what it is, how often, and which goals it supports.
 */
export interface ActionStep {
  key: string;
  source: "goal" | "service-request";
  goal: Goal;
  details: string[];
}

/** ServiceRequest.status as a goal lifecycle status, for the status badge. */
const SR_STATUS: Record<string, string> = {
  draft: "draft",
  active: "active",
  "on-hold": "on-hold",
  revoked: "cancelled",
  completed: "completed",
  unknown: "unknown",
};

/** Resolves a reference by the bundle's fullUrls, by Type/id, or by an absolute URL's Type/id. */
function referenceResolver(bundle: fhirR4.Bundle) {
  const byRef = new Map<string, fhirR4.Resource>();
  for (const e of bundle.entry ?? []) {
    const r = e.resource;
    if (!r) continue;
    if (e.fullUrl) byRef.set(e.fullUrl, r);
    if (r.id) byRef.set(`${r.resourceType}/${r.id}`, r);
  }
  return (ref: fhirR4.Reference | undefined) => {
    const value = ref?.reference;
    if (!value) return undefined;
    const parts = value.split("/");
    return (
      byRef.get(value) ?? (parts.length > 2 ? byRef.get(parts.slice(-2).join("/")) : undefined)
    );
  };
}

const day = (d: unknown) => (typeof d === "string" ? d.slice(0, 10) : undefined);

function requestText(sr: fhirR4.ServiceRequest): string {
  const code = sr.code;
  return (
    code?.text ??
    code?.coding?.find((c) => c.display)?.display ??
    sr.note?.[0]?.text ??
    "Service request"
  );
}

function requestPeriod(sr: fhirR4.ServiceRequest): { start?: string; end?: string } {
  const bounds = sr.occurrenceTiming?.repeat?.boundsPeriod;
  if (bounds) return { start: day(bounds.start), end: day(bounds.end) };
  if (sr.occurrencePeriod) {
    return { start: day(sr.occurrencePeriod.start), end: day(sr.occurrencePeriod.end) };
  }
  return { start: day(sr.occurrenceDateTime) ?? day(sr.authoredOn) };
}

const UNIT: Record<string, string> = {
  s: "second",
  min: "minute",
  h: "hour",
  d: "day",
  wk: "week",
  mo: "month",
  a: "year",
};

/** How often a ServiceRequest repeats, e.g. "1× per week" or "2× every 3 days". */
function requestFrequency(sr: fhirR4.ServiceRequest): string | undefined {
  const repeat = sr.occurrenceTiming?.repeat;
  const unit = repeat?.periodUnit ? UNIT[repeat.periodUnit as string] : undefined;
  if (!repeat?.frequency || !unit) return undefined;
  const period = repeat.period ?? 1;
  const every = period === 1 ? `per ${unit}` : `every ${period} ${unit}s`;
  return `${repeat.frequency}× ${every}`;
}

/**
 * A plan's action steps: its short-term goals, then each ServiceRequest that points at one of the
 * plan's goals (pertainsToGoal) or is an activity of a CarePlan for one of them. Requests entered
 * in error, and those of CarePlans entered in error, are left out. Each request is listed once.
 */
export function planActionSteps(
  phpData: PhpData,
  bundle: fhirR4.Bundle | null | undefined,
): ActionStep[] {
  const steps: ActionStep[] = phpData.goals
    .filter((g) => g.goal_type === "short-term")
    .map((goal) => ({ key: `goal:${goal.text}`, source: "goal", goal, details: [] }));
  if (!bundle) return steps;

  const resolve = referenceResolver(bundle);
  const resources = (bundle.entry ?? []).flatMap((e) => (e.resource ? [e.resource] : []));
  const isGoal = (r: fhirR4.Resource | undefined): r is fhirR4.Goal =>
    r?.resourceType === "Goal" && (r as fhirR4.Goal).lifecycleStatus !== "entered-in-error";

  // Each request, with the plan goals it supports, in bundle order
  const goalsFor = new Map<fhirR4.ServiceRequest, Set<fhirR4.Goal>>();
  const link = (sr: fhirR4.ServiceRequest, goals: fhirR4.Goal[]) => {
    if (goals.length === 0 || sr.status === "entered-in-error") return;
    const set = goalsFor.get(sr) ?? new Set();
    for (const g of goals) set.add(g);
    goalsFor.set(sr, set);
  };
  const carePlans = resources.filter(
    (r): r is fhirR4.CarePlan =>
      r.resourceType === "CarePlan" && (r as fhirR4.CarePlan).status !== "entered-in-error",
  );
  for (const r of resources) {
    if (r.resourceType !== "ServiceRequest") continue;
    const sr = r as fhirR4.ServiceRequest;
    const direct = (sr.extension ?? [])
      .filter((x) => x.url === PERTAINS_TO_GOAL)
      .map((x) => resolve(x.valueReference))
      .filter(isGoal);
    const viaCarePlans = carePlans
      .filter((cp) => (cp.activity ?? []).some((a) => resolve(a.reference) === sr))
      .flatMap((cp) => (cp.goal ?? []).map(resolve).filter(isGoal));
    link(sr, [...direct, ...viaCarePlans]);
  }

  let n = 0;
  for (const [sr, goals] of goalsFor) {
    const { start, end } = requestPeriod(sr);
    const supports = [...goals].flatMap((g) => (g.description?.text ? [g.description.text] : []));
    const frequency = requestFrequency(sr);
    const notes = (sr.note ?? []).flatMap((note) =>
      note.text && note.text !== requestText(sr) ? [note.text] : [],
    );
    steps.push({
      key: `service-request:${sr.id ?? n++}:${requestText(sr)}`,
      source: "service-request",
      goal: {
        text: requestText(sr),
        goal_type: "short-term",
        lifecycle_status: SR_STATUS[sr.status ?? ""] ?? "active",
        start_date: start,
        end_date: end,
      },
      details: [
        frequency ? `Service request · ${frequency}` : "Service request",
        ...notes,
        ...(supports.length > 0 ? [`Supports: ${supports.join("; ")}`] : []),
      ],
    });
  }
  return steps;
}
