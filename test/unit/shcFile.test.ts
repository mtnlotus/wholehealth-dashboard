import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { fhirR4 } from "@smile-cdr/fhirts";
import { deriveKidFromPublicKey } from "kill-the-clipboard";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { combinePlan, extractPlanBundle } from "../../src/lib/fhirPlanMerge";
import { type SigningKey, getOrCreateSigningKey } from "../../src/lib/localSigningKey";
import { ALL_SELECTED, filterBundle, withoutDanglingReferences } from "../../src/lib/sharePlan";
import {
  describeVerification,
  isSmartHealthCardFile,
  readSmartHealthCardFile,
} from "../../src/lib/shcFile";
import { signSmartHealthCardLocally } from "../../src/services/localShcSigner";

// Synthetic, de-identified data only.
const ISSUER = "https://issuer.example.org";

const plan: fhirR4.Bundle = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      fullUrl: "resource:0",
      resource: { resourceType: "Patient", name: [{ family: "Example" }] } as fhirR4.Patient,
    },
    {
      fullUrl: "resource:1",
      resource: {
        resourceType: "Goal",
        lifecycleStatus: "active",
        description: { text: "Walk 15 minutes twice a week" },
        subject: { reference: "resource:0" },
      } as fhirR4.Goal,
    },
  ],
};

const fileOf = (verifiableCredential: string[]) => JSON.stringify({ verifiableCredential });

let issuerKey: SigningKey;
let issuerJwks: { keys: JsonWebKey[] };

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  issuerKey = { ...pair, kid: await deriveKidFromPublicKey(pair.publicKey) };
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  issuerJwks = { keys: [{ ...jwk, kid: issuerKey.kid, use: "sig", alg: "ES256" } as JsonWebKey] };
});

afterEach(() => vi.unstubAllGlobals());

const stubJwks = (ok: boolean) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      expect(url).toBe(`${ISSUER}/.well-known/jwks.json`);
      return ok
        ? new Response(JSON.stringify(issuerJwks), { status: 200 })
        : new Response("Not found", { status: 404, statusText: "Not Found" });
    }),
  );

describe("readSmartHealthCardFile", () => {
  it("verifies a card this browser signed with its own key, with no fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const own = await getOrCreateSigningKey();
    const { verifiableCredential } = await signSmartHealthCardLocally(plan, ISSUER, own);

    const result = await readSmartHealthCardFile(fileOf(verifiableCredential));
    expect(result.credentials[0]?.verification).toEqual({
      status: "verified",
      by: "this browser's key",
    });
    expect(result.warnings).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(describeVerification(result)).toMatch(/verified with this browser's key/);
  });

  it("verifies against the issuer's published key", async () => {
    stubJwks(true);
    const { verifiableCredential } = await signSmartHealthCardLocally(plan, ISSUER, issuerKey);
    const result = await readSmartHealthCardFile(fileOf(verifiableCredential));
    expect(result.credentials[0]?.verification).toEqual({ status: "verified", by: "issuer key" });
    expect(result.credentials[0]?.issuer).toBe(ISSUER);
  });

  it("still reads a card it can't verify, with a warning", async () => {
    stubJwks(false);
    const { verifiableCredential } = await signSmartHealthCardLocally(plan, ISSUER, issuerKey);
    const result = await readSmartHealthCardFile(fileOf(verifiableCredential));
    expect(result.credentials[0]?.verification.status).toBe("unverified");
    expect(result.warnings[0]).toMatch(
      /^SMART Health Card from https:\/\/issuer\.example\.org could not be verified \(.*404/,
    );
    expect(result.bundle.entry?.[1]?.resource?.resourceType).toBe("Goal");
  });

  it("warns about a card whose signature was altered", async () => {
    stubJwks(true);
    const { verifiableCredential } = await signSmartHealthCardLocally(plan, ISSUER, issuerKey);
    const jws = verifiableCredential[0] as string;
    const sig = jws.slice(jws.lastIndexOf(".") + 1);
    const flipped = `${jws.slice(0, jws.lastIndexOf(".") + 1)}${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    const result = await readSmartHealthCardFile(fileOf([flipped]));
    expect(result.credentials[0]?.verification.status).toBe("unverified");
    expect(result.warnings).toHaveLength(1);
  });

  it("merges a file's several cards into one bundle", async () => {
    stubJwks(true);
    const a = await signSmartHealthCardLocally(plan, ISSUER, issuerKey);
    const b = await signSmartHealthCardLocally(plan, ISSUER, issuerKey);
    const result = await readSmartHealthCardFile(
      fileOf([...a.verifiableCredential, ...b.verifiableCredential]),
    );
    expect(result.credentials).toHaveLength(2);
    // The same Patient and Goal in both cards merge into one of each
    const types = (result.bundle.entry ?? []).map((e) => e.resource?.resourceType).sort();
    expect(types).toEqual(["Goal", "Patient"]);
  });

  it("rejects files that aren't health cards", async () => {
    await expect(readSmartHealthCardFile("not json")).rejects.toThrow(/isn't JSON/);
    await expect(readSmartHealthCardFile('{"resourceType":"Bundle"}')).rejects.toThrow(
      /no verifiableCredential/,
    );
    await expect(readSmartHealthCardFile(fileOf(["a.b"]))).rejects.toThrow(/Not a readable/);
  });

  it("reads back the plan the Share dialog signs", async () => {
    stubJwks(true);
    const examples = JSON.parse(
      readFileSync(resolve(__dirname, "../pco-examples/pco-examples-transaction.json"), "utf-8"),
    ) as fhirR4.Bundle;
    // The plan as the store holds it (merged, resource:N references), as the dialog receives it
    const source = combinePlan(null, extractPlanBundle(examples))?.fhirBundle as fhirR4.Bundle;
    const shared = withoutDanglingReferences(filterBundle(source, ALL_SELECTED));
    const { verifiableCredential } = await signSmartHealthCardLocally(shared, ISSUER, issuerKey);

    const result = await readSmartHealthCardFile(fileOf(verifiableCredential));
    const count = (b: fhirR4.Bundle, type: string) =>
      (b.entry ?? []).filter((e) => e.resource?.resourceType === type).length;
    for (const type of ["Patient", "Goal", "Observation"]) {
      expect(count(result.bundle, type)).toBe(count(shared, type));
    }
    const before = combinePlan(null, extractPlanBundle(shared))?.phpData.goals.map((g) => g.text);
    const after = combinePlan(null, extractPlanBundle(result.bundle))?.phpData.goals.map(
      (g) => g.text,
    );
    expect(after).toEqual(before);
  });
});

describe("isSmartHealthCardFile", () => {
  it("recognizes the extension or a verifiableCredential list", () => {
    expect(isSmartHealthCardFile("card.smart-health-card")).toBe(true);
    expect(isSmartHealthCardFile("card.json", fileOf(["x"]))).toBe(true);
    expect(isSmartHealthCardFile("bundle.json", '{"resourceType":"Bundle"}')).toBe(false);
  });
});
