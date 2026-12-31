import type { fhirR4 } from "@smile-cdr/fhirts";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeDisplay } from "../../components/QRCodeDisplay";
import { type ShcSigner, useCreateSHC } from "../../hooks/useCreateSHC";
import { downloadBundle, toShareableBundle } from "../../lib/fhirExport";
import { getIssuerUrl, normalizeIssuerUrl } from "../../lib/localSigningKey";
import {
  DEFAULT_SELECTED,
  SECTIONS,
  type SectionDef,
  type SectionSelections,
  filterBundle,
  isShared,
  sectionsWithData,
  withEhrResources,
  withoutDanglingReferences,
} from "../../lib/sharePlan";
import { type CreateSHCResponse, IssuerNotTrustedError } from "../../services/shcClient";
import { SignerPicker, defaultSigner } from "./SignerPicker";

// ─── Download helper ──────────────────────────────────────────────────────────
function downloadSHC(verifiableCredential: string[]): void {
  const blob = new Blob([JSON.stringify({ verifiableCredential }, null, 2)], {
    type: "application/smart-health-card",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "health-card.smart-health-card";
  a.click();
  URL.revokeObjectURL(url);
}

const GROUP_LEGEND_STYLE: CSSProperties = {
  padding: 0,
  marginBottom: "0.25rem",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

// ─── Share formats ────────────────────────────────────────────────────────────
type ShareFormat = "shc" | "fhir";

const FORMATS: { key: ShareFormat; label: string; description: string }[] = [
  {
    key: "shc",
    label: "SMART Health Card",
    description: "Signed, verifiable card: scan the QR code or download a .smart-health-card file",
  },
  {
    key: "fhir",
    label: "FHIR Bundle",
    description: "Download the plan as FHIR R4 JSON, for import into another health app or EHR",
  },
];

function FormatPicker({
  value,
  onChange,
}: {
  value: ShareFormat;
  onChange: (format: ShareFormat) => void;
}) {
  return (
    <fieldset style={{ border: "none", margin: 0, padding: "0.75rem 0 0.25rem" }}>
      <legend
        style={{
          padding: 0,
          marginBottom: "0.5rem",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.07em",
          textTransform: "uppercase",
          color: "var(--color-text-muted)",
        }}
      >
        Format
      </legend>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
        {FORMATS.map((f) => {
          const selected = f.key === value;
          return (
            <label
              key={f.key}
              style={{
                display: "flex",
                gap: "0.5rem",
                alignItems: "flex-start",
                padding: "0.625rem 0.75rem",
                borderRadius: "var(--radius-md)",
                border: `1px solid ${selected ? "var(--color-active-badge)" : "var(--color-border)"}`,
                background: selected ? "var(--color-bg-highlight)" : "var(--color-bg-card)",
                cursor: "pointer",
              }}
            >
              <input
                type="radio"
                name="share-format"
                value={f.key}
                checked={selected}
                onChange={() => onChange(f.key)}
                style={{ marginTop: 3, accentColor: "var(--color-active-badge)", flexShrink: 0 }}
              />
              <span>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{f.label}</span>
                <span style={{ display: "block", fontSize: 11, color: "var(--color-text-muted)" }}>
                  {f.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// ─── Checkbox row ─────────────────────────────────────────────────────────────
function SectionCheckbox({
  def,
  checked,
  disabled,
  onChange,
}: {
  def: SectionDef;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "0.75rem",
        padding: "0.625rem 0",
        borderBottom: "1px solid var(--color-border-light)",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled && !def.required ? 0.55 : 1,
        userSelect: "none",
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        style={{ marginTop: 3, accentColor: "var(--color-active-badge)", flexShrink: 0 }}
      />
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--color-text)" }}>
          {def.label}
          {def.required && (
            <span
              style={{
                marginLeft: "0.4rem",
                fontSize: 10,
                fontWeight: 600,
                color: "var(--color-active-badge)",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
              }}
            >
              Required
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginTop: 2 }}>
          {def.description}
        </div>
      </div>
    </label>
  );
}

// ─── Modal ────────────────────────────────────────────────────────────────────
interface ModalProps {
  fhirBundle: fhirR4.Bundle;
  ehrResources?: fhirR4.Resource[];
  onClose: () => void;
}

function SharePlanDialog({ fhirBundle: planBundle, ehrResources = [], onClose }: ModalProps) {
  const { bundle: fhirBundle, ehrEntries } = useMemo(
    () => withEhrResources(planBundle, ehrResources),
    [planBundle, ehrResources],
  );
  // Offer only the sections the plan has data for
  const sections = useMemo(() => {
    const available = sectionsWithData(fhirBundle, ehrEntries);
    return SECTIONS.filter((def) => available.has(def.key));
  }, [fhirBundle, ehrEntries]);
  const planSections = sections.filter((def) => def.group === "plan");
  const ehrSections = sections.filter((def) => def.group === "ehr");
  const [format, setFormat] = useState<ShareFormat>("shc");
  const [selections, setSelections] = useState<SectionSelections>(DEFAULT_SELECTED);
  const [shcResult, setShcResult] = useState<CreateSHCResponse | null>(null);
  const [signer, setSigner] = useState<ShcSigner>(defaultSigner);
  const [issuerUrl, setIssuerUrlState] = useState(getIssuerUrl);
  const { mutate, isPending, error, reset } = useCreateSHC();
  const canGenerate = signer === "service" || normalizeIssuerUrl(issuerUrl) !== null;
  const dialogRef = useRef<HTMLDivElement>(null);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  // A card made under other choices no longer matches what's on screen
  function clearResult() {
    setShcResult(null);
    reset();
  }

  function toggle(key: keyof SectionSelections, value: boolean) {
    setSelections((prev) => ({ ...prev, [key]: value }));
    clearResult();
  }

  function handleGenerate() {
    const filtered = withoutDanglingReferences(filterBundle(fhirBundle, selections, ehrEntries));
    mutate({ bundle: filtered, signer, issuerUrl }, { onSuccess: setShcResult });
  }

  function handleDownloadBundle() {
    const shareable = toShareableBundle(
      withoutDanglingReferences(filterBundle(fhirBundle, selections, ehrEntries)),
    );
    const date = (shareable.timestamp ?? "").slice(0, 10);
    downloadBundle(shareable, `personal-health-plan-${date}.json`);
  }

  const renderSection = (def: SectionDef) => (
    <SectionCheckbox
      key={def.key}
      def={def}
      checked={isShared(selections, def)}
      disabled={!!def.required || (!!def.requires && !selections[def.requires])}
      onChange={(v) => toggle(def.key, v)}
    />
  );

  const selectedCount = sections.filter((def) => isShared(selections, def)).length;

  return (
    // Backdrop
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: "1rem",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Share Health Plan"
        style={{
          background: "var(--color-bg-card)",
          borderRadius: "var(--radius-lg)",
          boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
          width: "100%",
          maxWidth: 480,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "1.25rem 1.25rem 1rem",
            borderBottom: "1px solid var(--color-border-light)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--color-primary)" }}>
              Share Health Plan
            </h2>
            <p style={{ margin: "0.25rem 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
              Choose a format and which sections of the plan to include. Only active goals and
              action steps are shared.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              background: "none",
              border: "none",
              fontSize: 22,
              cursor: "pointer",
              color: "var(--color-text-muted)",
              padding: "0.25rem",
              lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        {/* Scrollable body */}
        <div style={{ overflowY: "auto", flex: 1, padding: "0 1.25rem" }}>
          <FormatPicker value={format} onChange={setFormat} />
          {format === "shc" && (
            <SignerPicker
              signer={signer}
              onSignerChange={(value) => {
                setSigner(value);
                clearResult();
              }}
              issuerUrl={issuerUrl}
              onIssuerUrlChange={(value) => {
                setIssuerUrlState(value);
                clearResult();
              }}
              onKeyChange={clearResult}
            />
          )}
          <div style={{ paddingTop: "0.5rem", paddingBottom: "0.5rem" }}>
            {planSections.map(renderSection)}
          </div>
          {ehrSections.length > 0 && (
            <fieldset style={{ border: "none", margin: 0, padding: "0.5rem 0" }}>
              <legend style={GROUP_LEGEND_STYLE}>Clinical Data</legend>
              {ehrSections.map(renderSection)}
            </fieldset>
          )}

          {/* Error */}
          {format === "shc" && error && (
            <div
              style={{
                marginTop: "0.75rem",
                padding: "0.75rem",
                borderRadius: "var(--radius-md)",
                background: error instanceof IssuerNotTrustedError ? "#fff3cd" : "#fde8e8",
                color: error instanceof IssuerNotTrustedError ? "#856404" : "#c0392b",
                fontSize: 13,
              }}
            >
              {error instanceof IssuerNotTrustedError
                ? "Health card generation is not available for this organization. Contact your administrator."
                : `Error: ${error.message}`}
            </div>
          )}

          {/* Result */}
          {format === "shc" && shcResult && (
            <div
              style={{
                marginTop: "1rem",
                padding: "1rem",
                background: "var(--color-bg-card-warm)",
                borderRadius: "var(--radius-md)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              {shcResult.qrNumeric ? (
                <>
                  <p
                    style={{
                      margin: 0,
                      fontSize: 13,
                      color: "var(--color-text-muted)",
                      textAlign: "center",
                    }}
                  >
                    Scan this QR code with a SMART Health Card reader
                  </p>
                  <QRCodeDisplay value={shcResult.qrNumeric} />
                </>
              ) : (
                <p
                  style={{
                    margin: 0,
                    fontSize: 13,
                    color: "#856404",
                    background: "#fff3cd",
                    padding: "0.75rem",
                    borderRadius: "var(--radius-md)",
                    textAlign: "center",
                    width: "100%",
                    boxSizing: "border-box",
                  }}
                >
                  This health plan is too large for a single QR code. Use <strong>Download</strong>{" "}
                  to save the file.
                </p>
              )}
              <button
                type="button"
                onClick={() => downloadSHC(shcResult.verifiableCredential)}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--color-border)",
                  background: "var(--color-bg-card)",
                  color: "var(--color-text)",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                ⬇ Download .smart-health-card
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "1rem 1.25rem",
            borderTop: "1px solid var(--color-border-light)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {selectedCount} of {sections.length} section{sections.length !== 1 ? "s" : ""} selected
          </span>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "0.5rem 1rem",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-card)",
                color: "var(--color-text)",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              Cancel
            </button>
            {format === "fhir" ? (
              <button
                type="button"
                onClick={handleDownloadBundle}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "var(--radius-md)",
                  border: "none",
                  background: "var(--color-active-badge)",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                ⬇ Download FHIR Bundle
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGenerate}
                disabled={isPending || !canGenerate}
                title={canGenerate ? undefined : "Set an issuer URL to sign in this browser"}
                style={{
                  padding: "0.5rem 1.25rem",
                  borderRadius: "var(--radius-md)",
                  border: "none",
                  background: isPending || !canGenerate ? "#6aab78" : "var(--color-active-badge)",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: isPending ? "wait" : canGenerate ? "pointer" : "not-allowed",
                  fontFamily: "inherit",
                  transition: "background 0.15s",
                }}
              >
                {isPending ? "Generating…" : shcResult ? "Regenerate" : "Generate"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Public component ─────────────────────────────────────────────────────────
interface Props {
  fhirBundle: fhirR4.Bundle;
  /** EHR resources (e.g. conditions, medications) that may be shared with the plan. */
  ehrResources?: fhirR4.Resource[];
}

/** "Share Health Plan" button and dialog: share the plan as a SMART Health Card or FHIR Bundle. */
export function SharePlanModal({ fhirBundle, ehrResources }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.4rem",
          padding: "0.5rem 1rem",
          borderRadius: "var(--radius-md)",
          border: "none",
          background: "var(--color-active-badge)",
          color: "#fff",
          fontSize: 13,
          fontWeight: 700,
          cursor: "pointer",
          fontFamily: "inherit",
          whiteSpace: "nowrap",
        }}
      >
        <span style={{ fontSize: 15 }} aria-hidden="true">
          ⇪
        </span>
        Share Health Plan
      </button>

      {open && (
        <SharePlanDialog
          fhirBundle={fhirBundle}
          ehrResources={ehrResources}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
