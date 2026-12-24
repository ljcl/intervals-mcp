import { addDays } from "./localDate";

/** One history read covers at most this many days. */
export const HISTORY_WINDOW_DAYS = 366;
/** The most windows one call reads: about 20 years. */
export const MAX_HISTORY_WINDOWS = 20;
/** An open-ended read stops after this many windows in a row with no rows. */
const EMPTY_WINDOWS_TO_STOP = 2;

/**
 * What an open-ended read that stopped on empty windows can claim: it did not
 * look past them, so older rows may exist and the note names the call.
 */
export function emptyWindowsNote(
  oldestRead: string,
  earliest: string,
  rowName: string,
): string {
  return `Stopped at ${oldestRead} after two years in a row with no ${rowName}; the earliest found is ${earliest}. For anything older, call again with newest ${addDays(oldestRead, -1)}.`;
}

interface HistoryWindow {
  oldest: string;
  newest: string;
}

export interface HistoryRead<T> {
  /** Every row read, window by window, newest window first. */
  rows: T[];
  /** First day read. */
  oldestRead: string;
  /** Why the read stopped: the range ended, two empty windows, or the cap. */
  reason: "range" | "no-records" | "cap";
}

/** The windows a range reads, newest first, each at most 366 days. */
function windowsFrom(newest: string, oldest: string | null): HistoryWindow[] {
  const windows: HistoryWindow[] = [];
  let end = newest;
  while (
    windows.length < MAX_HISTORY_WINDOWS &&
    (oldest == null || end >= oldest)
  ) {
    const start = addDays(end, -(HISTORY_WINDOW_DAYS - 1));
    windows.push({
      oldest: oldest != null && start < oldest ? oldest : start,
      newest: end,
    });
    end = addDays(start, -1);
  }
  return windows;
}

/**
 * Reads back from `newest` one window at a time, never in parallel. With
 * `oldest` null it reads all history: it stops after two empty windows in a
 * row, so one year off does not end it, or at the 20-window cap. The one
 * home for this stop rule (`list-activities`, `search-wellness-comments`).
 */
export async function readHistoryWindows<T>(
  newest: string,
  oldest: string | null,
  readWindow: (window: HistoryWindow) => Promise<T[]>,
): Promise<HistoryRead<T>> {
  const rows: T[] = [];
  let oldestRead = newest;
  let emptyRun = 0;
  for (const window of windowsFrom(newest, oldest)) {
    const read = await readWindow(window);
    rows.push(...read);
    oldestRead = window.oldest;
    emptyRun = read.length === 0 ? emptyRun + 1 : 0;
    if (oldest == null && emptyRun >= EMPTY_WINDOWS_TO_STOP)
      return { rows, oldestRead, reason: "no-records" };
  }
  return { rows, oldestRead, reason: oldest != null ? "range" : "cap" };
}
