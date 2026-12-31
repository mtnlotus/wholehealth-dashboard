import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import { carePlanSearchUrls } from "../../src/config/fhirServers";
import { searchCarePlans } from "../../src/lib/ehrCarePlans";

// Synthetic, de-identified data only.
const EPIC = "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4";
const OTHER = "https://example.org/fhir";

const plan = (id: string, status: string, start: string) =>
  ({
    resourceType: "CarePlan",
    id,
    status,
    intent: "plan",
    subject: { reference: "Patient/p1" },
    period: { start },
  }) as fhirR4.CarePlan;

const page = (...resources: fhirR4.Resource[]) => ({
  resourceType: "Bundle" as const,
  entry: resources.map((resource) => ({ resource })),
});

describe("carePlanSearchUrls", () => {
  it("searches by category on Epic, which requires one", () => {
    const urls = carePlanSearchUrls(EPIC, "p1", true);
    expect(urls.length).toBeGreaterThan(1);
    for (const url of urls)
      expect(url).toMatch(/^CarePlan\?patient=p1&category=[^&]+&status=active$/);
  });

  it("runs one plain search elsewhere", () => {
    expect(carePlanSearchUrls(OTHER, "p1", false)).toEqual(["CarePlan?patient=p1"]);
  });
});

describe("searchCarePlans", () => {
  it("merges Epic's category searches, each plan once, most recent first, skipping failures", async () => {
    const urls = carePlanSearchUrls(EPIC, "p1", false);
    const fetchPage = async (url: string) => {
      if (url === urls[0])
        return page(plan("a", "active", "2026-01-01"), plan("b", "completed", "2026-03-01"));
      if (url === urls[1]) return page(plan("a", "active", "2026-01-01"));
      throw new Error("400");
    };
    const plans = await searchCarePlans(fetchPage, EPIC, "p1", false);
    expect(plans.map((p) => p.id)).toEqual(["b", "a"]);
  });

  it("keeps only active plans when asked", async () => {
    const fetchPage = async () =>
      page(plan("a", "active", "2026-01-01"), plan("b", "revoked", "2026-02-01"));
    expect((await searchCarePlans(fetchPage, OTHER, "p1", true)).map((p) => p.id)).toEqual(["a"]);
  });

  it("throws when every search fails", async () => {
    const fetchPage = async () => {
      throw new Error("403");
    };
    await expect(searchCarePlans(fetchPage, OTHER, "p1", false)).rejects.toThrow("403");
  });
});
