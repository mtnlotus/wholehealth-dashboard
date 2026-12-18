import { readFileSync } from "node:fs";
import path from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import {
  assessmentDate,
  assessmentDescription,
  assessmentFocus,
  assessmentPerformer,
  assessmentValue,
  groupAssessments,
  indexResources,
  isShownElsewhere,
  isSurvey,
} from "../../src/lib/assessments";

const CAT = "http://terminology.hl7.org/CodeSystem/observation-category";

function obs(
  id: string,
  date: string,
  categories: fhirR4.Coding[][],
  extra: Partial<fhirR4.Observation> = {},
): fhirR4.Observation {
  return {
    resourceType: "Observation",
    id,
    status: "final",
    code: { text: `Assessment ${id}` },
    category: categories.map((coding) => ({ coding })),
    effectiveDateTime: date,
    ...extra,
  } as fhirR4.Observation;
}

const survey = { system: CAT, code: "survey", display: "Survey" };

describe("groupAssessments", () => {
  const observations = [
    obs("a", "2025-01-01", [[survey]]),
    obs("b", "2025-03-01", [[survey], [{ code: "functional-status" }]]),
    obs("c", "2025-02-01", [[survey], [{ code: "functional-status" }]]),
    obs("d", "2025-04-01", [[survey, { code: "cognitive-status", display: "Cognitive Status" }]]),
    obs("e", "2025-05-01", [[survey]]),
    obs("lab", "2025-06-01", [[{ system: CAT, code: "laboratory" }]]),
  ];
  const groups = groupAssessments(observations);

  it("drops Observations that are not surveys", () => {
    expect(groups.flatMap((g) => g.observations.map((o) => o.id))).not.toContain("lab");
  });

  it("groups by the second category, survey-only last as Other", () => {
    expect(groups.map((g) => [g.key, g.label])).toEqual([
      ["cognitive-status", "Cognitive Status"],
      ["functional-status", "Functional Status"],
      ["survey", "Other"],
    ]);
  });

  it("orders each group most recent first", () => {
    expect(groups[1].observations.map((o) => o.id)).toEqual(["b", "c"]);
    expect(groups[2].observations.map((o) => o.id)).toEqual(["e", "a"]);
  });

  it("recognizes the survey category with or without its system", () => {
    expect(isSurvey(obs("x", "2025-01-01", [[{ code: "survey" }]]))).toBe(true);
    expect(isSurvey(obs("y", "2025-01-01", [[{ system: "urn:other", code: "survey" }]]))).toBe(
      false,
    );
  });
});

describe("isShownElsewhere", () => {
  const coded = (system: string, code: string) =>
    obs(code, "2025-01-01", [[survey]], { code: { coding: [{ system, code }] } });
  const READINESS = "http://hl7.org/fhir/us/pco/CodeSystem/readiness-assessment-concepts-temporary";
  const WBS = "http://mtnlotus.com/fhir/whole-health-cards/CodeSystem/well-being-signs";
  const LOINC = "http://loinc.org";

  it("matches readiness, Well-Being Signs and GAS codes", () => {
    for (const code of ["readiness-assessment", "importance", "confidence"]) {
      expect(isShownElsewhere(coded(READINESS, code))).toBe(true);
    }
    expect(isShownElsewhere(coded(WBS, "well-being-signs"))).toBe(true);
    expect(isShownElsewhere(coded(WBS, "satisfied"))).toBe(true);
    for (const code of ["107333-7", "107334-5", "112296-9"]) {
      expect(isShownElsewhere(coded(LOINC, code))).toBe(true);
    }
  });

  it("keeps other assessments, including GAS codes in another system", () => {
    expect(isShownElsewhere(coded(LOINC, "44249-1"))).toBe(false); // PHQ-9
    expect(isShownElsewhere(coded("urn:other", "107334-5"))).toBe(false);
    expect(isShownElsewhere(obs("t", "2025-01-01", [[survey]]))).toBe(false); // text-only code
  });

  it("is applied when grouping", () => {
    const groups = groupAssessments([
      coded(LOINC, "107334-5"),
      coded(READINESS, "importance"),
      coded(LOINC, "44249-1"),
    ]);
    expect(groups.flatMap((g) => g.observations.map((o) => o.id))).toEqual(["44249-1"]);
  });
});

describe("panels, the Why Statement and the MAP", () => {
  const REFLECTION = "http://mtnlotus.com/fhir/mlw/CodeSystem/reflection";
  const whyPanel = (memberRef: string) =>
    obs("why", "2025-06-14", [[survey]], {
      code: { coding: [{ system: REFLECTION, code: "visionForHealth", display: "Why Statement" }] },
      hasMember: [{ reference: memberRef }],
    });
  const whyText = obs("text", "2025-06-14", [[survey]], {
    code: { text: "What is your *Why*?" },
    valueString: "To thrive in health and well-being.",
  });
  const otherPanel = obs("panel", "2025-06-01", [[survey]], {
    code: { text: "Check-in" },
    hasMember: [{ reference: "Observation/q1" }],
  });
  const q1 = obs("q1", "2025-06-01", [[survey]], { valueString: "Better sleep" });
  const ids = (groups: ReturnType<typeof groupAssessments>) =>
    groups.flatMap((g) => g.observations.map((o) => o.id));

  it("shows the Why Statement text and the MAP, dropping the Why panel itself", () => {
    const map = obs("map", "2026-04-14", [[survey]], {
      code: { coding: [{ system: "http://snomed.info/sct", code: "247751003" }] },
      valueString: "Spend quality time with family.",
    });
    const why = whyPanel("Observation/text");
    expect(isShownElsewhere(why)).toBe(false);
    expect(ids(groupAssessments([why, whyText, map, q1])).sort()).toEqual(["map", "q1", "text"]);
  });

  it("omits other panels without a value but keeps their members", () => {
    expect(ids(groupAssessments([otherPanel, q1]))).toEqual(["q1"]);
  });

  it("keeps panels that carry their own value, e.g. a total score", () => {
    const total = { ...otherPanel, id: "phq9", valueInteger: 12 } as fhirR4.Observation;
    const scored = {
      ...otherPanel,
      id: "scored",
      component: [{ code: { text: "Total" }, valueInteger: 7 }],
    } as fhirR4.Observation;
    expect(ids(groupAssessments([total, scored, q1])).sort()).toEqual(["phq9", "q1", "scored"]);
    expect(assessmentValue(total)).toBe("12");
    expect(assessmentValue(scored)).toBe("Total: 7");
  });
});

describe("assessment columns", () => {
  it("labels the MAP's SNOMED code when it has no text or display", () => {
    const map = (coding: fhirR4.Coding, text?: string) =>
      assessmentDescription(
        obs("m", "2025-01-01", [[survey]], { code: { coding: [coding], text } }),
      );
    const SNOMED = "http://snomed.info/sct";
    expect(map({ system: SNOMED, code: "247751003" })).toBe("Sense of purpose");
    expect(map({ system: SNOMED, code: "247751003", display: "Own display" })).toBe("Own display");
    expect(map({ system: SNOMED, code: "247751003" }, "What matters most")).toBe(
      "What matters most",
    );
    expect(map({ system: SNOMED, code: "12345" })).toBe("12345");
  });

  it("describes from code text, else the first coding's display", () => {
    expect(assessmentDescription(obs("a", "2025-01-01", [[survey]]))).toBe("Assessment a");
    const coded = obs("b", "2025-01-01", [[survey]], {
      code: { coding: [{ code: "112296-9", display: "Goal attainment scale GAS baseline" }] },
    });
    expect(assessmentDescription(coded)).toBe("Goal attainment scale GAS baseline");
  });

  it("formats value[x] types", () => {
    const v = (extra: Partial<fhirR4.Observation>) =>
      assessmentValue(obs("v", "2025-01-01", [[survey]], extra));
    expect(v({ valueQuantity: { value: 10 } })).toBe("10");
    expect(v({ valueQuantity: { value: 7, unit: "points" } })).toBe("7 points");
    expect(v({ valueCodeableConcept: { coding: [{ display: "Less than expected" }] } })).toBe(
      "Less than expected",
    );
    expect(v({ valueString: "Difficulty sleeping." })).toBe("Difficulty sleeping.");
    expect(v({ valueBoolean: false })).toBe("No");
    expect(v({ valueInteger: 3 })).toBe("3");
  });

  it("lists component values, then panels, then a dash", () => {
    const withComponents = obs("c", "2025-01-01", [[survey]], {
      component: [
        { code: { coding: [{ display: "Now Rating" }] }, valueInteger: 2 },
        { code: { coding: [{ display: "Now Reasons" }] }, valueString: "Knee injury. " },
        { code: { coding: [{ display: "No value" }] } },
      ],
    } as Partial<fhirR4.Observation>);
    expect(assessmentValue(withComponents)).toBe("Now Rating: 2; Now Reasons: Knee injury.");

    const panel = obs("p", "2025-01-01", [[survey]], {
      hasMember: [{ reference: "Observation/1" }, { reference: "Observation/2" }],
    });
    expect(assessmentValue(panel)).toBe("Panel · 2 items");
    expect(assessmentValue(obs("n", "2025-01-01", [[survey]]))).toBe("—");
  });

  it("dates from effectiveDateTime, else the period start", () => {
    expect(assessmentDate(obs("d", "2025-01-02T10:00:00Z", [[survey]]))).toBe(
      "2025-01-02T10:00:00Z",
    );
    const period = obs("p", "", [[survey]], {
      effectiveDateTime: undefined,
      effectivePeriod: { start: "2025-02-03" },
    });
    expect(assessmentDate(period)).toBe("2025-02-03");
  });

  it("names performers by display, falling back to the reference", () => {
    const o = obs("p", "2025-01-01", [[survey]], {
      performer: [{ display: "Jordan Sample" }, { reference: "Practitioner/7" }],
    });
    expect(assessmentPerformer(o)).toBe("Jordan Sample, Practitioner/7");
    expect(assessmentPerformer(obs("n", "2025-01-01", [[survey]]))).toBe("—");
  });
});

describe("assessmentFocus", () => {
  const pco = JSON.parse(
    readFileSync(path.join(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf8"),
  ) as fhirR4.Bundle;
  const lookup = indexResources(pco.entry ?? []);
  const byId = (id: string) =>
    pco.entry?.find((e) => e.resource?.id === id)?.resource as fhirR4.Observation;

  it("is empty when the Observation has no focus", () => {
    expect(assessmentFocus(obs("a", "2026-01-01", []), lookup)).toEqual([]);
  });

  it("describes a focus Goal by its text, resolved from the bundle", () => {
    expect(assessmentFocus(byId("pcoPROMScoreAnxietyBaseline"), lookup)).toEqual([
      {
        type: "Goal",
        description:
          "I will socialize with family and friends in public settings at least 2x per week.",
      },
    ]);
  });

  it("describes a focus Observation by its code", () => {
    const o = obs("b", "2026-01-01", [], {
      focus: [{ reference: "Observation/pcoWhatMattersFoodExample" }],
    });
    const [focus] = assessmentFocus(o, lookup);
    expect(focus.type).toBe("Observation");
    expect(focus.description).toBe(
      assessmentDescription(byId("pcoWhatMattersFoodExample") as fhirR4.Observation),
    );
  });

  it("falls back to the reference's display, then its id, when it cannot be resolved", () => {
    const o = obs("c", "2026-01-01", [], {
      focus: [
        { reference: "Goal/elsewhere", display: "Walk daily" },
        { reference: "https://ehr.example/fhir/Condition/c1" },
      ],
    });
    expect(assessmentFocus(o, lookup)).toEqual([
      { type: "Goal", description: "Walk daily" },
      { type: "Condition", description: "c1" },
    ]);
  });
});
