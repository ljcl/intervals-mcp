import { type SpeedDisplay } from "@intervals-mcp/data";
import {
  ErrorState,
  type KeyedFetchState,
  LoadingState,
  Skeleton,
} from "@intervals-mcp/ui";
import { type CSSProperties } from "react";
import styles from "./PaceRows.module.css";
import { describeRep, paceScale, paceText } from "./paceRows";
import { SimilarSessions } from "./SimilarSessions";
import { type RepsData } from "./types";

interface RepsViewProps {
  /** The reps alone: quick, so the bars never wait for the search. */
  reps: KeyedFetchState<RepsData> | undefined;
  /** The same result with the similar-session search, which is slower. */
  similar: KeyedFetchState<RepsData> | undefined;
  onRetryReps: () => void;
  onRetrySimilar: () => void;
  speed: SpeedDisplay;
}

/** One bar for each rep, then the earlier sessions with the same reps. */
export function RepsView({
  reps: repsState,
  similar: similarState,
  onRetryReps,
  onRetrySimilar,
  speed,
}: RepsViewProps) {
  const data = repsState?.data;
  if (!data) {
    if (repsState?.error)
      return <ErrorState message={repsState.error} onRetry={onRetryReps} />;
    return (
      <LoadingState label="Loading reps" progress={repsState?.progress}>
        <Skeleton variant="chart" />
      </LoadingState>
    );
  }

  const average = data.average_pace_sec_per_km;
  const scale = paceScale([
    ...data.reps.map((rep) => rep.pace_sec_per_km),
    average,
  ]);
  const averageAt = scale(average);
  const hasHr = data.reps.some((rep) => rep.avg_hr !== null);
  const similar = similarState?.data?.similar;

  return (
    <div className={styles.rows} data-hr={hasHr || undefined} data-last="">
      {data.fade && <p className={styles.verdict}>{data.fade.summary}</p>}
      <div className={styles.head} aria-hidden="true">
        <span>Rep</span>
        <span>Pace</span>
        <span className={styles.key}>
          <span className={styles.keyMark} /> average {paceText(average, speed)}
        </span>
        {hasHr && <span>bpm</span>}
        <span>Dist</span>
      </div>
      <ol className={styles.list} aria-label="Reps">
        {data.reps.map((rep) => {
          const bar = scale(rep.pace_sec_per_km);
          return (
            <li key={rep.index} className={styles.row}>
              <span className={styles.srOnly}>{describeRep(rep, speed)}</span>
              <span className={styles.label} aria-hidden="true">
                {rep.index}
              </span>
              <span className={styles.pace} aria-hidden="true">
                {paceText(rep.pace_sec_per_km, speed)}
              </span>
              <span className={styles.track} aria-hidden="true">
                {bar !== null && (
                  <span
                    className={styles.bar}
                    style={{ "--bar": `${bar}%` } as CSSProperties}
                  />
                )}
                {averageAt !== null && (
                  <span
                    className={styles.mark}
                    style={{ "--at": `${averageAt}%` } as CSSProperties}
                  />
                )}
              </span>
              {hasHr && <span aria-hidden="true">{rep.avg_hr ?? "—"}</span>}
              <span aria-hidden="true">{rep.distance_m} m</span>
            </li>
          );
        })}
      </ol>
      <h3 className={styles.heading}>Earlier sessions like it</h3>
      {similar ? (
        similar.status === "found" && similar.this_session ? (
          <SimilarSessions
            similar={similar}
            thisDate={data.date}
            shownReps={data.reps.length}
            speed={speed}
          />
        ) : (
          <p className={styles.note}>{similar.reason}</p>
        )
      ) : similarState?.error ? (
        <ErrorState message={similarState.error} onRetry={onRetrySimilar} />
      ) : (
        <p className={styles.note} role="status">
          {similarState?.progress ?? "Looking for sessions with the same reps"}
        </p>
      )}
    </div>
  );
}
