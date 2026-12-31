import { useEffect } from "react";
import { fetchEhrPlan } from "../lib/ehrPlan";
import { combinePlan, mergePlanBundles } from "../lib/fhirPlanMerge";
import { fhirRequest } from "../lib/fhirRequest";
import { useAppStore } from "../store/appStore";
import { useSmartClient } from "./useSmartClient";
import { useSmartScopes } from "./useSmartScopes";

/**
 * In an EHR launch, load the plan the EHR already records (PCO goals, CarePlans and their action
 * steps, assessments, outcome scores) as soon as the dashboard opens, whatever tab it opens on and
 * whether or not the patient has coaching notes. It runs once per patient.
 *
 * Parsing coaching notes reads the EHR plan again and merges it with the notes, so if notes are
 * parsed first, that plan is kept and this one is not applied.
 */
export function useEhrPlan(): void {
  const client = useSmartClient();
  const patientId = client?.patient?.id ?? undefined;
  const { hasResourceScope } = useSmartScopes();
  const loadedFor = useAppStore((s) => s.ehrPlanLoadedFor);
  const setLoadedFor = useAppStore((s) => s.setEhrPlanLoadedFor);

  useEffect(() => {
    if (!client || !patientId || loadedFor === patientId) return;
    // Marked first so it runs once; the re-render this causes must not abandon the fetch
    setLoadedFor(patientId);
    fetchEhrPlan(
      (url) => fhirRequest(client, url),
      patientId,
      [],
      hasResourceScope,
      client.state.serverUrl,
    )
      .then(({ bundle }) => {
        const state = useAppStore.getState();
        // Notes parsed meanwhile already merged the EHR plan
        if (!bundle || state.phpData) return;
        const loaded = state.loadedPlanBundle
          ? mergePlanBundles([bundle, state.loadedPlanBundle])
          : bundle;
        const plan = combinePlan(null, loaded);
        if (!plan) return;
        state.setPhpData(plan.phpData);
        state.setFhirBundle(plan.fhirBundle);
        state.setPlanWarnings([...state.loadedPlanWarnings, ...(plan.warnings ?? [])]);
      })
      .catch((err) => console.warn("[useEhrPlan] loading the EHR plan failed:", err));
  }, [client, patientId, loadedFor, setLoadedFor, hasResourceScope]);
}
