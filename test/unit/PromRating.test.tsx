import { render, screen } from "@testing-library/react";
import type { Goal } from "coach-notes";
import { describe, expect, it } from "vitest";
import { PromRating } from "../../src/components/PromRating";

const baseGoal: Goal = {
  text: "Socialize with family and friends twice a week",
  goal_type: "long-term",
  lifecycle_status: "active",
};

const gad7 = {
  code: "70274-6",
  system: "http://loinc.org",
  display: "Generalized anxiety disorder 7 item (GAD-7) total score",
  unit: "score",
};

describe("PromRating", () => {
  it("renders nothing when the goal has no PROM scores", () => {
    const { container } = render(<PromRating goal={baseGoal} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the latest score with its date, baseline and target", () => {
    render(
      <PromRating
        goal={{
          ...baseGoal,
          prom_scores: [
            {
              ...gad7,
              value: 10,
              date: "2025-07-15",
              baseline_value: 15,
              baseline_date: "2025-04-22",
              target_value: 10,
              target_comparator: "<",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Outcome measure")).toBeTruthy();
    expect(
      screen.getByLabelText(
        "Outcome measure GAD-7: 10 on Jul 15, 2025 (baseline 15 on Apr 22, 2025; target < 10)",
      ),
    ).toBeTruthy();
  });

  it("shows a single score without baseline or target, keeping meaningful units", () => {
    render(
      <PromRating
        goal={{
          ...baseGoal,
          prom_scores: [{ display: "Pain interference", value: 4, unit: "points" }],
        }}
      />,
    );
    expect(screen.getByLabelText("Outcome measure Pain interference: 4 points")).toBeTruthy();
  });

  it("uses a short name for value set measures and strips LOINC's method bracket otherwise", () => {
    render(
      <PromRating
        goal={{
          ...baseGoal,
          prom_scores: [
            {
              code: "71969-0",
              system: "http://loinc.org",
              display: "PROMIS-10 Global Health, GMH, T score",
              value: 48,
            },
            { code: "99999-9", display: "Some other measure [Reported]", value: 3 },
          ],
        }}
      />,
    );
    expect(screen.getByLabelText("Outcome measure PROMIS-10 Global Health, GMH: 48")).toBeTruthy();
    expect(screen.getByLabelText("Outcome measure Some other measure: 3")).toBeTruthy();
  });

  it("shows one line per measure", () => {
    render(
      <PromRating
        goal={{
          ...baseGoal,
          prom_scores: [
            { ...gad7, value: 10 },
            {
              code: "44261-6",
              system: "http://loinc.org",
              display: "Patient health questionnaire 9 item (PHQ-9) total score",
              value: 7,
            },
          ],
        }}
      />,
    );
    expect(screen.getAllByText("Outcome measure")).toHaveLength(2);
  });
});
