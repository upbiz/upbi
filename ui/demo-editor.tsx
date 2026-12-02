"use client";

import { useState } from "react";
import {
  ArrowTopRightIcon,
  DownloadIcon,
  FileTextIcon,
  PlusIcon,
} from "@radix-ui/react-icons";
import type { DemoEdit } from "@/server/demo-content";
import { DemoSharing } from "./demo-sharing";
import {
  demoSchema,
  inspectedFields,
  type DemoDefinition,
} from "./demo-schema";

const format = (demo: DemoDefinition) => JSON.stringify(demo, null, 2);
const template = (source: DemoDefinition, ids: Set<string>): DemoDefinition => {
  let number = 1;
  while (ids.has("sample-" + number)) number++;
  const id = "sample-" + number;
  const website = id + ".example";
  return {
    ...source,
    id,
    name: "New demo",
    website,
    category: "Sample business",
    fields: source.fields.map((field) => ({
      ...field,
      value:
        field.id === "fld_0001"
          ? "New demo"
          : field.id === "fld_0003"
            ? "https://" + website
            : field.value,
    })),
  };
};
export function DemoEditor({ initial }: { initial: DemoEdit[] }) {
  const [items, setItems] = useState(initial);
  const [selected, setSelected] = useState(initial[0]);
  const [document, setDocument] = useState(format(initial[0].demo));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [field, setField] = useState("");
  const [creating, setCreating] = useState(false);
  const raw = (() => {
    try {
      return JSON.parse(document) as DemoDefinition;
    } catch {
      return null;
    }
  })();
  const parsed = raw === null ? null : demoSchema.safeParse(raw);
  const demo = parsed?.success ? parsed.data : undefined;
  const editable =
    raw &&
    Array.isArray(raw.fields) &&
    typeof raw.name === "string" &&
    typeof raw.website === "string" &&
    typeof raw.category === "string"
      ? raw
      : null;
  const dirty = creating || document !== format(selected.demo);
  const candidates =
    demo && query.trim()
      ? inspectedFields(demo)
          .filter((f) =>
            [f.id, ...f.path]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase().trim()),
          )
          .slice(0, 30)
      : [];
  const current = editable?.fields.find((item) => item?.id === field);
  const choose = (item: DemoEdit, fresh = false) => {
    setSelected(item);
    setDocument(format(item.demo));
    setCreating(fresh);
    setQuery("");
    setField("");
    setError("");
    setMessage("");
  };
  function add() {
    choose(
      {
        demo: template(
          selected.demo,
          new Set(items.map((item) => item.demo.id)),
        ),
        revision: 0,
        status: "Draft",
      },
      true,
    );
  }
  function replaceBasics(
    patch: Partial<Pick<DemoDefinition, "name" | "category" | "website">>,
  ) {
    if (!editable) return;
    setDocument(
      format({
        ...editable,
        ...patch,
        fields: editable.fields.map((f) => {
          if (f?.id === "fld_0001" && patch.name !== undefined)
            return { ...f, value: patch.name };
          if (f?.id === "fld_0003" && patch.website !== undefined)
            return { ...f, value: "https://" + patch.website };
          return f;
        }),
      }),
    );
  }
  async function commit(action: "save" | "publish") {
    if (!demo) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/demo-editor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          id: selected.demo.id,
          revision: selected.revision,
          ...(action === "save" ? { demo } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw Error(payload.error?.message ?? "Unable to update the demo.");
      const next: DemoEdit[] = payload.items;
      setItems(next);
      choose(next.find((item) => item.demo.id === selected.demo.id)!);
      setMessage(action === "save" ? "Draft saved." : "Demo published.");
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([document], { type: "application/json" }),
    );
    const link = window.document.createElement("a");
    link.href = url;
    link.download = selected.demo.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const draftError = !parsed
    ? "Enter valid JSON."
    : !parsed.success
      ? parsed.error.issues[0]?.message
      : parsed.data.id !== selected.demo.id
        ? "Keep the original demo ID. Use New from template to add a demo."
        : "";
  return (
    <main className="demo-admin">
      <div className="demo-admin-heading">
        <div>
          <a href="/admin">Site administration</a>
          <h1>Demo workspaces</h1>
        </div>
        <a className="set-button" href="/demo" target="_blank" rel="noreferrer">
          Open public demo <ArrowTopRightIcon />
        </a>
      </div>
      <div className="demo-admin-layout">
        <aside aria-label="Demos">
          <button className="set-button" disabled={busy} onClick={add}>
            <PlusIcon /> New from template
          </button>
          <ul>
            {items.map((item) => (
              <li key={item.demo.id}>
                <button
                  aria-current={
                    !creating && item.demo.id === selected.demo.id
                      ? "true"
                      : undefined
                  }
                  disabled={busy}
                  onClick={() => choose(item)}
                >
                  <FileTextIcon />
                  <span>
                    {item.demo.name}
                    <small>{item.status}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="demo-admin-document">
          <div className="demo-admin-heading">
            <div>
              <h2>{selected.demo.name}</h2>
              <small>
                {selected.status} · JSON v1 ·{" "}
                {demo?.fields.length ?? selected.demo.fields.length} fields
              </small>
            </div>
          </div>
          {editable && (
            <div className="demo-admin-basics">
              <label>
                Name
                <input
                  value={editable.name}
                  onChange={(e) => replaceBasics({ name: e.target.value })}
                />
              </label>
              <label>
                Sample website
                <input
                  value={editable.website}
                  onChange={(e) => replaceBasics({ website: e.target.value })}
                />
              </label>
              <label>
                Business type
                <input
                  value={editable.category}
                  onChange={(e) => replaceBasics({ category: e.target.value })}
                />
              </label>
            </div>
          )}
          <label className="demo-admin-block">
            Find a populated field
            <input
              value={query}
              placeholder="ICP, pricing, or fld_0001"
              onChange={(e) => {
                setQuery(e.target.value);
                setField("");
              }}
            />
          </label>
          {!!candidates.length && (
            <label className="demo-admin-block">
              Field
              <select value={field} onChange={(e) => setField(e.target.value)}>
                <option value="">Choose field</option>
                {candidates.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.path.slice(2).join(" / ")} · {f.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {editable && current && (
            <label className="demo-admin-block">
              Sample value
              <textarea
                rows={3}
                value={current.value}
                onChange={(e) =>
                  setDocument(
                    format({
                      ...editable,
                      fields: editable.fields.map((item) =>
                        item?.id === field
                          ? { ...item, value: e.target.value }
                          : item,
                      ),
                    }),
                  )
                }
              />
            </label>
          )}
          <details className="demo-admin-json">
            <summary>JSON · Fields, sources and assistant scenario</summary>
            <div className="set-actions">
              <button
                className="set-button"
                onClick={download}
                disabled={!!draftError}
              >
                <DownloadIcon /> Export JSON
              </button>
            </div>
            <label className="demo-admin-block">
              Demo JSON
              <textarea
                spellCheck={false}
                rows={14}
                value={document}
                onChange={(e) => setDocument(e.target.value)}
              />
            </label>
          </details>
          {draftError && (
            <p role="alert" className="demo-admin-error">
              {draftError}
            </p>
          )}
          {error && (
            <p role="alert" className="demo-admin-error">
              {error}
            </p>
          )}
          {message && <p role="status">{message}</p>}
          <div className="set-actions">
            <button
              className="set-button primary"
              disabled={busy || !!draftError || !dirty}
              onClick={() => void commit("save")}
            >
              Save draft
            </button>
            {!dirty && (
              <a
                className="set-button"
                href={"/admin/demos/preview?sample=" + selected.demo.id}
                target="_blank"
                rel="noreferrer"
              >
                Preview <ArrowTopRightIcon />
              </a>
            )}
            <button
              className="set-button"
              disabled={busy || dirty || selected.status === "Published"}
              onClick={() => void commit("publish")}
            >
              Publish to demo
            </button>
          </div>
          {!dirty && (
            <DemoSharing
              key={selected.demo.id + ":" + selected.revision}
              demo={selected.demo.id}
              revision={selected.revision}
            />
          )}
        </div>
      </div>
    </main>
  );
}
