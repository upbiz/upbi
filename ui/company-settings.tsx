"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArchiveIcon,
  CheckCircledIcon,
  ClipboardCopyIcon,
  CubeIcon,
  DashboardIcon,
  DoubleArrowLeftIcon,
  ExitIcon,
  GlobeIcon,
  Link2Icon,
  LockClosedIcon,
  ReaderIcon,
  ReloadIcon,
  Share1Icon,
} from "@radix-ui/react-icons";
import type { CatalogField } from "@/server/catalog";

export function SettingsHeader({
  location,
  email,
  admin = false,
}: {
  location: string;
  email: string;
  admin?: boolean;
}) {
  const [problem, setProblem] = useState("");
  async function signOut() {
    try {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error();
      window.location.assign("/");
    } catch {
      setProblem("Sign-out failed. Try again.");
    }
  }
  return (
    <header className="settings-header">
      <a className="settings-wordmark" href="/workspace">
        UPBI
      </a>
      <span className="settings-header-split" aria-hidden="true">
        /
      </span>
      <span className="settings-header-location">{location}</span>
      <nav aria-label="Account navigation">
        {admin && <a href="/admin">Site admin</a>}
        <a className="settings-header-docs" href="/docs/self-host">
          Docs
        </a>
        <span className="settings-account" title={email}>
          {email}
        </span>
        <button
          type="button"
          title="Sign out"
          aria-label="Sign out"
          className="set-icon-button"
          onClick={signOut}
        >
          <ExitIcon />
        </button>
      </nav>
      {problem && <span role="alert">{problem}</span>}
    </header>
  );
}

export type Action = (
  action: string,
  args?: Record<string, unknown>,
  message?: string,
) => Promise<unknown>;
export function useManagement<S>(endpoint: string) {
  const [state, setState] = useState<S | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const generation = useRef(0),
    lock = useRef(false);
  const request = useCallback(
    async (method: "POST" | "GET", body?: Record<string, unknown>) => {
      const response = await fetch(endpoint, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data === null) {
        if ([401, 403, 404].includes(response.status)) setState(null);
        const message =
          typeof data?.message === "string"
            ? data.message
            : typeof data?.error?.message === "string"
              ? data.error.message
              : response.status === 409
                ? "This record changed. Refresh and review its current revision."
                : [401, 403, 404].includes(response.status)
                  ? "This view is unavailable to your current account."
                  : "The request could not be completed. Try again.";
        throw new Error(message);
      }
      return data;
    },
    [endpoint],
  );
  const refresh = useCallback(async () => {
    if (lock.current) return;
    const id = ++generation.current;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const data = await request("GET");
      if (id === generation.current) setState(data.state ?? data);
    } catch (e) {
      if (id === generation.current)
        setError(
          e instanceof Error ? e.message : "Unable to load this workspace.",
        );
    } finally {
      if (id === generation.current) setLoading(false);
    }
  }, [request]);
  useEffect(() => {
    void refresh();
    return () => {
      generation.current++;
    };
  }, [refresh]);
  const run: Action = useCallback(
    async (action, args = {}, message = "Saved.") => {
      if (lock.current) throw new Error("A change is already being saved.");
      lock.current = true;
      const id = ++generation.current;
      setBusy(true);
      setLoading(false);
      setError("");
      setNotice("");
      try {
        const data = await request("POST", { action, ...args });
        if (id === generation.current) {
          setState(data.state ?? null);
          setNotice(message);
        }
        return data.result;
      } catch (e) {
        if (id === generation.current)
          setError(e instanceof Error ? e.message : "Unable to save.");
        throw e;
      } finally {
        lock.current = false;
        if (id === generation.current) setBusy(false);
      }
    },
    [request],
  );
  const dismissNotice = useCallback(() => setNotice(""), []);
  return { state, busy, loading, error, notice, refresh, run, dismissNotice };
}

export function runAction(action: Promise<unknown>) {
  void action.catch(() => {});
}
export function Notices({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && (
        <p className="set-message error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="set-message" role="status">
          <CheckCircledIcon />
          {notice}
        </p>
      )}
    </>
  );
}
export function printValue(value: unknown): string {
  if (value === undefined || value === null) return "—";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
export function showDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}
export type AuditRow = {
  id?: string;
  operation?: string;
  actor?: string;
  target?: string;
  occurred_at?: string;
  created_at?: string;
  at?: string;
};
export function Activity({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="set-list">
      {rows.length ? (
        rows.map((row, i) => (
          <div className="set-row audit-row" key={row.id ?? i}>
            <div>
              <strong>{row.operation || "Activity"}</strong>
              <small>
                {[row.actor, row.target].filter(Boolean).join(" · ")}
              </small>
            </div>
            <time>{showDate(row.occurred_at ?? row.created_at ?? row.at)}</time>
          </div>
        ))
      ) : (
        <p className="set-empty">No activity recorded.</p>
      )}
    </div>
  );
}

type Choice = {
  id: string;
  name?: string;
  label?: string;
  email?: string;
  title?: string;
};
const choiceName = (item: Choice) =>
  item.label || item.name || item.title || item.email || item.id;
type Kind = "field" | "memory" | "skill";
type Audience = "private" | "company" | "team";
type Item = {
  id: string;
  kind: Kind;
  title: string;
  value: unknown;
  revision: number;
  visibility: Audience;
  fieldId?: string;
  subjectId?: string;
  source?: string;
  audience?: string[];
  collectionId?: string;
  sourceRefs?: string[];
  recordRefs?: string[];
};
type Proposal = {
  id: string;
  item?: string;
  itemId?: string;
  entry?: Partial<Item>;
  base_revision?: number;
  baseRevision?: number;
  actor?: string;
  client_id?: string;
  clientId?: string;
  status?: string;
};
type SupportSession = {
  id: string;
  admin_id?: string;
  adminId?: string;
  reason?: string;
  expires_at?: string;
  expiresAt?: string;
  revoked_at?: string;
};
type TeamCollection = Choice & {
  title: string;
  writer: string;
  audience: string[];
};
type Conflict = {
  name: string;
  local?: unknown;
  remote?: unknown;
  localValue?: unknown;
  remoteValue?: unknown;
  local_value?: unknown;
  remote_value?: unknown;
  local_digest?: string;
  remote_digest?: string;
};
type SyncState = {
  linked: boolean;
  role?: string;
  peer?: string;
  lastSynced?: string;
  lastError?: string;
  conflicts: (Conflict | string)[];
  selectedSources: string[];
  selectedMemories: string[];
  incomingMemories?: {
    id?: string;
    name?: string;
    title?: string;
    value?: unknown;
    revision?: number;
  }[];
};
function syncValue(value: unknown, digest?: string): string {
  if (value && typeof value === "object" && "value" in value)
    return printValue(value.value);
  if (value === null || digest === "-") return "Removed";
  if (value === undefined && digest) return "Revision " + digest.slice(0, 12);
  return printValue(value);
}
type ManagerState = {
  brain: {
    id: string;
    name: string;
    scanMode: string;
    runId?: string;
    run_id?: string;
  };
  hosts: { host: string; approved: boolean }[];
  records?: Choice[];
  items: Item[];
  proposals: Proposal[];
  sources: Choice[];
  admins: Choice[];
  support: SupportSession[];
  collections: TeamCollection[];
  clients: Choice[];
  sync: SyncState;
  audit: AuditRow[];
};
type Catalog = { fields: CatalogField[]; valueTypes: Record<string, string> };
const tabs = [
  ["knowledge", "Knowledge", CubeIcon],
  ["memories", "Memories", ArchiveIcon],
  ["skills", "Skills", ReaderIcon],
  ["review", "Review", CheckCircledIcon],
  ["scan", "Crawl & extraction", GlobeIcon],
  ["sync", "Workspace sync", Link2Icon],
  ["support", "Support access", LockClosedIcon],
  ["activity", "Activity", DashboardIcon],
] as const;
type Tab = (typeof tabs)[number][0];
function linkFor(id: string) {
  return "/?company=" + encodeURIComponent(id);
}
function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="set-section">
      <div className="set-section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function MultiChoice({
  options,
  selected,
  setSelected,
  empty,
}: {
  options: Choice[];
  selected: string[];
  setSelected: (ids: string[]) => void;
  empty: string;
}) {
  return (
    <div className="set-checks">
      {options.length ? (
        options.map((option) => (
          <label key={option.id}>
            <input
              type="checkbox"
              checked={selected.includes(option.id)}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...selected, option.id]
                    : selected.filter((id) => id !== option.id),
                )
              }
            />
            {choiceName(option)}
          </label>
        ))
      ) : (
        <small>{empty}</small>
      )}
    </div>
  );
}

const valueExamples: Record<CatalogField["valueType"], unknown> = {
  text: "",
  identifier: "",
  url: "https://example.org",
  hostname: "example.org",
  currencyCode: "USD",
  money: { amount: "12.50", currency: "USD" },
  quantity: { amount: "3", unit: "units" },
  duration: { amount: "2", unit: "hours" },
  localSchedule: {
    description: "Weekday opening hours",
    timeZone: "America/Chicago",
  },
  timeRule: { rule: "First business day of each month" },
  recordRef: { recordId: "record-id" },
  sourceRef: { sourceId: "source-id" },
  fieldRef: { fieldId: "fld_0001" },
  component: { itemId: "record-id", quantity: { amount: "2", unit: "units" } },
  sizeRanges: { employeeCount: { min: 1, max: 10 } },
};
const textTypes = new Set([
  "text",
  "identifier",
  "currencyCode",
  "hostname",
  "url",
]);
function fieldInput(field: CatalogField, raw: string) {
  if (textTypes.has(field.valueType))
    return field.cardinality === "one"
      ? raw.trim()
      : raw
          .split(/\r?\n/)
          .map((v) => v.trim())
          .filter(Boolean);
  return JSON.parse(raw);
}
function editValue(field: CatalogField | undefined, value: unknown) {
  if (field && textTypes.has(field.valueType) && Array.isArray(value))
    return value.join("\n");
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
const starterSkill =
  "---\nname: company-skill\ndescription: Describe when to use this company Skill.\n---\n\n";

function EntryEditor({
  kind,
  state,
  catalog,
  edit,
  done,
  run,
  busy,
}: {
  kind: Kind;
  state: ManagerState;
  catalog: Catalog | null;
  edit?: Item;
  done: () => void;
  run: Action;
  busy: boolean;
}) {
  const [query, setQuery] = useState(""),
    [fieldId, setField] = useState(edit?.fieldId ?? ""),
    [subject, setSubject] = useState(edit?.subjectId ?? state.brain.id);
  const selected = catalog?.fields.find((f) => f.id === fieldId);
  const [title, setTitle] = useState(edit?.title ?? ""),
    [source, setSource] = useState(edit?.source ?? "Owner entry");
  const [raw, setRaw] = useState(
    edit
      ? editValue(selected, edit.value)
      : kind === "skill"
        ? starterSkill
        : "",
  );
  const [audience, setAudience] = useState<Audience>(
    edit?.visibility ?? (kind === "memory" ? "private" : "company"),
  );
  const [collection, setCollection] = useState(edit?.collectionId ?? ""),
    [problem, setProblem] = useState("");
  const [recordRefs, setRecordRefs] = useState(edit?.recordRefs ?? []);
  const [sourceRefs, setSourceRefs] = useState(edit?.sourceRefs ?? []);
  const subjects = [
    { id: state.brain.id, label: state.brain.name },
    ...(state.records ?? []).filter((item) => item.id !== state.brain.id),
  ];
  const options = (catalog?.fields ?? []).filter(
    (f) =>
      f.id === fieldId ||
      !query ||
      [...f.path, f.termId, f.id]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const isText = selected && textTypes.has(selected.valueType);
  const characterExample = selected ? valueExamples[selected.valueType] : null;
  const placeholder = selected
    ? isText
      ? selected.cardinality === "one"
        ? String(characterExample)
        : "One value per line"
      : JSON.stringify(
          selected.cardinality === "one"
            ? characterExample
            : [characterExample],
          null,
          2,
        )
    : "";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem("");
    let value: unknown = raw;
    if (kind === "field") {
      if (!selected) {
        setProblem("Choose a catalog field.");
        return;
      }
      try {
        value = fieldInput(selected, raw);
      } catch {
        setProblem("The value needs valid JSON in the published format.");
        return;
      }
    }
    try {
      await run(
        "save",
        {
          reviewFirst: kind === "memory" && audience === "company",
          entry: {
            kind,
            title: title.trim() || (selected?.label ?? ""),
            value,
            source,
            recordRefs,
            sourceRefs,
            visibility: audience,
            ...(kind === "field" ? { fieldId, subjectId: subject } : {}),
            ...(audience === "team" ? { collectionId: collection } : {}),
            ...(edit
              ? {
                  itemId: edit.id,
                  baseRevision: edit.revision,
                  audience: edit.audience ?? [],
                }
              : {}),
          },
        },
        kind === "memory" && audience === "company"
          ? "Memory submitted for company review."
          : "Saved.",
      );
      done();
    } catch {
      /* The request status is announced above the form. */
    }
  }
  async function importSkill(file: File | undefined) {
    if (!file) return;
    if (file.size > 100000) {
      setProblem("The Skill must be 100 KB or smaller.");
      return;
    }
    try {
      setRaw(await file.text());
      setProblem("");
    } catch {
      setProblem("This file could not be read.");
    }
  }
  return (
    <form className="set-form" onSubmit={submit}>
      <div className="set-form-head">
        <h3>
          {edit ? "Edit" : kind === "field" ? "Populate" : "New"}{" "}
          {kind === "skill" ? "Skill" : kind === "memory" ? "memory" : "field"}
        </h3>
        {edit && <small>Revision {edit.revision}</small>}
      </div>
      {kind === "field" && (
        <>
          <label>
            Find a field
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by field, card or published ID"
            />
          </label>
          <label>
            Catalog field
            <select
              required
              value={fieldId}
              disabled={Boolean(edit) || !catalog}
              onChange={(e) => {
                setField(e.target.value);
                setRaw("");
              }}
            >
              <option value="">Select a field</option>
              {options.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} · {f.path[2]} · {f.path[0]}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <div className="set-definition">
              <strong>{selected.path.slice(0, 3).join(" / ")}</strong>
              <p>{selected.meaning}</p>
              <code>{selected.termId}</code> <code>{selected.id}</code>
            </div>
          )}
          <label>
            Applies to
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            >
              {subjects.map((item) => (
                <option key={item.id} value={item.id}>
                  {choiceName(item)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {kind !== "field" && (
        <label>
          Title
          <input
            required
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              kind === "skill"
                ? "Customer handoff"
                : "What should the assistant remember?"
            }
          />
        </label>
      )}
      {kind === "skill" && (
        <label className="set-file">
          Import SKILL.md
          <input
            type="file"
            accept=".md,text/markdown,text/plain"
            onChange={(e) => void importSkill(e.currentTarget.files?.[0])}
          />
        </label>
      )}
      <label>
        {kind === "skill" ? "SKILL.md" : kind === "field" ? "Value" : "Memory"}
        <textarea
          required
          rows={kind === "skill" ? 9 : 4}
          className={
            kind === "skill" || (selected && !isText) ? "set-code-input" : ""
          }
          value={raw}
          placeholder={placeholder}
          onChange={(e) => setRaw(e.target.value)}
        />
      </label>
      {selected && (
        <details className="set-help">
          <summary>Value format &amp; source</summary>
          <p>
            {selected.cardinality === "one"
              ? "One value"
              : selected.cardinality === "ordered"
                ? "Ordered list"
                : "Distinct values"}{" "}
            · {selected.valueType}
          </p>
          <p>{catalog?.valueTypes[selected.valueType]}</p>
          <p>{selected.sourceHint}</p>
        </details>
      )}
      {kind === "skill" && (
        <details className="set-help">
          <summary>Skill format</summary>
          <p>
            Use a lowercase, hyphenated name and a description in YAML
            frontmatter, followed by Markdown instructions. Link a company
            record with <code>upbi:record/record-id</code>.
          </p>
        </details>
      )}
      <label>
        Source
        <input
          required
          maxLength={300}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <details className="set-help">
        <summary>Supporting records and evidence</summary>
        <fieldset>
          <legend>Required records</legend>
          <MultiChoice
            options={subjects}
            selected={recordRefs}
            setSelected={setRecordRefs}
            empty="No company records available."
          />
        </fieldset>
        <fieldset>
          <legend>Required evidence</legend>
          <MultiChoice
            options={state.sources}
            selected={sourceRefs}
            setSelected={setSourceRefs}
            empty="No sources available."
          />
        </fieldset>
      </details>
      {kind === "memory" && (
        <>
          <label>
            Audience
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as Audience)}
            >
              <option value="private">Private</option>
              <option value="company">Company review</option>
              <option value="team">Delegated team collection</option>
            </select>
          </label>
          <small>
            {audience === "private"
              ? "Saved to your private workspace. You choose which connected assistants may recall it."
              : audience === "company"
                ? "Sent for owner review. Approved memories can be granted to named apps."
                : "Available immediately to the audience named in the collection."}
          </small>
          {audience === "team" && (
            <label>
              Team collection
              <select
                required
                value={collection}
                onChange={(e) => setCollection(e.target.value)}
              >
                <option value="">Choose a collection</option>
                {state.collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {problem && (
        <p className="set-message error" role="alert">
          {problem}
        </p>
      )}
      <div className="set-actions">
        <button
          className="set-button primary"
          disabled={busy || (kind === "field" && !selected)}
        >
          {kind === "memory" && audience === "company"
            ? "Submit for review"
            : kind === "field"
              ? "Save field"
              : kind === "skill"
                ? "Save Skill"
                : "Save memory"}
        </button>
        <button type="button" className="set-button" onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function exportSkill(value: unknown) {
  if (typeof value !== "string") return;
  const href = URL.createObjectURL(
    new Blob([value], { type: "text/markdown;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = "SKILL.md";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}
function MemorySharing({
  item,
  state,
  run,
  busy,
}: {
  item: Item;
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const [audience, setAudience] = useState(item.audience ?? []);
  return (
    <form
      className="set-inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        runAction(
          run(
            "share-memory",
            { itemId: item.id, clientIds: audience },
            "Memory audience saved.",
          ),
        );
      }}
    >
      <fieldset>
        <legend>Assistants that may recall this private memory</legend>
        <MultiChoice
          options={state.clients}
          selected={audience}
          setSelected={setAudience}
          empty="No connected clients."
        />
      </fieldset>
      <button className="set-button compact" disabled={busy}>
        Save audience
      </button>
    </form>
  );
}
function TeamCollections({
  state,
  run,
  busy,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const [title, setTitle] = useState(""),
    [writer, setWriter] = useState(""),
    [audience, setAudience] = useState<string[]>([]);
  const clientName = (id: string) =>
    state.clients.find((c) => c.id === id)?.name ?? id;
  return (
    <Section title="Team collections">
      {state.collections.length > 0 && (
        <div className="set-list">
          {state.collections.map((c) => (
            <div key={c.id} className="set-row">
              <div>
                <strong>{c.title}</strong>
                <small>Writes · {clientName(c.writer)}</small>
                <small>Reads · {c.audience.map(clientName).join(", ")}</small>
              </div>
            </div>
          ))}
        </div>
      )}
      <details className="set-disclosure">
        <summary>Create a delegated collection</summary>
        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            runAction(
              run(
                "collection",
                { title, writer, audience },
                "Collection created.",
              ).then(() => {
                setTitle("");
                setWriter("");
                setAudience([]);
              }),
            );
          }}
        >
          <label>
            Collection name
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Assistant allowed to write
            <select
              required
              value={writer}
              onChange={(e) => setWriter(e.target.value)}
            >
              <option value="">Choose an assistant</option>
              {state.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {choiceName(c)}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Apps allowed to read</legend>
            <MultiChoice
              options={state.clients}
              selected={audience}
              setSelected={setAudience}
              empty="Connect an app first."
            />
          </fieldset>
          <button
            className="set-button"
            disabled={busy || !writer || !audience.length}
          >
            Create collection
          </button>
        </form>
      </details>
    </Section>
  );
}
function Library({
  kind,
  state,
  catalog,
  run,
  busy,
}: {
  kind: Kind;
  state: ManagerState;
  catalog: Catalog | null;
  run: Action;
  busy: boolean;
}) {
  const [editor, setEditor] = useState<Item | "new" | null>(null);
  const items = state.items.filter((item) => item.kind === kind);
  const title =
    kind === "field"
      ? "Company fields"
      : kind === "skill"
        ? "Skills"
        : "Memories";
  return (
    <>
      <Section
        title={title}
        action={
          !editor && (
            <button
              className="set-button compact primary"
              onClick={() => setEditor("new")}
            >
              {kind === "field"
                ? "Populate a field"
                : kind === "skill"
                  ? "Add Skill"
                  : "Add memory"}
            </button>
          )
        }
      >
        {editor && (
          <EntryEditor
            key={typeof editor === "string" ? "new" : editor.id}
            kind={kind}
            state={state}
            catalog={catalog}
            edit={typeof editor === "string" ? undefined : editor}
            run={run}
            busy={busy}
            done={() => setEditor(null)}
          />
        )}
        {kind === "field" && (
          <p className="set-inline-note">
            {catalog
              ? catalog.fields.length + " published field placements"
              : "Loading the field catalog…"}{" "}
            <span aria-hidden="true">·</span>{" "}
            <a href="/api/v1/catalog">View contract</a>
          </p>
        )}
        {kind === "skill" && (
          <p className="set-inline-note">
            Versioned company instructions in <code>SKILL.md</code> format.
          </p>
        )}
        <div className="set-list">
          {items.length ? (
            items.map((item) => (
              <details className="set-item" key={item.id}>
                <summary>
                  <span>
                    <strong>{item.title}</strong>
                    <small>
                      {item.visibility === "private"
                        ? "Private"
                        : item.visibility === "team"
                          ? "Named team audience"
                          : "Company"}{" "}
                      · Revision {item.revision}
                    </small>
                  </span>
                </summary>
                <div className="set-item-body">
                  <pre className="set-value">{printValue(item.value)}</pre>
                  {item.source && (
                    <p className="set-inline-note">Source · {item.source}</p>
                  )}
                  <div className="set-actions">
                    <button
                      className="set-button compact"
                      onClick={() => setEditor(item)}
                    >
                      Edit
                    </button>
                    {kind === "skill" && (
                      <button
                        className="set-button compact"
                        onClick={() => exportSkill(item.value)}
                      >
                        Export SKILL.md
                      </button>
                    )}
                  </div>
                  {kind === "memory" && item.visibility === "private" && (
                    <MemorySharing
                      key={JSON.stringify(item.audience)}
                      item={item}
                      state={state}
                      run={run}
                      busy={busy}
                    />
                  )}
                  {kind === "memory" && (
                    <details className="set-help">
                      <summary>Forget memory</summary>
                      <p>Remove this revision from recall by its audience.</p>
                      <button
                        className="set-button compact destructive"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            run(
                              "forget",
                              { itemId: item.id, revision: item.revision },
                              "Memory forgotten.",
                            ),
                          )
                        }
                      >
                        Confirm forget
                      </button>
                    </details>
                  )}
                </div>
              </details>
            ))
          ) : (
            <p className="set-empty">
              {kind === "field"
                ? "No catalog fields populated."
                : kind === "skill"
                  ? "No Skills saved."
                  : "No memories saved."}
            </p>
          )}
        </div>
      </Section>
      {kind === "memory" && (
        <TeamCollections state={state} run={run} busy={busy} />
      )}
    </>
  );
}
function Reviews({
  state,
  run,
  busy,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const proposals = state.proposals.filter(
    (p) => !p.status || p.status === "pending",
  );
  return (
    <Section title="Pending review">
      {proposals.length ? (
        proposals.map((p) => {
          const old = state.items.find(
            (item) => item.id === (p.item ?? p.itemId),
          );
          const entry = p.entry ?? {};
          const client = p.client_id ?? p.clientId;
          return (
            <article className="set-review" key={p.id}>
              <h3>{entry.title ?? old?.title ?? "Proposed change"}</h3>
              <div className="set-compare">
                <div>
                  <small>Current · revision {old?.revision ?? 0}</small>
                  <pre>{old ? printValue(old.value) : "New record"}</pre>
                </div>
                <div>
                  <small>Proposed</small>
                  <pre>{printValue(entry.value)}</pre>
                </div>
              </div>
              <dl className="set-meta">
                <dt>Source</dt>
                <dd>{entry.source ?? "—"}</dd>
                <dt>Submitted by</dt>
                <dd>
                  {state.clients.find((c) => c.id === client)?.name ??
                    client ??
                    p.actor ??
                    "—"}
                </dd>
                <dt>Visibility</dt>
                <dd>{entry.visibility ?? "Company"}</dd>
              </dl>
              <div className="set-actions">
                <button
                  className="set-button primary"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      run(
                        "review",
                        { proposalId: p.id, accept: true },
                        "Proposal approved.",
                      ),
                    )
                  }
                >
                  Approve
                </button>
                <button
                  className="set-button"
                  disabled={busy}
                  onClick={() =>
                    runAction(
                      run(
                        "review",
                        { proposalId: p.id, accept: false },
                        "Proposal declined.",
                      ),
                    )
                  }
                >
                  Decline
                </button>
              </div>
            </article>
          );
        })
      ) : (
        <p className="set-empty">No changes awaiting review.</p>
      )}
    </Section>
  );
}
const modes = [
  {
    id: "assistant",
    name: "Assistant",
    detail:
      "A connected assistant browses public pages and submits sourced findings.",
  },
  {
    id: "shared",
    name: "Shared",
    detail:
      "UPBI discovers and reads pages. A connected assistant interprets the saved evidence.",
  },
  {
    id: "upbi",
    name: "UPBI",
    detail:
      "UPBI reads and extracts in the background using this installation’s configuration.",
  },
];
function CopyText({ value, label }: { value: string; label: string }) {
  const [outcome, setOutcome] = useState("");
  return (
    <>
      <button
        type="button"
        className="set-button compact"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setOutcome("Copied.");
          } catch {
            setOutcome("Select the text and copy it manually.");
          }
        }}
      >
        <ClipboardCopyIcon />
        {label}
      </button>
      {outcome && <small role="status">{outcome}</small>}
    </>
  );
}
function Scan({
  state,
  run,
  busy,
  origin,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
  origin: string;
}) {
  const [host, setHost] = useState("");
  const [pendingMode, setPendingMode] = useState<string | null>(null);
  const active = pendingMode ?? state.brain.scanMode.toLowerCase();
  const handoff =
    "Connect to " +
    origin +
    "/mcp and request access to UPBI brain " +
    state.brain.id +
    ". Continue its existing site scan. Use the next unread approved page and submit sourced findings for owner review." +
    (state.brain.runId || state.brain.run_id
      ? " Scan ID: " + (state.brain.runId ?? state.brain.run_id) + "."
      : "");
  return (
    <>
      <Section title="Crawl & extraction">
        <div className="set-mode-list">
          {modes.map((mode) => (
            <label key={mode.id} className="set-mode">
              <input
                type="radio"
                name="scan-mode"
                value={mode.id}
                checked={active === mode.id}
                disabled={busy}
                onChange={() => {
                  setPendingMode(mode.id);
                  runAction(
                    run(
                      "mode",
                      { mode: mode.id },
                      "Scan mode updated.",
                    ).finally(() => setPendingMode(null)),
                  );
                }}
              />
              <span>
                <strong>{mode.name}</strong>
                <small>{mode.detail}</small>
              </span>
            </label>
          ))}
        </div>
      </Section>
      <Section title="Assistant handoff">
        <p className="set-inline-note">
          Open a connected assistant and send this handoff. It will use its own
          workspace grant.
        </p>
        <textarea
          className="set-code-input"
          aria-label="Assistant handoff"
          readOnly
          rows={4}
          value={handoff}
        />
        <div className="set-actions">
          <CopyText value={handoff} label="Copy handoff" />
          <a
            className="set-button compact"
            href="https://chatgpt.com/"
            target="_blank"
            rel="noreferrer"
          >
            ChatGPT
          </a>
          <a
            className="set-button compact"
            href="https://claude.ai/new"
            target="_blank"
            rel="noreferrer"
          >
            Claude
          </a>
        </div>
      </Section>
      <Section title="Scan domains">
        <div className="set-list">
          {state.hosts.length ? (
            state.hosts.map((host) => (
              <div className="set-row" key={host.host}>
                <div>
                  <strong>{host.host}</strong>
                  <small>
                    {host.approved
                      ? "In scan scope"
                      : "Awaiting owner approval"}
                  </small>
                </div>
                {!host.approved && (
                  <button
                    disabled={busy}
                    className="set-button compact"
                    onClick={() =>
                      runAction(
                        run("domain", { host: host.host }, "Domain approved."),
                      )
                    }
                  >
                    Include domain
                  </button>
                )}
              </div>
            ))
          ) : (
            <p className="set-empty">No website domains recorded.</p>
          )}
        </div>
        <details className="set-disclosure">
          <summary>Approve another domain</summary>
          <form
            className="set-form"
            onSubmit={(e) => {
              e.preventDefault();
              runAction(
                run("domain", { host: host.trim() }, "Domain approved.").then(
                  () => setHost(""),
                ),
              );
            }}
          >
            <label>
              Domain
              <input
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="help.example.org"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <button className="set-button" disabled={busy}>
              Include domain
            </button>
          </form>
        </details>
      </Section>
    </>
  );
}

function SyncChoices({
  state,
  run,
  busy,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const [sources, setSources] = useState(state.sync.selectedSources ?? []),
    [memories, setMemories] = useState(state.sync.selectedMemories ?? []);
  return (
    <form
      className="set-form"
      onSubmit={(e) => {
        e.preventDefault();
        runAction(
          run("sync-choices", { sources, memories }, "Sync choices saved."),
        );
      }}
    >
      <fieldset>
        <legend>Additional sources</legend>
        <MultiChoice
          options={state.sources}
          selected={sources}
          setSelected={setSources}
          empty="No sources available to select."
        />
      </fieldset>
      <fieldset>
        <legend>Team memories</legend>
        <MultiChoice
          options={state.items.filter(
            (i) => i.kind === "memory" && i.visibility === "team",
          )}
          selected={memories}
          setSelected={setMemories}
          empty="No team memories available."
        />
      </fieldset>
      <button className="set-button" disabled={busy}>
        Save sync choices
      </button>
    </form>
  );
}
function Sync({
  state,
  run,
  busy,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const sync = state.sync;
  const [code, setCode] = useState(""),
    [issued, setIssued] = useState(""),
    [expires, setExpires] = useState("");
  useEffect(() => {
    if (!expires) return;
    const timeout = window.setTimeout(
      () => {
        setIssued("");
        setExpires("");
      },
      Math.max(0, new Date(expires).valueOf() - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [expires]);
  const issue = async () => {
    const result = await run("pair-code", {}, "Pairing code created.");
    if (typeof result === "string") setIssued(result);
    else if (result && typeof result === "object") {
      const data = result as {
        code?: string;
        expiresAt?: string;
        expires_at?: string;
        expiresInMinutes?: number;
      };
      setIssued(data.code ?? "");
      setExpires(
        data.expiresAt ??
          data.expires_at ??
          (data.expiresInMinutes
            ? new Date(
                Date.now() + data.expiresInMinutes * 60_000,
              ).toISOString()
            : ""),
      );
    }
  };
  return (
    <>
      <Section title="Workspace sync">
        {sync.linked ? (
          <>
            <dl className="set-meta">
              <dt>Paired workspace</dt>
              <dd>{sync.peer || "Linked"}</dd>
              <dt>Installation</dt>
              <dd>{sync.role || "Paired installation"}</dd>
              <dt>Last sync</dt>
              <dd>{showDate(sync.lastSynced)}</dd>
            </dl>
            {sync.lastError && (
              <p className="set-message error" role="status">
                {sync.lastError}
              </p>
            )}
            {sync.role === "cloud" ? (
              <p className="set-inline-note">
                The paired self-hosted installation initiates each exchange.
              </p>
            ) : (
              <div className="set-actions">
                <button
                  className="set-button primary"
                  disabled={busy}
                  onClick={() => runAction(run("sync", {}, "Sync finished."))}
                >
                  <ReloadIcon />
                  Sync now
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="set-inline-note">
              Link the matching Cloud and self-hosted workspace from an owner
              account on each installation.
            </p>
            <div className="set-pair-grid">
              <div>
                <h3>On UPBI Cloud</h3>
                <p>Generate a short-lived code for the self-hosted owner.</p>
                <button
                  className="set-button compact"
                  disabled={busy}
                  onClick={() => runAction(issue())}
                >
                  Create pairing code
                </button>
                {issued && (
                  <div className="set-pair-result">
                    <label>
                      Pairing code
                      <textarea
                        readOnly
                        value={issued}
                        rows={3}
                        aria-label="Generated pairing code"
                      />
                    </label>
                    {expires && <small>Expires {showDate(expires)}</small>}
                    <CopyText value={issued} label="Copy code" />
                  </div>
                )}
                {sync.role === "cloud" && (
                  <button
                    className="set-button compact"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        run("unlink", {}, "Pairing code cancelled.").then(
                          () => {
                            setIssued("");
                            setExpires("");
                          },
                        ),
                      )
                    }
                  >
                    Cancel pairing code
                  </button>
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runAction(
                    run(
                      "pair",
                      { code: code.trim() },
                      "Workspaces linked.",
                    ).then(() => {
                      setCode("");
                      setIssued("");
                    }),
                  );
                }}
              >
                <h3>On your self-hosted installation</h3>
                <label>
                  Cloud pairing code
                  <textarea
                    required
                    rows={2}
                    autoComplete="off"
                    spellCheck={false}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <button
                  className="set-button compact"
                  disabled={busy || !code.trim()}
                >
                  Link workspaces
                </button>
              </form>
            </div>
          </>
        )}
      </Section>
      {sync.linked && (
        <>
          <Section title="Shared with the paired workspace">
            <p className="set-inline-note">
              Approved company knowledge can sync. Select any additional
              evidence and team memories you want to send.
            </p>
            <SyncChoices
              key={JSON.stringify([
                sync.selectedSources,
                sync.selectedMemories,
              ])}
              state={state}
              run={run}
              busy={busy}
            />
          </Section>
          {Boolean(sync.incomingMemories?.length) && (
            <Section title="Received team memories">
              <p className="set-inline-note">
                Shared by the owner of the paired workspace. App access is
                granted on this installation.
              </p>
              <div className="set-list">
                {sync.incomingMemories!.map((memory, i) => (
                  <details key={memory.id ?? i} className="set-item">
                    <summary>
                      <strong>
                        {memory.title ?? memory.name ?? "Team memory"}
                      </strong>
                    </summary>
                    <div className="set-item-body">
                      <pre className="set-value">{syncValue(memory.value)}</pre>
                    </div>
                  </details>
                ))}
              </div>
            </Section>
          )}
          <Section title="Conflicting changes">
            {sync.conflicts?.length ? (
              sync.conflicts.map((c) => {
                const conflict = typeof c === "string" ? { name: c } : c;
                return (
                  <article className="set-review" key={conflict.name}>
                    <h3>{conflict.name}</h3>
                    <div className="set-compare">
                      <div>
                        <small>This workspace</small>
                        <pre>
                          {syncValue(
                            conflict.local_value ??
                              conflict.local ??
                              conflict.localValue,
                            conflict.local_digest,
                          )}
                        </pre>
                      </div>
                      <div>
                        <small>Paired workspace</small>
                        <pre>
                          {syncValue(
                            conflict.remote_value ??
                              conflict.remote ??
                              conflict.remoteValue,
                            conflict.remote_digest,
                          )}
                        </pre>
                      </div>
                    </div>
                    <div className="set-actions">
                      {(["local", "remote"] as const).map((choice) => (
                        <button
                          key={choice}
                          className="set-button compact"
                          disabled={
                            busy ||
                            (sync.role === "cloud" && choice === "local")
                          }
                          title={
                            sync.role === "cloud" && choice === "local"
                              ? "Choose the Cloud version on the paired self-hosted installation."
                              : undefined
                          }
                          onClick={() =>
                            runAction(
                              run(
                                "resolve-sync",
                                { name: conflict.name, choice },
                                "Conflict resolved.",
                              ),
                            )
                          }
                        >
                          {choice === "local"
                            ? "Use this version"
                            : "Use paired version"}
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })
            ) : (
              <p className="set-empty">No sync conflicts.</p>
            )}
          </Section>
          <details className="set-disclosure">
            <summary>Unlink workspaces</summary>
            <p>Stop future transfers between these installations.</p>
            <button
              className="set-button compact destructive"
              disabled={busy}
              onClick={() =>
                runAction(run("unlink", {}, "Workspaces unlinked."))
              }
            >
              Confirm unlink
            </button>
          </details>
        </>
      )}
    </>
  );
}
function Support({
  state,
  run,
  busy,
}: {
  state: ManagerState;
  run: Action;
  busy: boolean;
}) {
  const [admin, setAdmin] = useState(""),
    [minutes, setMinutes] = useState(30),
    [reason, setReason] = useState("");
  return (
    <>
      <Section title="Temporary support access">
        <p className="set-inline-note">
          Choose a site administrator and an expiry for access to this
          workspace’s approved support view.
        </p>
        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            runAction(
              run(
                "support",
                { adminId: admin, minutes, reason },
                "Temporary access granted.",
              ).then(() => setReason("")),
            );
          }}
        >
          <div className="set-form-pair">
            <label>
              Administrator
              <select
                required
                value={admin}
                onChange={(e) => setAdmin(e.target.value)}
              >
                <option value="">Select administrator</option>
                {state.admins.map((a) => (
                  <option key={a.id} value={a.id}>
                    {choiceName(a)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Duration in minutes
              <input
                type="number"
                min="1"
                max="120"
                required
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
              />
            </label>
          </div>
          <label>
            Reason
            <input
              required
              maxLength={500}
              placeholder="What should support investigate?"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button
            className="set-button primary"
            disabled={busy || !admin || !reason.trim()}
          >
            Grant temporary access
          </button>
        </form>
      </Section>
      <Section title="Current support sessions">
        <div className="set-list">
          {state.support.length ? (
            state.support.map((s) => {
              const until = s.expires_at ?? s.expiresAt;
              const active =
                !s.revoked_at &&
                Boolean(until && new Date(until).valueOf() > Date.now());
              const principal = s.admin_id ?? s.adminId;
              return (
                <article className="set-row" key={s.id}>
                  <div>
                    <strong>
                      {state.admins.find((a) => a.id === principal)?.email ??
                        principal}
                    </strong>
                    <small>{s.reason}</small>
                    <small>
                      {s.revoked_at ? "Ended" : active ? "Expires" : "Expired"}{" "}
                      · {showDate(until)}
                    </small>
                  </div>
                  {active && (
                    <button
                      className="set-button compact"
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          run(
                            "end-support",
                            { id: s.id },
                            "Support access ended.",
                          ),
                        )
                      }
                    >
                      End access
                    </button>
                  )}
                </article>
              );
            })
          ) : (
            <p className="set-empty">No support access recorded.</p>
          )}
        </div>
      </Section>
    </>
  );
}
export function CompanySettings({
  brain,
  name,
}: {
  brain: string;
  name: string;
}) {
  const { state, busy, error, notice, loading, refresh, run, dismissNotice } =
    useManagement<ManagerState>("/manage/" + encodeURIComponent(brain));
  const [tab, setTab] = useState<Tab>("knowledge"),
    [origin, setOrigin] = useState(""),
    [catalog, setCatalog] = useState<Catalog | null>(null),
    [catalogError, setCatalogError] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
    const update = () => {
      dismissNotice();
      const hash = window.location.hash.slice(1);
      setTab(tabs.find(([id]) => id === hash)?.[0] ?? "knowledge");
    };
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [dismissNotice]);
  useEffect(() => {
    if (tab !== "knowledge" || catalog) return;
    const controller = new AbortController();
    fetch("/api/v1/catalog", {
      signal: controller.signal,
      credentials: "same-origin",
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        const catalog = data.catalog ?? data;
        if (!Array.isArray(catalog.fields) || !catalog.valueTypes)
          throw new Error();
        setCatalog(catalog);
        setCatalogError("");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCatalogError(
            "The catalog could not be loaded. Reopen Knowledge to retry.",
          );
      });
    return () => controller.abort();
  }, [tab, catalog]);
  const pending =
    state?.proposals.filter((p) => !p.status || p.status === "pending")
      .length ?? 0;
  return (
    <main className="settings-layout">
      <aside className="settings-nav">
        <a className="settings-back" href="/workspace">
          <DoubleArrowLeftIcon />
          Workspaces
        </a>
        <div className="settings-company">
          <span className="set-row-icon">
            <CubeIcon />
          </span>
          <div>
            <strong>{name}</strong>
            <small>Workspace settings</small>
          </div>
        </div>
        <nav aria-label="Workspace settings">
          {tabs.map(([id, title, Icon]) => (
            <a
              key={id}
              href={"#" + id}
              aria-current={tab === id ? "page" : undefined}
            >
              <Icon />
              {title}
              {id === "review" && pending > 0 && (
                <span className="set-count">{pending}</span>
              )}
            </a>
          ))}
          <a href={"/workspace/" + encodeURIComponent(brain) + "/billing"}>
            <ReaderIcon /> Billing and usage
          </a>
          <a
            href={
              "/workspace/" +
              encodeURIComponent(brain) +
              "/sources?tab=connections"
            }
          >
            <Link2Icon /> Connections
          </a>
        </nav>
        <a className="set-grants-link" href="/consent/grants">
          <Share1Icon />
          App grants
        </a>
      </aside>
      <div className="settings-content">
        <div className="settings-titlebar">
          <div>
            <p className="settings-kicker">Workspace settings</p>
            <h1>{tabs.find(([id]) => id === tab)?.[1]}</h1>
          </div>
          <div className="set-actions">
            <a className="set-button compact" href={linkFor(brain)}>
              <CubeIcon />
              Open graph
            </a>
            <button
              className="set-icon-button"
              title="Refresh"
              aria-label="Refresh settings"
              disabled={busy || loading}
              onClick={() => void refresh()}
            >
              <ReloadIcon />
            </button>
          </div>
        </div>
        <Notices
          error={error || (tab === "knowledge" ? catalogError : "")}
          notice={notice}
        />
        {loading && !state && (
          <p className="set-empty" role="status">
            Loading workspace…
          </p>
        )}
        {state && (
          <>
            {tab === "knowledge" && (
              <Library
                key="fields"
                kind="field"
                state={state}
                catalog={catalog}
                run={run}
                busy={busy}
              />
            )}
            {tab === "memories" && (
              <Library
                key="memories"
                kind="memory"
                state={state}
                catalog={catalog}
                run={run}
                busy={busy}
              />
            )}
            {tab === "skills" && (
              <Library
                key="skills"
                kind="skill"
                state={state}
                catalog={catalog}
                run={run}
                busy={busy}
              />
            )}
            {tab === "review" && (
              <Reviews state={state} run={run} busy={busy} />
            )}
            {tab === "scan" && (
              <Scan state={state} run={run} busy={busy} origin={origin} />
            )}
            {tab === "sync" && <Sync state={state} run={run} busy={busy} />}
            {tab === "support" && (
              <Support state={state} run={run} busy={busy} />
            )}
            {tab === "activity" && (
              <Section title="Workspace activity">
                <Activity rows={state.audit} />
              </Section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
