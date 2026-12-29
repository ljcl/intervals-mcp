import { type ReactNode } from "react";
import styles from "./Note.module.css";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * How much a sentence matters. `care`: it changes how the athlete reads the
 * card (a spike week, a run left out). `danger` is for a failure only, never
 * for a training number.
 */
export type NoteTone = "info" | "care" | "danger";

const CARE_PATH = "M8 2.2 14.6 13.6H1.4L8 2.2Z M8 6.4v3.4 M8 11.7v.1";

/** The sign beside a sentence that needs care, so that color is not alone. */
function CareSign() {
  return (
    <>
      <svg
        className={styles.sign}
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={CARE_PATH} />
      </svg>
      <VisuallyHidden>Attention: </VisuallyHidden>
    </>
  );
}

/**
 * The card's answer in one sentence, above its numbers. The server writes it,
 * so that the card and the text tool say the same.
 */
export function Takeaway({
  children,
  level = "info",
}: {
  children: ReactNode;
  level?: "info" | "care";
}) {
  return (
    <p className={styles.takeaway} data-tone={level}>
      {level === "care" && <CareSign />}
      <span>{children}</span>
    </p>
  );
}

/** One notice. It goes below the chart, one per line. */
export function Note({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: NoteTone;
}) {
  return (
    <p className={styles.note} role="note" data-tone={tone}>
      {tone !== "info" && <CareSign />}
      <span>{children}</span>
    </p>
  );
}

/**
 * Where the numbers come from, in a line, and what is always true of them,
 * folded away: a standing note on every open hides the note that is new.
 */
export function SourceNote({
  children,
  about = [],
}: {
  children?: ReactNode;
  about?: string[];
}) {
  if (children == null && about.length === 0) return null;
  return (
    <div className={styles.source}>
      {children != null && <p>{children}</p>}
      {about.length > 0 && (
        <details>
          <summary className={styles.summary}>About these numbers</summary>
          <ul className={styles.about}>
            {about.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
