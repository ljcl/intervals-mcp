import {
  countWarningWeeks,
  describeLoadScope,
  describeWindowIntensity,
  formatCurrentFitness,
  isPastWindow,
  longestRun,
} from "./normalize";
import { type TrainingLoadData } from "./types";

/**
 * One-line summary of what the chart is showing, synced to the host so the
 * model can talk about the visible state without re-calling the data tool.
 * `hiddenSeries` names the series turned off, by the values `set-scope`
 * accepts, so the model can say what the athlete is not looking at and
 * switch it back. `selectedWeek` is the week open in the mobile panel, with
 * its runs, so "why was that week hard?" has a subject.
 */
export function buildTrainingLoadContextSummary(
  data: TrainingLoadData,
  hiddenSeries: readonly string[] = [],
  selectedWeek: string | null = null,
): string | null {
  if (!data.days) return null;

  const parts = [
    data.startDate && data.endDate
      ? `Training load from ${data.startDate} to ${data.endDate}.`
      : `Training load, last ${data.days} day${data.days === 1 ? "" : "s"}.`,
    `${data.totals.runs} run${data.totals.runs === 1 ? "" : "s"}, ${data.totals.distanceKm} km over ${data.weeks.length} week${data.weeks.length === 1 ? "" : "s"}.`,
    data.runOnly
      ? `Total training load ${data.totals.load}, ${describeLoadScope(data)}.`
      : // Load covers every sport; volume and warnings never do, so say so.
        `Total training load ${data.totals.load}, ${describeLoadScope(data)}; runs, distance and volume-spike warnings count runs only.`,
    describeWindowIntensity(data.totals),
  ];

  const longest = longestRun(data.weeks);
  if (longest) {
    parts.push(
      `Longest run ${longest.longRun.km} km (${longest.longRun.id}), week of ${longest.weekStarting}, ${longest.longRun.pct}% of that week.`,
    );
  }

  if (data.current) {
    parts.push(
      `As of ${data.current.date}: ${formatCurrentFitness(data.current, data.source)}.`,
    );
  }

  // A past window's last week is cut off at its end date, not in progress.
  const cutOff = isPastWindow(data) ? data.endDate : undefined;
  const inProgress = data.weeks.find((w) => w.inProgress);
  if (inProgress) {
    parts.push(
      cutOff
        ? `The week of ${inProgress.weekStarting} is partial: the window ends on ${cutOff}, so its volume and load count only the days up to then.`
        : `The week of ${inProgress.weekStarting} is still in progress, so its volume and load are only the days so far.`,
    );
  }

  const warningWeeks = countWarningWeeks(data.weeks);
  if (warningWeeks > 0) {
    const flagged = data.weeks
      .filter((w) => w.warning)
      .map((w) => `week of ${w.weekStarting}`)
      .join(", ");
    parts.push(`Volume-spike warnings on ${flagged}.`);
  } else {
    parts.push("No volume-spike warnings.");
  }

  parts.push(...(data.missingLoad ?? []));

  if (hiddenSeries.length > 0) {
    parts.push(`Hidden series: ${hiddenSeries.join(", ")}.`);
  }

  const week = data.weeks.find((w) => w.weekStarting === selectedWeek);
  if (week) {
    const runs = (week.runList ?? []).map(
      (run) =>
        `${run.name}${run.id ? ` (${run.id})` : ""} on ${run.date.slice(0, 10)}, ${run.km} km`,
    );
    parts.push(
      `Selected week: ${week.weekStarting}, ${week.distanceKm} km, load ${week.load}${runs.length ? `; runs: ${runs.join("; ")}` : ""}.`,
    );
  }

  return parts.join(" ");
}
