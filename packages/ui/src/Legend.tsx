import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import {
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import styles from "./Legend.module.css";
import { Swatch, type SwatchShape } from "./Swatch";

interface LegendProps {
  children: ReactNode;
  /** "touch" bumps item vertical padding so tap targets meet mobile guidelines */
  size?: "default" | "touch";
}

/** The key of a chart: first what is always drawn, then "Show" and its toggles. */
export function Legend({ children, size = "default" }: LegendProps) {
  // Base UI's ToggleGroup provides roving tabindex + arrow-key navigation and
  // `role="group"`. A series toggle is "pressed" when it is visible (the
  // inverse of `hidden`), matching the previous aria-pressed={!hidden}. We
  // build the controlled value array from the children and inject a stable
  // index value into each LegendItem. The public API stays unchanged.
  const items = Children.toArray(children).filter(
    isValidElement,
  ) as ReactElement<LegendItemProps>[];
  const value = items.flatMap((item, i) =>
    item.props.hidden || item.props.static ? [] : [String(i)],
  );
  const keyed = items.map((item, i) =>
    cloneElement(item, { value: String(i) }),
  );
  const toggles = keyed.filter((item) => !item.props.static);
  return (
    <ToggleGroup
      value={value}
      multiple
      className={styles.legend}
      data-size={size}
    >
      {keyed.filter((item) => item.props.static)}
      {toggles.length > 0 && (
        <span className={styles.toggles}>
          {/* A switch looks like a key, so a word says what a press does. */}
          <span aria-hidden="true">Show</span>
          {toggles}
        </span>
      )}
    </ToggleGroup>
  );
}

interface LegendItemProps {
  color: string;
  /** The mark that the chart draws for it. */
  shape?: SwatchShape;
  label: string;
  hidden?: boolean;
  faded?: boolean;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  /**
   * Keyboard counterparts to the mouse handlers. A consumer that dims
   * non-hovered series must pass the same setter to all four, or a keyboard
   * user tabbing the legend gets the focus ring and none of the isolation
   * the affordance exists to provide.
   */
  onFocus?: () => void;
  onBlur?: () => void;
  /**
   * Render as a static key entry rather than a toggle. For a series
   * that is always drawn — training-load's volume bars are the chart's
   * dominant mark — where a legend entry is needed to explain the colour but
   * there is nothing to switch off. A toggle that does nothing is worse than
   * no toggle: it takes a tab stop and announces an action it will not
   * perform.
   */
  static?: boolean;
  /** Injected by Legend to identify the toggle within the group. */
  value?: string;
}

export function LegendItem({
  color,
  shape,
  label,
  hidden,
  faded,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  static: isStatic,
  value,
}: LegendItemProps) {
  if (isStatic) {
    return (
      <span className={styles.legendButton} data-static="">
        <Swatch color={color} shape={shape} />
        {label}
      </span>
    );
  }
  return (
    <Toggle
      value={value}
      pressed={!hidden}
      onPressedChange={() => onClick?.()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      className={styles.legendButton}
      data-hidden={hidden || undefined}
      data-faded={faded || undefined}
      aria-label={`Toggle ${label}`}
    >
      <span className={styles.key}>
        <Swatch color={color} shape={shape} />
      </span>
      <span>{label}</span>
    </Toggle>
  );
}
