import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  exportPublicJwks,
  getOrCreateSigningKey,
  normalizeIssuerUrl,
  resetSigningKey,
} from "../../src/lib/localSigningKey";

describe("getOrCreateSigningKey", () => {
  it("keeps one non-extractable key per browser until reset", async () => {
    await resetSigningKey();
    const [a, b] = await Promise.all([getOrCreateSigningKey(), getOrCreateSigningKey()]);
    expect(a.kid).toBe(b.kid);
    expect(a.privateKey.extractable).toBe(false);

    const again = await getOrCreateSigningKey();
    expect(again.kid).toBe(a.kid);

    await resetSigningKey();
    const fresh = await getOrCreateSigningKey();
    expect(fresh.kid).not.toBe(a.kid);
  });
});

describe("exportPublicJwks", () => {
  it("exports only the public key, labelled for SMART Health Cards", async () => {
    const { kid } = await getOrCreateSigningKey();
    const jwks = await exportPublicJwks();
    expect(jwks.keys).toHaveLength(1);
    const [jwk] = jwks.keys;
    expect(jwk).toMatchObject({ kty: "EC", crv: "P-256", kid, use: "sig", alg: "ES256" });
    expect(jwk).not.toHaveProperty("d");
  });
});

describe("normalizeIssuerUrl", () => {
  it.each([
    ["https://issuer.example.org/", "https://issuer.example.org"],
    ["  https://example.org/cards  ", "https://example.org/cards"],
    ["http://localhost:8080", "http://localhost:8080"],
  ])("accepts %s", (input, expected) => {
    expect(normalizeIssuerUrl(input)).toBe(expected);
  });

  it.each([
    "",
    "issuer.example.org",
    "http://issuer.example.org",
    "https://example.org/?a=1",
    "ftp://x",
  ])("rejects %s", (input) => {
    expect(normalizeIssuerUrl(input)).toBeNull();
  });
});
