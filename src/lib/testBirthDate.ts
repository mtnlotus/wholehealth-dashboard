import type { fhirR4 } from "@smile-cdr/fhirts";
import type { PhpData } from "coach-notes";

/**
 * A stand-in birth date for /dev test data. The de-identified example notes carry no birth date,
 * which leaves features that need the patient's age (such as the quality measures) with nothing
 * to show. Only /dev offers this; it never applies to an EHR launch.
 */

/** Age the stand-in birth date gives the patient today. */
export const TEST_PATIENT_AGE = 45;

/** Today's date TEST_PATIENT_AGE years ago, as YYYY-MM-DD. */
export function testBirthDate(today: Date = new Date()): string {
  const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  d.setUTCFullYear(d.getUTCFullYear() - TEST_PATIENT_AGE);
  return d.toISOString().slice(0, 10);
}

/** The bundle with the test birth date on each Patient that has none; unchanged otherwise. */
export function withTestBirthDate(bundle: fhirR4.Bundle, today?: Date): fhirR4.Bundle {
  const missing = (bundle.entry ?? []).some(
    (e) => e.resource?.resourceType === "Patient" && !(e.resource as fhirR4.Patient).birthDate,
  );
  if (!missing) return bundle;
  const birthDate = testBirthDate(today);
  return {
    ...bundle,
    entry: (bundle.entry ?? []).map((e) =>
      e.resource?.resourceType === "Patient" && !(e.resource as fhirR4.Patient).birthDate
        ? { ...e, resource: { ...e.resource, birthDate } as fhirR4.Patient }
        : e,
    ),
  };
}

/** The plan with the test birth date on its patient, when the patient has none. */
export function withTestPatientBirthDate(data: PhpData, today?: Date): PhpData {
  if (!data.patient || data.patient.birth_date) return data;
  return { ...data, patient: { ...data.patient, birth_date: testBirthDate(today) } };
}
