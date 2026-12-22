import type { fhirR4 } from "@smile-cdr/fhirts";

/**
 * A copy of a plan bundle fit to share as a file. Internally (and in SMART Health Cards) entries
 * use short `resource:N` fullUrls; outside that context a fullUrl must be an absolute URI, so
 * each is replaced with a `urn:uuid:` and every reference to it rewritten to match. Entries
 * without a fullUrl get one. The bundle is stamped with the time it was exported.
 */
export function toShareableBundle(
  bundle: fhirR4.Bundle,
  newId: () => string = () => crypto.randomUUID(),
  now: Date = new Date(),
): fhirR4.Bundle {
  const copy = structuredClone(bundle);
  const entries = copy.entry ?? [];

  const urnFor = new Map<string, string>();
  for (const entry of entries) {
    const urn = `urn:uuid:${newId()}`;
    if (entry.fullUrl) urnFor.set(entry.fullUrl, urn);
    const r = entry.resource;
    if (r?.id) urnFor.set(`${r.resourceType}/${r.id}`, urn);
    entry.fullUrl = urn;
  }

  const rewrite = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) rewrite(item);
    } else if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      for (const [key, value] of Object.entries(obj)) {
        if (key === "reference" && typeof value === "string" && urnFor.has(value)) {
          obj[key] = urnFor.get(value);
        } else {
          rewrite(value);
        }
      }
    }
  };
  for (const entry of entries) rewrite(entry.resource);

  return {
    ...copy,
    resourceType: "Bundle",
    type: copy.type ?? "collection",
    timestamp: now.toISOString(),
    entry: entries,
  } as fhirR4.Bundle;
}

/** Save a bundle as a `.json` file (application/fhir+json). */
export function downloadBundle(bundle: fhirR4.Bundle, filename: string): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/fhir+json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
