import type { CSSProperties } from "react";
import {
  type GoalEvaluation,
  MEASUREMENT_PERIODS,
  type MeasureResult,
  type MeasureStatus,
  type PcoMeasureReport,
  formatDay,
} from "../../lib/pcoMeasures";

const STATUS: Record<MeasureStatus, { label: string; color: string; background: string }> = {
  met: { label: "Met", color: "#1e7b34", background: "#e3f4e6" },
  "not-met": { label: "Not met", color: "#c0392b", background: "#fde8e8" },
  "not-yet-due": { label: "Not yet due", color: "#856404", background: "#fff3cd" },
  "missing-data": {
    label: "Missing data",
    color: "var(--color-text)",
    background: "var(--color-border-light)",
  },
  excluded: { label: "Excluded", color: "var(--color-text-muted)", background: "transparent" },
  "not-applicable": { label: "N/A", color: "var(--color-text-muted)", background: "transparent" },
};

function StatusPill({ status }: { status: MeasureStatus }) {
  const s = STATUS[status];
  return (
    <span
      style={{
        padding: "2px 9px",
        borderRadius: 99,
        border: `1px solid ${s.color}`,
        color: s.color,
        background: s.background,
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {s.label}
    </span>
  );
}

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li style={{ listStyle: "none", display: "flex", gap: "0.35rem" }}>
      <span aria-label={ok ? "present" : "missing"} style={{ color: ok ? "#1e7b34" : "#c0392b" }}>
        {ok ? "✓" : "✗"}
      </span>
      <span>{children}</span>
    </li>
  );
}

/** Each goal's data elements, as the measures see them. */
function GoalChecklist({ goal }: { goal: GoalEvaluation }) {
  return (
    <div style={{ marginTop: "0.5rem" }}>
      <div style={{ fontWeight: 600, color: "var(--color-text)" }}>{goal.text}</div>
      <ul style={{ margin: "0.25rem 0 0", padding: 0, display: "grid", gap: 2 }}>
        <Check ok={goal.startsInPeriod}>
          Goal start date{goal.startDate ? `: ${formatDay(goal.startDate)}` : ""}
          {goal.startDate && !goal.startsInPeriod ? " (before the measurement period)" : ""}
        </Check>
        <Check ok={!!goal.method}>GAS or PROM{goal.method ? `: ${goal.method}` : ""}</Check>
        <Check ok={!!goal.actionPlan}>
          Action plan{goal.actionPlan ? `: ${goal.actionPlan}` : ""}
        </Check>
        <Check ok={!!goal.baseline}>
          Baseline score
          {goal.baseline
            ? `: ${goal.baseline.label}, ${formatDay(goal.baseline.date)}`
            : goal.windowStart
              ? ` before ${formatDay(goal.windowStart)}`
              : ""}
        </Check>
        <Check ok={!!goal.followUp}>
          Follow-up score
          {goal.followUp
            ? `: ${goal.followUp.label}, ${formatDay(goal.followUp.date)}`
            : goal.windowStart
              ? ` from ${formatDay(goal.windowStart)} to ${formatDay(goal.windowEnd)}`
              : ""}
        </Check>
        {goal.followUp && (
          <Check ok={goal.achieved === true}>
            {goal.achieved === true
              ? "Achieved"
              : goal.achieved === false
                ? "Not achieved at latest follow-up"
                : `Can't tell if achieved: missing ${goal.achievementMissing}`}
          </Check>
        )}
      </ul>
    </div>
  );
}

function MeasureRow({ measure }: { measure: MeasureResult }) {
  return (
    <div style={{ padding: "0.5rem 0", borderTop: "1px solid var(--color-border-light)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>
          {measure.id}. {measure.name}
        </span>
        <StatusPill status={measure.status} />
      </div>
      <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginTop: 2 }}>
        {measure.summary}
      </div>
      {measure.reasons.length > 0 && (
        <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.1rem", fontSize: 12 }}>
          {measure.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The measurement period, as one of MEASUREMENT_PERIODS. */
function PeriodPicker({
  months,
  onChange,
}: { months: number; onChange: (months: number) => void }) {
  return (
    <div
      // biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons, not a fieldset
      role="group"
      aria-label="Measurement period"
      style={{
        display: "inline-flex",
        borderRadius: 99,
        border: "1px solid var(--color-border)",
        overflow: "hidden",
      }}
    >
      {MEASUREMENT_PERIODS.map((p, i) => {
        const selected = p.months === months;
        return (
          <button
            key={p.months}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(p.months)}
            style={{
              padding: "2px 10px",
              background: selected ? "var(--color-active-badge)" : "transparent",
              color: selected ? "#fff" : "var(--color-text-muted)",
              border: "none",
              borderLeft: i > 0 ? "1px solid var(--color-border)" : "none",
              fontWeight: selected ? 600 : 400,
              fontSize: 11,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * NCQA Person-Centered Outcome measures for this patient: Goal Identification, Follow-up and
 * Achievement, each with its status and what's missing, over a chosen measurement period.
 */
export function QualityMeasuresCard({
  report,
  periodMonths,
  onPeriodChange,
  cardStyle,
  labelStyle,
}: {
  report: PcoMeasureReport;
  periodMonths: number;
  onPeriodChange: (months: number) => void;
  cardStyle: CSSProperties;
  labelStyle: CSSProperties;
}) {
  return (
    <div style={cardStyle}>
      <div style={labelStyle}>Person-Centered Outcome Measures</div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          flexWrap: "wrap",
          marginBottom: "0.35rem",
          fontSize: 11,
          color: "var(--color-text-muted)",
        }}
      >
        <span>Measurement period</span>
        <PeriodPicker months={periodMonths} onChange={onPeriodChange} />
      </div>
      <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: "0.5rem" }}>
        NCQA measures · {formatDay(report.period.start)} – {formatDay(report.period.end)}
        {report.age !== undefined && ` · Age ${report.age}`}
      </div>
      {report.measures.map((m) => (
        <MeasureRow key={m.id} measure={m} />
      ))}
      {report.goals.length > 0 && (
        <details style={{ marginTop: "0.5rem", fontSize: 12 }}>
          <summary style={{ cursor: "pointer", color: "var(--color-accent-blue)" }}>
            Goal details ({report.goals.length})
          </summary>
          {report.goals.map((g, i) => (
            // Goals can repeat text, so the index keeps keys unique.
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders
            <GoalChecklist key={i} goal={g} />
          ))}
        </details>
      )}
      <p style={{ margin: "0.75rem 0 0", fontSize: 11, color: "var(--color-text-muted)" }}>
        Not checked: {report.notChecked.join("; ")}. Action plans include short-term goals and
        ServiceRequests as well as CarePlans (the PCO IG measures use CarePlan only). Follow-up is 2
        weeks to 6 months after a goal starts.
      </p>
    </div>
  );
}
