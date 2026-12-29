import { intensitySplit, paceBasisNote } from "@intervals-mcp/data";
import {
  CardHeader,
  CardStack,
  EmptyState,
  IntensityBar,
  Note,
  Pill,
  PillGroup,
  SourceNote,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";
import { buildZonesContextSummary } from "./contextSummary";
import {
  buildEmptyMessage,
  buildZonesSubtitle,
  ZONE_SET_NAMES,
} from "./normalize";
import {
  describeSetZoneType,
  resolveSetZoneType,
  type SetZoneTypeArgs,
} from "./setZoneType";
import { type ActivityZonesData } from "./types";
import { ZoneRows } from "./ZoneRows";

interface AppProps {
  app: ReturnType<typeof useApp>["app"];
  data: ActivityZonesData;
  viewToolRegistry?: ViewToolRegistry | null;
}

export function App({ app, data, viewToolRegistry = null }: AppProps) {
  const [activeType, setActiveType] = useState(data.zoneSets[0]?.type);

  const activeSet =
    data.zoneSets.find((set) => set.type === activeType) ?? data.zoneSets[0];

  /**
   * The model's way into the set pills (declared in
   * `viewToolDeclarations.ts`). It sets the same state the pills do, and a
   * set the activity lacks is refused with nothing changed.
   */
  useViewTool(viewToolRegistry, "set-zone-type", (args) => {
    const result = resolveSetZoneType(args as SetZoneTypeArgs, data);
    if (result.kind === "error") return { text: result.text, isError: true };
    setActiveType(result.set.type);
    return { text: describeSetZoneType(result.set) };
  });

  // The set on screen is in the dependencies, so the model learns of a
  // switch the athlete made with the pills, not only one it made itself.
  useModelContextSync(
    app ?? undefined,
    () => buildZonesContextSummary(data, activeSet?.type),
    [data, activeSet?.type],
  );

  if (!activeSet) {
    return (
      <CardStack>
        <CardHeader title={data.name} subtitle={buildZonesSubtitle(data)} />
        <EmptyState>{buildEmptyMessage(data)}</EmptyState>
      </CardStack>
    );
  }

  return (
    <CardStack>
      <CardHeader
        title={data.name}
        subtitle={buildZonesSubtitle(data, activeSet)}
      />
      {data.zoneSets.length > 1 && (
        <PillGroup label="Zone set">
          {data.zoneSets.map((set) => (
            <Pill
              key={set.type}
              active={set.type === activeSet.type}
              onClick={() => setActiveType(set.type)}
            >
              {ZONE_SET_NAMES[set.type]}
            </Pill>
          ))}
        </PillGroup>
      )}
      <IntensityBar
        split={intensitySplit(activeSet.buckets.map((b) => b.seconds))}
      />
      <ZoneRows
        set={activeSet}
        activityName={data.name}
        activityType={data.type}
      />
      {/* A card without heart rate zones must not read as a run without
       * heart rate. */}
      {data.hrZoneWarning && <Note tone="care">{data.hrZoneWarning}</Note>}
      {activeSet.sensorBased === false && (
        <Note>
          Estimated zones (no {ZONE_SET_NAMES[activeSet.type].toLowerCase()}{" "}
          sensor)
        </Note>
      )}
      {activeSet.basis && (
        <SourceNote>Zones: {paceBasisNote(activeSet.basis)}</SourceNote>
      )}
    </CardStack>
  );
}
