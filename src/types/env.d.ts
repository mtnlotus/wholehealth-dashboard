/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SMART_CLIENT_ID: string;
  readonly VITE_SMART_PRIVATE_KEY_JWK: string;
  readonly VITE_FHIR_ISS?: string;
  /** shc-services base URL. Unset: cards can only be signed in the browser. */
  readonly VITE_SHC_CREATE_URL?: string;
  /** The hosted service's issuer name, shown in the share dialog (e.g. "Example Health"). */
  readonly VITE_SHC_SERVICE_NAME?: string;
  readonly VITE_PDF_FUNCTION_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
