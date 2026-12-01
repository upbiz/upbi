"use client";
import { useEffect, useRef, useState } from "react";
import type { Workspace } from "@/server/workspace";
export type EditorMode = "entry" | "card" | "sharing";
type Props = {
  mode: EditorMode;
  workspace: Workspace;
  ruleId: string;
  offeringId: string;
  locationId: string;
  entryId: string;
  title: string;
  collection: string;
  close: () => void;
  saved: (recordId: string) => Promise<void>;
};
export function OwnerEditor(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const entry = p.workspace.entryDetails.find((e) => e.id === p.entryId);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const grants = p.workspace.grants.filter(
    (g) =>
      g.active &&
      g.actions.includes("context:read") &&
      (entry?.about ?? []).every((id) => g.readRecordIds.includes(id)),
  );
  const locations = p.workspace.context.locations,
    offer = p.workspace.context.offerings.find((o) => o.id === p.offeringId);
  async function save(data: FormData) {
    setBusy(true);
    setError("");
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const url =
      p.mode === "entry"
        ? "/api/v1/owner/entries"
        : p.mode === "card"
          ? "/api/v1/owner/records/" + p.ruleId + "/presentation"
          : "/api/v1/owner/entries/" + p.entryId + "/sharing";
    const body =
      p.mode === "entry"
        ? {
            body: text("body"),
            source: { label: text("source"), excerpt: text("excerpt") },
            visibility: text("visibility"),
            reviewStatus: text("status"),
            about: [p.offeringId, p.locationId],
          }
        : p.mode === "card"
          ? { title: text("title"), collection: text("collection") }
          : { revision: entry?.revision, grantIds: data.getAll("grant") };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error?.message ?? "Save failed.");
      await p.saved(result.id ?? result.recordId);
      p.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="owner-editor"
      onCancel={p.close}
      aria-labelledby="editor-title"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <div className="editor-head">
          <h2 id="editor-title">
            {p.mode === "entry"
              ? "Add knowledge entry"
              : p.mode === "card"
                ? "Edit card"
                : "Share entry"}
          </h2>
          <button type="button" aria-label="Close dialog" onClick={p.close}>
            ×
          </button>
        </div>
        {p.mode === "entry" ? (
          <>
            <small>
              {offer?.name} ·{" "}
              {locations.find((l) => l.id === p.locationId)?.name}
            </small>
            <label>
              Fact or exception
              <textarea name="body" rows={2} required autoFocus />
            </label>
            <label>
              Source name
              <input name="source" required />
            </label>
            <label>
              Source excerpt
              <textarea name="excerpt" rows={2} required />
            </label>
            <div className="editor-pair">
              <label>
                Visibility
                <select name="visibility">
                  <option value="grantable">Grantable</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <label>
                Review status
                <select name="status">
                  <option value="approved">Approved</option>
                  <option value="pending">Pending</option>
                </select>
              </label>
            </div>
            <small>App audience · None</small>
          </>
        ) : p.mode === "card" ? (
          <>
            <label>
              Card label
              <input
                name="title"
                defaultValue={p.title}
                maxLength={70}
                required
                autoFocus
              />
            </label>
            <label>
              Collection
              <input
                name="collection"
                defaultValue={p.collection}
                maxLength={60}
                required
              />
            </label>
          </>
        ) : (
          <>
            <blockquote>{entry?.body}</blockquote>
            <fieldset>
              <legend>App audience</legend>
              {grants.map((g) => (
                <label className="editor-check" key={g.id}>
                  <input
                    type="checkbox"
                    name="grant"
                    value={g.id}
                    defaultChecked={g.readRecordIds.includes(p.entryId)}
                  />
                  {g.appName}
                </label>
              ))}
            </fieldset>
            <small>Source evidence · Reviewer only</small>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy
            ? "Saving…"
            : p.mode === "sharing"
              ? "Save audience"
              : p.mode === "entry"
                ? "Save entry"
                : "Save card"}
        </button>
      </form>
    </dialog>
  );
}
