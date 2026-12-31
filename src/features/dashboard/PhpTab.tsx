import type { fhirR4 } from "@smile-cdr/fhirts";
import { useMemo, useState } from "react";
import type { Goal } from "coach-notes";
import { ActiveToggle } from "../../components/ActiveToggle";
import { EmptyState } from "../../components/EmptyState";
import { GasRating } from "../../components/GasRating";
import { PromRating } from "../../components/PromRating";
import { ReadinessBar } from "../../components/ScoreBar";
import { useConditions } from "../../hooks/useConditions";
import { useGoals } from "../../hooks/useGoals";
import { useMedications } from "../../hooks/useMedications";
import { useSmartClient } from "../../hooks/useSmartClient";
import { useSmartScopes } from "../../hooks/useSmartScopes";
import { planActionSteps } from "../../lib/actionSteps";
import { isPcoGoal } from "../../lib/sharePlan";
import { SharePlanModal } from "../sharing/SharePlanModal";
import { useAppStore } from "../../store/appStore";

function formatGoalDate(d: string | undefined): string {
  if (!d) return "";
  try {
    return new Date(d + "T00:00:00").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return d;
  }
}

function GoalRow({ goal, details = [] }: { goal: Goal; details?: string[] }) {
  const hasReadiness = goal.importance !== undefined || goal.confidence !== undefined;
  const startLabel = goal.start_date ? `Started ${formatGoalDate(goal.start_date)}` : null;
  const endLabel   = goal.end_date   ? `Target ${formatGoalDate(goal.end_date)}`   : null;
  const dateStr    = [startLabel, endLabel].filter(Boolean).join("  ·  ");

  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", marginBottom: "0.4rem" }}>
        <span style={{ color: "var(--color-active-badge)", fontSize: 17, lineHeight: 1.1, flexShrink: 0 }}>◉</span>
        <span style={{ fontWeight: 500, fontSize: 14, lineHeight: 1.5 }}>{goal.text}</span>
      </div>
      {details.length > 0 && (
        <div
          style={{
            marginLeft: "1.5rem",
            marginBottom: "0.4rem",
            fontSize: 12,
            color: "var(--color-text-muted)",
            lineHeight: 1.5,
          }}
        >
          {details.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
      )}
      {hasReadiness && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.625rem",
            fontSize: 12,
            color: "var(--color-text-muted)",
            flexWrap: "wrap",
            marginLeft: "1.5rem",
          }}
        >
          {goal.importance !== undefined && (
            <>
              <span style={{ flexShrink: 0 }}>Importance</span>
              <ReadinessBar value={goal.importance} />
              <span style={{ fontWeight: 700, color: "var(--color-text)", flexShrink: 0 }}>
                {goal.importance}
              </span>
            </>
          )}
          {goal.confidence !== undefined && (
            <>
              <span style={{ flexShrink: 0 }}>Confidence</span>
              <ReadinessBar value={goal.confidence} />
              <span style={{ fontWeight: 700, color: "var(--color-text)", flexShrink: 0 }}>
                {goal.confidence}
              </span>
            </>
          )}
        </div>
      )}
      <GasRating goal={goal} />
      <PromRating goal={goal} />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          marginLeft: "1.5rem",
          marginTop: "0.3rem",
          fontSize: 11,
          color: "var(--color-text-muted)",
        }}
      >
        {dateStr && <span>{dateStr}</span>}
        <StatusBadge status={goal.lifecycle_status ?? "active"} />
      </div>
    </div>
  );
}

const card: React.CSSProperties = {
  background: "var(--color-bg-card)",
  borderRadius: "var(--radius-lg)",
  border: "1px solid var(--color-border-light)",
  boxShadow: "var(--shadow-card)",
  overflow: "hidden",
};

const accordionHeader: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "0.875rem 1rem",
  cursor: "pointer",
  userSelect: "none",
  background: "none",
  border: "none",
  width: "100%",
  textAlign: "left",
};

const STATUS_COLORS: Record<string, string> = {
  active: "var(--color-active-badge)",
  "on-hold": "#d4820a",
  completed: "var(--color-accent-blue)",
  cancelled: "#6b6b6b",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      style={{
        padding: "2px 8px",
        borderRadius: 99,
        border: `1px solid ${STATUS_COLORS[status] ?? "var(--color-border)"}`,
        color: STATUS_COLORS[status] ?? "var(--color-text-muted)",
        fontSize: 11,
        fontWeight: 600,
      }}
    >
      {status.charAt(0).toUpperCase() + status.slice(1).replace("-", " ")}
    </span>
  );
}

function AccordionSection({
  title,
  badge,
  controls,
  children,
  defaultOpen = true,
}: {
  title: string;
  badge?: React.ReactNode;
  /** Buttons beside the title, such as a filter; clicking them doesn't open or close the section. */
  controls?: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = () => setOpen((o) => !o);
  const plain: React.CSSProperties = {
    background: "none",
    border: "none",
    padding: 0,
    cursor: "pointer",
    font: "inherit",
  };
  return (
    <div style={card}>
      {/* The header holds two buttons, not one around everything, so controls can sit inside it */}
      <div
        style={{
          ...accordionHeader,
          cursor: "default",
          gap: "0.625rem",
          background: open ? "var(--color-bg-highlight)" : "none",
        }}
      >
        <button type="button" style={plain} onClick={toggle} aria-expanded={open}>
          <span
            style={{
              fontWeight: 600,
              fontSize: 15,
              color: open ? "var(--color-primary)" : "var(--color-text)",
            }}
          >
            {title}
          </span>
        </button>
        {controls}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={toggle}
          style={{
            ...plain,
            flex: 1,
            alignSelf: "stretch",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: "0.5rem",
          }}
        >
          {badge}
          <span
            style={{
              fontSize: 14,
              color: open ? "var(--color-primary)" : "var(--color-text-muted)",
              fontWeight: open ? 600 : 400,
            }}
          >
            {open ? "∧" : "∨"}
          </span>
        </button>
      </div>
      {open && (
        <div
          style={{
            padding: "0 1rem 1rem",
            borderTop: "1px solid var(--color-border-light)",
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function PhpTab() {
  const phpData = useAppStore((s) => s.phpData);
  const fhirBundle = useAppStore((s) => s.fhirBundle);
  // Each goal section shows active goals unless switched to all
  const [longTermActiveOnly, setLongTermActiveOnly] = useState(true);
  const [stepsActiveOnly, setStepsActiveOnly] = useState(true);

  // In an EHR launch, the patient's other goals (any status; PCO goals are merged into the plan
  // when notes are parsed) and active conditions and medications can be shared with the plan;
  // in /dev they come with the loaded bundle
  const client = useSmartClient();
  const patientId = client?.patient?.id ?? undefined;
  const { hasResourceScope } = useSmartScopes();
  const { data: goals } = useGoals(
    client && hasResourceScope("Goal") ? patientId : undefined,
    false,
  );
  const { data: conditions } = useConditions(
    client && hasResourceScope("Condition") ? patientId : undefined,
  );
  const { data: medications } = useMedications(
    client && hasResourceScope("MedicationRequest") ? patientId : undefined,
  );
  const ehrResources = useMemo<fhirR4.Resource[]>(
    () => [
      ...(goals ?? []).filter((g) => !isPcoGoal(g)),
      ...(conditions ?? []),
      ...(medications ?? []),
    ],
    [goals, conditions, medications],
  );

  if (!phpData) {
    return (
      <div style={{ padding: "2rem 1.25rem" }}>
        <EmptyState
          message="No Personal Health Plan loaded."
          detail="Upload coaching notes or load a FHIR Bundle from the Clinical Notes tab."
        />
      </div>
    );
  }

  const byStartDateDesc = (a: { start_date?: string }, b: { start_date?: string }) =>
    (b.start_date ?? "").localeCompare(a.start_date ?? "");
  const longTermGoals = phpData.goals.filter((g) => g.goal_type === "long-term").sort(byStartDateDesc);
  // Action steps: short-term goals and ServiceRequests for the plan's goals
  const actionSteps = planActionSteps(phpData, fhirBundle).sort((a, b) =>
    byStartDateDesc(a.goal, b.goal),
  );
  const isActiveGoal = (g: Goal) =>
    !g.lifecycle_status || !["completed", "cancelled", "on-hold"].includes(g.lifecycle_status);
  const activeCount = (goals: Goal[]) => goals.filter(isActiveGoal).length;
  const shownLongTermGoals = longTermActiveOnly ? longTermGoals.filter(isActiveGoal) : longTermGoals;
  const shownActionSteps = stepsActiveOnly
    ? actionSteps.filter((step) => isActiveGoal(step.goal))
    : actionSteps;

  return (
    <div style={{ padding: "1rem 1.25rem", maxWidth: 820, display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      {/* Header row */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: "0.25rem" }}>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Personal Health Plan</h2>
        {fhirBundle && <SharePlanModal fhirBundle={fhirBundle} ehrResources={ehrResources} />}
      </div>

      {/* MAP */}
      <AccordionSection title="Sense of Purpose (aka MAP)">
        {phpData.map ? (
          <div style={{ paddingTop: "0.75rem" }}>
            <p style={{ fontSize: 13, color: "var(--color-text-muted)", fontStyle: "italic", margin: "0 0 0.75rem" }}>
              What matters most to you in your life right now?
            </p>
            <div
              style={{
                background: "var(--color-bg-card-warm)",
                borderRadius: "var(--radius-md)",
                padding: "0.875rem",
                fontSize: 14,
                lineHeight: 1.7,
              }}
            >
              {phpData.map}
            </div>
          </div>
        ) : (
          <div style={{ paddingTop: "0.75rem" }}>
            <EmptyState message="No sense of purpose recorded." />
          </div>
        )}
      </AccordionSection>

      {/* Long-term goals */}
      <AccordionSection
        title="Long-Term Goals"
        controls={
          <ActiveToggle
            activeOnly={longTermActiveOnly}
            onToggle={setLongTermActiveOnly}
            allLabel="All goals"
          />
        }
        badge={
          longTermGoals.length > 0 ? (
            <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {activeCount(longTermGoals)} Active · {longTermGoals.length} Total
            </span>
          ) : undefined
        }
      >
        {shownLongTermGoals.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", paddingTop: "0.75rem" }}>
            {shownLongTermGoals.map((goal) => (
              <div
                key={goal.text}
                style={{
                  background: "var(--color-bg-card-warm)",
                  borderRadius: "var(--radius-md)",
                  padding: "0.875rem",
                }}
              >
                <GoalRow goal={goal} />
              </div>
            ))}
          </div>
        ) : (
          <div style={{ paddingTop: "0.75rem" }}>
            <EmptyState
              message={
                longTermGoals.length > 0 ? "No active long-term goals." : "No long-term goals recorded."
              }
            />
          </div>
        )}
      </AccordionSection>

      {/* Action steps: short-term goals and ServiceRequests */}
      <AccordionSection
        title="Action Steps (Short-Term Goals)"
        controls={
          <ActiveToggle
            activeOnly={stepsActiveOnly}
            onToggle={setStepsActiveOnly}
            allLabel="All goals"
          />
        }
        badge={
          actionSteps.length > 0 ? (
            <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {activeCount(actionSteps.map((step) => step.goal))} Active · {actionSteps.length}{" "}
              Total
            </span>
          ) : undefined
        }
      >
        {shownActionSteps.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", paddingTop: "0.75rem" }}>
            {shownActionSteps.map((step) => (
              <div
                key={step.key}
                style={{
                  background: "var(--color-bg-card-warm)",
                  borderRadius: "var(--radius-md)",
                  padding: "0.875rem",
                }}
              >
                <GoalRow goal={step.goal} details={step.details} />
              </div>
            ))}
          </div>
        ) : (
          <div style={{ paddingTop: "0.75rem" }}>
            <EmptyState
              message={actionSteps.length > 0 ? "No active action steps." : "No action steps recorded."}
            />
          </div>
        )}
      </AccordionSection>

      {/* Strengths & Values */}
      {phpData.strengths && phpData.strengths.length > 0 && (
        <AccordionSection
          title="Strengths & Values"
          badge={
            <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {phpData.strengths.length}
            </span>
          }
          defaultOpen={false}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", paddingTop: "0.75rem" }}>
            {phpData.strengths.map((s, i) => (
              <span
                key={i}
                style={{
                  padding: "4px 12px",
                  borderRadius: 99,
                  background: "var(--color-bg-highlight)",
                  fontSize: 13,
                  color: "var(--color-primary)",
                  border: "1px solid var(--color-tag-green-bg)",
                }}
              >
                {s}
              </span>
            ))}
          </div>
        </AccordionSection>
      )}

      {/* Purpose Alignment / Discharge Plan */}
      {phpData.discharge_plan && (
        <AccordionSection title="Purpose Alignment" defaultOpen={false}>
          <p style={{ margin: "0.75rem 0 0", fontSize: 13, lineHeight: 1.7 }}>
            {phpData.discharge_plan}
          </p>
        </AccordionSection>
      )}
    </div>
  );
}
