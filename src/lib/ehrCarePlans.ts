import type { fhirR4 } from "@smile-cdr/fhirts";
import { carePlanSearchUrls } from "../config/fhirServers";
import { searchAll } from "./fhirSearch";

/** Most CarePlans to load per search, across all result pages. */
export const MAX_EHR_CAREPLANS = 100;

type FetchPage = (url: string) => Promise<{ resourceType: "Bundle" }>;

const ACTIVE = new Set(["active"]);

/**
 * The patient's CarePlans, most recent first, each once: Epic needs one search per category (see
 * carePlanSearchUrls), and a care plan can be in more than one. A search that fails is skipped,
 * as long as another succeeds; if every one fails, the first error is thrown.
 */
export async function searchCarePlans(
  fetchPage: FetchPage,
  iss: string | undefined,
  patientId: string,
  activeOnly: boolean,
): Promise<fhirR4.CarePlan[]> {
  const results = await Promise.allSettled(
    carePlanSearchUrls(iss, patientId, activeOnly).map((url) =>
      searchAll(fetchPage as never, url, MAX_EHR_CAREPLANS),
    ),
  );
  const found = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (found.length === 0) {
    const failed = results.find((r) => r.status === "rejected") as
      | PromiseRejectedResult
      | undefined;
    throw failed?.reason ?? new Error("CarePlan search failed");
  }

  const byId = new Map<string, fhirR4.CarePlan>();
  const plans: fhirR4.CarePlan[] = [];
  for (const r of found.flat()) {
    if (r.resourceType !== "CarePlan") continue;
    const plan = r as fhirR4.CarePlan;
    if (activeOnly && !ACTIVE.has(plan.status ?? "")) continue;
    if (plan.id) {
      if (byId.has(plan.id)) continue;
      byId.set(plan.id, plan);
    }
    plans.push(plan);
  }
  const start = (p: fhirR4.CarePlan) => (p.period?.start ?? p.created ?? "") as string;
  return plans.sort((a, b) => start(b).localeCompare(start(a)));
}

/** The id in a reference to `type`, relative ("Goal/1") or absolute (".../Goal/1"). */
export function referenceId(ref: string | undefined, type: string): string | undefined {
  if (!ref) return undefined;
  const parts = ref.split("/");
  const i = parts.lastIndexOf(type);
  return i >= 0 ? parts[i + 1] : undefined;
}

/** The CarePlans, not entered in error, whose goals include one of `goalIds`. */
export function carePlansForGoals(
  carePlans: fhirR4.CarePlan[],
  goalIds: Set<string>,
): fhirR4.CarePlan[] {
  return carePlans.filter(
    (cp) =>
      cp.status !== "entered-in-error" &&
      (cp.goal ?? []).some((g) => goalIds.has(referenceId(g.reference, "Goal") ?? "")),
  );
}

/** The ids of the ServiceRequests that CarePlans list as activities, each once. */
export function activityRequestIds(carePlans: fhirR4.CarePlan[]): string[] {
  const ids = carePlans.flatMap((cp) =>
    (cp.activity ?? []).flatMap((a) => {
      const id = referenceId(a.reference?.reference, "ServiceRequest");
      return id ? [id] : [];
    }),
  );
  return [...new Set(ids)];
}

/** Most ServiceRequests to read for the care plans' activities. */
export const MAX_ACTIVITY_REQUESTS = 50;

/**
 * Read ServiceRequests by id. A read is used rather than a search because EHRs (e.g. Epic)
 * restrict ServiceRequest searches by category. A read that fails, or that returns something
 * else, is skipped.
 */
export async function readServiceRequests(
  read: (url: string) => Promise<unknown>,
  ids: string[],
): Promise<fhirR4.ServiceRequest[]> {
  const results = await Promise.allSettled(
    ids
      .slice(0, MAX_ACTIVITY_REQUESTS)
      .map((id) => read(`ServiceRequest/${encodeURIComponent(id)}`)),
  );
  return results.flatMap((r) =>
    r.status === "fulfilled" &&
    (r.value as fhirR4.Resource | undefined)?.resourceType === "ServiceRequest"
      ? [r.value as fhirR4.ServiceRequest]
      : [],
  );
}
