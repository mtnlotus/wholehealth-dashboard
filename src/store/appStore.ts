import type { fhirR4 } from "@smile-cdr/fhirts";
import type { PhpData } from "coach-notes";
import type Client from "fhirclient/lib/Client";
import { create } from "zustand";
import { MEASUREMENT_PERIOD_MONTHS } from "../lib/pcoMeasures";
import { withTestBirthDate, withTestPatientBirthDate } from "../lib/testBirthDate";

export type LaunchMode = "smart" | "patient" | "standalone" | null;

interface AppState {
  launchMode: LaunchMode;
  smartClient: Client | null;
  phpData: PhpData | null;
  fhirBundle: fhirR4.Bundle | null;
  // Problems the user should check in the current plan, e.g. notes and FHIR data for different
  // patients
  planWarnings: string[];
  // DocumentReferences loaded from a sample bundle in standalone mode
  standaloneDocRefs: fhirR4.DocumentReference[];
  // Binary URL → decoded text, populated when loading a sample bundle
  binaryCache: Record<string, string>;
  // Plan resources (Patient, Goal, Observation, ...) loaded from a FHIR bundle; merged with any
  // plan parsed from notes
  loadedPlanBundle: fhirR4.Bundle | null;
  // Warnings that belong to the loaded plan bundle (e.g. an unverified SMART Health Card), kept
  // so a later notes parse doesn't drop them
  loadedPlanWarnings: string[];
  // DocumentReferences uploaded manually by the user (all launch modes)
  uploadedDocRefs: fhirR4.DocumentReference[];
  // IDs of notes that have already been auto-parsed (persists across tab navigation)
  autoProcessedNoteIds: Set<string>;
  // The quality measures' period, in months ending today (kept across tab changes)
  measurePeriodMonths: number;
  setMeasurePeriodMonths: (months: number) => void;
  // The patient whose EHR plan resources have been loaded at launch (see hooks/useEhrPlan.ts)
  ehrPlanLoadedFor: string | null;
  setEhrPlanLoadedFor: (patientId: string) => void;
  // /dev only: give a patient with no birth date a test one (see lib/testBirthDate.ts)
  fillTestBirthDate: boolean;
  setFillTestBirthDate: (on: boolean) => void;
  setLaunchMode: (mode: LaunchMode) => void;
  setSmartClient: (client: Client) => void;
  setPhpData: (data: PhpData) => void;
  setFhirBundle: (bundle: fhirR4.Bundle) => void;
  setPlanWarnings: (warnings: string[]) => void;
  setStandaloneBundle: (refs: fhirR4.DocumentReference[], cache: Record<string, string>) => void;
  setLoadedPlanBundle: (bundle: fhirR4.Bundle | null, warnings?: string[]) => void;
  addUploadedDocRefs: (refs: fhirR4.DocumentReference[]) => void;
  removeUploadedDocRef: (id: string) => void;
  markNotesAutoProcessed: (ids: string[]) => void;
  selectedNoteIds: Set<string>;
  setSelectedNoteIds: (ids: Set<string>) => void;
  /** Clear only the derived health plan data; preserves session and EHR state. */
  clearPlan: () => void;
  reset: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  launchMode: null,
  smartClient: null,
  phpData: null,
  fhirBundle: null,
  planWarnings: [],
  standaloneDocRefs: [],
  binaryCache: {},
  loadedPlanBundle: null,
  loadedPlanWarnings: [],
  uploadedDocRefs: [],
  autoProcessedNoteIds: new Set(),
  measurePeriodMonths: MEASUREMENT_PERIOD_MONTHS,
  setMeasurePeriodMonths: (months) => set({ measurePeriodMonths: months }),
  ehrPlanLoadedFor: null,
  setEhrPlanLoadedFor: (patientId) => set({ ehrPlanLoadedFor: patientId }),
  fillTestBirthDate: false,
  selectedNoteIds: new Set(),
  setSelectedNoteIds: (ids) => set({ selectedNoteIds: ids }),
  setLaunchMode: (mode) => set({ launchMode: mode }),
  setSmartClient: (client) => set({ smartClient: client }),
  setPhpData: (data) =>
    set((s) => ({ phpData: fillsTestBirthDate(s) ? withTestPatientBirthDate(data) : data })),
  setFhirBundle: (bundle) =>
    set((s) => ({ fhirBundle: fillsTestBirthDate(s) ? withTestBirthDate(bundle) : bundle })),
  // Also fills in the plan already loaded, so ticking the option after loading works too
  setFillTestBirthDate: (on) =>
    set((s) => {
      if (!on || isEhrLaunch(s.launchMode)) return { fillTestBirthDate: on };
      return {
        fillTestBirthDate: on,
        phpData: s.phpData && withTestPatientBirthDate(s.phpData),
        fhirBundle: s.fhirBundle && withTestBirthDate(s.fhirBundle),
      };
    }),
  setPlanWarnings: (warnings) => set({ planWarnings: warnings }),
  // A newly loaded bundle replaces the notes source, so its notes are auto-parsed afresh.
  setStandaloneBundle: (refs, cache) =>
    set({ standaloneDocRefs: refs, binaryCache: cache, autoProcessedNoteIds: new Set() }),
  setLoadedPlanBundle: (bundle, warnings = []) =>
    set({ loadedPlanBundle: bundle, loadedPlanWarnings: warnings }),
  addUploadedDocRefs: (refs) =>
    set((s) => ({ uploadedDocRefs: [...s.uploadedDocRefs, ...refs] })),
  removeUploadedDocRef: (id) =>
    set((s) => ({
      uploadedDocRefs: s.uploadedDocRefs.filter((r) => r.id !== id),
      selectedNoteIds: new Set([...s.selectedNoteIds].filter((sid) => sid !== id)),
    })),
  markNotesAutoProcessed: (ids) =>
    set((s) => ({ autoProcessedNoteIds: new Set([...s.autoProcessedNoteIds, ...ids]) })),
  clearPlan: () =>
    set({ phpData: null, fhirBundle: null, planWarnings: [], selectedNoteIds: new Set() }),
  reset: () =>
    set({
      launchMode: null,
      smartClient: null,
      phpData: null,
      fhirBundle: null,
      planWarnings: [],
      standaloneDocRefs: [],
      binaryCache: {},
      loadedPlanBundle: null,
      loadedPlanWarnings: [],
      uploadedDocRefs: [],
      autoProcessedNoteIds: new Set(),
      ehrPlanLoadedFor: null,
      measurePeriodMonths: MEASUREMENT_PERIOD_MONTHS,
      fillTestBirthDate: false,
      selectedNoteIds: new Set(),
    }),
}));

/** Launched from an EHR (practitioner or patient), so the data is real, never test data. */
export const isEhrLaunch = (mode: LaunchMode) => mode === "smart" || mode === "patient";

// Test data only (/dev, or /app opened without a launch), never an EHR launch
const fillsTestBirthDate = (s: AppState) => s.fillTestBirthDate && !isEhrLaunch(s.launchMode);
