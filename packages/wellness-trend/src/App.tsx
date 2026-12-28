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
} from "./normalize";
import { type WellnessTrendData } from "./types";
import { WellnessChart } from "./WellnessChart";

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
      {chartedSeries(data).length === 0 ? (
        <EmptyState>
          No HRV, resting heart rate or sleep recorded in this range.
        </EmptyState>
      ) : (
        <>
          <FillChart className={styles.viewContainer}>
            <WellnessChart
              data={data}
              mode={mode}
              selectedDate={claude.available ? date : null}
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
          />
        </>
      )}
    </div>
  );
}
