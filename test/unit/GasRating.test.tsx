import { render, screen } from "@testing-library/react";
import type { Goal } from "coach-notes";
import { describe, expect, it } from "vitest";
import { GasRating } from "../../src/components/GasRating";

const baseGoal: Goal = {
  text: "Walk 30 minutes, five days a week",
  goal_type: "long-term",
  lifecycle_status: "active",
};

describe("GasRating", () => {
  it("renders nothing when the goal has no GAS rating", () => {
    const { container } = render(<GasRating goal={baseGoal} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the coach rating with its LOINC answer display followed by its signed level", () => {
    render(<GasRating goal={{ ...baseGoal, gas_score: 1 }} />);
    expect(screen.getByText("Goal attainment")).toBeTruthy();
    expect(screen.getByLabelText("Coach rating: Better than expected (+1)")).toBeTruthy();
    expect(screen.queryByText("Veteran")).toBeNull();
  });

  it("shows coach and Veteran ratings side by side", () => {
    render(<GasRating goal={{ ...baseGoal, gas_score: 0, gas_patient_score: -2 }} />);
    expect(screen.getByLabelText("Coach rating: Expected outcome (0)")).toBeTruthy();
    expect(screen.getByLabelText("Veteran rating: Much less than expected (-2)")).toBeTruthy();
  });

  it("shows a Veteran-only rating", () => {
    render(<GasRating goal={{ ...baseGoal, gas_patient_score: 2 }} />);
    expect(screen.getByLabelText("Veteran rating: Much better than expected (+2)")).toBeTruthy();
    expect(screen.queryByText("Coach")).toBeNull();
  });
});
