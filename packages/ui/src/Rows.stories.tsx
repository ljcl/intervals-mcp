import preview from "@intervals-mcp/design-system/preview";
import { CardStack } from "./CardStack";
import { IntensityBar } from "./IntensityBar";
import { desktopStory, mobileStory } from "./MobileCardShell";
import { BarTrack, RowGrid, RowGridRow, SectionHeading } from "./Rows";

const SPLITS = [
  { km: "1", pace: "5:24", to: 0.62, mark: 0.6, hr: "138" },
  { km: "2", pace: "5:16", to: 0.75, mark: 0.7, hr: "144" },
  { km: "3", pace: "5:31", to: 0.5, mark: 0.68, hr: "151" },
  { km: "0.42", pace: "5:10", to: 0.84, hr: "153", faint: true },
];

const DIFFERENCES = [
  { km: "1", text: "-8 s", to: 0.2 },
  { km: "2", text: "-2 s", to: 0.45 },
  { km: "3", text: "+6 s", to: 0.8 },
];

function RowParts() {
  return (
    <CardStack>
      <SectionHeading>Kilometres</SectionHeading>
      <RowGrid
        label="Kilometre splits"
        columns="auto auto minmax(60px, 1fr) auto"
        head={["Km", "Pace", "", "HR"]}
      >
        {SPLITS.map(({ km, pace, hr, ...bar }) => (
          <RowGridRow key={km} label={`Show km ${km}`} onClick={() => {}}>
            <span>{km}</span>
            <span>{pace}</span>
            <BarTrack {...bar} color="var(--chart-pace)" />
            <span>{hr}</span>
          </RowGridRow>
        ))}
      </RowGrid>
      <SectionHeading note="against the other run">Difference</SectionHeading>
      <RowGrid
        label="Difference per kilometre"
        columns="auto minmax(60px, 1fr) auto"
      >
        {DIFFERENCES.map(({ km, text, to }) => (
          <RowGridRow key={km}>
            <span>{km}</span>
            <BarTrack
              from={0.5}
              to={to}
              zero={0.5}
              color="var(--chart-run-a)"
            />
            <span>{text}</span>
          </RowGridRow>
        ))}
      </RowGrid>
      <SectionHeading>Intensity</SectionHeading>
      <IntensityBar
        split={{ easyPct: 78.4, moderatePct: 9.1, hardPct: 12.5 }}
      />
    </CardStack>
  );
}

const meta = preview.meta({ component: RowParts });

export const Desktop = meta.story({ ...desktopStory() });
export const Mobile = meta.story({ ...mobileStory() });
