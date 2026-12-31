import { readFileSync } from "node:fs";
import path from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import {
  ALL_SELECTED,
  DEFAULT_SELECTED,
  SECTIONS,
  filterBundle,
  isEnteredInError,
  isPcoGoal,
  isShared,
  observationKind,
  sectionsWithData,
  withEhrResources,
} from "../../src/lib/sharePlan";

const pco = JSON.parse(
  readFileSync(path.join(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf8"),
) as fhirR4.Bundle;

const observation = (id: string) =>
  pco.entry?.find((e) => e.resource?.id === id)?.resource as fhirR4.Observation;

const ids = (b: fhirR4.Bundle) => (b.entry ?? []).map((e) => e.resource?.id);

describe("observationKind (PCO IG examples)", () => {
  it.each([
    ["pcoWhatMattersRelationshipsExample", "whatMatters"],
    ["pcoWhatMattersFoodExampleNowRating", "whatMatters"],
    ["pcoWhatMattersPurposeExample", "map"], // Sense of Purpose stays with the MAP
    ["pcoReadinessAssessmentImportance", "readiness"],
    ["pcoReadinessAssessmentPanel", "readiness"],
    ["pcoGASScorePractitionerFollowupExample", "outcome"],
    ["pcoGASScoreBaselineExample", "outcome"],
    ["pcoPROMScoreAnxietyFollowUp", "outcome"],
    ["pcoBarrierAnxietyCodedValue", "barrier"],
    ["pcoBarrierFreeTextValue", "barrier"],
  ])("%s → %s", (id, kind) => {
    expect(observationKind(observation(id))).toBe(kind);
  });

  it("recognizes a What Matters assessment by its PCO category without the profile", () => {
    const obs = { ...observation("pcoWhatMattersRelationshipsExample"), meta: undefined };
    expect(observationKind(obs)).toBe("whatMatters");
  });

  it("requires the PCO system for the what-matters category", () => {
    const obs = {
      ...observation("pcoWhatMattersRelationshipsExample"),
      meta: undefined,
      category: [{ coding: [{ system: "http://example.org/other", code: "what-matters" }] }],
    };
    expect(observationKind(obs)).toBe("other");
  });

  it("recognizes a goal barrier by its SNOMED code without the profile", () => {
    const obs = { ...observation("pcoBarrierFreeTextValue"), meta: undefined };
    expect(observationKind(obs)).toBe("barrier");
  });

  it("recognizes a PROM score by its LOINC code without the profile", () => {
    const obs = { ...observation("pcoPROMScoreAnxietyFollowUp"), meta: undefined };
    expect(observationKind(obs)).toBe("outcome");
  });
});

describe("filterBundle", () => {
  it("keeps everything with all sections selected", () => {
    expect(filterBundle(pco, ALL_SELECTED).entry).toHaveLength(pco.entry?.length ?? 0);
  });

  it("drops What Matters assessments but keeps the Sense of Purpose with the MAP", () => {
    const kept = ids(filterBundle(pco, { ...ALL_SELECTED, whatMatters: false }));
    expect(kept).not.toContain("pcoWhatMattersRelationshipsExample");
    expect(kept).not.toContain("pcoWhatMattersFoodExampleNowRating");
    expect(kept).toContain("pcoWhatMattersPurposeExample");
  });

  it("drops readiness or outcome assessments on their own", () => {
    const noReadiness = ids(filterBundle(pco, { ...ALL_SELECTED, readiness: false }));
    expect(noReadiness).not.toContain("pcoReadinessAssessmentImportance");
    expect(noReadiness).toContain("pcoPROMScoreAnxietyFollowUp");

    const noOutcomes = ids(filterBundle(pco, { ...ALL_SELECTED, outcomes: false }));
    expect(noOutcomes).not.toContain("pcoGASScorePractitionerFollowupExample");
    expect(noOutcomes).not.toContain("pcoPROMScoreAnxietyBaseline");
    expect(noOutcomes).toContain("pcoReadinessAssessmentImportance");
    expect(noOutcomes).toContain("pcoGoalAnxietyExample");
  });

  it("drops goal barriers on their own", () => {
    const kept = ids(filterBundle(pco, { ...ALL_SELECTED, barriers: false }));
    expect(kept).not.toContain("pcoBarrierAnxietyCodedValue");
    expect(kept).not.toContain("pcoBarrierFreeTextValue");
    expect(kept).toContain("pcoGoalSocialConnectionsWithGAS");
  });

  it("shares no goal-focused assessments without the goals", () => {
    const kept = filterBundle(pco, { ...ALL_SELECTED, goals: false }).entry ?? [];
    const types = kept.map((e) => e.resource?.resourceType);
    expect(types).not.toContain("Goal");
    const focused = kept.filter((e) => ((e.resource as fhirR4.Observation).focus ?? []).length);
    expect(focused).toEqual([]);
  });

  it("keeps a Why Statement panel's members with the MAP", () => {
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        {
          fullUrl: "resource:0",
          resource: {
            resourceType: "Observation",
            status: "final",
            code: {
              coding: [
                {
                  system: "http://mtnlotus.com/fhir/mlw/CodeSystem/reflection",
                  code: "visionForHealth",
                },
              ],
            },
            hasMember: [{ reference: "resource:1" }],
          },
        },
        {
          fullUrl: "resource:1",
          resource: { resourceType: "Observation", status: "final", code: {}, valueString: "Why" },
        },
      ],
    } as fhirR4.Bundle;
    expect(filterBundle(bundle, ALL_SELECTED).entry).toHaveLength(2);
    expect(filterBundle(bundle, { ...ALL_SELECTED, map: false }).entry).toHaveLength(0);
  });
});

describe("isShared", () => {
  const def = (key: string) => SECTIONS.find((s) => s.key === key) ?? SECTIONS[0];

  it("needs the goals for readiness and outcome assessments", () => {
    const noGoals = { ...ALL_SELECTED, goals: false };
    expect(isShared(noGoals, def("readiness"))).toBe(false);
    expect(isShared(noGoals, def("outcomes"))).toBe(false);
    expect(isShared(noGoals, def("barriers"))).toBe(false);
    expect(isShared(noGoals, def("whatMatters"))).toBe(true);
    expect(isShared(ALL_SELECTED, def("outcomes"))).toBe(true);
  });
});

const PCO_CONCEPTS = "http://hl7.org/fhir/us/pco/CodeSystem/pco-concepts-temporary";

const enteredInError = {
  coding: [
    {
      system: "http://terminology.hl7.org/CodeSystem/condition-ver-status",
      code: "entered-in-error",
    },
  ],
};

// An Epic-style clinical goal: no PCO profile or category
const ehrGoal = {
  resourceType: "Goal",
  id: "g1",
  lifecycleStatus: "active",
  description: { text: "HbA1c below 7%" },
  subject: { reference: "Patient/ehr-123" },
} as fhirR4.Goal;

const condition = {
  resourceType: "Condition",
  id: "c1",
  code: { text: "Generalized anxiety disorder" },
  subject: { reference: "Patient/ehr-123" },
  recorder: { reference: "Practitioner/p9", display: "Dr. Example" },
  asserter: { reference: "Practitioner/p9" },
} as fhirR4.Condition;

const medication = {
  resourceType: "MedicationRequest",
  id: "m1",
  status: "active",
  intent: "order",
  subject: { reference: "Patient/ehr-123" },
  medicationReference: { reference: "Medication/med1", display: "Sertraline 50 mg" },
  // useMedications fills this in from the included Medication
  medicationCodeableConcept: { text: "Sertraline 50 mg tablet" },
} as fhirR4.MedicationRequest;

describe("sectionsWithData", () => {
  it("finds the sections the PCO examples have data for", () => {
    const found = sectionsWithData(pco);
    for (const key of ["patient", "map", "whatMatters", "goals", "actionSteps", "readiness"]) {
      expect(found.has(key as keyof typeof ALL_SELECTED)).toBe(true);
    }
    expect(found.has("outcomes")).toBe(true);
    expect(found.has("barriers")).toBe(true);
    expect(found.has("ehrGoals")).toBe(false); // both example goals are PCO goals
    expect(found.has("conditions")).toBe(false);
    expect(found.has("medications")).toBe(false);
  });

  it("finds patient goals, conditions and medications once added", () => {
    const { bundle, ehrEntries } = withEhrResources(pco, [ehrGoal, condition, medication]);
    const found = sectionsWithData(bundle, ehrEntries);
    expect(found.has("ehrGoals")).toBe(true);
    expect(found.has("conditions")).toBe(true);
    expect(found.has("medications")).toBe(true);
  });

  it("ignores records entered in error", () => {
    const { bundle, ehrEntries } = withEhrResources(pco, [
      { ...ehrGoal, lifecycleStatus: "entered-in-error" } as fhirR4.Goal,
      { ...condition, verificationStatus: enteredInError } as fhirR4.Condition,
    ]);
    const found = sectionsWithData(bundle, ehrEntries);
    expect(found.has("ehrGoals")).toBe(false);
    expect(found.has("conditions")).toBe(false);
  });
});

describe("isPcoGoal", () => {
  const goal = (extra: Partial<fhirR4.Goal>) =>
    ({ resourceType: "Goal", lifecycleStatus: "active", ...extra }) as fhirR4.Goal;
  const category = (system: string, code: string) => ({
    category: [{ coding: [{ system, code }] }],
  });

  it.each([["pco-goal-profile"], ["pco-gas-goal-profile"], ["pco-prom-goal-profile"]])(
    "accepts the %s profile",
    (name) => {
      const profile = [`http://hl7.org/fhir/us/pco/StructureDefinition/${name}`];
      expect(isPcoGoal(goal({ meta: { profile } }))).toBe(true);
    },
  );

  it.each([["person-centered"], ["what-matters"], ["wellbeing"]])(
    "accepts the PCO %s category",
    (code) => {
      expect(isPcoGoal(goal(category(PCO_CONCEPTS, code)))).toBe(true);
    },
  );

  it("accepts a coach-notes goal by its goal type", () => {
    const system = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/goal-type";
    expect(isPcoGoal(goal(category(system, "long-term")))).toBe(true);
  });

  it.each([
    ["category text", { text: "Lifestyle" }],
    ["coding display", { coding: [{ system: "urn:oid:1.2.3", code: "2", display: "Diet" }] }],
    ["padded display", { coding: [{ display: " exercise " }] }],
  ])("accepts an EHR lifestyle, diet or exercise goal by %s", (_, cat) => {
    expect(isPcoGoal(goal({ category: [cat] }))).toBe(true);
  });

  it("rejects other goals", () => {
    expect(isPcoGoal(ehrGoal)).toBe(false);
    expect(isPcoGoal(goal({ category: [{ text: "Lifestyle changes" }] }))).toBe(false);
    expect(isPcoGoal(goal({ category: [{ coding: [{ code: "diet" }] }] }))).toBe(false);
    expect(isPcoGoal(goal(category("http://example.org/other", "what-matters")))).toBe(false);
    expect(isPcoGoal(goal(category(PCO_CONCEPTS, "mobility")))).toBe(false);
  });
});

describe("isEnteredInError", () => {
  it("checks each type's status", () => {
    expect(isEnteredInError({ ...ehrGoal, lifecycleStatus: "entered-in-error" })).toBe(true);
    expect(isEnteredInError({ ...condition, verificationStatus: enteredInError })).toBe(true);
    expect(isEnteredInError({ ...medication, status: "entered-in-error" })).toBe(true);
    expect(isEnteredInError(ehrGoal)).toBe(false);
    expect(isEnteredInError(condition)).toBe(false);
  });
});

describe("withEhrResources", () => {
  const { bundle, ehrEntries } = withEhrResources(pco, [condition, medication]);
  const added = (bundle.entry ?? []).slice(pco.entry?.length ?? 0);
  const patientEntry = pco.entry?.find((e) => e.resource?.resourceType === "Patient");

  it("appends the resources with new fullUrls", () => {
    expect(added.map((e) => e.resource?.resourceType)).toEqual(["Condition", "MedicationRequest"]);
    expect(added[0].fullUrl).toBe(`resource:${pco.entry?.length}`);
    expect([...ehrEntries]).toEqual(added.map((e) => e.fullUrl));
  });

  it("points patient references at the plan Patient and drops other outside references", () => {
    const c = added[0].resource as fhirR4.Condition;
    expect(c.subject?.reference).toBe(patientEntry?.fullUrl);
    expect(c.recorder).toEqual({ display: "Dr. Example" });
    expect(c.asserter).toBeUndefined();
    expect(condition.subject?.reference).toBe("Patient/ehr-123"); // input untouched
  });

  it("turns an outside medication reference into a CodeableConcept", () => {
    const m = added[1].resource as fhirR4.MedicationRequest;
    expect(m.medicationReference).toBeUndefined();
    expect(m.medicationCodeableConcept).toEqual({ text: "Sertraline 50 mg tablet" });
  });

  it("skips resources already in the bundle", () => {
    expect(withEhrResources(bundle, [condition]).bundle.entry).toHaveLength(
      bundle.entry?.length ?? 0,
    );
  });

  it("is filtered by the conditions and medications sections", () => {
    const types = (sel: typeof ALL_SELECTED) =>
      (filterBundle(bundle, sel).entry ?? []).map((e) => e.resource?.resourceType);
    expect(types({ ...ALL_SELECTED, conditions: false })).not.toContain("Condition");
    expect(types({ ...ALL_SELECTED, conditions: false })).toContain("MedicationRequest");
    expect(types({ ...ALL_SELECTED, medications: false })).not.toContain("MedicationRequest");
  });
});

describe("filterBundle with patient goals", () => {
  // An EHR goal that is also a PCO goal, and one that is not
  const pcoEhrGoal = {
    ...ehrGoal,
    id: "g2",
    description: { text: "Feel connected to family" },
    category: [{ coding: [{ system: PCO_CONCEPTS, code: "what-matters" }] }],
  } as fhirR4.Goal;
  const { bundle, ehrEntries } = withEhrResources(pco, [ehrGoal, pcoEhrGoal]);
  const goalIds = (sel: typeof ALL_SELECTED) =>
    (filterBundle(bundle, sel, ehrEntries).entry ?? [])
      .filter((e) => e.resource?.resourceType === "Goal")
      .map((e) => e.resource?.id);

  it("shares plan goals as PCO goals and EHR goals as patient goals", () => {
    expect(goalIds({ ...ALL_SELECTED, ehrGoals: false })).toEqual([
      "pcoGoalAnxietyExample",
      "pcoGoalSocialConnectionsWithGAS",
      "g2", // a PCO goal from the EHR is a PCO goal too
    ]);
    expect(goalIds({ ...ALL_SELECTED, goals: false })).toEqual(["g1", "g2"]);
    expect(goalIds({ ...ALL_SELECTED, goals: false, ehrGoals: false })).toEqual([]);
  });

  it("treats a non-PCO goal in the plan bundle as an EHR goal", () => {
    const plan = { ...pco, entry: [...(pco.entry ?? []), { fullUrl: "x", resource: ehrGoal }] };
    const ids = (sel: typeof ALL_SELECTED) =>
      (filterBundle(plan as fhirR4.Bundle, sel).entry ?? []).map((e) => e.resource?.id);
    expect(ids({ ...ALL_SELECTED, ehrGoals: false })).not.toContain("g1");
    expect(ids({ ...ALL_SELECTED, goals: false })).toContain("g1");
  });

  it("never shares records entered in error", () => {
    const withErrors = withEhrResources(pco, [
      { ...ehrGoal, lifecycleStatus: "entered-in-error" } as fhirR4.Goal,
      { ...medication, status: "entered-in-error" } as fhirR4.MedicationRequest,
    ]);
    const kept = filterBundle(withErrors.bundle, ALL_SELECTED, withErrors.ehrEntries).entry ?? [];
    expect(kept).toHaveLength(pco.entry?.length ?? 0);
  });
});

describe("CarePlans", () => {
  // Synthetic, de-identified data only.
  const bundle: fhirR4.Bundle = {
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
        } as fhirR4.CarePlan,
      },
    ],
  };

  it("are shared with the action steps", () => {
    expect(sectionsWithData(bundle).has("actionSteps")).toBe(true);
    const types = (b: fhirR4.Bundle) => (b.entry ?? []).map((e) => e.resource?.resourceType);
    expect(types(filterBundle(bundle, ALL_SELECTED))).toContain("CarePlan");
    expect(types(filterBundle(bundle, { ...ALL_SELECTED, actionSteps: false }))).not.toContain(
      "CarePlan",
    );
  });
});

describe("only active goals and action steps are shared", () => {
  // Synthetic, de-identified data only.
  const PERTAINS_TO_GOAL = "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal";
  const goal = (id: string, lifecycleStatus: string) =>
    ({
      resourceType: "Goal",
      id,
      lifecycleStatus,
      category: [{ coding: [{ system: PCO_CONCEPTS, code: "person-centered" }] }],
      description: { text: `Goal ${id}` },
      subject: { reference: "Patient/p1" },
    }) as fhirR4.Goal;
  const request = (id: string, status: string, goalId?: string) =>
    ({
      resourceType: "ServiceRequest",
      id,
      status,
      intent: "plan",
      subject: { reference: "Patient/p1" },
      extension: goalId
        ? [{ url: PERTAINS_TO_GOAL, valueReference: { reference: `Goal/${goalId}` } }]
        : undefined,
    }) as fhirR4.ServiceRequest;
  const readiness = (id: string, goalId: string) =>
    ({
      resourceType: "Observation",
      id,
      status: "final",
      code: { text: "Importance" },
      focus: [{ reference: `Goal/${goalId}` }],
      subject: { reference: "Patient/p1" },
    }) as fhirR4.Observation;
  const carePlan = (id: string, status: string, goals: string[]) =>
    ({
      resourceType: "CarePlan",
      id,
      status,
      intent: "plan",
      subject: { reference: "Patient/p1" },
      goal: goals.map((g) => ({ reference: `Goal/${g}` })),
    }) as fhirR4.CarePlan;
  const bundle: fhirR4.Bundle = {
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { resourceType: "Patient", id: "p1" } as fhirR4.Patient,
      goal("active", "active"),
      goal("done", "completed"),
      goal("held", "on-hold"),
      goal("dropped", "cancelled"),
      request("step", "active"),
      request("revoked", "revoked"),
      request("forDone", "active", "done"),
      request("forActive", "active", "active"),
      readiness("aboutActive", "active"),
      readiness("aboutDone", "done"),
      carePlan("planActive", "active", ["active", "done"]),
      carePlan("planDone", "active", ["done"]),
      carePlan("planCompleted", "completed", ["active"]),
    ].map((resource) => ({ resource })),
  };

  it("leaves out inactive goals, steps, CarePlans and what is only about them", () => {
    expect(ids(filterBundle(bundle, ALL_SELECTED))).toEqual([
      "p1",
      "active",
      "step",
      "forActive",
      "aboutActive",
      "planActive",
    ]);
  });

  it("doesn't offer a section that has only inactive entries", () => {
    const onlyDone: fhirR4.Bundle = {
      ...bundle,
      entry: [bundle.entry?.[0], { resource: goal("done", "completed") }] as fhirR4.BundleEntry[],
    };
    expect(sectionsWithData(onlyDone).has("goals")).toBe(false);
    expect(sectionsWithData(bundle).has("goals")).toBe(true);
  });
});

describe("Other Assessments", () => {
  // Synthetic, de-identified data only: a free-text check-in question with no coding.
  const reflection = {
    resourceType: "Observation",
    id: "reflection",
    status: "final",
    category: [
      {
        coding: [
          { system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "survey" },
        ],
      },
    ],
    code: { text: "What would you like to focus on before your next check-in?" },
    subject: { reference: "Patient/p1" },
    valueString: "Walking after dinner",
  } as fhirR4.Observation;
  const bundle: fhirR4.Bundle = {
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { resource: { resourceType: "Patient", id: "p1" } as fhirR4.Patient },
      { resource: reflection },
    ],
  };

  it("holds Observations of no other kind, and is unchecked by default", () => {
    expect(sectionsWithData(bundle).has("otherAssessments")).toBe(true);
    expect(DEFAULT_SELECTED.otherAssessments).toBe(false);
    expect(ids(filterBundle(bundle, DEFAULT_SELECTED))).toEqual(["p1"]);
    expect(ids(filterBundle(bundle, ALL_SELECTED))).toEqual(["p1", "reflection"]);
  });
});
