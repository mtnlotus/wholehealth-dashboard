import type { fhirR4 } from "@smile-cdr/fhirts";
import type { PhpData } from "coach-notes";
import { beforeEach, describe, expect, it } from "vitest";
import {
  testBirthDate,
  withTestBirthDate,
  withTestPatientBirthDate,
} from "../../src/lib/testBirthDate";
import { useAppStore } from "../../src/store/appStore";

const TODAY = new Date(2026, 11, 30);

const bundle = (birthDate?: string): fhirR4.Bundle => ({
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      fullUrl: "resource:0",
      resource: { resourceType: "Patient", ...(birthDate && { birthDate }) },
    },
    { fullUrl: "resource:1", resource: { resourceType: "Goal" } as fhirR4.Goal },
  ],
});

const plan = (birth_date?: string) =>
  ({ patient: { family: "Example", given: ["Pat"], birth_date }, goals: [] }) as unknown as PhpData;

const birthDateOf = (b: fhirR4.Bundle | null) =>
  (b?.entry?.[0]?.resource as fhirR4.Patient | undefined)?.birthDate;

describe("test birth date", () => {
  it("is today's date 45 years ago", () => {
    expect(testBirthDate(TODAY)).toBe("1981-12-30");
  });

  it("fills in only a missing birth date", () => {
    expect(birthDateOf(withTestBirthDate(bundle(), TODAY))).toBe("1981-12-30");
    const kept = bundle("1970-05-01");
    expect(withTestBirthDate(kept, TODAY)).toBe(kept);
    expect(withTestPatientBirthDate(plan(), TODAY).patient?.birth_date).toBe("1981-12-30");
    expect(withTestPatientBirthDate(plan("1970-05-01"), TODAY).patient?.birth_date).toBe(
      "1970-05-01",
    );
  });
});

describe("fillTestBirthDate in the app store", () => {
  beforeEach(() => useAppStore.getState().reset());

  it("fills plans loaded in /dev, and the plan already loaded when ticked", () => {
    const s = useAppStore.getState();
    s.setLaunchMode("standalone");
    s.setFhirBundle(bundle());
    expect(birthDateOf(useAppStore.getState().fhirBundle)).toBeUndefined();

    s.setFillTestBirthDate(true);
    expect(birthDateOf(useAppStore.getState().fhirBundle)).toBe(testBirthDate());

    s.setPhpData(plan());
    expect(useAppStore.getState().phpData?.patient?.birth_date).toBe(testBirthDate());
  });

  it("applies without a launch (/app opened directly), but never after an EHR launch", () => {
    const fresh = useAppStore.getState();
    fresh.setFillTestBirthDate(true);
    fresh.setFhirBundle(bundle());
    expect(birthDateOf(useAppStore.getState().fhirBundle)).toBe(testBirthDate());
    fresh.reset();

    const s = useAppStore.getState();
    s.setLaunchMode("smart");
    s.setFillTestBirthDate(true);
    s.setFhirBundle(bundle());
    s.setPhpData(plan());
    expect(birthDateOf(useAppStore.getState().fhirBundle)).toBeUndefined();
    expect(useAppStore.getState().phpData?.patient?.birth_date).toBeUndefined();
  });
});
