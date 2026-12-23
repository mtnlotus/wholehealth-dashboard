import { readFileSync } from "node:fs";
import path from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import {
  ALL_SELECTED,
  SECTIONS,
  filterBundle,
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
    expect(found.has("conditions")).toBe(false);
    expect(found.has("medications")).toBe(false);
  });

  it("finds conditions and medications once added", () => {
    const found = sectionsWithData(withEhrResources(pco, [condition, medication]));
    expect(found.has("conditions")).toBe(true);
    expect(found.has("medications")).toBe(true);
  });
});

describe("withEhrResources", () => {
  const bundle = withEhrResources(pco, [condition, medication]);
  const added = (bundle.entry ?? []).slice(pco.entry?.length ?? 0);
  const patientEntry = pco.entry?.find((e) => e.resource?.resourceType === "Patient");

  it("appends the resources with new fullUrls", () => {
    expect(added.map((e) => e.resource?.resourceType)).toEqual(["Condition", "MedicationRequest"]);
    expect(added[0].fullUrl).toBe(`resource:${pco.entry?.length}`);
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
    expect(withEhrResources(bundle, [condition]).entry).toHaveLength(bundle.entry?.length ?? 0);
  });

  it("is filtered by the conditions and medications sections", () => {
    const types = (sel: typeof ALL_SELECTED) =>
      (filterBundle(bundle, sel).entry ?? []).map((e) => e.resource?.resourceType);
    expect(types({ ...ALL_SELECTED, conditions: false })).not.toContain("Condition");
    expect(types({ ...ALL_SELECTED, conditions: false })).toContain("MedicationRequest");
    expect(types({ ...ALL_SELECTED, medications: false })).not.toContain("MedicationRequest");
  });
});
