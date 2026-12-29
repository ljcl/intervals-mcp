import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { desktopStory, fullscreenStory, mobileStory } from "@intervals-mcp/ui";
import { useState } from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import {
  comparedStoredRouteMap,
  olderStoredRouteMap,
  storedRouteMap,
  warnedStoredRouteMap,
} from "./__fixtures__/storedRoute";
import { stubBasemap } from "./__fixtures__/stubBasemap";
import { RouteMap } from "./RouteMap";
import { type AmendOperation } from "./routeEdit";
import { type RouteMapData } from "./types";
import { type EditNotice, type RouteAmend } from "./useRouteAmend";

/**
 * A stored route (`view-route-map` with `route_id`): the line by section, via
 * points, km marks and the editor. The edit wiring is a local fake: it shows
 * the status line an edit gives and sends nothing.
 */
const meta = preview.meta({ component: RouteMap });

const desktop = desktopStory();
const phone = mobileStory();
/** Five sections and a warning are more than a phone holds. */
const mobile = {
  ...phone,
  parameters: {
    ...phone.parameters,
    tallCard: "the five sections of the route, a row each, under the map",
  },
};

/** What the last story sent; each one clears it. */
const sent: AmendOperation[] = [];

function useFakeEdit(first: EditNotice | null): RouteAmend {
  const [notice, setNotice] = useState<EditNotice | null>(first);
  return {
    busy: false,
    notice,
    amend: (op) => {
      sent.push(op);
      setNotice({ tone: "info", text: "Sending the change…" });
    },
  };
}

function EditableRoute({
  data,
  mode,
  basemapEnabled = false,
  notice = null,
}: {
  data: RouteMapData;
  mode?: "mobile" | "desktop";
  basemapEnabled?: boolean;
  notice?: EditNotice | null;
}) {
  const routeEdit = useFakeEdit(notice);
  return (
    <RouteMap
      data={data}
      mode={mode}
      basemapEnabled={basemapEnabled}
      routeEdit={routeEdit}
    />
  );
}

/** Version 3 of 3: the sections in their colours, and the editor closed. */
export const StoredRoute = meta.story({
  ...desktop,
  args: { data: storedRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(
      canvas.getByRole("button", { name: "Edit route" }),
    ).toBeVisible();
    await expect(canvas.getByText("Turnaround")).toBeVisible();
    for (const control of ["input", "[data-via][data-editable]"])
      await expect(canvasElement.querySelector(control)).toBeNull();
    // A row shows its section on the map, and a second press the whole route.
    const viewBox = () =>
      canvasElement.querySelector("svg[role='img']")!.getAttribute("viewBox");
    const whole = viewBox();
    const row = canvas.getByRole("button", { name: /^Show Bay Run.*12 m/ });
    await userEvent.click(row);
    await waitFor(() => expect(viewBox()).not.toBe(whole));
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(row);
    await waitFor(() => expect(viewBox()).toBe(whole));
  },
});

export const DarkStoredRoute = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
  args: { data: storedRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
});

export const MobileStoredRoute = meta.story({
  ...mobile,
  args: { data: storedRouteMap, mode: "mobile", basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} mode="mobile" />,
});

export const StoredRouteBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: comparedStoredRouteMap, mode: "mobile" },
  render: ({ data }) => (
    <EditableRoute data={data} mode="mobile" basemapEnabled />
  ),
});

export const StoredRouteFullscreen = meta.story({
  ...fullscreenStory("portrait", { scrolls: true }),
  args: { data: storedRouteMap, mode: "mobile", basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} mode="mobile" />,
});

/** Version 3 over version 2: the old line is dashed, the change has a halo. */
export const ComparedStoredRoute = meta.story({
  ...desktop,
  args: { data: comparedStoredRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas, canvasElement }) => {
    await expect(
      await canvas.findByText(/^Compared with version 2:/),
    ).toBeVisible();
    await expect(
      canvasElement.querySelector("path[data-layer='compare']"),
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector("path[data-layer='changed']"),
    ).not.toBeNull();
  },
});

export const MobileComparedStoredRoute = meta.story({
  ...mobile,
  args: { data: comparedStoredRouteMap, mode: "mobile", basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} mode="mobile" />,
});

/** Section notes and a moved pin, each with its km. */
export const WarnedStoredRoute = meta.story({
  ...desktop,
  args: { data: warnedStoredRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("note")).toHaveLength(3);
  },
});

/** An older version: no edit controls, and a note that says why. */
export const OlderStoredRoute = meta.story({
  ...desktop,
  args: { data: olderStoredRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("button", { name: "Edit route" }),
    ).toBeNull();
    await expect(
      canvas.getByText(/^Only the latest version \(version 3\)/),
    ).toBeVisible();
  },
});

/** The editor in place: select a point, then remove it. */
export const RemoveViaPoint = meta.story({
  ...desktop,
  args: { data: storedRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas, userEvent }) => {
    sent.length = 0;
    await userEvent.click(canvas.getByRole("button", { name: "Edit route" }));
    const via = await canvas.findByRole("radio", { name: /^Darling St/ });
    await userEvent.click(via);
    await expect(via).toHaveAttribute("aria-checked", "true");
    await userEvent.click(
      canvas.getByRole("button", { name: "Remove Darling St, Balmain" }),
    );
    await waitFor(() =>
      expect(canvas.getByText("Sending the change…")).toBeVisible(),
    );
    await expect(sent).toEqual([{ op: "remove_via", via_id: "v2" }]);
    await userEvent.click(canvas.getByRole("button", { name: "Done" }));
    await expect(canvas.queryByRole("radio")).toBeNull();
  },
});

export const MobileEditor = meta.story({
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard: "the editor, which the athlete opened",
  },
  args: { data: storedRouteMap, mode: "mobile", basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} mode="mobile" />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit route" }));
    await userEvent.click(
      await canvas.findByRole("radio", { name: /^Darling St/ }),
    );
  },
});

/** A dragged point asks first: a cancel sends nothing, a yes sends it. */
export const DragAsksFirst = meta.story({
  ...desktop,
  args: { data: storedRouteMap, basemapEnabled: false },
  render: ({ data }) => <EditableRoute data={data} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    sent.length = 0;
    await userEvent.click(canvas.getByRole("button", { name: "Edit route" }));
    const via = () => canvasElement.querySelector("[data-via='v1']")!;
    const drag = async () => {
      const { left, top } = via().getBoundingClientRect();
      const at = (offset: number) => ({
        clientX: left + offset,
        clientY: top + offset,
        pointerId: 1,
      });
      const map = canvasElement.querySelector("svg[role='img']")!;
      await fireEvent.pointerDown(via(), at(8));
      await fireEvent.pointerMove(map, at(40));
      await fireEvent.pointerUp(map, at(40));
    };
    const home = via().getBoundingClientRect().left;

    await drag();
    await expect(
      await canvas.findByText("Move Iron Cove Bridge here?"),
    ).toBeVisible();
    await expect(sent).toHaveLength(0);
    await userEvent.click(canvas.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(via().getBoundingClientRect().left).toBeCloseTo(home, 0),
    );
    await expect(sent).toHaveLength(0);

    await drag();
    await userEvent.click(
      await canvas.findByRole("button", { name: "Move here" }),
    );
    await expect(sent).toHaveLength(1);
    await expect(sent[0]).toMatchObject({ op: "move_via", via_id: "v1" });
  },
});

/** The client may not write: the chat has the change, and this card does not
 * say that it is made. */
export const SentToTheChat = meta.story({
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard: "the editor, which opens with what became of the change",
  },
  args: { data: storedRouteMap, mode: "mobile", basemapEnabled: false },
  render: ({ data }) => (
    <EditableRoute
      data={data}
      mode="mobile"
      notice={{
        tone: "info",
        text: "This card cannot save the change here. It went to the chat. This map stays on version 3: open the route again after the chat has made the change.",
      }}
    />
  ),
});
