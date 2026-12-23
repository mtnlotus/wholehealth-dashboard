import { GAS_LEVELS, type Goal } from "coach-notes";

/** Goal Attainment Scaling levels, lowest to highest. */
const LEVELS = [-2, -1, 0, 1, 2] as const;

/** Red (much less than expected) → amber (expected) → green (much better than expected). */
const LEVEL_COLORS: Record<number, string> = {
  [-2]: "#d04040",
  [-1]: "#d4820a",
  0: "#b0a030",
  1: "#6aa84f",
  2: "#3d9a50",
};

function signed(score: number): string {
  return score > 0 ? `+${score}` : `${score}`;
}

/** Five-step -2..+2 scale with the rated level filled in. */
function GasScale({ score }: { score: number }) {
  return (
    <div style={{ display: "flex", gap: 2, flexShrink: 0 }} aria-hidden="true">
      {LEVELS.map((level) => (
        <div
          key={level}
          style={{
            width: 14,
            height: 6,
            borderRadius: 2,
            background: level === score ? LEVEL_COLORS[level] : "var(--color-border)",
          }}
        />
      ))}
    </div>
  );
}

/** "2025-06-26" → "Jun 26, 2025" */
export function formatDate(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** One rating on its own line: "Attainment rating by Coach ▮▮▮▮▮ Better than expected (+1) on …". */
function GasScore({ rater, score, date }: { rater: string; score: number; date?: string }) {
  const display = GAS_LEVELS[score]?.display;
  const text = display ? `${display} (${signed(score)})` : signed(score);
  const on = date ? `on ${formatDate(date)}` : undefined;
  const label = `Attainment rating by ${rater}`;
  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}
      aria-label={`${label}: ${text}${on ? ` ${on}` : ""}`}
    >
      <span style={{ flexShrink: 0 }}>
        <span style={{ fontWeight: 600 }}>Attainment rating</span> by {rater}
      </span>
      <GasScale score={score} />
      <span style={{ fontWeight: 700, color: "var(--color-text)" }}>{text}</span>
      {on && <span style={{ whiteSpace: "nowrap" }}>{on}</span>}
    </div>
  );
}

/**
 * The goal's most recent Goal Attainment Scaling (GAS) ratings: the coach's and, when FHIR data
 * supplies one, the patient's, each on its own line with the date it was recorded when known.
 * Renders nothing when the goal has not been rated.
 */
export function GasRating({ goal }: { goal: Goal }) {
  const { gas_score: coach, gas_patient_score: patient } = goal;
  if (coach === undefined && patient === undefined) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.25rem",
        fontSize: 12,
        color: "var(--color-text-muted)",
        marginLeft: "1.5rem",
        marginTop: "0.3rem",
      }}
    >
      {coach !== undefined && <GasScore rater="Coach" score={coach} date={goal.gas_date} />}
      {patient !== undefined && (
        <GasScore rater="Patient" score={patient} date={goal.gas_patient_date} />
      )}
    </div>
  );
}
