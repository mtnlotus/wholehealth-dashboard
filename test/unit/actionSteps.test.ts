import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import type { PhpData } from "coach-notes";
import { describe, expect, it } from "vitest";
import { planActionSteps } from "../../src/lib/actionSteps";
import { combinePlan, extractPlanBundle, mergePlanBundles } from "../../src/lib/fhirPlanMerge";

const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";

const php = (goals: PhpData["goals"] = []): PhpData =>
  ({ values: [], strengths: [], goals, is_final_session: false }) as PhpData;

const goal = (id: string, text: string): fhirR4.Goal =>
  ({
    resourceType: "Goal",
    id,
    lifecycleStatus: "active",
    description: { text },
    subject: { reference: "Patient/p1" },
  }) as fhirR4.Goal;

const request = (id: string, display: string, extra: Partial<fhirR4.ServiceRequest> = {}) =>
  ({
    resourceType: "ServiceRequest",
    id,
    status: "active",
    intent: "plan",
    code: { coding: [{ system: "http://snomed.info/sct", code: id, display }] },
    subject: { reference: "Patient/p1" },
    ...extra,
  }) as fhirR4.ServiceRequest;

const carePlan = (goals: string[], activities: string[], extra: Partial<fhirR4.CarePlan> = {}) =>
  ({
    resourceType: "CarePlan",
    status: "active",
    intent: "plan",
    subject: { reference: "Patient/p1" },
    goal: goals.map((g) => ({ reference: `Goal/${g}` })),
    activity: activities.map((a) => ({ reference: { reference: `ServiceRequest/${a}` } })),
    ...extra,
  }) as fhirR4.CarePlan;

const bundle = (...resources: fhirR4.Resource[]): fhirR4.Bundle => ({
  resourceType: "Bundle",
  type: "collection",
  entry: [
    { resource: { resourceType: "Patient", id: "p1" } as fhirR4.Patient },
    ...resources.map((resource) => ({ resource })),
  ],
});

describe("planActionSteps", () => {
  it("lists short-term goals, then ServiceRequests for the plan's goals", () => {
    const b = bundle(
      goal("g1", "Walk more"),
      request("sr1", "Walking group", {
        extension: [{ url: PERTAINS_TO_GOAL, valueReference: { reference: "Goal/g1" } }],
        occurrenceTiming: {
          repeat: {
            boundsPeriod: { start: "2026-01-05", end: "2026-03-30" },
            frequency: 2,
            periodUnit: "wk",
          },
        },
      }),
      request("sr2", "Unrelated lab order"),
    );
    const steps = planActionSteps(
      php([
        { text: "Walk more", goal_type: "long-term", lifecycle_status: "active" },
        {
          text: "Walk 10 minutes after lunch",
          goal_type: "short-term",
          lifecycle_status: "active",
        },
      ]),
      b,
    );
    expect(steps.map((s) => [s.source, s.goal.text])).toEqual([
      ["goal", "Walk 10 minutes after lunch"],
      ["service-request", "Walking group"],
    ]);
    expect(steps[1]).toMatchObject({
      goal: { goal_type: "short-term", start_date: "2026-01-05", end_date: "2026-03-30" },
      details: ["Service request · 2× per week", "Supports: Walk more"],
    });
  });

  it("includes a ServiceRequest that a CarePlan for a plan goal lists, once", () => {
    const b = bundle(
      goal("g1", "Feel less anxious"),
      goal("g2", "See friends weekly"),
      request("sr1", "Mindfulness program", {
        status: "revoked",
        note: [{ text: "Trial of mindfulness coaching" }],
      }),
      carePlan(["g1", "g2"], ["sr1"]),
      carePlan(["g1"], ["sr1"], { title: "Second plan" }),
      carePlan(["g1"], ["missing"]),
    );
    const steps = planActionSteps(php(), b);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      source: "service-request",
      goal: { text: "Mindfulness program", lifecycle_status: "cancelled" },
      details: [
        "Service request",
        "Trial of mindfulness coaching",
        "Supports: Feel less anxious; See friends weekly",
      ],
    });
  });

  it("leaves out requests entered in error, for no plan goal, or in a CarePlan entered in error", () => {
    const b = bundle(
      goal("g1", "Sleep better"),
      request("sr1", "Sleep class", { status: "entered-in-error" }),
      request("sr2", "Sleep study"),
      request("sr3", "Diet consult", {
        extension: [{ url: PERTAINS_TO_GOAL, valueReference: { reference: "Goal/other" } }],
      }),
      carePlan(["g1"], ["sr1"]),
      carePlan(["g1"], ["sr2"], { status: "entered-in-error" }),
    );
    expect(planActionSteps(php(), b)).toEqual([]);
  });

  it("shows the PCO IG mindfulness program for both goals of its CarePlan", () => {
    const examples = JSON.parse(
      readFileSync(resolve(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf-8"),
    ) as fhirR4.Bundle;
    const plan = combinePlan(null, extractPlanBundle(examples));
    const requests = plan
      ? planActionSteps(plan.phpData, plan.fhirBundle).filter((s) => s.source === "service-request")
      : [];
    expect(requests).toHaveLength(1);
    expect(requests[0]?.goal).toMatchObject({
      text: "Mindfulness Based Stress Reduction program (regime/therapy)",
      start_date: "2025-02-15",
      end_date: "2025-06-30",
    });
    expect(requests[0]?.details[0]).toBe("Service request · 1× per week");
    expect(requests[0]?.details.at(-1)).toMatch(/^Supports: .+; .+$/);
  });
});

describe("plan bundles keep ServiceRequests a CarePlan lists", () => {
  const b = bundle(
    goal("g1", "Feel less anxious"),
    request("sr1", "Mindfulness program"),
    carePlan(["g1"], ["sr1"]),
  );

  it("keeps them when extracting a plan", () => {
    const types = (extractPlanBundle(b)?.entry ?? []).map((e) => e.resource?.resourceType);
    expect(types).toContain("ServiceRequest");
  });

  it("keeps one copy when the same plan is merged twice", () => {
    const merged = mergePlanBundles([b, structuredClone(b)]);
    const requests = (merged.entry ?? []).filter(
      (e) => e.resource?.resourceType === "ServiceRequest",
    );
    expect(requests).toHaveLength(1);
    const cp = merged.entry?.find((e) => e.resource?.resourceType === "CarePlan")
      ?.resource as fhirR4.CarePlan;
    expect(cp.activity?.[0]?.reference?.reference).toBe(requests[0]?.fullUrl);
  });
});
