interface Props {
  activeOnly: boolean;
  onToggle: (activeOnly: boolean) => void;
  /** The label of the "show everything" half, e.g. "All records" or "All goals". */
  allLabel?: string;
}

/** A two-part pill switching a list between "Active only" and everything. */
export function ActiveToggle({ activeOnly, onToggle, allLabel = "All records" }: Props) {
  return (
    <div
      // biome-ignore lint/a11y/useSemanticElements: a pair of toggle buttons, not a fieldset
      role="group"
      aria-label="Filter by status"
      style={{
        display: "flex",
        borderRadius: 99,
        border: "1px solid var(--color-border)",
        overflow: "hidden",
        fontSize: 12,
      }}
    >
      <button
        type="button"
        aria-pressed={activeOnly}
        onClick={() => onToggle(true)}
        style={{
          padding: "3px 12px",
          background: activeOnly ? "var(--color-active-badge)" : "transparent",
          color: activeOnly ? "#fff" : "var(--color-text-muted)",
          border: "none",
          fontWeight: activeOnly ? 600 : 400,
          cursor: "pointer",
          fontSize: 12,
        }}
      >
        Active only
      </button>
      <button
        type="button"
        aria-pressed={!activeOnly}
        onClick={() => onToggle(false)}
        style={{
          padding: "3px 12px",
          background: !activeOnly ? "var(--color-bg-highlight)" : "transparent",
          color: !activeOnly ? "var(--color-primary)" : "var(--color-text-muted)",
          border: "none",
          borderLeft: "1px solid var(--color-border)",
          fontWeight: !activeOnly ? 600 : 400,
          cursor: "pointer",
          fontSize: 12,
        }}
      >
        {allLabel}
      </button>
    </div>
  );
}
