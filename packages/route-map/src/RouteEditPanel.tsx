import {
  Note,
  type NoteTone,
  Pill,
  PillButton,
  PillGroup,
  SectionHeading,
} from "@intervals-mcp/ui";
import { type FormEvent, type ReactNode, useState } from "react";
import styles from "./RouteEditPanel.module.css";
import { type RouteMapRoute } from "./types";
import { type EditNotice } from "./useRouteAmend";
import { type RouteEditor, viaName } from "./useRouteEditor";

/** Slack on the route's end, so "to the finish" typed as its rounded km fits. */
const END_SLACK_KM = 0.05;

const NOTICE_TONES: Record<EditNotice["tone"], NoteTone> = {
  info: "info",
  success: "info",
  warning: "care",
  error: "danger",
};

/** What became of the last change. */
export function EditStatus({ notice }: { notice: EditNotice | null }) {
  return (
    <div role={notice?.tone === "error" ? "alert" : "status"}>
      {notice && (
        <Note tone={NOTICE_TONES[notice.tone]}>
          {/* The tool's text for the chat starts with its own sign. */}
          {notice.text.replace(/^❌\s*/, "")}
        </Note>
      )}
    </div>
  );
}

/** Why a km range cannot be replaced, or null. */
function rangeProblem(
  fromKm: string,
  toKm: string,
  routeKm: number,
): string | null {
  if (fromKm === "" || toKm === "") return null;
  const from = Number.parseFloat(fromKm);
  const to = Number.parseFloat(toKm);
  if (!Number.isFinite(from) || !Number.isFinite(to))
    return "Give the km as numbers.";
  if (from < 0 || to > routeKm + END_SLACK_KM)
    return `The range must be inside 0–${routeKm.toFixed(1)} km.`;
  return from >= to ? "The start km must be less than the end km." : null;
}

/**
 * The edit controls of a stored route's latest version. Each one makes one
 * amend-route operation: add a point (tap the map in add mode), remove or move
 * the selected point, or replace a km range. The forms work without a pointer.
 */
export function RouteEditPanel({
  route,
  routeKm,
  editor,
}: {
  route: RouteMapRoute;
  /** Length of the shown version, km: the replace range must fit in it. */
  routeKm: number;
  editor: RouteEditor;
}) {
  const { busy, notice, addMode, selectedVia } = editor;
  return (
    <section className={styles.panel} aria-label="Edit route">
      <div className={styles.heading}>
        <SectionHeading>Edit route</SectionHeading>
        <PillButton onClick={editor.hide}>Done</PillButton>
      </div>
      <EditStatus notice={notice} />
      {/* A disabled fieldset disables every control in it, the toggles too. */}
      <fieldset
        className={styles.controls}
        disabled={busy}
        data-busy={busy || undefined}
      >
        <div className={styles.row}>
          <PillGroup label="Map editing" multiple>
            <Pill active={addMode} onClick={() => editor.setAddMode(!addMode)}>
              Add point
            </Pill>
          </PillGroup>
          <span className={styles.hint}>
            {addMode
              ? "Tap the map where the route must go. The point joins the route at the nearest km."
              : "Or drag a point on the map to move it."}
          </span>
        </div>

        {route.vias.length > 0 && (
          <div className={styles.group}>
            <PillGroup label="Points">
              {route.vias.map((via) => (
                <Pill
                  key={via.id}
                  active={via.id === selectedVia?.id}
                  onClick={() =>
                    editor.select(via.id === selectedVia?.id ? null : via.id)
                  }
                >
                  {via.kind === "turnaround" ? "Turnaround" : via.label} ·{" "}
                  {via.km.toFixed(1)} km
                </Pill>
              ))}
            </PillGroup>
            {selectedVia && (
              <MoveForm
                key={selectedVia.id}
                via={selectedVia}
                editor={editor}
              />
            )}
          </div>
        )}

        <ReplaceForm routeKm={routeKm} editor={editor} />
      </fieldset>
    </section>
  );
}

function MoveForm({
  via,
  editor,
}: {
  via: RouteMapRoute["vias"][number];
  editor: RouteEditor;
}) {
  const [place, setPlace] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (place.trim().length < 2) return;
    editor.send({ op: "move_via", via_id: via.id, to: place.trim() });
    setPlace("");
  };
  return (
    <form className={styles.row} onSubmit={submit}>
      <Field label={`Move ${viaName(via)} to`}>
        <input
          className={styles.input}
          type="text"
          value={place}
          placeholder="A place, or lat,lng"
          onChange={(e) => setPlace(e.target.value)}
        />
      </Field>
      <PillButton type="submit" disabled={place.trim().length < 2}>
        Move
      </PillButton>
      <PillButton
        onClick={() => {
          editor.send({ op: "remove_via", via_id: via.id });
          editor.select(null);
        }}
      >
        Remove {viaName(via)}
      </PillButton>
    </form>
  );
}

function ReplaceForm({
  routeKm,
  editor,
}: {
  routeKm: number;
  editor: RouteEditor;
}) {
  const [fromKm, setFromKm] = useState("");
  const [toKm, setToKm] = useState("");
  const [through, setThrough] = useState("");
  const problem = rangeProblem(fromKm, toKm, routeKm);
  const ready = fromKm !== "" && toKm !== "" && problem === null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const place = through.trim();
    editor.send({
      op: "replace_section",
      from_km: Number.parseFloat(fromKm),
      to_km: Math.min(Number.parseFloat(toKm), routeKm),
      ...(place.length >= 2 ? { through: place } : {}),
    });
  };
  const kmField = (
    label: string,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <Field label={label} size="km">
      <input
        className={styles.input}
        type="number"
        inputMode="decimal"
        min={0}
        max={routeKm}
        step={0.1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );

  return (
    <form className={styles.group} onSubmit={submit}>
      <div className={styles.row}>
        {kmField("From km", fromKm, setFromKm)}
        {kmField("To km", toKm, setToKm)}
        <Field label="Through (optional)">
          <input
            className={styles.input}
            type="text"
            value={through}
            placeholder="A place, or lat,lng"
            onChange={(e) => setThrough(e.target.value)}
          />
        </Field>
        <PillButton type="submit" disabled={!ready}>
          Replace section
        </PillButton>
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

function Field({
  label,
  size,
  children,
}: {
  label: string;
  size?: "km";
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the child
    <label className={styles.field} data-size={size}>
      <span>{label}</span>
      {children}
    </label>
  );
}
