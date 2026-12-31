import type { fhirR4 } from "@smile-cdr/fhirts";
import { render, waitFor } from "@testing-library/react";
import type Client from "fhirclient/lib/Client";
import { beforeEach, describe, expect, it } from "vitest";
import { useEhrPlan } from "../../src/hooks/useEhrPlan";
import { useAppStore } from "../../src/store/appStore";

// Synthetic, de-identified data only: an Epic-style patient goal with no coaching notes.
const goal = {
  resourceType: "Goal",
  id: "g1",
  lifecycleStatus: "active",
  category: [
    {
      coding: [
        {
          system: "urn:oid:1.2.840.114350.1.13.0.1.7.4.737184.20005",
          code: "2",
          display: "Exercise",
        },
      ],
      text: "Exercise",
    },
  ],
  description: { text: "Increase physical activity " },
  subject: { reference: "Patient/p1" },
} as fhirR4.Goal;

const fakeClient = (requests: string[]) =>
  ({
    patient: { id: "p1" },
    state: {
      serverUrl: "https://fhir.epic.com/interconnect-fhir-oauth/api/FHIR/R4",
      tokenResponse: { scope: "patient/Patient.read patient/Goal.read" },
    },
    request: async ({ url }: { url: string }) => {
      requests.push(url);
      if (url === "Patient/p1")
        return { resourceType: "Patient", id: "p1", birthDate: "1980-01-01" };
      if (url.startsWith("Goal?")) return { resourceType: "Bundle", entry: [{ resource: goal }] };
      return { resourceType: "Bundle" };
    },
  }) as unknown as Client;

function Harness() {
  useEhrPlan();
  return null;
}

describe("useEhrPlan", () => {
  beforeEach(() => useAppStore.getState().reset());

  it("loads the EHR's plan at launch, with no coaching notes, once", async () => {
    const requests: string[] = [];
    useAppStore.setState({ smartClient: fakeClient(requests), launchMode: "smart" });
    const { rerender } = render(<Harness />);
    await waitFor(() => expect(useAppStore.getState().phpData).not.toBeNull());
    expect(useAppStore.getState().phpData?.goals.map((g) => g.text)).toEqual([
      "Increase physical activity",
    ]);
    // Only the granted scopes are read
    expect(requests.some((u) => u.startsWith("Observation") || u.startsWith("CarePlan"))).toBe(
      false,
    );

    const count = requests.length;
    rerender(<Harness />);
    expect(requests.length).toBe(count);
  });

  it("keeps a plan that notes parsing already made", async () => {
    const requests: string[] = [];
    const notesPlan = { values: [], strengths: [], goals: [], is_final_session: false };
    useAppStore.setState({
      smartClient: fakeClient(requests),
      launchMode: "smart",
      phpData: notesPlan as never,
    });
    render(<Harness />);
    await waitFor(() => expect(requests).toContain("Patient/p1"));
    await new Promise((r) => setTimeout(r, 0));
    expect(useAppStore.getState().phpData).toBe(notesPlan);
  });
});
