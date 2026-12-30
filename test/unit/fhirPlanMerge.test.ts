import { readFileSync } from "node:fs";
import path from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { type PhpData, buildBundle } from "coach-notes";
import { describe, expect, it } from "vitest";
import {
  combinePlan,
  extractPlanBundle,
  hasPlanResources,
  mergePlanBundles,
  patientsDiffer,
} from "../../src/lib/fhirPlanMerge";

const php = (overrides: Partial<PhpData>): PhpData => ({
  values: [],
  strengths: [],
  goals: [],
  is_final_session: false,
  ...overrides,
});

const goal = (text: string, extra: Partial<PhpData["goals"][number]> = {}) => ({
  text,
  goal_type: "long-term" as const,
  lifecycle_status: "active",
  ...extra,
});

// Plan resources as another system would export them (synthetic data).
const loaded = buildBundle(
  php({
    patient: { family: "Sample", given: ["Jordan"], birth_date: "1980-02-03" },
    goals: [goal("Walk 30 minutes a day", { importance: 6, confidence: 5, gas_patient_score: 1 })],
  }),
  "2026-01-10",
) as fhirR4.Bundle;

// Plan built from a later coaching note: same goal re-rated, plus a new one.
const notesPhp = php({
  values: ["Family"],
  strengths: ["Persistent"],
  vision: "Stay active with my kids",
  goals: [
    goal("Walk 30 minutes a day", { importance: 8, gas_score: -1, end_date: "2026-06-01" }),
    goal("Sleep 8 hours", { importance: 7 }),
  ],
});
const notesBundle = buildBundle(notesPhp, "2026-02-14") as fhirR4.Bundle;

const resources = (b: fhirR4.Bundle) => (b.entry ?? []).map((e) => e.resource as fhirR4.Resource);
const ofType = <T extends fhirR4.Resource>(b: fhirR4.Bundle, type: string) =>
  resources(b).filter((r) => r.resourceType === type) as T[];

describe("extractPlanBundle", () => {
  it("keeps plan resources, conditions and medications; drops notes, binaries and EHR orders", () => {
    const labOrder = { resourceType: "ServiceRequest", status: "active", intent: "order" };
    const actionStep = {
      ...labOrder,
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/resource-pertainsToGoal",
          valueReference: { reference: "resource:1" },
        },
      ],
    };
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        ...(loaded.entry ?? []),
        { resource: { resourceType: "DocumentReference", status: "current" } },
        { resource: { resourceType: "Binary", contentType: "text/plain" } },
        { resource: labOrder },
        { resource: actionStep },
        { resource: { resourceType: "Condition", code: { text: "Anxiety" } } },
        { resource: { resourceType: "MedicationRequest", status: "active", intent: "order" } },
      ],
    } as fhirR4.Bundle;

    const plan = extractPlanBundle(bundle);
    const types = resources(plan as fhirR4.Bundle).map((r) => r.resourceType);
    expect(types).not.toContain("DocumentReference");
    expect(types).not.toContain("Binary");
    expect(types.filter((t) => t === "ServiceRequest")).toHaveLength(1);
    expect(types).toContain("Goal");
    expect(types).toContain("Condition");
    expect(types).toContain("MedicationRequest");
  });

  it("returns null for a notes-only bundle", () => {
    const notesOnly = {
      resourceType: "Bundle",
      type: "batch",
      entry: [
        { resource: { resourceType: "Patient" } },
        { resource: { resourceType: "DocumentReference", status: "current" } },
      ],
    } as fhirR4.Bundle;
    expect(hasPlanResources(notesOnly)).toBe(false);
    expect(extractPlanBundle(notesOnly)).toBeNull();
  });
});

describe("mergePlanBundles", () => {
  const merged = mergePlanBundles([loaded, notesBundle]);
  const fullUrls = new Set((merged.entry ?? []).map((e) => e.fullUrl));

  it("renumbers entries so colliding resource:N fullUrls stay distinct", () => {
    expect(fullUrls.size).toBe(merged.entry?.length);
    expect([...fullUrls].every((u) => /^resource:\d+$/.test(u ?? ""))).toBe(true);
  });

  it("keeps one Patient (the first) and one Goal per description", () => {
    const patients = ofType<fhirR4.Patient>(merged, "Patient");
    expect(patients).toHaveLength(1);
    expect(patients[0].name?.[0]?.family).toBe("Sample");
    expect(ofType<fhirR4.Goal>(merged, "Goal").map((g) => g.description?.text)).toEqual([
      "Walk 30 minutes a day",
      "Sleep 8 hours",
    ]);
  });

  it("points every in-bundle reference at a kept entry", () => {
    const refs: string[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === "object")
        for (const [k, v] of Object.entries(n)) {
          if (k === "reference" && typeof v === "string") refs.push(v);
          else walk(v);
        }
    };
    walk(resources(merged));
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(fullUrls.has(ref)).toBe(true);
  });

  it("does not modify its inputs", () => {
    expect(loaded.entry?.[0]?.fullUrl).toBe("resource:0");
    expect(notesBundle.entry?.[0]?.fullUrl).toBe("resource:0");
  });
});

describe("combinePlan", () => {
  it("returns the notes result unchanged when no plan resources were loaded", () => {
    const notes = { phpData: notesPhp, fhirBundle: notesBundle };
    expect(combinePlan(notes, null)).toBe(notes);
  });

  it("reads a plan from loaded resources alone", () => {
    const plan = combinePlan(null, loaded);
    expect(plan?.phpData.patient?.family).toBe("Sample");
    expect(plan?.phpData.goals.map((g) => g.text)).toEqual(["Walk 30 minutes a day"]);
    expect(plan?.phpData.goals[0].gas_patient_score).toBe(1);
  });

  it("reads a goal's end date from the first Goal.target with a dueDate", () => {
    const withTargets = structuredClone(loaded);
    const g = ofType<fhirR4.Goal>(withTargets, "Goal")[0];
    g.target = [
      { measure: { text: "Minutes walked" } },
      { dueDate: "2026-09-30" },
      { dueDate: "2027-01-01" },
    ];
    expect(combinePlan(null, withTargets)?.phpData.goals[0].end_date).toBe("2026-09-30");
  });

  it("merges notes into loaded resources, most recent rating winning", () => {
    const plan = combinePlan({ phpData: notesPhp, fhirBundle: notesBundle }, loaded);
    const data = plan?.phpData as PhpData;

    expect(data.patient?.family).toBe("Sample");
    expect(data.goals.map((g) => g.text)).toEqual(["Walk 30 minutes a day", "Sleep 8 hours"]);

    const walk = data.goals[0];
    expect(walk.importance).toBe(8); // note (Feb) is newer than the loaded rating (Jan)
    expect(walk.confidence).toBe(5); // only the loaded data rated confidence
    expect(walk.gas_score).toBe(-1); // coach rating from the note
    expect(walk.gas_patient_score).toBe(1); // patient rating from the loaded data
    expect(walk.end_date).toBe("2026-06-01"); // no Goal.target.dueDate; filled from the note

    expect(data.values).toEqual(["Family"]);
    expect(data.strengths).toEqual(["Persistent"]);
    expect(data.vision).toBe("Stay active with my kids");
    expect(plan?.warnings).toEqual([]); // the notes name no patient
  });

  it("reads PROM scores for a goal: latest, baseline and target (PCO IG examples)", () => {
    const pco = JSON.parse(
      readFileSync(path.join(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf8"),
    ) as fhirR4.Bundle;
    const goals = combinePlan(null, pco)?.phpData.goals ?? [];
    const anxiety = goals.find((g) => g.text.startsWith("I will socialize"));
    expect(anxiety?.prom_scores).toEqual([
      {
        code: "70274-6",
        system: "http://loinc.org",
        display: "Generalized anxiety disorder 7 item (GAD-7) total score",
        value: 10,
        unit: "score",
        date: "2025-07-15",
        baseline_value: 15,
        baseline_date: "2025-04-22",
        target_value: 10,
        target_comparator: "<",
      },
    ]);
    // the GAS-measured goal has no PROM scores
    expect(goals.find((g) => g.gas_score !== undefined)?.prom_scores).toBeUndefined();
  });

  const notesFor = (patient: PhpData["patient"]) => {
    const p = { ...notesPhp, patient };
    return { phpData: p, fhirBundle: buildBundle(p, "2026-02-14") as fhirR4.Bundle };
  };

  it("warns when the notes are for a different patient, keeping the FHIR patient", () => {
    const plan = combinePlan(notesFor({ family: "Example", given: ["Riley"] }), loaded);
    expect(plan?.phpData.patient?.family).toBe("Sample");
    expect(plan?.warnings).toHaveLength(1);
    expect(plan?.warnings?.[0]).toContain("Riley Example");
    expect(plan?.warnings?.[0]).toContain("Jordan Sample (born 1980-02-03)");
  });

  it("does not warn when the notes are for the same patient", () => {
    const plan = combinePlan(notesFor({ family: "sample", given: ["Jordan"] }), loaded);
    expect(plan?.warnings).toEqual([]);
  });
});

describe("patientsDiffer", () => {
  const jordan = { family: "Sample", given: ["Jordan", "Lee"], birth_date: "1980-02-03" };

  it("ignores case, spacing and fields missing on either side", () => {
    expect(patientsDiffer(jordan, { family: " SAMPLE ", given: ["jordan"] })).toBe(false);
    expect(patientsDiffer(jordan, { family: "", given: [] })).toBe(false);
    expect(patientsDiffer(jordan, undefined)).toBe(false);
  });

  it("flags a different family name, first given name or birth date", () => {
    expect(patientsDiffer(jordan, { ...jordan, family: "Example" })).toBe(true);
    expect(patientsDiffer(jordan, { ...jordan, given: ["Riley"] })).toBe(true);
    expect(patientsDiffer(jordan, { ...jordan, birth_date: "1981-02-03" })).toBe(true);
  });
});

describe("CarePlans in a plan", () => {
  // Synthetic, de-identified data only.
  const withCarePlan = (goalText: string): fhirR4.Bundle => ({
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { fullUrl: "urn:uuid:p", resource: { resourceType: "Patient" } as fhirR4.Patient },
      {
        fullUrl: "urn:uuid:g",
        resource: {
          resourceType: "Goal",
          lifecycleStatus: "active",
          description: { text: goalText },
          subject: { reference: "urn:uuid:p" },
        } as fhirR4.Goal,
      },
      {
        fullUrl: "urn:uuid:cp",
        resource: {
          resourceType: "CarePlan",
          status: "active",
          intent: "plan",
          subject: { reference: "urn:uuid:p" },
          goal: [{ reference: "urn:uuid:g" }],
        } as fhirR4.CarePlan,
      },
    ],
  });

  it("keeps a CarePlan, pointing at its goal in the merged bundle", () => {
    const merged = mergePlanBundles([extractPlanBundle(withCarePlan("Walk daily"))]);
    const cp = merged.entry?.find((e) => e.resource?.resourceType === "CarePlan")
      ?.resource as fhirR4.CarePlan;
    const goalUrl = merged.entry?.find((e) => e.resource?.resourceType === "Goal")?.fullUrl;
    expect(cp.goal?.[0]?.reference).toBe(goalUrl);
  });

  it("drops a second copy of the same CarePlan, but not one for another goal", () => {
    const same = mergePlanBundles([withCarePlan("Walk daily"), withCarePlan("Walk daily")]);
    const other = mergePlanBundles([withCarePlan("Walk daily"), withCarePlan("Sleep by 11")]);
    const count = (b: fhirR4.Bundle) =>
      (b.entry ?? []).filter((e) => e.resource?.resourceType === "CarePlan").length;
    expect(count(same)).toBe(1);
    expect(count(other)).toBe(2);
  });
});
