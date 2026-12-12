import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanWarnings } from "../../src/components/PlanWarnings";
import { useAppStore } from "../../src/store/appStore";

describe("PlanWarnings", () => {
  afterEach(() => useAppStore.getState().reset());

  it("renders nothing when the plan has no warnings", () => {
    const { container } = render(<PlanWarnings />);
    expect(container.innerHTML).toBe("");
  });

  it("shows each warning in an alert", () => {
    useAppStore.getState().setPlanWarnings(["Patient mismatch: notes and FHIR data differ."]);
    render(<PlanWarnings />);
    expect(screen.getByRole("alert").textContent).toContain("Patient mismatch");
  });
});
