import type { fhirR4 } from "@smile-cdr/fhirts";
import { useState } from "react";
import { combinePlan, extractPlanBundle } from "../../lib/fhirPlanMerge";
import {
  describeVerification,
  isSmartHealthCardFile,
  readSmartHealthCardFile,
} from "../../lib/shcFile";
import { selectAttachment } from "../../services/documentReferenceHelpers";
import { useAppStore } from "../../store/appStore";

export interface BundleLoadResult {
  /** DocumentReferences (clinical notes) found in the bundle. */
  noteCount: number;
  /** Whether the bundle held plan resources (Goal, Observation, ...) that now form the plan. */
  hasPlan: boolean;
}

interface Props {
  onLoaded?: (result: BundleLoadResult) => void;
}

export function SampleBundleLoader({ onLoaded }: Props) {
  const setStandaloneBundle = useAppStore((s) => s.setStandaloneBundle);
  const setLaunchMode = useAppStore((s) => s.setLaunchMode);
  const setLoadedPlanBundle = useAppStore((s) => s.setLoadedPlanBundle);
  const setPhpData = useAppStore((s) => s.setPhpData);
  const setFhirBundle = useAppStore((s) => s.setFhirBundle);
  const setPlanWarnings = useAppStore((s) => s.setPlanWarnings);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatus(null);
    try {
      const text = await file.text();
      if (isSmartHealthCardFile(file.name, text)) await loadHealthCard(text);
      else loadBundle(JSON.parse(text) as fhirR4.Bundle);
    } catch (err) {
      setError(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // So the same file can be chosen again
      e.target.value = "";
    }
  }

  /** A SMART Health Card holds a plan, never notes: load it as plan resources. */
  async function loadHealthCard(text: string) {
    const card = await readSmartHealthCardFile(text);
    const planBundle = extractPlanBundle(card.bundle);
    const plan = combinePlan(null, planBundle);
    if (!plan) throw new Error("The health card holds no plan resources.");
    setLaunchMode("standalone");
    setStandaloneBundle([], {});
    setLoadedPlanBundle(planBundle, card.warnings);
    setPhpData(plan.phpData);
    setFhirBundle(plan.fhirBundle);
    setPlanWarnings([...card.warnings, ...(plan.warnings ?? [])]);
    setStatus(describeVerification(card));
    onLoaded?.({ noteCount: 0, hasPlan: true });
  }

  function loadBundle(bundle: fhirR4.Bundle) {
    if (bundle?.resourceType !== "Bundle") throw new Error("Not a FHIR Bundle.");
    const entries = bundle.entry ?? [];

    const docRefs = entries
      .map((e) => e.resource)
      .filter((r): r is fhirR4.DocumentReference => r?.resourceType === "DocumentReference");

    const binaryCache: Record<string, string> = {};

    // Binary resources — keyed by the full URL used in DocumentReference attachment.url
    for (const entry of entries) {
      const r = entry.resource;
      if (r?.resourceType === "Binary") {
        const binary = r as fhirR4.Binary & { data?: string };
        if (binary.id && binary.data) {
          const docRef = docRefs.find((dr) =>
            dr.content?.some((c) => c.attachment?.url?.endsWith(`/Binary/${binary.id}`)),
          );
          const key = selectAttachment(docRef!)?.url ?? `Binary/${binary.id}`;
          binaryCache[key] = atob(binary.data);
        }
      }
    }

    // DocumentReferences with embedded inline data — keyed as "embedded:{id}"
    for (const dr of docRefs) {
      const att = selectAttachment(dr);
      if (att?.data && !att.url && dr.id) {
        binaryCache[`embedded:${dr.id}`] = atob(att.data);
      }
    }

    // Plan resources (Patient, Goal, Observation, ...) become the plan right away, read with
    // coach-notes' FHIR reader; notes parsed later from this bundle are merged into it.
    const planBundle = extractPlanBundle(bundle);
    const plan = combinePlan(null, planBundle);

    setLaunchMode("standalone");
    setStandaloneBundle(docRefs, binaryCache);
    setLoadedPlanBundle(planBundle);
    if (plan) {
      setPhpData(plan.phpData);
      setFhirBundle(plan.fhirBundle);
      setPlanWarnings(plan.warnings ?? []);
    }
    onLoaded?.({ noteCount: docRefs.length, hasPlan: plan !== null });
  }

  return (
    <div>
      <label htmlFor="bundle-upload">
        <strong>Load FHIR Bundle or SMART Health Card</strong> (.json, .smart-health-card) —
        clinical notes (DocumentReference) and/or plan resources (Patient, Goal, Observation)
      </label>
      <br />
      <input
        id="bundle-upload"
        type="file"
        accept=".json,.smart-health-card"
        onChange={handleFile}
        style={{ marginTop: "0.5rem" }}
      />
      {error && <p style={{ margin: "0.5rem 0 0", fontSize: 12, color: "#c0392b" }}>{error}</p>}
      {status && (
        <p style={{ margin: "0.5rem 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
          {status}
        </p>
      )}
    </div>
  );
}
