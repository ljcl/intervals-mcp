import { formatShortDate, type SpeedDisplay } from "@intervals-mcp/data";
import { type CSSProperties, useState } from "react";
import { paceText } from "./paceRows";
import styles from "./SimilarSessions.module.css";
import { type SimilarSessions as Similar } from "./types";

interface SimilarSessionsProps {
  similar: Similar;
  /** When this session was, as the server sends it. */
  thisDate: string;
  /** Reps drawn above. The comparison leaves out those of another length. */
  shownReps: number;
  speed: SpeedDisplay;
}

/** "5 s/km slower than this session", from the server's difference. */
export function deltaText(delta: number | null): string | null {
  if (delta === null) return null;
  if (delta === 0) return "same pace as this session";
  return `${Math.abs(delta)} s/km ${delta > 0 ? "slower" : "faster"} than this session`;
}

/** Average rep pace of each session, oldest to newest, faster at the top. */
export function SimilarSessions({
  similar,
  thisDate,
  shownReps,
  speed,
}: SimilarSessionsProps) {
  const mine = similar.this_session;
  const points = [
    // The server sends the newest first.
    ...[...similar.sessions].reverse().map((s) => ({
      id: s.activity_id,
      date: s.date,
      pace: s.pace_sec_per_km,
      detail: [
        `${s.name}, ${s.rep_count} × ${s.rep_distance_m} m`,
        deltaText(s.pace_delta_sec_per_km),
        s.avg_hr === null ? null : `${s.avg_hr} bpm`,
      ]
        .filter(Boolean)
        .join(", "),
      current: false,
    })),
    {
      id: "this",
      date: thisDate,
      pace: mine?.pace_sec_per_km ?? null,
      detail: mine
        ? `This session, ${mine.rep_count} × ${mine.rep_distance_m} m${mine.avg_hr === null ? "" : `, ${mine.avg_hr} bpm`}`
        : "This session",
      current: true,
    },
  ];
  const [selectedId, setSelectedId] = useState("this");
  const selected = points.find((p) => p.id === selectedId) ?? points.at(-1)!;

  const paces = points.flatMap((p) => (p.pace === null ? [] : [p.pace]));
  const fastest = Math.min(...paces);
  const spread = Math.max(...paces) - fastest;
  const at = (pace: number) =>
    spread === 0 ? 50 : ((pace - fastest) / spread) * 100;

  return (
    <>
      {mine && mine.rep_count !== shownReps && (
        <p className={styles.detail}>
          Compares only the {mine.rep_count} × {mine.rep_distance_m} m reps, so
          this average can differ from the one above.
        </p>
      )}
      <fieldset className={styles.strip} aria-label="Average rep pace">
        {points.map((p) => (
          <button
            key={p.id}
            type="button"
            className={styles.point}
            data-current={p.current || undefined}
            aria-pressed={p.id === selected.id}
            aria-label={`${formatShortDate(p.date, "full")}: ${paceText(p.pace, speed)} per km${p.current ? ", this session" : ""}`}
            onClick={() => setSelectedId(p.id)}
          >
            <span className={styles.plot}>
              {p.pace !== null && (
                <span
                  className={styles.dot}
                  style={{ "--at": `${at(p.pace)}%` } as CSSProperties}
                />
              )}
            </span>
            <span className={styles.value}>{paceText(p.pace, speed)}</span>
            <span>{formatShortDate(p.date)}</span>
          </button>
        ))}
      </fieldset>
      <p className={styles.detail} aria-live="polite">
        {formatShortDate(selected.date, "full")}: {selected.detail}.
      </p>
    </>
  );
}
