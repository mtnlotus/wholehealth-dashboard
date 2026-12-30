import type { CSSProperties } from "react";
import { TEST_PATIENT_AGE, testBirthDate } from "../../lib/testBirthDate";
import { isEhrLaunch, useAppStore } from "../../store/appStore";

/**
 * Test data only: the option to give a patient with no birth date a test one. Renders nothing
 * after an EHR launch, where the option has no effect.
 */
export function TestBirthDateOption({ style }: { style?: CSSProperties }) {
  const launchMode = useAppStore((s) => s.launchMode);
  const checked = useAppStore((s) => s.fillTestBirthDate);
  const setChecked = useAppStore((s) => s.setFillTestBirthDate);
  if (isEhrLaunch(launchMode)) return null;

  return (
    <label
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "0.5rem",
        fontSize: 13,
        cursor: "pointer",
        ...style,
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => setChecked(e.target.checked)}
        style={{ marginTop: 2 }}
      />
      <span>
        Add a test birth date when the patient has none
        <span style={{ display: "block", fontSize: 12, color: "var(--color-text-muted)" }}>
          {testBirthDate()}, age {TEST_PATIENT_AGE}. The example notes are de-identified and carry
          no birth date, which the quality measures need.
        </span>
      </span>
    </label>
  );
}
