import { useAppStore } from "../store/appStore";

/**
 * Amber banner listing problems with the current plan the user should check, such as coaching
 * notes and FHIR data that name different patients. Renders nothing when there are none.
 */
export function PlanWarnings() {
  const warnings = useAppStore((s) => s.planWarnings);
  if (warnings.length === 0) return null;

  return (
    <div
      role="alert"
      style={{
        margin: "0.75rem 1.25rem 0",
        padding: "0.625rem 0.875rem",
        background: "#fff3cd",
        border: "1px solid #d4820a",
        borderRadius: "var(--radius-md)",
        color: "#6b4400",
        fontSize: 13,
        lineHeight: 1.5,
      }}
    >
      {warnings.map((w) => (
        <div key={w} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>
            ⚠
          </span>
          <span>{w}</span>
        </div>
      ))}
    </div>
  );
}
