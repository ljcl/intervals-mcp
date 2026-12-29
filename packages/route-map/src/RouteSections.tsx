import { RowGrid, RowGridRow, Swatch } from "@intervals-mcp/ui";
import styles from "./RouteSections.module.css";
import { type SectionRun, sectionDetail } from "./routeLayers";
import { type MapCamera } from "./useMapCamera";

/**
 * The parts that a stored route is made of, in their colours on the map. A tap
 * shows that part on the map, and a second one the whole route.
 */
export function RouteSections({
  sections,
  camera,
}: {
  sections: SectionRun[];
  camera: MapCamera;
}) {
  if (sections.length === 0) return null;
  return (
    <RowGrid
      columns="auto minmax(0, 1fr) auto"
      head={["", "Section", "Climb"]}
      label="Route sections"
    >
      {sections.map((section) => {
        const { index, startIndex, endIndex, label, climbM } = section;
        const selected = camera.section === index;
        const climb = climbM === null ? null : `${Math.round(climbM)} m`;
        return (
          <RowGridRow
            key={index}
            selected={selected}
            label={`Show ${label}, ${sectionDetail(section)}${climb ? `, ${climb} of climb` : ""}`}
            onClick={() =>
              selected
                ? camera.showWhole()
                : camera.showRange({ from: startIndex, to: endIndex }, index)
            }
          >
            <Swatch shape="bar" color={section.color.css} />
            <span>
              <span className={styles.name}>{label}</span>
              <span className={styles.detail}>{sectionDetail(section)}</span>
            </span>
            <span>{climb}</span>
          </RowGridRow>
        );
      })}
    </RowGrid>
  );
}
