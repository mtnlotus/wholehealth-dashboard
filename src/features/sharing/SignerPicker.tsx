import { useEffect, useState } from "react";
import {
  type ShcSigner,
  serviceIssuerName,
  serviceSigningAvailable,
} from "../../hooks/useCreateSHC";
import {
  exportPublicJwks,
  getOrCreateSigningKey,
  normalizeIssuerUrl,
  resetSigningKey,
  setIssuerUrl,
} from "../../lib/localSigningKey";

const LEGEND_STYLE = {
  padding: 0,
  marginBottom: "0.5rem",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
} as const;

const SMALL_BUTTON_STYLE = {
  padding: "0.3rem 0.75rem",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-card)",
  color: "var(--color-text)",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  fontFamily: "inherit",
} as const;

const SIGNERS: { key: ShcSigner; label: string; description: string }[] = [
  {
    key: "local",
    label: "This browser (self-signed)",
    description: "Signed with a key kept only in this browser; no service call",
  },
  {
    key: "service",
    label: "Hosted service",
    description: serviceIssuerName
      ? `Signed by the ${serviceIssuerName} issuer`
      : "Signed by the configured SMART Health Card service",
  },
];

function downloadJson(value: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Issuer URL, key id, jwks.json download and key reset for cards signed in this browser. */
function LocalSigningSettings({
  issuerUrl,
  onIssuerUrlChange,
  onKeyChange,
}: {
  issuerUrl: string;
  onIssuerUrlChange: (value: string) => void;
  onKeyChange: () => void;
}) {
  const [kid, setKid] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const issuerValid = normalizeIssuerUrl(issuerUrl) !== null;
  const jwksLocation = issuerValid
    ? `${normalizeIssuerUrl(issuerUrl)}/.well-known/jwks.json`
    : null;

  useEffect(() => {
    if (kid) return;
    getOrCreateSigningKey()
      .then((k) => setKid(k.kid))
      .catch((e: unknown) => setKeyError(e instanceof Error ? e.message : String(e)));
  }, [kid]);

  async function handleReset() {
    const ok = window.confirm(
      "Create a new signing key for this browser? Cards already signed with the current key will " +
        "stop verifying unless you keep its public key in your hosted jwks.json.",
    );
    if (!ok) return;
    await resetSigningKey();
    setKid(null);
    onKeyChange();
  }

  return (
    <div
      style={{
        marginTop: "0.5rem",
        padding: "0.75rem",
        borderRadius: "var(--radius-md)",
        background: "var(--color-bg-card-warm)",
        fontSize: 12,
        color: "var(--color-text)",
      }}
    >
      <label style={{ display: "block", fontWeight: 600, marginBottom: "0.25rem" }}>
        Issuer URL
        <input
          type="url"
          value={issuerUrl}
          placeholder="https://cards.example.org"
          onChange={(e) => {
            setIssuerUrl(e.target.value);
            onIssuerUrlChange(e.target.value);
          }}
          aria-invalid={issuerUrl !== "" && !issuerValid}
          style={{
            display: "block",
            width: "100%",
            boxSizing: "border-box",
            marginTop: "0.25rem",
            padding: "0.4rem 0.5rem",
            borderRadius: "var(--radius-md)",
            border: `1px solid ${issuerUrl !== "" && !issuerValid ? "#c0392b" : "var(--color-border)"}`,
            fontSize: 13,
            fontWeight: 400,
            fontFamily: "inherit",
          }}
        />
      </label>
      {issuerUrl !== "" && !issuerValid && (
        <p style={{ margin: "0.25rem 0 0", color: "#c0392b" }}>
          Use an https URL with no query string (http is allowed only for localhost).
        </p>
      )}
      <p style={{ margin: "0.5rem 0", color: "var(--color-text-muted)" }}>
        Verifiers check the signature with the public key at{" "}
        <code>{jwksLocation ?? "<issuer URL>/.well-known/jwks.json"}</code>. Host this browser's{" "}
        <code>jwks.json</code> there, with CORS allowed, or readers will show the card as
        unverified.
      </p>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <span style={{ color: "var(--color-text-muted)" }}>
          Key ID:{" "}
          <code title={kid ?? undefined}>
            {kid ? `${kid.slice(0, 12)}…` : keyError ? "—" : "…"}
          </code>
        </span>
        <button
          type="button"
          style={SMALL_BUTTON_STYLE}
          disabled={!kid}
          onClick={() => exportPublicJwks().then((jwks) => downloadJson(jwks, "jwks.json"))}
        >
          ⬇ jwks.json
        </button>
        <button type="button" style={SMALL_BUTTON_STYLE} disabled={!kid} onClick={handleReset}>
          New key
        </button>
      </div>
      {keyError && (
        <p style={{ margin: "0.5rem 0 0", color: "#c0392b" }}>
          This browser can't store a signing key: {keyError}
        </p>
      )}
    </div>
  );
}

/**
 * Choose who signs a SMART Health Card. When shc-services isn't configured for this build, only
 * the browser's own key is offered.
 */
export function SignerPicker({
  signer,
  onSignerChange,
  issuerUrl,
  onIssuerUrlChange,
  onKeyChange,
}: {
  signer: ShcSigner;
  onSignerChange: (signer: ShcSigner) => void;
  issuerUrl: string;
  onIssuerUrlChange: (value: string) => void;
  /** Called after the browser's key is replaced, so a card signed with the old key is cleared. */
  onKeyChange: () => void;
}) {
  return (
    <fieldset style={{ border: "none", margin: 0, padding: "0.5rem 0 0.25rem" }}>
      <legend style={LEGEND_STYLE}>Signed by</legend>
      {serviceSigningAvailable && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
          {SIGNERS.map((s) => {
            const selected = s.key === signer;
            return (
              <label
                key={s.key}
                style={{
                  display: "flex",
                  gap: "0.5rem",
                  alignItems: "flex-start",
                  padding: "0.5rem 0.75rem",
                  borderRadius: "var(--radius-md)",
                  border: `1px solid ${selected ? "var(--color-active-badge)" : "var(--color-border)"}`,
                  background: selected ? "var(--color-bg-highlight)" : "var(--color-bg-card)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="radio"
                  name="shc-signer"
                  value={s.key}
                  checked={selected}
                  onChange={() => onSignerChange(s.key)}
                  style={{ marginTop: 3, accentColor: "var(--color-active-badge)", flexShrink: 0 }}
                />
                <span>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{s.label}</span>
                  <span
                    style={{ display: "block", fontSize: 11, color: "var(--color-text-muted)" }}
                  >
                    {s.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
      {signer === "local" && (
        <LocalSigningSettings
          issuerUrl={issuerUrl}
          onIssuerUrlChange={onIssuerUrlChange}
          onKeyChange={onKeyChange}
        />
      )}
    </fieldset>
  );
}

/** The signer a share dialog starts with: always this browser; the service is opt-in. */
export function defaultSigner(): ShcSigner {
  return "local";
}
