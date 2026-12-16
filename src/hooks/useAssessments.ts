import type { fhirR4 } from "@smile-cdr/fhirts";
import { useQuery } from "@tanstack/react-query";
import { fhirRequest } from "../lib/fhirRequest";
import { searchAll } from "../lib/fhirSearch";
import { useSmartClient } from "./useSmartClient";

/** Most survey Observations to load, across all result pages. */
export const MAX_ASSESSMENTS = 200;

/**
 * The patient's survey (assessment) Observations from the EHR, following result pages up to
 * `MAX_ASSESSMENTS`.
 */
export function useAssessments(patientId: string | undefined) {
  const client = useSmartClient();
  return useQuery({
    queryKey: ["assessments", patientId],
    enabled: !!client && !!patientId,
    queryFn: async (): Promise<fhirR4.Observation[]> => {
      if (!client) return [];
      const resources = await searchAll(
        (url) => fhirRequest(client, url),
        `Observation?patient=${patientId}&category=survey`,
        MAX_ASSESSMENTS,
      );
      return resources.filter((r): r is fhirR4.Observation => r.resourceType === "Observation");
    },
    staleTime: 5 * 60 * 1000,
  });
}
