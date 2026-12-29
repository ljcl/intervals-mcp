import { type SpeedDisplay } from "@intervals-mcp/data";
import {
  ErrorState,
  type KeyedFetchState,
  LoadingState,
  Note,
  RowGrid,
  RowGridRow,
  SectionHeading,
  Skeleton,
  Swatch,
  VisuallyHidden,
} from "@intervals-mcp/ui";
import styles from "./PaceRows.module.css";
import { describeRep, paceScale, paceText } from "./paceRows";
import { SimilarSessions } from "./SimilarSessions";
import { PaceBar } from "./SplitsView";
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
    <>
      <RowGrid
        label="Reps"
        columns={`auto auto minmax(60px, 1fr) ${hasHr ? "auto auto" : "auto"}`}
        head={[
          "Rep",
          "Pace",
          <span key="average" className={styles.key}>
            <Swatch color="var(--color-text-primary)" shape="mark" />
            average {paceText(average, speed)}
          </span>,
          ...(hasHr ? ["bpm"] : []),
          "Length",
        ]}
      >
        {data.reps.map((rep) => (
          <RowGridRow key={rep.index}>
            <span className={styles.label}>
              <VisuallyHidden>{describeRep(rep, speed)}</VisuallyHidden>
              <span aria-hidden="true">{rep.index}</span>
            </span>
            <span className={styles.pace} aria-hidden="true">
              {paceText(rep.pace_sec_per_km, speed)}
            </span>
            <PaceBar to={scale(rep.pace_sec_per_km)} mark={averageAt} />
            {hasHr && <span aria-hidden="true">{rep.avg_hr ?? "—"}</span>}
            <span aria-hidden="true">{rep.distance_m} m</span>
          </RowGridRow>
        ))}
      </RowGrid>
      <section className={styles.similar}>
        <SectionHeading>Earlier sessions like it</SectionHeading>
        {similar ? (
          similar.status === "found" && similar.this_session ? (
            <SimilarSessions
              similar={similar}
              thisDate={data.date}
              shownReps={data.reps.length}
              speed={speed}
            />
          ) : (
            <Note>{similar.reason}</Note>
          )
        ) : similarState?.error ? (
          <ErrorState message={similarState.error} onRetry={onRetrySimilar} />
        ) : (
          <div role="status">
            <Note>
              {similarState?.progress ??
                "Looking for sessions with the same reps"}
            </Note>
          </div>
        )}
      </section>
    </>
  );
}
