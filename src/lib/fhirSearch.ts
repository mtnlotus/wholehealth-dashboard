import type { fhirR4 } from "@smile-cdr/fhirts";

interface SearchBundle {
  resourceType: "Bundle";
  entry?: Array<{ resource?: fhirR4.Resource }>;
  link?: Array<{ relation?: string; url?: string }>;
}

/**
 * Run a FHIR search and follow its `next` links until there are no more pages or `max`
 * resources have been collected, whichever comes first. Returns at most `max` resources, in
 * server order. OperationOutcome entries (search warnings) are dropped.
 */
export async function searchAll(
  fetchPage: (url: string) => Promise<SearchBundle>,
  url: string,
  max: number,
): Promise<fhirR4.Resource[]> {
  const resources: fhirR4.Resource[] = [];
  const seen = new Set<string>();
  let next: string | undefined = url;
  while (next && resources.length < max && !seen.has(next)) {
    seen.add(next); // guard against a server that links a page to itself
    const bundle: SearchBundle = await fetchPage(next);
    for (const e of bundle.entry ?? []) {
      if (e.resource && e.resource.resourceType !== "OperationOutcome") resources.push(e.resource);
    }
    next = bundle.link?.find((l) => l.relation === "next")?.url;
  }
  return resources.slice(0, max);
}
