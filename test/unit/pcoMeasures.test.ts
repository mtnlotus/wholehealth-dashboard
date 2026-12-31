import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import { combinePlan, extractPlanBundle } from "../../src/lib/fhirPlanMerge";
import {
  MEASUREMENT_PERIODS,
  type MeasureStatus,
  evaluatePcoMeasures,
} from "../../src/lib/pcoMeasures";

// Synthetic, de-identified data only.
const TODAY = new Date("2026-06-30T12:00:00Z");
const PCO = "http://hl7.org/fhir/us/pco/StructureDefinition/";
const GOAL_TYPE = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/goal-type";

const patient = (extra: Partial<fhirR4.Patient> = {}): fhirR4.Patient =>
  ({ resourceType: "Patient", id: "p1", birthDate: "1970-01-01", ...extra }) as fhirR4.Patient;

const goal = (id: string, startDate: string | undefined, extra: Partial<fhirR4.Goal> = {}) =>
  ({
    resourceType: "Goal",
    id,
    meta: { profile: [`${PCO}pco-gas-goal-profile`] },
    lifecycleStatus: "active",
    description: { text: `Goal ${id}` },
    subject: { reference: "Patient/p1" },
    category: [{ coding: [{ system: GOAL_TYPE, code: "long-term" }] }],
    ...(startDate && { startDate }),
    ...extra,
  }) as fhirR4.Goal;

const step = (id: string, startDate: string) =>
  goal(id, startDate, { category: [{ coding: [{ system: GOAL_TYPE, code: "short-term" }] }] });

const GAS_CODE = { "-1": "LA34483-0", "0": "LA34481-4", "1": "LA34480-6" } as const;

const gas = (goalId: string, date: string, level: -1 | 0 | 1, extra = {}, code = "107333-7") =>
  ({
    resourceType: "Observation",
    status: "final",
    code: { coding: [{ system: "http://loinc.org", code }] },
    focus: [{ reference: `Goal/${goalId}` }],
    effectiveDateTime: date,
    valueCodeableConcept: { coding: [{ system: "http://loinc.org", code: GAS_CODE[level] }] },
    ...extra,
  }) as fhirR4.Observation;

/** A GAS baseline score (LOINC 112296-9), the only GAS code that counts as a baseline. */
const gasBaseline = (goalId: string, date: string, level: -1 | 0 | 1, extra = {}) =>
  gas(goalId, date, level, extra, "112296-9");

const gad7 = (goalId: string, date: string, value: number) =>
  ({
    resourceType: "Observation",
    status: "final",
    code: { coding: [{ system: "http://loinc.org", code: "70274-6" }] },
    focus: [{ reference: `Goal/${goalId}` }],
    effectiveDateTime: date,
    valueQuantity: { value },
  }) as fhirR4.Observation;

const carePlan = (...goalIds: string[]) =>
  ({
    resourceType: "CarePlan",
    status: "active",
    intent: "plan",
    subject: { reference: "Patient/p1" },
    goal: goalIds.map((id) => ({ reference: `Goal/${id}` })),
  }) as fhirR4.CarePlan;

const bundle = (...resources: fhirR4.Resource[]): fhirR4.Bundle => ({
  resourceType: "Bundle",
  type: "collection",
  entry: resources.map((resource, i) => ({ fullUrl: `resource:${i}`, resource })),
});

const statuses = (b: fhirR4.Bundle): MeasureStatus[] =>
  evaluatePcoMeasures(b, TODAY).measures.map((m) => m.status);

describe("evaluatePcoMeasures", () => {
  it("meets all three measures with a baseline, a follow-up at Expected, and an action step", () => {
    const report = evaluatePcoMeasures(
      bundle(
        patient(),
        goal("g1", "2026-03-01"),
        step("s1", "2026-03-01"),
        gasBaseline("g1", "2026-03-01", -1),
        gas("g1", "2026-04-01", 0),
      ),
      TODAY,
    );
    // The default period is 3 years
    expect(report.period).toEqual({ start: "2023-06-30", end: "2026-06-30" });
    expect(report.age).toBe(53); // at the period start, as the CQL measures it
    expect(report.measures.map((m) => m.status)).toEqual(["met", "met", "met"]);
    expect(report.goals[0]).toMatchObject({
      method: "GAS",
      actionPlan: "1 short-term goal",
      windowStart: "2026-03-15",
      windowEnd: "2026-08-30",
      baseline: { date: "2026-03-01", label: "GAS -1 (Less than expected)" },
      followUp: { date: "2026-04-01", label: "GAS 0 (Expected outcome)" },
      achieved: true,
    });
  });

  it("counts any short-term goal as the action plan, whatever its dates or status", () => {
    const late = { ...step("s1", "2026-06-01"), lifecycleStatus: "cancelled" } as fhirR4.Goal;
    const b = bundle(patient(), goal("g1", "2026-03-01"), late, gasBaseline("g1", "2026-03-01", 0));
    expect(evaluatePcoMeasures(b, TODAY).goals[0]?.actionPlan).toBe("1 short-term goal");
  });

  it("counts only a GAS score with the baseline code as a baseline; others are follow-ups", () => {
    // A follow-up-coded rating on the start day isn't a baseline, so -1 is assumed
    const noBaseline = evaluatePcoMeasures(
      bundle(
        patient(),
        goal("g1", "2026-03-01"),
        step("s1", "2026-03-01"),
        gas("g1", "2026-03-01", 0),
      ),
      TODAY,
    );
    expect(noBaseline.goals[0]?.baseline).toEqual({
      date: "2026-03-01",
      label: "GAS -1 (Less than expected), assumed",
      assumed: true,
    });
    expect(noBaseline.measures[0]?.status).toBe("met");

    // A baseline-coded score in the follow-up window isn't a follow-up
    const lateBaseline = evaluatePcoMeasures(
      bundle(
        patient(),
        goal("g1", "2026-03-01"),
        step("s1", "2026-03-01"),
        gasBaseline("g1", "2026-03-01", -1),
        gasBaseline("g1", "2026-04-01", 0),
      ),
      TODAY,
    );
    expect(lateBaseline.goals[0]?.followUp).toBeUndefined();
  });

  it("counts a CarePlan that lists the goal as its action plan", () => {
    const b = bundle(
      patient(),
      goal("g1", "2026-03-01"),
      carePlan("g1"),
      gasBaseline("g1", "2026-03-01", 0),
      gas("g1", "2026-04-01", 1),
    );
    expect(statuses(b)).toEqual(["met", "met", "met"]);
    expect(evaluatePcoMeasures(b, TODAY).goals[0]?.actionPlan).toBe("CarePlan");
  });

  it("counts one CarePlan as the action plan for every goal it lists", () => {
    const b = bundle(
      patient(),
      goal("g1", "2026-03-01"),
      goal("g2", "2026-03-15"),
      carePlan("g1", "g2"),
      gas("g1", "2026-04-01", 0),
      gas("g2", "2026-04-15", 1),
    );
    const report = evaluatePcoMeasures(b, TODAY);
    expect(report.goals.map((g) => g.actionPlan)).toEqual(["CarePlan", "CarePlan"]);
    expect(report.measures[0]?.status).toBe("met");
  });

  it("says what's missing for Goal Identification", () => {
    const report = evaluatePcoMeasures(
      bundle(patient(), goal("g1", "2026-03-01"), gas("g1", "2026-03-20", 0)),
      TODAY,
    );
    expect(report.measures[0]?.status).toBe("missing-data");
    // A GAS goal never lacks a baseline: -1 is assumed when none is recorded
    expect(report.measures[0]?.reasons).toEqual([
      "Missing an action plan (CarePlan, ServiceRequest or short-term goal)",
    ]);
    expect(report.measures[1]?.status).toBe("missing-data");
  });

  it("needs a recorded baseline for a goal measured only by PROM", () => {
    const promOnly = goal("g1", "2026-03-01", {
      meta: { profile: [`${PCO}pco-prom-goal-profile`] },
      target: [{ measure: { coding: [{ system: "http://loinc.org", code: "70274-6" }] } }],
    } as Partial<fhirR4.Goal>);
    const report = evaluatePcoMeasures(
      bundle(patient(), promOnly, step("s1", "2026-03-01"), gad7("g1", "2026-04-01", 9)),
      TODAY,
    );
    expect(report.goals[0]?.method).toBe("PROM");
    expect(report.measures[0]?.reasons).toEqual([
      "Missing a baseline PROM score before Mar 15, 2026",
    ]);
  });

  it("needs a goal start date", () => {
    const report = evaluatePcoMeasures(bundle(patient(), goal("g1", undefined)), TODAY);
    expect(report.measures[0]?.reasons).toContain("Missing goal start date");
  });

  it("needs the patient's birth date", () => {
    const report = evaluatePcoMeasures(bundle(patient({ birthDate: undefined })), TODAY);
    expect(report.measures.every((m) => m.status === "missing-data")).toBe(true);
    expect(report.measures[0]?.reasons).toEqual(["Patient birth date"]);
  });

  it("isn't due yet when follow-up hasn't opened", () => {
    const b = bundle(
      patient(),
      goal("g1", "2026-06-25"),
      step("s1", "2026-06-25"),
      gasBaseline("g1", "2026-06-25", -1),
    );
    const report = evaluatePcoMeasures(b, TODAY);
    expect(report.measures.map((m) => m.status)).toEqual(["met", "not-yet-due", "not-yet-due"]);
    expect(report.measures[1]?.summary).toBe("Follow-up window opens Jul 9, 2026.");
  });

  it("isn't met when follow-up closed with no score", () => {
    const b = bundle(
      patient(),
      goal("g1", "2025-08-01"),
      step("s1", "2025-08-01"),
      gasBaseline("g1", "2025-08-01", -1),
    );
    expect(statuses(b)).toEqual(["met", "not-met", "not-met"]);
  });

  it("judges achievement by the latest follow-up score", () => {
    const base = [patient(), goal("g1", "2025-08-01"), step("s1", "2025-08-01")];
    const b = bundle(
      ...base,
      gasBaseline("g1", "2025-08-01", -1),
      gas("g1", "2025-09-01", 0),
      gas("g1", "2025-10-01", -1),
    );
    expect(statuses(b)).toEqual(["met", "met", "not-met"]);
  });

  it("checks a PROM score against the goal's target and comparator", () => {
    const promGoal = (comparator?: "<=" | "<", value?: number) =>
      goal("g1", "2026-03-01", {
        meta: { profile: [`${PCO}pco-prom-goal-profile`] },
        target: [
          {
            measure: { coding: [{ system: "http://loinc.org", code: "70274-6" }] },
            ...(value !== undefined && { detailQuantity: { value, comparator } }),
          },
        ],
      } as Partial<fhirR4.Goal>);
    const scores = [gad7("g1", "2026-03-01", 15), gad7("g1", "2026-05-01", 10)];

    const met = evaluatePcoMeasures(
      bundle(patient(), promGoal("<=", 10), step("s1", "2026-03-01"), ...scores),
      TODAY,
    );
    expect(met.measures.map((m) => m.status)).toEqual(["met", "met", "met"]);
    expect(met.goals[0]?.method).toBe("PROM");

    const below = bundle(patient(), promGoal("<", 10), step("s1", "2026-03-01"), ...scores);
    expect(statuses(below)[2]).toBe("not-yet-due"); // window open until 2026-08-30

    const noTarget = evaluatePcoMeasures(
      bundle(patient(), promGoal(), step("s1", "2026-03-01"), ...scores),
      TODAY,
    );
    expect(noTarget.measures[2]?.status).toBe("missing-data");
    expect(noTarget.measures[2]?.reasons[0]).toMatch(/PROM target value/);
  });

  it("doesn't apply under 18 and excludes a patient who died in the period", () => {
    expect(statuses(bundle(patient({ birthDate: "2010-01-01" })))).toEqual([
      "not-applicable",
      "not-applicable",
      "not-applicable",
    ]);
    expect(statuses(bundle(patient({ deceasedDateTime: "2026-01-15" })))[0]).toBe("excluded");
  });

  it("ignores scores entered in error and goals that started before the period", () => {
    const b = bundle(
      patient(),
      goal("g1", "2026-03-01"),
      step("s1", "2026-03-01"),
      gas("g1", "2026-04-01", 0, { status: "entered-in-error" }),
    );
    expect(evaluatePcoMeasures(b, TODAY).goals[0]?.followUp).toBeUndefined();
    expect(statuses(b)[1]).toBe("not-yet-due");

    const old = bundle(patient(), goal("g1", "2023-01-01"), step("s1", "2023-01-01"));
    expect(evaluatePcoMeasures(old, TODAY).measures[0]?.status).toBe("not-met");
  });

  it("measures over the chosen period", () => {
    // A goal started 8 months before today, followed up a month later
    const b = bundle(
      patient(),
      goal("g1", "2025-10-30"),
      step("s1", "2025-10-30"),
      gas("g1", "2025-12-01", 0),
    );
    const over = (months: number) => evaluatePcoMeasures(b, TODAY, months);
    expect(over(6).period).toEqual({ start: "2025-12-30", end: "2026-06-30" });
    expect(over(6).measures[0]?.status).toBe("not-met");
    expect(over(12).measures.map((m) => m.status)).toEqual(["met", "met", "met"]);
    // Month ends stay in their month
    const yearEnd = new Date("2026-12-31T12:00:00Z");
    expect(evaluatePcoMeasures(b, yearEnd, 6).period.start).toBe("2026-06-30");
    expect(evaluatePcoMeasures(b, new Date("2028-02-29T12:00:00Z"), 12).period.start).toBe(
      "2027-02-28",
    );
    expect(MEASUREMENT_PERIODS.map((p) => p.label)).toEqual([
      "6 months",
      "1 year",
      "2 years",
      "3 years",
    ]);
  });

  it("follows the PCO IG examples, including Type/id references", () => {
    const examples = JSON.parse(
      readFileSync(resolve(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf-8"),
    ) as fhirR4.Bundle;
    const today = new Date("2025-08-01T00:00:00Z");
    const report = evaluatePcoMeasures(examples, today);
    const promGoal = report.goals.find((g) => g.method === "PROM");
    const gasGoals = report.goals.filter((g) => g.method === "GAS");

    // The anxiety goal has the CarePlan, a GAD-7 baseline of 15 and a follow-up of 10, which
    // doesn't meet its target of under 10; follow-up stays open until Oct 21
    expect(promGoal).toMatchObject({
      actionPlan: "CarePlan",
      baseline: { date: "2025-04-22", label: "GAD-7 15" },
      followUp: { date: "2025-07-15", label: "GAD-7 10" },
      achieved: false,
    });
    // The social-connections goal (with GAS extensions) shares the CarePlan and reaches Expected
    expect(gasGoals[0]).toMatchObject({
      actionPlan: "CarePlan",
      followUp: { date: "2025-04-17", label: "GAS 0 (Expected outcome)" },
      achieved: true,
    });
    expect(report.measures.map((m) => m.status)).toEqual(["met", "met", "met"]);

    // Loaded as the app loads a plan, the CarePlan is kept and the measures are the same
    const loaded = combinePlan(null, extractPlanBundle(examples))?.fhirBundle as fhirR4.Bundle;
    const inApp = evaluatePcoMeasures(loaded, today);
    expect(inApp.measures.map((m) => m.status)).toEqual(["met", "met", "met"]);
    expect(inApp.goals).toHaveLength(2);
  });
});
