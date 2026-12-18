import type { fhirR4 } from "@smile-cdr/fhirts";
import { Fragment, useMemo, useState } from "react";
import { EmptyState } from "../../components/EmptyState";
import { MAX_ASSESSMENTS, useAssessments } from "../../hooks/useAssessments";
import { useGoals } from "../../hooks/useGoals";
import { useSmartClient } from "../../hooks/useSmartClient";
import { useSmartScopes } from "../../hooks/useSmartScopes";
import {
  type AssessmentGroup,
  type ResourceLookup,
  assessmentDate,
  assessmentDescription,
  assessmentFocus,
  assessmentPerformer,
  assessmentValue,
  groupAssessments,
  indexResources,
} from "../../lib/assessments";
import { useAppStore } from "../../store/appStore";

function formatDate(date: string | undefined): string {
  if (!date) return "—";
  const d = new Date(date.length === 10 ? `${date}T00:00:00` : date);
  if (Number.isNaN(d.getTime())) return date.slice(0, 10);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const card: React.CSSProperties = {
  background: "var(--color-bg-card)",
  borderRadius: "var(--radius-lg)",
  border: "1px solid var(--color-border-light)",
  boxShadow: "var(--shadow-card)",
  overflow: "hidden",
};

const thStyle: React.CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
  textAlign: "left",
  borderBottom: "1px solid var(--color-border-light)",
};

const tdStyle: React.CSSProperties = {
  padding: "0.75rem",
  fontSize: 13,
  borderBottom: "1px solid var(--color-border-light)",
  verticalAlign: "top",
};

const COLUMNS = 5;

/** Focus descriptions longer than this are cut, with the full text in a tooltip. */
const FOCUS_MAX_CHARS = 100;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}...` : text;
}

function GroupCard({ group, lookup }: { group: AssessmentGroup; lookup: ResourceLookup }) {
  const [fhirVisible, setFhirVisible] = useState<Set<string>>(new Set());
  const toggleFhir = (key: string) =>
    setFhirVisible((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <section style={card} aria-label={group.label}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          padding: "0.875rem 1rem",
          background: "var(--color-bg-card-warm)",
          borderBottom: "1px solid var(--color-border-light)",
        }}
      >
        <h3 style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>{group.label}</h3>
        <span
          style={{
            padding: "1px 8px",
            borderRadius: 99,
            background: "var(--color-bg)",
            border: "1px solid var(--color-border)",
            fontSize: 11,
            fontWeight: 600,
            color: "var(--color-text-muted)",
          }}
        >
          {group.observations.length}
        </span>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={thStyle}>Description</th>
            <th style={thStyle}>Value</th>
            <th style={{ ...thStyle, whiteSpace: "nowrap" }}>Date ↓</th>
            <th style={thStyle}>Performer</th>
            <th style={thStyle}>FHIR Data</th>
          </tr>
        </thead>
        <tbody>
          {group.observations.map((obs, i) => {
            const key = obs.id ?? `${group.key}-${i}`;
            const visible = fhirVisible.has(key);
            const focus = assessmentFocus(obs, lookup);
            // With a Focus line beneath, the row's bottom border moves below that line
            const cell = focus.length > 0 ? { ...tdStyle, borderBottom: "none" } : tdStyle;
            return (
              <Fragment key={key}>
                <tr>
                  <td style={{ ...cell, fontWeight: 500, maxWidth: 320 }}>
                    {assessmentDescription(obs)}
                  </td>
                  <td style={{ ...cell, maxWidth: 420 }}>{assessmentValue(obs)}</td>
                  <td style={{ ...cell, color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                    {formatDate(assessmentDate(obs))}
                  </td>
                  <td style={{ ...cell, color: "var(--color-text-muted)" }}>
                    {assessmentPerformer(obs)}
                  </td>
                  <td style={{ ...cell, whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      onClick={() => toggleFhir(key)}
                      aria-expanded={visible}
                      style={{
                        fontSize: 11,
                        padding: "2px 10px",
                        borderRadius: 99,
                        border: "1px solid var(--color-border)",
                        background: "transparent",
                        cursor: "pointer",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {visible ? "Hide" : "Show"}
                    </button>
                  </td>
                </tr>
                {focus.length > 0 && (
                  <tr>
                    <td
                      colSpan={COLUMNS}
                      style={{
                        ...tdStyle,
                        paddingTop: 0,
                        fontSize: 12,
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {focus.map((f) => (
                        <div key={`${f.type}:${f.description}`}>
                          <span style={{ fontWeight: 600 }}>Focus on {f.type}:</span>{" "}
                          <span style={{ color: "var(--color-text)" }} title={f.description}>
                            {truncate(f.description, FOCUS_MAX_CHARS)}
                          </span>
                        </div>
                      ))}
                    </td>
                  </tr>
                )}
                {visible && (
                  <tr>
                    <td
                      colSpan={COLUMNS}
                      style={{ padding: "0.5rem 1rem 1rem", background: "#fafafa" }}
                    >
                      <pre
                        style={{
                          margin: 0,
                          fontSize: 12,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          maxHeight: 400,
                          overflow: "auto",
                          background: "#fff",
                          border: "1px solid var(--color-border)",
                          padding: "0.75rem",
                          borderRadius: "var(--radius-md)",
                        }}
                      >
                        {JSON.stringify(obs, null, 2)}
                      </pre>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Survey (assessment) Observations, grouped by their second category. In a SMART launch they
 * come from the EHR; in standalone mode (/dev), from the loaded plan bundle.
 */
export function AssessmentsTab() {
  const client = useSmartClient();
  const patientId = client?.patient?.id ?? undefined;
  const isSmartMode = !!client;
  const fhirBundle = useAppStore((s) => s.fhirBundle);

  const { hasResourceScope } = useSmartScopes();
  const supported = hasResourceScope("Observation");
  const {
    data: ehrObservations = [],
    isLoading,
    error,
  } = useAssessments(isSmartMode && supported ? patientId : undefined);

  // Focus references resolve against the loaded bundle (/dev), or the patient's Goals and the
  // fetched survey Observations (EHR)
  const goalsSupported = hasResourceScope("Goal");
  const { data: ehrGoals = [] } = useGoals(
    isSmartMode && goalsSupported ? patientId : undefined,
    false,
  );
  const lookup = useMemo(
    () =>
      isSmartMode
        ? indexResources([...ehrGoals, ...ehrObservations].map((resource) => ({ resource })))
        : indexResources(fhirBundle?.entry ?? []),
    [isSmartMode, ehrGoals, ehrObservations, fhirBundle],
  );

  const groups = useMemo(() => {
    const observations = isSmartMode
      ? ehrObservations
      : (fhirBundle?.entry ?? [])
          .map((e) => e.resource as fhirR4.Observation)
          .filter((r) => r?.resourceType === "Observation");
    return groupAssessments(observations);
  }, [isSmartMode, ehrObservations, fhirBundle]);

  const content = (() => {
    if (isSmartMode && !supported) {
      return (
        <EmptyState
          message="Assessments are not available."
          detail="This EHR connection was not granted access to Observations."
        />
      );
    }
    if (isLoading) {
      return (
        <div style={{ padding: "2rem", textAlign: "center", color: "var(--color-text-muted)" }}>
          Loading assessments…
        </div>
      );
    }
    if (error) {
      return <EmptyState message="Could not load assessments." detail={String(error)} />;
    }
    if (groups.length === 0) {
      return (
        <EmptyState
          message="No assessments found."
          detail={
            isSmartMode
              ? "This patient has no survey Observations besides those shown on other tabs."
              : "Load a FHIR bundle with survey Observations to see assessments."
          }
        />
      );
    }
    const truncated = isSmartMode && ehrObservations.length >= MAX_ASSESSMENTS;
    return (
      <>
        {truncated && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
            Showing assessments from the first {MAX_ASSESSMENTS} survey Observations returned by the
            EHR; this patient may have more that are not loaded.
          </p>
        )}
        {groups.map((g) => (
          <GroupCard key={g.key} group={g} lookup={lookup} />
        ))}
      </>
    );
  })();

  return (
    <div
      style={{
        padding: "1rem 1.25rem",
        display: "flex",
        flexDirection: "column",
        gap: "1.25rem",
        maxWidth: 1100,
      }}
    >
      {content}
    </div>
  );
}
