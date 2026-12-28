import {
  type IntervalsActivity,
  type IntervalsStream,
} from "../intervalsClient";

/**
 * An invented pool swim, 20 x 25 m at 1 m/s with a 3 s turn after each
 * length, in two sets of 10. The watch was paused for 115 s after the first
 * set, and intervals.icu put that pause inside the first WORK interval, with
 * a RECOVERY of 12 s at the wall before the second (#683). The swim moves for
 * 500 s; its WORK intervals are 395 and 280 s in intervals.icu.
 */
export function poolSwim(): {
  activity: IntervalsActivity;
  streams: IntervalsStream[];
} {
  const time = [0];
  const distance = [0];
  const velocity = [1];
  const add = (metres: number, seconds: number) => {
    time.push(time.at(-1)! + seconds);
    distance.push(distance.at(-1)! + metres);
    velocity.push(metres / seconds);
  };
  const set = () => {
    for (let length = 0; length < 10; length++) {
      for (let m = 0; m < 25; m++) add(1, 1);
      for (let s = 0; s < 3; s++) add(0, 1);
    }
  };
  set();
  add(0, 115);
  const firstEnd = time.length - 1;
  for (let s = 0; s < 12; s++) add(0, 1);
  const restEnd = time.length - 1;
  set();
  const end = time.length;
  const interval = (type: string, from: number, to: number) => {
    const seconds = time[Math.min(to, end - 1)]! - time[from]!;
    return {
      type,
      label: null,
      start_index: from,
      end_index: to,
      distance: type === "WORK" ? 250 : null,
      moving_time: seconds,
      elapsed_time: seconds,
    };
  };
  return {
    activity: {
      id: "i901",
      name: "Pool swim",
      type: "Swim",
      start_date_local: "2026-12-11T07:00:00",
      distance: 500,
      moving_time: 500,
      elapsed_time: time.at(-1),
      pool_length: 25,
      icu_intervals: [
        interval("WORK", 0, firstEnd),
        interval("RECOVERY", firstEnd, restEnd),
        interval("WORK", restEnd, end),
      ],
    } as unknown as IntervalsActivity,
    streams: [
      { type: "time", data: time },
      { type: "distance", data: distance },
      { type: "velocity_smooth", data: velocity },
    ],
  };
}
