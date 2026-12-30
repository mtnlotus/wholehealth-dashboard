import type { fhirR4 } from "@smile-cdr/fhirts";
import { SHCIssuer } from "kill-the-clipboard";
import { type SigningKey, getOrCreateSigningKey, normalizeIssuerUrl } from "../lib/localSigningKey";
import type { CreateSHCResponse } from "./shcClient";

/** Largest numeric QR payload that still fits one QR code (version 40, level L tops out at 2,953). */
export const MAX_SINGLE_QR_SIZE = 2500;

/**
 * Sign a bundle as a SMART Health Card in the browser with this browser's own key, with no call to
 * shc-services. Mirrors shc-services' SHCService so both signers return the same shape.
 */
export async function signSmartHealthCardLocally(
  fhirBundle: fhirR4.Bundle,
  issuerUrl: string,
  key?: SigningKey,
): Promise<CreateSHCResponse> {
  const issuer = normalizeIssuerUrl(issuerUrl);
  if (!issuer) {
    throw new Error("Set an https issuer URL before signing a SMART Health Card in this browser.");
  }
  const { privateKey, publicKey } = key ?? (await getOrCreateSigningKey());
  const shc = await new SHCIssuer({ issuer, privateKey, publicKey }).issue(fhirBundle);
  const { verifiableCredential } = JSON.parse(await shc.asFileContent()) as {
    verifiableCredential: string[];
  };
  // Only offer a QR code when the whole card fits in one: chunked QR is deprecated.
  const chunks = shc.asQRNumeric({ maxSingleQRSize: MAX_SINGLE_QR_SIZE });
  const qrNumeric = chunks.length === 1 ? (chunks[0] ?? null) : null;
  return { verifiableCredential, qrNumeric };
}
