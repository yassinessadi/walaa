/**
 * The step window's side columns, like n8n's: on the left what reaches the step (the inputs, the
 * services, what earlier steps gave, with what each held in the last run), to drag onto a field;
 * on the right what the step gave in the last run.
 */
import { Chip, Stack, Typography } from "@mui/material";
import { useState } from "react";
import type { Service } from "../api";
import { fieldsOf, namesBefore, namesIn, type BlocName, type ValueShape } from "./code/blocLang";
import { startDrag } from "./code/ValuePicker";
import { t } from "../i18n";

const WHAT: Record<string, string> = {
  input: "input",
  set: "set",
  loop: "each item",
  list: "list",
  function: "function value",
};

function kindOf(n: BlocName): string {
  return WHAT[n.kind] ? t(WHAT[n.kind]) : n.kind;
}

/** One value: its name (dragged as {name}), what it is, what it held, and its parts. */
function ValueRow(props: { path: string; about: string; shape?: ValueShape; parts: string[]; open?: boolean }) {
  const [open, setOpen] = useState(props.open ?? false);
  const { path, shape, parts } = props;
  return (
    <div className={`value-row${open ? " open" : ""}`}>
      <button
        className="value-head"
        draggable
        onDragStart={(e) => startDrag(e, path)}
        onClick={() => setOpen(!open)}
        title={t("Drag it onto a field, or click to see its parts")}
      >
        <span className="caret">{parts.length ? (open ? "▾" : "▸") : "•"}</span>
        <code>{path}</code>
        <span className="value-about">{props.about}</span>
      </button>
      {shape && (
        <div className="value-shape">
          <span className="value-kind">
            {shape.kind}
            {shape.count !== undefined ? ` · ${shape.count}` : ""}
          </span>
          <span className="value-preview" dir="auto">
            {shape.preview}
          </span>
        </div>
      )}
      {open && parts.length > 0 && (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5, mt: 0.5, pl: 2.5 }}>
          {parts.map((f) => (
            <Chip
              key={f}
              size="small"
              label={`${path}.${f}`}
              className="mono"
              variant="outlined"
              draggable
              onDragStart={(e) => startDrag(e, `${path}.${f}`)}
            />
          ))}
        </Stack>
      )}
    </div>
  );
}

/** What reaches this step: the values it can use, to drag onto its fields. */
export function InputColumn(props: { code: string; line: number; values: Record<string, ValueShape>; services: Service[] }) {
  const { code, values } = props;
  const line = props.line || Number.MAX_SAFE_INTEGER;
  const names = namesBefore(code, line).filter((n) => n.line > 0);
  const inputs = names.filter((n) => n.kind === "input");
  const earlier = names.filter((n) => n.kind !== "input");
  const own = new Set(names.map((n) => n.name));
  const services = props.services.filter((s) => !own.has(s.name));
  const ran = Object.keys(values).length > 0;
  return (
    <section className="panel-col">
      <h3>{t("Input")}</h3>
      <p className="col-hint">
        {ran
          ? t("What each value held in the last run. Drag one onto a field.")
          : t("Run the bloc once to see what each value holds.")}
      </p>
      {!names.length && !services.length && <p className="col-empty">{t("Nothing comes before this step yet.")}</p>}
      {inputs.length > 0 && <h4>{t("Inputs")}</h4>}
      {inputs.map((n) => (
        <ValueRow
          key={n.name}
          path={n.name}
          about={t("input")}
          shape={values[n.name]}
          parts={fieldsOf(n.name, code, line, values)}
        />
      ))}
      {earlier.length > 0 && <h4>{t("From earlier steps")}</h4>}
      {earlier.map((n) => (
        <ValueRow
          key={n.name}
          path={n.name}
          about={t("{kind} · line {line}", { kind: kindOf(n), line: n.line })}
          shape={values[n.name]}
          parts={fieldsOf(n.name, code, line, values)}
        />
      ))}
      {services.length > 0 && <h4>{t("Services")}</h4>}
      {services.map((s) => (
        <ValueRow
          key={s.name}
          path={s.name}
          about={t("service")}
          parts={s.fields.map((f) => f.key)}
          shape={{
            kind: t("fields"),
            count: s.fields.length,
            fields: [],
            preview: s.fields.map((f) => `${f.key}: ${f.value || t("empty")}`).join(" · "),
          }}
        />
      ))}
    </section>
  );
}

/** What this step gave in the last run: the names its lines keep (-> name, set, input…). */
export function OutputColumn(props: { code: string; lines: number[]; values: Record<string, ValueShape>; kind: string }) {
  const { code, values, lines } = props;
  const outs = namesIn(code).filter((n) => lines.includes(n.line) && (props.kind !== "start" || n.kind === "input"));
  const ran = Object.keys(values).length > 0;
  return (
    <section className="panel-col">
      <h3>{t("Output")}</h3>
      {!outs.length && (
        <p className="col-empty">
          {props.kind === "start"
            ? t("This bloc has no inputs.")
            : t("This step keeps no value. To use what it gives later, end its line with -> and a name, like -> offers.")}
        </p>
      )}
      {outs.map((n) => {
        const shape = values[n.name];
        return (
          <div key={n.name} className="output-value">
            <div className="value-head static">
              <code>{n.name}</code>
              <span className="value-about">
                {shape ? `${shape.kind}${shape.count !== undefined ? ` · ${shape.count}` : ""}` : kindOf(n)}
              </span>
            </div>
            {shape ? (
              <>
                {shape.fields.length > 0 && (
                  <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5, my: 0.75 }}>
                    {shape.fields.map((f) => (
                      <Chip key={f} size="small" variant="outlined" className="mono" label={f} />
                    ))}
                  </Stack>
                )}
                <pre className="output-preview" dir="auto">
                  {shape.preview}
                </pre>
              </>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {ran ? t("The last run didn't reach this step.") : t("Not run yet: press Run to see what it gives.")}
              </Typography>
            )}
          </div>
        );
      })}
    </section>
  );
}
