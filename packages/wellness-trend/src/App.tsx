import { formatShortDate, USUAL_DAYS } from "@intervals-mcp/data";
import {
  AskDay,
  CardHeader,
  CardStack,
  EmptyState,
  FillTop,
  Legend,
  LegendItem,
  Note,
  SourceNote,
  Takeaway,
  useAskClaude,
  useModelContextSync,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";
import { buildWellnessContextSummary } from "./contextSummary";
import { DayReadout } from "./DayReadout";
import {
  AVERAGE_COLOR,
  askAboutMessage,
  buildSubtitle,
  chartedSeries,
  isWeekly,
  localDate,
  newestRecorded,
  newestRecordNote,
  shortPointLabel,
  usualRangeView,
} from "./normalize";
import { type WellnessTrendData } from "./types";
import { WellnessChart } from "./WellnessChart";

interface AppProps {
  app: ReturnType<typeof useApp>["app"];
  data: WellnessTrendData;
  mode?: "mobile" | "desktop";
  /** YYYY-MM-DD; the device's own date when left out. */
  today?: string;
}

export function App({
  app,
  data,
  mode = "desktop",
  today = localDate(new Date()),
}: AppProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const point =
    data.points.find((p) => p.date === chosen) ?? newestRecorded(data);
  const claude = useAskClaude(app, point?.date ?? "");

  useModelContextSync(
    app ?? undefined,
    () => buildWellnessContextSummary(data),
    [data],
  );

  const header = (
    <CardHeader title="Wellness trend" subtitle={buildSubtitle(data)} />
  );
  if (!point)
    return (
      <CardStack>
        {header}
        <EmptyState>
          No HRV, resting heart rate or sleep recorded in this range.
        </EmptyState>
      </CardStack>
    );

  const weekly = isWeekly(data);
  const usual = chartedSeries(data).map((spec) => usualRangeView(data, spec));
  const note = newestRecordNote(data, today);
  return (
    <CardStack>
      <FillTop>
        {header}
        {data.takeaway && (
          <Takeaway level={data.takeaway.level}>{data.takeaway.text}</Takeaway>
        )}
      </FillTop>
      <WellnessChart
        data={data}
        mode={mode}
        selectedDate={point.date}
        onSelectDate={setChosen}
      />
      <AskDay
        claude={claude}
        dates={data.points.map((p) => p.date)}
        date={point.date}
        onSelect={setChosen}
        message={(day) => askAboutMessage(day, weekly)}
        label={`Ask Claude${weekly ? ": week of" : " about"} ${formatShortDate(point.date)}`}
        unit={weekly ? "week" : "day"}
        heading={shortPointLabel(data, point)}
      >
        <DayReadout data={data} point={point} />
      </AskDay>
      {usual.some((view) => view?.average != null) && (
        <Legend>
          <LegendItem static color={AVERAGE_COLOR} label="7-day average" />
          {usual.some((view) => view?.band) && (
            <LegendItem
              static
              shape="band"
              color="var(--color-text-secondary)"
              label={`Usual (${USUAL_DAYS} days before)`}
            />
          )}
        </Legend>
      )}
      {note && <Note>{note}</Note>}
      {data.hrvMeasure === "sdnn" && (
        <SourceNote>
          HRV here is SDNN. Do not compare it with rMSSD values.
        </SourceNote>
      )}
    </CardStack>
  );
}
