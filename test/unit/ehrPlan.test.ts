import { readFileSync } from "node:fs";
import path from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import { planActionSteps } from "../../src/lib/actionSteps";
import { buildEhrPlanBundle, fetchEhrPlanInputs, minimalPatient } from "../../src/lib/ehrPlan";
import {
  combinePlan,
  mergePlanBundles,
  observationInGoalWindow,
} from "../../src/lib/fhirPlanMerge";
import { evaluatePcoMeasures } from "../../src/lib/pcoMeasures";
import { withoutDanglingReferences } from "../../src/lib/sharePlan";

const pco = JSON.parse(
  readFileSync(path.join(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf8"),
) as fhirR4.Bundle;

const all = (pco.entry ?? []).map((e) => e.resource as fhirR4.Resource);
const byId = <T extends fhirR4.Resource>(id: string) =>
  structuredClone(all.find((r) => r.id === id)) as T;
const ofType = <T extends fhirR4.Resource>(type: string) =>
  all.filter((r) => r.resourceType === type).map((r) => structuredClone(r) as T);

const patient = byId<fhirR4.Patient>("pcoPatientJones");
const anxietyGoal = byId<fhirR4.Goal>("pcoGoalAnxietyExample"); // GAD-7 target, started 2025-04-22
const ids = (b: fhirR4.Bundle | null) => (b?.entry ?? []).map((e) => e.resource?.id);

/** A GAD-7 score as an EHR records it: no PCO profile and no focus. */
const gad7 = (id: string, date: string, value: number): fhirR4.Observation =>
  ({
    resourceType: "Observation",
    id,
    status: "final",
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/observation-category",
            code: "survey",
          },
        ],
      },
    ],
    code: { coding: [{ system: "http://loinc.org", code: "70274-6", display: "GAD-7 total" }] },
    subject: { reference: "Patient/pcoPatientJones" },
    effectiveDateTime: date,
    valueQuantity: { value, system: "http://unitsofmeasure.org", code: "{score}" },
  }) as fhirR4.Observation;

// An Epic-style clinical goal, not a PCO goal
const clinicalGoal = {
  resourceType: "Goal",
  id: "epic-a1c",
  lifecycleStatus: "active",
  description: { text: "HbA1c below 7%" },
  subject: { reference: "Patient/pcoPatientJones" },
} as fhirR4.Goal;

describe("minimalPatient", () => {
  it("keeps only the id, name, gender and birth date (and death, when recorded)", () => {
    const p = minimalPatient({
      ...patient,
      identifier: [{ value: "MRN-1" }],
      address: [{ city: "X" }],
    } as fhirR4.Patient);
    expect(Object.keys(p).sort()).toEqual(["birthDate", "gender", "id", "name", "resourceType"]);
  });

  it("keeps whether the patient has died, for the quality measures", () => {
    const p = minimalPatient({ ...patient, deceasedDateTime: "2026-01-15" } as fhirR4.Patient);
    expect(p.deceasedDateTime).toBe("2026-01-15");
  });
});

describe("buildEhrPlanBundle", () => {
  const observations = ofType<fhirR4.Observation>("Observation");

  it("keeps PCO goals and their assessments, minimizing the Patient", () => {
    const bundle = buildEhrPlanBundle({
      patient,
      goals: ofType<fhirR4.Goal>("Goal"),
      observations,
    });
    const kept = ids(bundle);
    expect(kept).toContain("pcoGoalAnxietyExample");
    expect(kept).toContain("pcoGoalSocialConnectionsWithGAS");
    // Every PCO example observation is about a kept goal or is What Matters / MAP content
    for (const obs of observations) expect(kept).toContain(obs.id);
    const p = bundle?.entry?.[0].resource as fhirR4.Patient;
    expect(p.resourceType).toBe("Patient");
    expect(p.identifier).toBeUndefined();
  });

  it("leaves out non-PCO goals and anything entered in error", () => {
    const bundle = buildEhrPlanBundle({
      goals: [
        anxietyGoal,
        clinicalGoal,
        {
          ...byId<fhirR4.Goal>("pcoGoalSocialConnectionsWithGAS"),
          lifecycleStatus: "entered-in-error",
        },
      ],
      observations: [{ ...gad7("err", "2025-05-01", 12), status: "entered-in-error" }],
    });
    expect(ids(bundle)).toEqual(["pcoGoalAnxietyExample"]);
  });

  it("drops goal assessments whose goal is not in the plan", () => {
    // The social connections goal is not given, so its GAS, readiness and barriers go too
    const bundle = buildEhrPlanBundle({ goals: [anxietyGoal], observations });
    const kept = ids(bundle);
    expect(kept).not.toContain("pcoGASScorePractitionerFollowupExample");
    expect(kept).not.toContain("pcoReadinessAssessmentImportance");
    expect(kept).not.toContain("pcoBarrierAnxietyCodedValue");
    expect(kept).toContain("pcoPROMScoreAnxietyFollowUp");
    expect(kept).toContain("pcoWhatMattersFoodExampleNowRating"); // What Matters stays
  });

  it("keeps an unfocused PROM score only within a goal's time span", () => {
    const bundle = buildEhrPlanBundle({
      goals: [anxietyGoal],
      observations: [
        gad7("baseline", "2025-03-01T09:00:00Z", 16), // within 90 days before the start
        gad7("followup", "2025-08-01T09:00:00Z", 9),
        gad7("old", "2023-01-10T09:00:00Z", 4), // long before the goal
      ],
    });
    expect(ids(bundle)).toEqual(["pcoGoalAnxietyExample", "baseline", "followup"]);
  });

  it("matches PROM scores to the measures of goals from the notes", () => {
    const bundle = buildEhrPlanBundle({
      goals: [],
      observations: [gad7("followup", "2025-08-01T09:00:00Z", 9)],
      notesGoals: [anxietyGoal],
    });
    expect(ids(bundle)).toEqual(["followup"]);
  });

  it("leaves out PROM scores no goal measures", () => {
    const phq9 = gad7("phq9", "2025-08-01", 5);
    phq9.code = { coding: [{ system: "http://loinc.org", code: "44261-6" }] };
    expect(buildEhrPlanBundle({ goals: [anxietyGoal], observations: [phq9] })?.entry).toHaveLength(
      1,
    );
  });

  it("returns null with no plan resources", () => {
    expect(buildEhrPlanBundle({ patient, goals: [clinicalGoal], observations: [] })).toBeNull();
  });
});

describe("observationInGoalWindow", () => {
  it("needs the goal's measure and a date from 90 days before its start", () => {
    expect(observationInGoalWindow(gad7("a", "2025-01-22", 1), anxietyGoal)).toBe(true);
    expect(observationInGoalWindow(gad7("b", "2025-01-21", 1), anxietyGoal)).toBe(false);
    const other = gad7("c", "2025-06-01", 1);
    other.code = { coding: [{ system: "http://loinc.org", code: "44261-6" }] };
    expect(observationInGoalWindow(other, anxietyGoal)).toBe(false);
  });
});

describe("fetchEhrPlanInputs", () => {
  const searchBundle = (resources: fhirR4.Resource[]) => ({
    resourceType: "Bundle" as const,
    entry: resources.map((resource) => ({ resource })),
  });

  it("queries goals, survey observations and the goals' measures", async () => {
    const urls: string[] = [];
    const inputs = await fetchEhrPlanInputs(
      async (url) => {
        urls.push(url);
        if (url.startsWith("Goal?")) return searchBundle([anxietyGoal, clinicalGoal]);
        if (url.includes("category=survey")) return searchBundle([gad7("s", "2025-06-01", 8)]);
        return searchBundle([gad7("s", "2025-06-01", 8), gad7("m", "2025-07-01", 7)]);
      },
      "p1",
      [],
      { goals: true, observations: true },
    );
    expect(urls).toEqual([
      "Goal?patient=p1",
      "Observation?patient=p1&category=survey",
      `Observation?patient=p1&code=${encodeURIComponent("http://loinc.org|70274-6")}`,
    ]);
    expect(inputs.goals).toHaveLength(2);
    expect(inputs.observations.map((o) => o.id)).toEqual(["s", "s", "m"]); // de-duplicated later
  });

  it("skips searches without a scope and survives a failed search", async () => {
    const urls: string[] = [];
    const inputs = await fetchEhrPlanInputs(
      async (url) => {
        urls.push(url);
        throw new Error("403");
      },
      "p1",
      [anxietyGoal],
      { goals: false, observations: true },
    );
    expect(urls.some((u) => u.startsWith("Goal?"))).toBe(false);
    expect(inputs.observations).toEqual([]);
  });
});

describe("merging the EHR plan with the notes", () => {
  // The notes restate the follow-up GAD-7 the EHR recorded (same day and value), as a PCO PROM
  // score focused on the notes' copy of the goal
  const notesScore = {
    ...byId<fhirR4.Observation>("pcoPROMScoreAnxietyFollowUp"),
    id: undefined,
    effectiveDateTime: "2025-07-15",
  } as fhirR4.Observation;
  const notes = {
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { fullUrl: "resource:0", resource: { ...patient, id: undefined } },
      { fullUrl: "resource:1", resource: { ...anxietyGoal, id: undefined } },
      { fullUrl: "resource:2", resource: { ...notesScore, focus: [{ reference: "resource:1" }] } },
    ],
  } as fhirR4.Bundle;
  const ehr = buildEhrPlanBundle({
    patient,
    goals: [anxietyGoal],
    observations: [gad7("ehr-followup", "2025-07-15T13:15:00Z", 10)],
  });
  const merged = mergePlanBundles([ehr, notes]);
  const observations = (merged.entry ?? [])
    .map((e) => e.resource)
    .filter((r): r is fhirR4.Observation => r?.resourceType === "Observation");

  it("keeps the EHR's copy of a measurement both record", () => {
    expect(observations.map((o) => o.id)).toEqual(["ehr-followup"]);
  });

  it("links an unfocused PROM score to the goal that measures it", () => {
    const goalUrl = merged.entry?.find((e) => e.resource?.resourceType === "Goal")?.fullUrl;
    expect(observations[0].focus).toEqual([{ reference: goalUrl }]);
  });

  it("reads the EHR's score as the goal's outcome measure", () => {
    const plan = combinePlan(null, ehr);
    const prom = plan?.phpData.goals[0].prom_scores?.[0];
    expect(prom?.value).toBe(10);
    expect(prom?.code).toBe("70274-6");
  });

  it("keeps the same rating of two What Matters areas apart", () => {
    const panel = (id: string, area: string) =>
      ({
        resourceType: "Observation",
        id,
        status: "final",
        code: { coding: [{ system: "urn:area", code: area }] },
        effectiveDateTime: "2025-02-14",
        hasMember: [{ reference: `Observation/${id}-now` }],
      }) as fhirR4.Observation;
    const rating = (id: string) =>
      ({
        resourceType: "Observation",
        id: `${id}-now`,
        status: "final",
        code: { coding: [{ system: "urn:rating", code: "now-rating" }] },
        effectiveDateTime: "2025-02-14",
        valueInteger: 3,
      }) as fhirR4.Observation;
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        panel("food", "nourishment"),
        rating("food"),
        panel("rel", "relationships"),
        rating("rel"),
      ].map((resource) => ({ resource })),
    } as fhirR4.Bundle;
    expect(mergePlanBundles([bundle]).entry).toHaveLength(4);
    // A second copy of the whole bundle adds nothing
    expect(mergePlanBundles([bundle, structuredClone(bundle)]).entry).toHaveLength(4);
  });

  it("keeps the same GAS score on two goals apart", () => {
    const gas = byId<fhirR4.Observation>("pcoGASScorePractitionerFollowupExample");
    const other = { ...byId<fhirR4.Goal>("pcoGoalSocialConnectionsWithGAS"), id: "g2" };
    other.description = { text: "Another goal" };
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        byId("pcoGoalSocialConnectionsWithGAS"),
        other,
        gas,
        { ...gas, id: "gas2", focus: [{ reference: "Goal/g2" }] },
      ].map((resource) => ({ resource })),
    } as fhirR4.Bundle;
    expect(mergePlanBundles([bundle]).entry).toHaveLength(4);
  });
});

describe("withoutDanglingReferences", () => {
  const bundle = {
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { fullUrl: "resource:0", resource: { resourceType: "Patient", id: "p1" } },
      {
        fullUrl: "resource:1",
        resource: {
          ...clinicalGoal,
          expressedBy: { reference: "Practitioner/dr1", display: "Dr. Example" },
          addresses: [{ reference: "Observation/left-out" }],
          contained: [{ resourceType: "Basic", id: "c1" }],
          outcomeReference: [{ reference: "#c1" }],
        },
      },
      {
        fullUrl: "resource:2",
        resource: {
          resourceType: "ServiceRequest",
          status: "active",
          intent: "plan",
          subject: { reference: "Patient/p1" },
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal",
              valueReference: { reference: "Goal/not-shared" },
            },
          ],
        },
      },
    ],
  } as fhirR4.Bundle;
  const out = withoutDanglingReferences(bundle);
  const goal = out.entry?.[1].resource as fhirR4.Goal;
  const sr = out.entry?.[2].resource as fhirR4.ServiceRequest;

  it("points references at their entries' fullUrls", () => {
    expect(goal.subject?.reference).toBe("resource:0");
    expect(sr.subject?.reference).toBe("resource:0");
  });

  it("drops references to resources not in the bundle, keeping their display", () => {
    expect(goal.expressedBy).toEqual({ display: "Dr. Example" });
    expect(goal.addresses).toBeUndefined();
  });

  it("drops an extension left without a value", () => {
    expect(sr.extension).toBeUndefined();
  });

  it("keeps contained references and leaves its input alone", () => {
    expect(goal.outcomeReference).toEqual([{ reference: "#c1" }]);
    expect((bundle.entry?.[1].resource as fhirR4.Goal).addresses).toHaveLength(1);
  });
});

describe("withoutDanglingReferences in a CarePlan", () => {
  it("drops an activity's reference to a resource that isn't shared", () => {
    const out = withoutDanglingReferences({
      resourceType: "Bundle",
      type: "collection",
      entry: [
        { fullUrl: "resource:0", resource: { resourceType: "Patient" } as fhirR4.Patient },
        {
          fullUrl: "resource:1",
          resource: {
            resourceType: "CarePlan",
            status: "active",
            intent: "plan",
            subject: { reference: "resource:0" },
            activity: [
              { reference: { reference: "ServiceRequest/left-out" } },
              { reference: { reference: "ServiceRequest/also-out", display: "Walking group" } },
            ],
          } as fhirR4.CarePlan,
        },
      ],
    });
    const cp = out.entry?.[1]?.resource as fhirR4.CarePlan;
    expect(cp.activity).toEqual([{ reference: { display: "Walking group" } }]);
    expect(cp.subject.reference).toBe("resource:0");
  });
});

describe("EHR lifestyle goals", () => {
  // Synthetic, de-identified: patient goals as the Epic sandbox returns them, locally coded
  const epicGoal = (id: string, category: string, text: string): fhirR4.Goal =>
    ({
      resourceType: "Goal",
      id,
      lifecycleStatus: "active",
      category: [
        {
          coding: [
            {
              system: "urn:oid:1.2.840.114350.1.13.0.1.7.4.698084.3",
              code: "1",
              display: category,
            },
          ],
          text: category,
        },
      ],
      description: { text },
      startDate: "2026-06-01",
      subject: { reference: `Patient/${patient.id}` },
    }) as fhirR4.Goal;

  it("join the plan and the quality measures; other EHR goals don't", () => {
    const goals = [
      epicGoal("lifestyle", "Lifestyle", "Walk 30 minutes a day"),
      epicGoal("diet", "Diet", "Eat 5 servings of vegetables"),
      epicGoal("exercise", "Exercise", "Swim twice a week"),
      epicGoal("clinical", "Clinical", "HbA1c below 7%"),
    ];
    const bundle = buildEhrPlanBundle({ patient, goals, observations: [] });
    expect(ids(bundle).filter((id) => id !== patient.id)).toEqual([
      "lifestyle",
      "diet",
      "exercise",
    ]);

    const report = evaluatePcoMeasures(bundle as fhirR4.Bundle, new Date("2026-12-31T00:00:00Z"));
    expect(report.goals.map((g) => g.text)).toEqual([
      "Walk 30 minutes a day",
      "Eat 5 servings of vegetables",
      "Swim twice a week",
    ]);
  });
});

describe("EHR CarePlans", () => {
  // Synthetic, de-identified data only.
  const goal = (id: string, category: string): fhirR4.Goal =>
    ({
      resourceType: "Goal",
      id,
      lifecycleStatus: "active",
      category: [{ text: category }],
      description: { text: `Goal ${id}` },
      startDate: "2026-06-01",
      subject: { reference: `Patient/${patient.id}` },
    }) as fhirR4.Goal;
  const carePlan = (id: string, goalIds: string[], status = "active"): fhirR4.CarePlan =>
    ({
      resourceType: "CarePlan",
      id,
      status,
      intent: "plan",
      subject: { reference: `Patient/${patient.id}` },
      // Epic writes absolute references
      goal: goalIds.map((g) => ({ reference: `https://ehr.example.org/fhir/Goal/${g}` })),
    }) as fhirR4.CarePlan;

  const inputs = {
    patient,
    goals: [goal("pco", "Exercise"), goal("clinical", "Clinical")],
    observations: [],
    carePlans: [
      carePlan("forPco", ["pco", "clinical"]),
      carePlan("forClinical", ["clinical"]),
      carePlan("noGoals", []),
      carePlan("inError", ["pco"], "entered-in-error"),
    ],
  };

  it("join the plan only when they list one of its PCO goals", () => {
    expect(ids(buildEhrPlanBundle(inputs))).toEqual([patient.id, "pco", "forPco"]);
  });

  it("count as the goal's action plan in the quality measures", () => {
    const plan = combinePlan(null, buildEhrPlanBundle(inputs));
    const report = evaluatePcoMeasures(plan?.fhirBundle as fhirR4.Bundle, new Date("2026-12-31"));
    expect(report.goals[0]?.actionPlan).toBe("CarePlan");
  });

  it("are searched only when the EHR has PCO goals and the CarePlan scope", async () => {
    const searched: string[] = [];
    const fetchPage = async (url: string) => {
      searched.push(url);
      if (url.startsWith("Goal"))
        return { resourceType: "Bundle" as const, entry: [{ resource: goal("pco", "Diet") }] };
      if (url.startsWith("CarePlan"))
        return { resourceType: "Bundle" as const, entry: [{ resource: carePlan("cp", ["pco"]) }] };
      return { resourceType: "Bundle" as const };
    };
    const found = await fetchEhrPlanInputs(fetchPage, "p1", [], {
      goals: true,
      observations: false,
      carePlans: true,
      iss: "https://example.org/fhir",
    });
    expect(found.carePlans?.map((c) => c.id)).toEqual(["cp"]);
    expect(searched).toContain("CarePlan?patient=p1");

    searched.length = 0;
    await fetchEhrPlanInputs(fetchPage, "p1", [], { goals: true, observations: false });
    expect(searched.some((u) => u.startsWith("CarePlan"))).toBe(false);
  });
});

describe("EHR CarePlan action steps", () => {
  // Synthetic, de-identified data only.
  const goal = {
    resourceType: "Goal",
    id: "walk",
    lifecycleStatus: "active",
    category: [{ text: "Exercise" }],
    description: { text: "Walk 30 minutes a day" },
    startDate: "2026-06-01",
    subject: { reference: `Patient/${patient.id}` },
  } as fhirR4.Goal;
  const carePlan = (id: string, goalId: string, requestIds: string[]) =>
    ({
      resourceType: "CarePlan",
      id,
      status: "active",
      intent: "plan",
      subject: { reference: `Patient/${patient.id}` },
      goal: [{ reference: `Goal/${goalId}` }],
      activity: requestIds.map((r) => ({ reference: { reference: `ServiceRequest/${r}` } })),
    }) as fhirR4.CarePlan;
  const request = (id: string, display: string, status = "active") =>
    ({
      resourceType: "ServiceRequest",
      id,
      status,
      intent: "plan",
      code: { text: display },
      subject: { reference: `Patient/${patient.id}` },
    }) as fhirR4.ServiceRequest;

  const fetchPage = (reads: string[]) => async (url: string) => {
    if (url.startsWith("Goal?")) return { resourceType: "Bundle", entry: [{ resource: goal }] };
    if (url.startsWith("CarePlan?")) {
      return {
        resourceType: "Bundle",
        entry: [
          { resource: carePlan("cp", "walk", ["sr1", "sr2", "missing"]) },
          { resource: carePlan("other", "clinical", ["sr3"]) },
        ],
      };
    }
    reads.push(url);
    if (url === "ServiceRequest/sr1") return request("sr1", "Walking group");
    if (url === "ServiceRequest/sr2") return request("sr2", "Old referral", "entered-in-error");
    if (url === "ServiceRequest/sr3") return request("sr3", "Not for a PCO goal");
    throw new Error("404");
  };

  it("reads the linked CarePlans' activities and lists them as action steps", async () => {
    const reads: string[] = [];
    const inputs = await fetchEhrPlanInputs(fetchPage(reads) as never, "p1", [], {
      goals: true,
      observations: false,
      carePlans: true,
      serviceRequests: true,
      iss: "https://example.org/fhir",
    });
    // Only the activities of the CarePlan for the PCO goal are read
    expect(reads.sort()).toEqual([
      "ServiceRequest/missing",
      "ServiceRequest/sr1",
      "ServiceRequest/sr2",
    ]);

    const plan = combinePlan(null, buildEhrPlanBundle({ ...inputs, patient }));
    const steps = plan ? planActionSteps(plan.phpData, plan.fhirBundle) : [];
    expect(steps.map((s) => [s.source, s.goal.text])).toEqual([
      ["service-request", "Walking group"],
    ]);
    expect(steps[0]?.details).toContain("Supports: Walk 30 minutes a day");
  });

  it("reads none without the ServiceRequest scope", async () => {
    const reads: string[] = [];
    const inputs = await fetchEhrPlanInputs(fetchPage(reads) as never, "p1", [], {
      goals: true,
      observations: false,
      carePlans: true,
      iss: "https://example.org/fhir",
    });
    expect(reads).toEqual([]);
    expect(inputs.serviceRequests).toEqual([]);
  });
});
