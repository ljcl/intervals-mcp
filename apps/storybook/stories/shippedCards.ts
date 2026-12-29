/**
 * The payload behind each card on the Cards page: one line per feed, from the
 * package's own story fixtures. When a package renames a fixture, change it
 * here. The app packages export only their built page, so these imports go to
 * the source.
 */
// @boundaries-ignore story fixtures
import * as activity from "../../../packages/activity-chart/src/__fixtures__/run-views";
// @boundaries-ignore story fixtures
import { hrAndPaceData } from "../../../packages/activity-zones/src/__fixtures__/zones";
// @boundaries-ignore story fixtures
import { rawStreamsPayload } from "../../../packages/cadence-trends/src/__fixtures__/overlay-streams";
// @boundaries-ignore story fixtures
import { mockRuns } from "../../../packages/cadence-trends/src/__fixtures__/runs";
// @boundaries-ignore story fixtures
import * as compare from "../../../packages/compare-activities/src/__fixtures__/runs";
// @boundaries-ignore story fixtures
import * as fitness from "../../../packages/fitness-trend/src/__fixtures__/trend";
// @boundaries-ignore story fixtures
import { yearHeatmap } from "../../../packages/route-map/src/__fixtures__/heatmap";
// @boundaries-ignore story fixtures
import { summarisedRun } from "../../../packages/route-map/src/__fixtures__/routes";
// @boundaries-ignore story fixtures
import { storedRouteMap } from "../../../packages/route-map/src/__fixtures__/storedRoute";
// @boundaries-ignore story fixtures
import { awaySuggestions } from "../../../packages/route-map/src/__fixtures__/suggestions";
// @boundaries-ignore story fixtures
import * as training from "../../../packages/training-load/src/__fixtures__/weeks";
// @boundaries-ignore story fixtures
import { dailyData } from "../../../packages/wellness-trend/src/__fixtures__/wellness";
import { type ShippedCard } from "./fakeHost";

export const SHIPPED_CARDS: ShippedCard[] = [
  {
    tool: "view-activity-chart",
    app: "activity-chart",
    args: { id: "1" },
    feeds: {
      "get-activity-streams-raw": () => activity.hillyTen,
      "get-activity-reps-data": () => activity.fiveRepsWithSimilar,
    },
  },
  {
    tool: "view-compare-activities",
    app: "compare-activities",
    args: { activityId1: "1", activityId2: "2" },
    feeds: {
      "get-activity-streams-raw": ({ id }) =>
        id === "1" ? compare.baselineRun : compare.raceRun,
      "get-compare-activities-data": () => compare.compareDataWithTakeaway,
    },
  },
  {
    tool: "view-activity-zones",
    app: "activity-zones",
    args: { id: "1" },
    feeds: { "get-activity-zones-data": () => hrAndPaceData },
  },
  {
    tool: "view-training-load",
    app: "training-load",
    args: {},
    feeds: {
      "get-training-load-data": ({ runOnly }) =>
        runOnly
          ? training.mockRunOnlyTrainingLoadData
          : training.mockTrainingLoadData,
    },
  },
  {
    tool: "view-fitness-trend",
    app: "fitness-trend",
    args: {},
    feeds: {
      "get-fitness-trend-data": ({ runOnly }) =>
        runOnly
          ? fitness.mockRunOnlyFitnessTrendData
          : fitness.mockCalendarProjectionData,
    },
  },
  {
    tool: "view-wellness",
    app: "wellness-trend",
    args: {},
    feeds: { "get-wellness-trend-data": () => dailyData },
  },
  {
    tool: "view-cadence-trends",
    app: "cadence-trends",
    args: {},
    feeds: {
      "get-cadence-trend-data": () => ({ days: 84, activities: mockRuns }),
      "get-activity-streams-raw": ({ id }) => rawStreamsPayload(String(id)),
    },
  },
  {
    tool: "view-route-map",
    example: "a run",
    app: "route-map",
    args: { id: "1" },
    feeds: { "get-route-map-data": () => summarisedRun },
  },
  {
    tool: "view-route-map",
    example: "a stored route",
    app: "route-map",
    args: { route_id: "r1" },
    feeds: { "get-route-map-data": () => storedRouteMap },
  },
  {
    tool: "view-route-suggestions",
    app: "route-map",
    args: {},
    feeds: { "get-route-suggestions-data": () => awaySuggestions },
  },
  {
    tool: "view-run-heatmap",
    app: "route-map",
    view: "heatmap",
    args: {},
    feeds: { "get-run-heatmap-data": () => yearHeatmap },
  },
];
