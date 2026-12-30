import type { fhirR4 } from "@smile-cdr/fhirts";
import { JWSProcessor, SHCReader } from "kill-the-clipboard";
import { mergePlanBundles } from "./fhirPlanMerge";
import { getStoredSigningKey } from "./localSigningKey";

/** How a credential's signature was checked. */
export type ShcVerification =
  | { status: "verified"; by: "issuer key" | "this browser's key" }
  | { status: "unverified"; reason: string };

export interface ShcCredential {
  issuer: string;
  verification: ShcVerification;
  bundle: fhirR4.Bundle;
}

export interface ShcFileResult {
  /** The cards' FHIR Bundles, merged into one when the file holds several. */
  bundle: fhirR4.Bundle;
  credentials: ShcCredential[];
  /** One per credential that couldn't be verified; the plan is loaded regardless. */
  warnings: string[];
}

/** Whether a file looks like a SMART Health Card file: its name, or a verifiableCredential array. */
export function isSmartHealthCardFile(name: string, text?: string): boolean {
  if (name.toLowerCase().endsWith(".smart-health-card")) return true;
  if (!text) return false;
  try {
    return Array.isArray(
      (JSON.parse(text) as { verifiableCredential?: unknown }).verifiableCredential,
    );
  } catch {
    return false;
  }
}

/**
 * Read a `.smart-health-card` file: decode each credential's FHIR Bundle and check its signature.
 *
 * A card signed by this browser is checked against this browser's key with no fetch. Any other
 * card is checked against the key its issuer publishes at `<iss>/.well-known/jwks.json`. A card
 * that can't be verified (no published key, CORS, a bad signature, expired) is still read, with
 * a warning saying why, so the caller can load it and flag it.
 */
export async function readSmartHealthCardFile(text: string): Promise<ShcFileResult> {
  let jwsList: unknown;
  try {
    jwsList = (JSON.parse(text) as { verifiableCredential?: unknown }).verifiableCredential;
  } catch {
    throw new Error("Not a SMART Health Card file: it isn't JSON.");
  }
  if (
    !Array.isArray(jwsList) ||
    jwsList.length === 0 ||
    !jwsList.every((j) => typeof j === "string")
  ) {
    throw new Error("Not a SMART Health Card file: no verifiableCredential list.");
  }

  const localKey = await getStoredSigningKey();
  const credentials: ShcCredential[] = [];
  for (const jws of jwsList as string[]) {
    let header: { kid?: string };
    let payload: Awaited<ReturnType<JWSProcessor["parseUnverified"]>>["payload"];
    try {
      ({ header, payload } = await new JWSProcessor().parseUnverified(jws));
    } catch (e) {
      throw new Error(`Not a readable SMART Health Card: ${message(e)}`);
    }
    const bundle = payload.vc?.credentialSubject?.fhirBundle as fhirR4.Bundle | undefined;
    if (!bundle || bundle.resourceType !== "Bundle") {
      throw new Error("Not a readable SMART Health Card: it holds no FHIR Bundle.");
    }

    const ownKey = !!localKey && header.kid === localKey.kid;
    let verification: ShcVerification;
    try {
      await new SHCReader({ publicKey: ownKey ? localKey.publicKey : null }).fromJWS(jws);
      verification = { status: "verified", by: ownKey ? "this browser's key" : "issuer key" };
    } catch (e) {
      verification = { status: "unverified", reason: message(e) };
    }
    credentials.push({ issuer: payload.iss, verification, bundle });
  }

  const warnings = credentials.flatMap((c) =>
    c.verification.status === "unverified"
      ? [
          `SMART Health Card from ${c.issuer} could not be verified (${c.verification.reason}). Check where it came from before relying on it.`,
        ]
      : [],
  );
  const bundle =
    credentials.length === 1
      ? (credentials[0] as ShcCredential).bundle
      : mergePlanBundles(credentials.map((c) => c.bundle));
  return { bundle, credentials, warnings };
}

/** A one-line description of what was loaded, e.g. "verified with the issuer's key". */
export function describeVerification(result: ShcFileResult): string {
  const issuers = [...new Set(result.credentials.map((c) => c.issuer))].join(", ");
  const all = result.credentials.map((c) => c.verification);
  if (all.every((v) => v.status === "verified")) {
    const by = all.every((v) => v.status === "verified" && v.by === "this browser's key")
      ? "this browser's key"
      : "the issuer's published key";
    return `Loaded SMART Health Card from ${issuers}, verified with ${by}.`;
  }
  return `Loaded SMART Health Card from ${issuers}, not verified (see the plan warning).`;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
