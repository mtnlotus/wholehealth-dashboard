import type { fhirR4 } from "@smile-cdr/fhirts";
import { describe, expect, it } from "vitest";
import { searchAll } from "../../src/lib/fhirSearch";

/** A fake server with `total` Observations served `pageSize` per page. */
function server(total: number, pageSize: number) {
  const requested: string[] = [];
  const fetchPage = async (url: string) => {
    requested.push(url);
    const page = Number(new URL(url, "https://ehr.test/").searchParams.get("page") ?? 0);
    const start = page * pageSize;
    const entry = Array.from(
      { length: Math.max(0, Math.min(pageSize, total - start)) },
      (_, i) => ({
        resource: { resourceType: "Observation", id: String(start + i) } as fhirR4.Resource,
      }),
    );
    const hasNext = start + pageSize < total;
    return {
      resourceType: "Bundle" as const,
      entry,
      link: hasNext
        ? [{ relation: "next", url: `https://ehr.test/Observation?page=${page + 1}` }]
        : [],
    };
  };
  return { fetchPage, requested };
}

describe("searchAll", () => {
  it("follows next links until the last page", async () => {
    const { fetchPage, requested } = server(25, 10);
    const all = await searchAll(fetchPage, "Observation?category=survey", 200);
    expect(all.map((r) => r.id)).toEqual(Array.from({ length: 25 }, (_, i) => String(i)));
    expect(requested).toHaveLength(3);
  });

  it("stops at the maximum without fetching further pages", async () => {
    const { fetchPage, requested } = server(1000, 60);
    const all = await searchAll(fetchPage, "Observation?category=survey", 200);
    expect(all).toHaveLength(200);
    expect(all[199].id).toBe("199");
    expect(requested).toHaveLength(4); // 4 × 60 = 240 ≥ 200
  });

  it("drops OperationOutcome entries and stops if a page links to itself", async () => {
    const fetchPage = async (url: string) => ({
      resourceType: "Bundle" as const,
      entry: [
        { resource: { resourceType: "Observation", id: "1" } as fhirR4.Resource },
        { resource: { resourceType: "OperationOutcome" } as fhirR4.Resource },
      ],
      link: [{ relation: "next", url }],
    });
    const all = await searchAll(fetchPage, "Observation", 200);
    expect(all.map((r) => r.resourceType)).toEqual(["Observation"]);
  });
});
