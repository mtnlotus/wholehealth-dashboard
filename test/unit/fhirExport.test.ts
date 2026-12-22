import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import { toShareableBundle } from "../../src/lib/fhirExport";

const bundle = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    { fullUrl: "resource:0", resource: { resourceType: "Patient", name: [{ family: "Sample" }] } },
    {
      fullUrl: "resource:1",
      resource: {
        resourceType: "Goal",
        lifecycleStatus: "active",
        description: { text: "Walk daily" },
        subject: { reference: "resource:0" },
      },
    },
    {
      fullUrl: "resource:2",
      resource: {
        resourceType: "Observation",
        status: "final",
        code: { text: "GAD-7" },
        subject: { reference: "resource:0" },
        focus: [{ reference: "resource:1" }, { reference: "Goal/elsewhere" }],
      },
    },
  ],
} as fhirR4.Bundle;

describe("toShareableBundle", () => {
  let n = 0;
  const ids = () => `id-${n++}`;
  const shared = toShareableBundle(bundle, ids, new Date("2026-12-22T10:00:00Z"));
  const [patient, goal, obs] = shared.entry ?? [];

  it("gives every entry a urn:uuid fullUrl", () => {
    expect(shared.entry?.map((e) => e.fullUrl)).toEqual([
      "urn:uuid:id-0",
      "urn:uuid:id-1",
      "urn:uuid:id-2",
    ]);
  });

  it("rewrites references between entries and leaves outside references alone", () => {
    expect((goal.resource as fhirR4.Goal).subject?.reference).toBe(patient.fullUrl);
    const o = obs.resource as fhirR4.Observation;
    expect(o.subject?.reference).toBe(patient.fullUrl);
    expect(o.focus?.map((f) => f.reference)).toEqual([goal.fullUrl, "Goal/elsewhere"]);
  });

  it("stamps the export time and leaves the original bundle unchanged", () => {
    expect(shared.timestamp).toBe("2026-12-22T10:00:00.000Z");
    expect(shared.type).toBe("collection");
    expect(bundle.entry?.[1].fullUrl).toBe("resource:1");
    expect((bundle.entry?.[1].resource as fhirR4.Goal).subject?.reference).toBe("resource:0");
  });
});
