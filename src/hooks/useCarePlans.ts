import type { fhirR4 } from "@smile-cdr/fhirts";
import { useQuery } from "@tanstack/react-query";
import { searchCarePlans } from "../lib/ehrCarePlans";
import { fhirRequest } from "../lib/fhirRequest";
import { useSmartClient } from "./useSmartClient";

export function useCarePlans(patientId: string | undefined, activeOnly = true) {
  const client = useSmartClient();
  return useQuery({
    queryKey: ["carePlans", patientId, activeOnly],
    enabled: !!client && !!patientId,
    queryFn: async (): Promise<fhirR4.CarePlan[]> => {
      if (!client || !patientId) return [];
      return searchCarePlans(
        (url) => fhirRequest(client, url),
        client.state.serverUrl,
        patientId,
        activeOnly,
      );
    },
    staleTime: 5 * 60 * 1000,
  });
}
