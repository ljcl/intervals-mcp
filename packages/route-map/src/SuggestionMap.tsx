import {
  CardHeader,
  CardStack,
  capitalised,
  EmptyState,
  type ModelContextApp,
  Note,
  Pill,
  PillGroup,
  SectionHeading,
  SourceNote,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
  VisuallyHidden,
} from "@intervals-mcp/ui";
import { useMemo, useState } from "react";
import { CardTop } from "./CardTop";
import { MapKey } from "./MapKey";
import { MapPanel } from "./MapPanel";
import { DIMS } from "./mapFrame";
import styles from "./SuggestionMap.module.css";
import { readableDates } from "./serverText";
import {
  optionName,
  scoreLossText,
  suggestionFacts,
  suggestionPlaces,
  suggestionStats,
  suggestionSubtitle,
} from "./suggestionStats";
import { type RouteSuggestionsData } from "./types";
import { useMapCamera } from "./useMapCamera";
import { useMapNarration } from "./useMapNarration";
import { useProjectedRoute, useRouteDrawing } from "./useRouteDrawing";

interface SuggestionMapProps {
  data: RouteSuggestionsData;
  mode?: "mobile" | "desktop";
  app?: ModelContextApp;
  viewToolRegistry?: ViewToolRegistry | null;
  /** Set false to force the offline grid (stories). */
  basemapEnabled?: boolean;
}

/** One planned run's candidate routes, all on one map: compare, then choose. */
export function SuggestionMap(props: SuggestionMapProps) {
  const { data, app, viewToolRegistry = null } = props;
  const [selected, setSelected] = useState(0);
  const candidates = data.candidates ?? [];
  const index = candidates[selected] ? selected : 0;
  const warnings = data.warnings ?? [];

  useViewTool(viewToolRegistry, "select-route", (args) => {
    const option = typeof args.option === "number" ? args.option : null;
    const target = option === null ? undefined : candidates[option - 1];
    if (!target)
      return {
        text:
          candidates.length === 0
            ? "There are no suggested routes to show."
            : `Pass option 1 to ${candidates.length}: there ${candidates.length === 1 ? "is 1 suggested route" : `are ${candidates.length} suggested routes`}.`,
        isError: true,
      };
    setSelected(option! - 1);
    return {
      text: `Showing route ${option} of ${candidates.length}: ${target.label}.`,
    };
  });

  // With a route on screen, the map reports what it shows.
  useModelContextSync(
    app,
    () =>
      candidates.length > 0
        ? null
        : `No suggested route to show for ${data.date ? `planned run "${data.name}" on ${data.date}` : "these arguments"}.${warnings.length > 0 ? ` ${warnings.join(" ")}` : ""}`,
    [candidates.length === 0, data.name, data.date, warnings.join("\n")],
  );

  const places = suggestionPlaces(data);
  return (
    <CardStack>
      <CardHeader
        title={data.name}
        subtitle={suggestionSubtitle(data) ?? "Suggested route"}
      />
      {candidates.length > 0 ? (
        <Options {...props} index={index} onSelect={setSelected} />
      ) : (
        <>
          {/* They say why there is no route. */}
          <DataNotes data={data} />
          <EmptyState>
            {data.date
              ? `No route to suggest for ${data.name} on ${readableDates(data.date)}.`
              : "No route to suggest."}
          </EmptyState>
        </>
      )}
      {places && <SourceNote>{places}</SourceNote>}
    </CardStack>
  );
}

function DataNotes({ data }: { data: RouteSuggestionsData }) {
  return (
    <>
      {data.routesNote && <Note>{readableDates(data.routesNote)}</Note>}
      {(data.warnings ?? []).map((warning) => (
        <Note key={warning} tone="care">
          {readableDates(warning)}
        </Note>
      ))}
    </>
  );
}

function Options({
  data,
  mode = "desktop",
  app,
  viewToolRegistry = null,
  basemapEnabled = true,
  index,
  onSelect,
}: SuggestionMapProps & {
  index: number;
  onSelect: (index: number) => void;
}) {
  const isMobile = mode === "mobile";
  const { candidates } = data;
  const candidate = candidates[index]!;
  const { map } = candidate;

  // One frame for every option, so that a choice does not move the map.
  const everything = useMemo(
    () => candidates.flatMap((c) => c.map.coordinates),
    [candidates],
  );
  const alternatives = useMemo(
    () =>
      candidates
        .filter((c) => c.map !== map)
        .map((c) => ({ id: c.map.id, coordinates: c.map.coordinates })),
    [candidates, map],
  );
  const projected = useProjectedRoute(map.coordinates, isMobile, everything);
  const drawing = useRouteDrawing(map);
  const camera = useMapCamera({
    name: map.name,
    distanceKm: map.distance / 1000,
    coordinates: map.coordinates,
    fit: everything,
    distance: map.streams?.distance,
    projected,
    dims: DIMS[mode],
    basemapEnabled,
    viewToolRegistry,
  });
  const suggestion = useMemo(
    () => ({
      run: data.name,
      date: data.date,
      option: index + 1,
      count: candidates.length,
      label: candidate.label,
    }),
    [data.name, data.date, index, candidates.length, candidate.label],
  );
  const description = useMapNarration({
    app,
    data: map,
    drawing,
    camera,
    suggestion,
  });

  const losses = scoreLossText(candidate.stats);
  return (
    <>
      <CardTop stats={suggestionStats(candidate.stats)} before>
        <PillGroup label="Route suggestion">
          {candidates.map((c, i) => (
            <Pill
              key={c.map.id}
              active={i === index}
              onClick={() => onSelect(i)}
            >
              {optionName(c.label)}{" "}
              <VisuallyHidden>{`(score ${c.stats.score})`}</VisuallyHidden>
            </Pill>
          ))}
        </PillGroup>
      </CardTop>
      {projected ? (
        <>
          <MapPanel
            data={map}
            isMobile={isMobile}
            projected={projected}
            camera={camera}
            drawing={drawing}
            description={description}
            plain
            alternatives={alternatives}
            onPickAlternative={(id) =>
              onSelect(candidates.findIndex((c) => c.map.id === id))
            }
            mapKey="suggestions"
          />
          <MapKey
            data={map}
            drawing={drawing}
            touch={isMobile}
            others={alternatives.length > 0}
          />
        </>
      ) : (
        <EmptyState>This route has no line to show on a map.</EmptyState>
      )}
      <section className={styles.why} aria-label="Why this score">
        <SectionHeading>Why this score</SectionHeading>
        {candidate.summary && (
          <p>{capitalised(readableDates(candidate.summary))}</p>
        )}
        {losses && <p>{losses}</p>}
        <ul className={styles.facts}>
          {suggestionFacts(candidate.stats).map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
        {(candidate.notes ?? []).map((note) => (
          <p key={note}>{readableDates(note)}</p>
        ))}
      </section>
      <DataNotes data={data} />
    </>
  );
}
