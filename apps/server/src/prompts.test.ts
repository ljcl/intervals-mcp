import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { completePromptArgument, getPrompt, listPrompts } from "./prompts";

const TODAY = "2026-10-05";

/** The rendered user-message text of a prompt. */
function text(name: string, args: Record<string, string> = {}): string {
  return (
    getPrompt(name, args, undefined, TODAY).messages[0]?.content.text ?? ""
  );
}

/** Asserts `call` throws Invalid Params (-32602) with a message matching `message`. */
function expectInvalidParams(call: () => unknown, message: RegExp | string) {
  // A plain Error would reach the client as Internal Error (-32603).
  expect(call).toThrow(ProtocolError);
  expect(call).toThrow(
    expect.objectContaining({
      code: ProtocolErrorCode.InvalidParams,
      message: expect.stringMatching(message),
    }),
  );
}

describe("listPrompts", () => {
  it("lists every workflow with a title, description and arguments", () => {
    const prompts = listPrompts();

    expect(prompts.map((p) => p.name)).toEqual([
      "weekly-review",
      "workout-briefing",
      "after-run-check-in",
      "annotate-last-run",
      "race-readiness",
      "run-debrief",
      "recap",
      "injury-check",
    ]);
    for (const prompt of prompts) {
      expect(prompt.title).toMatch(/\S/);
      expect(prompt.description.length).toBeGreaterThan(0);
      expect(Array.isArray(prompt.arguments)).toBe(true);
    }
  });
});

describe("weekly-review", () => {
  it("lists activities over the whole review window, not the 28-day default", () => {
    const t = text("weekly-review", { weeks: "12" });

    expect(t).toContain("last 12 weeks (2026-07-14 to 2026-10-05)");
    expect(t).toContain("get-training-load with days=84");
    expect(t).toContain(
      "list-activities with oldest=2026-07-14, newest=2026-10-05",
    );
    expect(t).toContain("list-gear with usageDays=84");
    expect(t).toContain("view-cadence-trends with days=84");
  });

  it("defaults to 4 weeks", () => {
    const t = text("weekly-review");

    expect(t).toContain("last 4 weeks (2026-09-08 to 2026-10-05)");
    expect(t).toContain("days=28");
  });

  it.each(["100", "0", "twelve", "4.5", "-3"])(
    "rejects weeks=%s with Invalid Params",
    (weeks) => {
      expectInvalidParams(
        () => getPrompt("weekly-review", { weeks }, undefined, TODAY),
        /weeks must be a whole number from 1 to 52/,
      );
    },
  );
});

describe("weekly-review and the plan (#612)", () => {
  it("reads the plan of the window and of the next 7 days", () => {
    const t = text("weekly-review", { weeks: "1" });
    expect(t).toContain(
      "get-planned-workouts with oldest=2026-09-29 and newest=2026-10-12",
    );
    expect(t).toContain("never missed or failed");
    expect(t).toContain("fit the sessions on the calendar");
  });

  it("keeps a long review inside the tool's 42 days", () => {
    const t = text("weekly-review", { weeks: "12" });
    expect(t).toContain(
      "get-planned-workouts with oldest=2026-09-08 and newest=2026-10-12",
    );
    expect(t).toContain("in the last 4 weeks");
  });
});

describe("workout-briefing", () => {
  it("briefs today from get-daily-brief alone", () => {
    const t = text("workout-briefing");
    expect(t).toContain("Call get-daily-brief");
    expect(t).not.toContain("get-run-conditions");
    expect(t).toContain("Do not invent one");
    expect(t).toContain("never edit the plan");
  });

  it("reads the plan and the forecast of a later day", () => {
    const t = text("workout-briefing", { date: "2026-10-07" });
    expect(t).toContain(
      "get-planned-workouts with oldest=2026-10-07 and newest=2026-10-07",
    );
    expect(t).toContain("get-run-conditions with date=2026-10-07");
  });

  it.each(["2026-10-04", "2026-10-19", "tomorrow", "2026-02-30"])(
    "rejects %s",
    (date) => {
      expectInvalidParams(
        () => getPrompt("workout-briefing", { date }, undefined, TODAY),
        /date must be YYYY-MM-DD/,
      );
    },
  );
});

describe("after-run-check-in", () => {
  it("reads, reads back, and writes both on one yes", () => {
    const t = text("after-run-check-in", { said: "a 7, legs sore" });
    expect(t).toContain('I said: "a 7, legs sore"');
    const order = [
      "list-activities",
      "get-activity",
      "wait for one yes",
      "make both writes: update-activity",
    ].map((s) => t.indexOf(s));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(t).toContain('commentsMode: "append"');
    expect(t).toContain("only if it is from today");
  });

  it("reads and writes the scores of one day, today when no run has synced", () => {
    const t = text("after-run-check-in");
    expect(t).toContain(
      `The day to log is the run's date, or ${TODAY} when today's run has not synced`,
    );
    expect(t).toContain("update-wellness with date set to the same day");
  });

  it("looks for a run that the athlete named", () => {
    expect(text("after-run-check-in")).toContain("If I named one");
  });

  it("asks once when nothing was said", () => {
    expect(text("after-run-check-in")).toContain("in one question");
  });
});

describe("annotate-last-run", () => {
  it("picks the newest run by type, never another sport", () => {
    const t = text("annotate-last-run");

    expect(t).toContain('Use id "latest" (my most recent run).');
    expect(t).not.toContain("list-activities");
    expect(t).toContain('update-activity does not accept "latest"');
  });

  it("does not fetch the laps twice", () => {
    const t = text("annotate-last-run");

    expect(t).toContain("get-running-summary");
    expect(t).not.toContain("get-activity-laps");
  });

  it("takes id, and still accepts activity_id", () => {
    expect(text("annotate-last-run", { id: "i12345" })).toContain(
      "activity i12345",
    );
    expect(text("annotate-last-run", { activity_id: "12345" })).toContain(
      "activity 12345",
    );
  });

  it("appends after confirmation rather than overwriting", () => {
    const t = text("annotate-last-run");

    expect(t).toContain("ask before writing");
    expect(t).toContain('descriptionMode: "append"');
  });
});

describe("race-readiness", () => {
  it("chains fitness trend, prediction, wellness and load for the race", () => {
    const t = text("race-readiness", {
      raceDate: "2026-10-25",
      distance: "half marathon",
      targetTsb: "12",
    });

    expect(t).toContain("race on 2026-10-25 (half marathon), 20 days away");
    expect(t).toContain(
      "get-fitness-trend with targetDate=2026-10-25, targetTsb=12, calendarPlan=true and projectDays=20",
    );
    // The plan can stop short of the race (#579).
    expect(t).toContain("give form on the last planned day");
    expect(t).toContain(
      'get-race-prediction with raceDistance="half marathon"',
    );
    expect(t).toContain(
      "get-wellness with oldest=2026-09-29, newest=2026-10-05",
    );
    expect(t).toContain("get-training-load");
  });

  it("defaults targetTsb to 10 and predicts across distances with no distance", () => {
    const t = text("race-readiness", { raceDate: "2026-10-25" });

    expect(t).toContain("targetTsb=10");
    expect(t).toContain("get-race-prediction with no raceDistance");
  });

  it("requires raceDate", () => {
    expectInvalidParams(
      () => getPrompt("race-readiness", {}, undefined, TODAY),
      'Missing required argument "raceDate" for prompt race-readiness',
    );
  });

  it.each([
    ["2026-02-30", /not a real calendar date/],
    ["2026-10-05", /not after today/],
    ["2027-12-01", /at most 180 days/],
  ])("rejects raceDate %s", (raceDate, message) => {
    expectInvalidParams(
      () => getPrompt("race-readiness", { raceDate }, undefined, TODAY),
      message,
    );
  });

  it.each([
    ["Half Marathon", "half marathon"],
    ["5K", "5km"],
    ["50k", "50km"],
  ])("reads the distance %s as %s", (typed, label) => {
    const t = text("race-readiness", {
      raceDate: "2026-10-25",
      distance: typed,
    });

    expect(t).toContain(`get-race-prediction with raceDistance="${label}"`);
  });

  it("rejects an unknown distance, naming the ones it takes", () => {
    expectInvalidParams(
      () =>
        getPrompt(
          "race-readiness",
          { raceDate: "2026-10-25", distance: "100K" },
          undefined,
          TODAY,
        ),
      /distance "100K" is not one of: 5km, 10km, 15km, 10 mile, half marathon, marathon, 50km/,
    );
  });

  it.each(["41", "ten"])("rejects targetTsb=%s", (targetTsb) => {
    expectInvalidParams(
      () =>
        getPrompt(
          "race-readiness",
          { raceDate: "2026-10-25", targetTsb },
          undefined,
          TODAY,
        ),
      /targetTsb must be a number from -40 to 40/,
    );
  });
});

describe("run-debrief", () => {
  it("summarises, then calls only the one analysis that fits", () => {
    const t = text("run-debrief", { id: "i777" });

    expect(t).toContain("activity i777");
    expect(t).toContain("get-running-summary");
    for (const tool of [
      "get-interval-analysis",
      "get-split-analysis",
      "get-hill-analysis",
      "get-aerobic-analysis",
    ])
      expect(t).toContain(tool);
    expect(t).toContain("call only that one");
    expect(t).toContain("get-interval-analysis with findSimilar: true");
    expect(t).toContain("structured reps in the plan");
    expect(t).toContain("did the pace and HR zones stay as easy as planned?");
    expect(t).toContain("do not guess the intent");
    expect(t).toContain("get-wellness with date set to the run's date");
    expect(t).toContain("set oldest to the day before");
    expect(t).toContain("incomplete log");
  });

  it("finds the newest run when no id is given", () => {
    const t = text("run-debrief");
    expect(t).toContain('Use id "latest" (my most recent run).');
    expect(t).not.toContain("list-activities");
  });
});

describe("recap", () => {
  it.each([
    [undefined, "period=year"],
    ["year", "period=year"],
    ["2026", "period=year"],
    ["month", "period=month"],
    ["2026-10", "period=month"],
    ["2025", "oldest=2025-01-01 and newest=2025-12-31"],
    ["2024-02", "oldest=2024-02-01 and newest=2024-02-29"],
    ["2025-12", "oldest=2025-12-01 and newest=2025-12-31"],
  ])("period %s calls get-running-recap with %s", (period, call) => {
    expect(text("recap", period ? { period } : {})).toContain(
      `get-running-recap with ${call}:`,
    );
  });

  it.each(["2026-11", "2027", "2026-13", "summer"])(
    "refuses %s with Invalid Params",
    (period) => {
      expectInvalidParams(
        () => getPrompt("recap", { period }, undefined, TODAY),
        "period must be month, year",
      );
    },
  );
});

describe("injury-check", () => {
  it("looks at load warnings, recovery trend, form flags and shoe mileage", () => {
    const t = text("injury-check");

    expect(t).toContain("get-training-load");
    expect(t).toContain(
      "get-wellness with oldest=2026-09-08, newest=2026-10-05",
    );
    expect(t).toContain("get-fitness-trend");
    expect(t).toContain("list-gear with usageDays=56");
    expect(t).toContain("percent_used");
    expect(t).not.toContain("800 km");
    expect(t).toContain("episodes=true");
    expect(t).toContain("not a diagnosis");
  });
});

describe("get-training-load wording", () => {
  it("asks only for the volume-spike warning the tool gives", () => {
    for (const name of ["weekly-review", "race-readiness", "injury-check"]) {
      const t = text(
        name,
        name === "race-readiness" ? { raceDate: "2026-10-25" } : {},
      );
      expect(t).toContain("volume-spike warnings");
      expect(t).not.toMatch(/injury-risk|overtraining|week-over-week/);
    }
  });
});

describe("getPrompt", () => {
  it("throws Invalid Params (-32602) on unknown prompt names", () => {
    expectInvalidParams(
      () => getPrompt("not-a-prompt"),
      "Unknown prompt: not-a-prompt",
    );
  });
});

describe("completePromptArgument", () => {
  it("suggests race distances, filtered by what was typed", () => {
    expect(completePromptArgument("race-readiness", "distance", "")).toEqual([
      "5km",
      "10km",
      "15km",
      "10 mile",
      "half marathon",
      "marathon",
      "50km",
    ]);
    expect(completePromptArgument("race-readiness", "distance", "Ma")).toEqual([
      "marathon",
    ]);
    expect(completePromptArgument("race-readiness", "distance", "1")).toEqual([
      "10km",
      "15km",
      "10 mile",
    ]);
  });

  it("suggests common review lengths for weeks", () => {
    expect(completePromptArgument("weekly-review", "weeks", "")).toEqual([
      "4",
      "6",
      "8",
      "12",
      "26",
      "52",
    ]);
  });

  it("suggests nothing for an argument or prompt without suggestions", () => {
    expect(completePromptArgument("run-debrief", "id", "i1")).toEqual([]);
    expect(completePromptArgument("no-such-prompt", "x", "")).toEqual([]);
  });
});
