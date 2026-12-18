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
    expect(screen.getAllByText("Attainment rating")).toHaveLength(1);
    expect(
      screen.getByLabelText("Attainment rating by Coach: Better than expected (+1)"),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/by Veteran/)).toBeNull();
  });

  it("shows coach and Veteran ratings on separate lines, each labeled", () => {
    render(<GasRating goal={{ ...baseGoal, gas_score: 0, gas_patient_score: -2 }} />);
    expect(screen.getAllByText("Attainment rating")).toHaveLength(2);
    expect(screen.getByLabelText("Attainment rating by Coach: Expected outcome (0)")).toBeTruthy();
    expect(
      screen.getByLabelText("Attainment rating by Veteran: Much less than expected (-2)"),
    ).toBeTruthy();
  });

  it("says when each rating was recorded", () => {
    render(
      <GasRating
        goal={{
          ...baseGoal,
          gas_score: 1,
          gas_date: "2026-04-14",
          gas_patient_score: -1,
          gas_patient_date: "2025-06-26",
        }}
      />,
    );
    expect(
      screen.getByLabelText(
        "Attainment rating by Coach: Better than expected (+1) on Apr 14, 2026",
      ),
    ).toBeTruthy();
    expect(screen.getByText("on Jun 26, 2025")).toBeTruthy();
  });

  it("shows a Veteran-only rating", () => {
    render(<GasRating goal={{ ...baseGoal, gas_patient_score: 2 }} />);
    expect(
      screen.getByLabelText("Attainment rating by Veteran: Much better than expected (+2)"),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/by Coach/)).toBeNull();
  });
});
