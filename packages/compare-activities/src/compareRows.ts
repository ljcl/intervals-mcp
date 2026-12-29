import { type SpeedSport, speedDisplayForSport } from "@intervals-mcp/data";
import { type PairCadenceUnit, paceCategory, pairCadenceUnit } from "./align";
import { type CompareData, type CompareSide } from "./types";

/** One line of the table. Every number comes from the server. */
export interface CompareRow {
  key:
    | "pace"
    | "speed"
    | "hr"
    | "efficiency"
    | "time"
    | "distance"
    | "climb"
    | "cadence";
  label: string;
  unit?: string;
  a: string;
  b: string;
  /** Activity 2 minus activity 1. Null where the server gives no difference. */
  change: string | null;
  /** The server's word for the change: "faster", "less efficient". */
  word?: string;
}

function signed(value: number, digits = 0): string {
  const text = value.toFixed(digits);
  return value > 0 ? `+${text}` : text;
}

/**
 * One side's speed in the pair's unit: the server's own `/100m` pace or km/h
 * when it sent one, else km/h from distance over moving time, which a mixed
 * pair's run or swim side needs (the overlay draws that pair in km/h too).
 */
function sideSpeed(side: CompareSide, sport: SpeedSport): string | null {
  if (sport === "swim") return side.pace_min_per_100m;
  const display = speedDisplayForSport("other");
  const kmh =
    side.speed_kmh ??
    display.fromMps(
      side.moving_time_s > 0
        ? (side.distance_km * 1000) / side.moving_time_s
        : null,
    );
  return kmh == null ? null : display.format(kmh);
}

/** A row that both sides have a number for, else none: no dash and no 0. */
function numberRow(
  row: Pick<CompareRow, "key" | "label"> & { unit: string },
  a: number | null,
  b: number | null,
  change: number | null,
): CompareRow[] {
  if (a == null || b == null) return [];
  return [
    {
      ...row,
      a: String(Math.round(a)),
      b: String(Math.round(b)),
      change: change == null ? null : signed(change),
    },
  ];
}

/** The table's rows, the ones that answer "was it better?" first. */
export function compareRows(compare: CompareData): CompareRow[] {
  const { activity_1: a, activity_2: b, differences, efficiency } = compare;
  const sport = paceCategory(a.type, b.type);
  const cadenceUnit: PairCadenceUnit = pairCadenceUnit(a.type, b.type);
  const rows: CompareRow[] = [];

  if (sport === "run") {
    if (a.pace_min_per_km && b.pace_min_per_km) {
      rows.push({
        key: "pace",
        label: "Pace",
        unit: "/km",
        a: a.pace_min_per_km,
        b: b.pace_min_per_km,
        change: differences.pace_delta_min_per_km,
        word: differences.pace_delta_interpretation ?? undefined,
      });
    }
  } else {
    const display = speedDisplayForSport(sport);
    const speedA = sideSpeed(a, sport);
    const speedB = sideSpeed(b, sport);
    if (speedA && speedB) {
      rows.push({
        key: "speed",
        label: display.label,
        unit: display.unit,
        a: speedA,
        b: speedB,
        change: null,
      });
    }
  }
  rows.push(
    ...numberRow(
      { key: "hr", label: "Heart rate", unit: "bpm" },
      a.average_hr,
      b.average_hr,
      differences.avg_hr,
    ),
  );
  if (efficiency) {
    rows.push({
      key: "efficiency",
      label: "Efficiency",
      a: efficiency.activity_1.toFixed(2),
      b: efficiency.activity_2.toFixed(2),
      change: `${signed(efficiency.change_percent, 1)}%`,
      // The word that the pace row has for no change.
      word:
        efficiency.interpretation === "unchanged"
          ? "same"
          : efficiency.interpretation,
    });
  }
  rows.push(
    {
      key: "time",
      label: "Time",
      a: a.moving_time,
      b: b.moving_time,
      change: null,
    },
    {
      key: "distance",
      label: "Distance",
      unit: "km",
      a: a.distance_km.toFixed(2),
      b: b.distance_km.toFixed(2),
      change: signed(differences.distance_km, 2),
    },
    // An activity with no elevation data (an indoor run) has no climb, not 0 m.
    ...numberRow(
      { key: "climb", label: "Climb", unit: "m" },
      a.elevation_gain_m,
      b.elevation_gain_m,
      differences.elevation_gain_m,
    ),
    ...numberRow(
      { key: "cadence", label: "Cadence", unit: cadenceUnit },
      a.cadence_spm,
      b.cadence_spm,
      differences.cadence_spm,
    ),
  );
  return rows;
}
