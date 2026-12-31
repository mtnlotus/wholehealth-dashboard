import type { fhirR4 } from "@smile-cdr/fhirts";
import { useMutation } from "@tanstack/react-query";
import { signSmartHealthCardLocally } from "../services/localShcSigner";
import { createSmartHealthCard } from "../services/shcClient";
import { useAppStore } from "../store/appStore";

/** Who signs the card: the hosted shc-services issuer's key, or this browser's own key. */
export type ShcSigner = "service" | "local";

/** shc-services is configured for this build. Without it, cards can only be signed locally. */
export const serviceSigningAvailable = Boolean(import.meta.env.VITE_SHC_CREATE_URL);

/** The hosted service's issuer, as the share dialog names it (VITE_SHC_SERVICE_NAME). */
export const serviceIssuerName = import.meta.env.VITE_SHC_SERVICE_NAME?.trim() || undefined;

export interface CreateSHCRequest {
  bundle: fhirR4.Bundle;
  signer: ShcSigner;
  /** Issuer URL for a locally signed card; required when signer is "local". */
  issuerUrl?: string;
}

export function useCreateSHC() {
  const smartClient = useAppStore((s) => s.smartClient);

  return useMutation({
    mutationFn: async ({ bundle, signer, issuerUrl }: CreateSHCRequest) => {
      // Signed in this browser: no service call, no token, works with or without an EHR.
      if (signer === "local") return signSmartHealthCardLocally(bundle, issuerUrl ?? "");

      // Use the active EHR session token — no Azure client secret needed.
      // shc-services validates this token against the EHR's published JWKS.
      // Prefer the ID token over the access token for shc-services auth.
      // ID tokens are OIDC-signed with published keys and have a standard HTTP iss
      // (e.g. https://fhir.epic.com/interconnect-fhir-oauth/oauth2) that supports
      // JWKS discovery. Access tokens from some EHRs (e.g. Epic) use unpublished keys.
      const idToken = smartClient?.getState("tokenResponse.id_token") as string | undefined;
      const accessToken = smartClient?.getState("tokenResponse.access_token") as string | undefined;
      const token = idToken ?? accessToken;

      if (!token) {
        // Local dev server only (`pnpm dev`, e.g. /dev with no EHR): call shc-services without a
        // token. It accepts that only when run with AUTH_DISABLED (`pnpm dev:noauth` there).
        // Production builds never take this path.
        if (import.meta.env.DEV) return createSmartHealthCard(bundle);
        throw new Error(
          "No active EHR session. Launch from an EHR, or sign the card in this browser instead.",
        );
      }

      return createSmartHealthCard(bundle, token);
    },
  });
}
