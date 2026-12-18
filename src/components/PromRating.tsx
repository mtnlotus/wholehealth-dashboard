import { type Goal, type PromScore, promShortName } from "coach-notes";
import { formatDate } from "./GasRating";

/** Units that add nothing after a score: "score", UCUM "{score}" and the unity "1". */
const SILENT_UNITS = new Set(["score", "{score}", "1"]);

function withUnit(value: number, unit: string | undefined): string {
  return unit && !SILENT_UNITS.has(unit) ? `${value} ${unit}` : `${value}`;
}

/**
 * One PROM measure on its own line under its short name, e.g. "Outcome measure GAD-7 10 on Jul 15, 2025
 * (baseline 15 on Apr 22, 2025; target < 10)".
 */
function PromLine({ prom }: { prom: PromScore }) {
  const name = promShortName(prom);
  const value = withUnit(prom.value, prom.unit);
  const on = prom.date ? `on ${formatDate(prom.date)}` : undefined;
  const baselineOn = prom.baseline_date ? ` on ${formatDate(prom.baseline_date)}` : "";
  const comparator = prom.target_comparator ? `${prom.target_comparator} ` : "";
  const context = [
    prom.baseline_value !== undefined &&
      `baseline ${withUnit(prom.baseline_value, prom.unit)}${baselineOn}`,
    prom.target_value !== undefined &&
      `target ${comparator}${withUnit(prom.target_value, prom.unit)}`,
  ].filter(Boolean);
  const details = context.length > 0 ? `(${context.join("; ")})` : undefined;
  const label = [`Outcome measure ${name}: ${value}`, on, details].filter(Boolean).join(" ");

  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}
      aria-label={label}
    >
      <span>
        <span style={{ fontWeight: 600 }}>Outcome measure</span> {name}
      </span>
      <span style={{ fontWeight: 700, color: "var(--color-text)" }}>{value}</span>
      {on && <span style={{ whiteSpace: "nowrap" }}>{on}</span>}
      {details && <span>{details}</span>}
    </div>
  );
}

/**
 * The goal's Patient-Reported Outcome Measure (PROM) scores, one line per measure: the most
 * recent score with its date, plus the baseline and the goal's target when known. Renders
 * nothing when the goal has no PROM scores.
 */
export function PromRating({ goal }: { goal: Goal }) {
  const scores = goal.prom_scores ?? [];
  if (scores.length === 0) return null;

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
      {scores.map((prom) => (
        <PromLine key={`${prom.system ?? ""}|${prom.code ?? prom.display}`} prom={prom} />
      ))}
    </div>
  );
}
