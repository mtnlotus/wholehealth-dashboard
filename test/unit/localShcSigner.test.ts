import type { fhirR4 } from "@smile-cdr/fhirts";
import { base64url, decodeProtectedHeader } from "jose";
import { SHCReader, decompressDeflateRaw, deriveKidFromPublicKey } from "kill-the-clipboard";
import { beforeAll, describe, expect, it } from "vitest";
import type { SigningKey } from "../../src/lib/localSigningKey";
import { signSmartHealthCardLocally } from "../../src/services/localShcSigner";

// Synthetic, de-identified data only.
const bundle: fhirR4.Bundle = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      fullUrl: "resource:0",
      resource: {
        resourceType: "Patient",
        name: [{ family: "Example", given: ["Pat"] }],
        birthDate: "1970-01-01",
      } as fhirR4.Patient,
    },
  ],
};

let key: SigningKey;

beforeAll(async () => {
  // Non-extractable private key, as the browser key store makes it.
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  key = { ...pair, kid: await deriveKidFromPublicKey(pair.publicKey) };
});

describe("signSmartHealthCardLocally", () => {
  it("signs a card that verifies against this browser's public key", async () => {
    const result = await signSmartHealthCardLocally(bundle, "https://issuer.example.org/", key);
    expect(result.verifiableCredential).toHaveLength(1);
    const jws = result.verifiableCredential[0] as string;
    expect(decodeProtectedHeader(jws).kid).toBe(key.kid);

    const publicJwk = await crypto.subtle.exportKey("jwk", key.publicKey);
    const shc = await new SHCReader({ publicKey: publicJwk }).fromJWS(jws);
    // The payload is DEFLATE-compressed (zip: "DEF"), as SMART Health Cards require.
    const raw = await decompressDeflateRaw(base64url.decode(jws.split(".")[1] as string));
    expect(JSON.parse(new TextDecoder().decode(raw)).iss).toBe("https://issuer.example.org");
    const read = shc.getOriginalBundle();
    expect(read.entry?.[0]?.resource?.resourceType).toBe("Patient");
    expect(result.qrNumeric).toMatch(/^shc:\/\d+$/);
  });

  it("omits the QR code when the card won't fit in one", async () => {
    const large: fhirR4.Bundle = {
      ...bundle,
      entry: Array.from({ length: 40 }, (_, i) => ({
        fullUrl: `resource:${i}`,
        resource: {
          resourceType: "Observation",
          status: "final",
          code: { text: `Synthetic observation ${i} ${crypto.randomUUID()}` },
          valueString: crypto.randomUUID(),
        } as fhirR4.Observation,
      })),
    };
    const result = await signSmartHealthCardLocally(large, "https://issuer.example.org", key);
    expect(result.verifiableCredential).toHaveLength(1);
    expect(result.qrNumeric).toBeNull();
  });

  it("refuses an unusable issuer URL", async () => {
    await expect(
      signSmartHealthCardLocally(bundle, "http://issuer.example.org", key),
    ).rejects.toThrow(/issuer URL/);
  });
});
