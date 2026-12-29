import { formatShortDate } from "@intervals-mcp/data";
import {
  AskDay,
  CardHeader,
  EmptyState,
  FillChart,
  useAskClaude,
  useModelContextSync,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";
import styles from "./App.module.css";
import { buildWellnessContextSummary } from "./contextSummary";
import {
  askAboutMessage,
  buildSubtitle,
  chartedSeries,
  isWeekly,
  pointLabel,
} from "./normalize";
import { type WellnessTrendData } from "./types";
import { WellnessChart } from "./WellnessChart";
import { SeriesValue } from "./WellnessTooltip";

interface AppProps {
  app: ReturnType<typeof useApp>["app"];
  data: WellnessTrendData;
  mode?: "mobile" | "desktop";
}

export function App({ app, data, mode = "desktop" }: AppProps) {
  const isMobile = mode === "mobile";
  const dates = data.points.map((point) => point.date);
  const [chosen, setChosen] = useState<string | null>(null);
  const date = chosen ?? dates.at(-1) ?? "";
  const point = data.points.find((p) => p.date === date);
  const series = chartedSeries(data);
  const claude = useAskClaude(app, date);

  useModelContextSync(
    app ?? undefined,
    () => buildWellnessContextSummary(data),
    [data],
  );

  return (
    <div className={styles.container} data-compact={isMobile || undefined}>
      <CardHeader
        title="Wellness trend"
        subtitle={buildSubtitle(data)}
        compact={isMobile}
      />
      {series.length === 0 || !point ? (
        <EmptyState>
          No HRV, resting heart rate or sleep recorded in this range.
        </EmptyState>
      ) : (
        <>
          <FillChart className={styles.viewContainer}>
            <WellnessChart
              data={data}
              mode={mode}
              selectedDate={claude.available || isMobile ? date : null}
              onSelectDate={setChosen}
            />
          </FillChart>
          <AskDay
            claude={claude}
            dates={dates}
            date={date}
            onSelect={setChosen}
            message={(day) => askAboutMessage(day, isWeekly(data))}
            label={`Ask Claude${isWeekly(data) ? ": week of" : " about"} ${formatShortDate(date)}`}
            unit={isWeekly(data) ? "week" : "day"}
            heading={pointLabel(data, point)}
          >
            {isMobile && (
              <>
                {series.map((spec) => (
                  <SeriesValue
                    key={spec.key}
                    spec={spec}
                    point={point}
                    label={spec.shortLabel}
                  />
                ))}
                {/* How many days the averages hold; the heading has it too. */}
                {claude.available && isWeekly(data) && (
                  <span className={styles.week}>{pointLabel(data, point)}</span>
                )}
              </>
            )}
          </AskDay>
        </>
      )}
    </div>
  );
}
