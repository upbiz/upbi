"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Cross2Icon,
  DotsHorizontalIcon,
  FileTextIcon,
  Link2Icon,
  PlusIcon,
} from "@radix-ui/react-icons";
import {
  assistantProviders,
  connectorCatalog,
  resourceImports,
  type AssistantProvider,
  type ResourceChoice,
  type ResourceImport,
} from "@/server/connections/catalog";
import type { Provider } from "@/server/connections/providers";
import {
  scheduleLabels,
  type Cadence,
  type ImportSchedule,
  type ScheduleSelection,
} from "@/server/connections/schedule-config";
import "./source-connections.css";

type Row = {
  provider: Provider;
  ready: boolean;
  linked: boolean;
  importedAt: string | null;
};

type Selection = { action: string; docs?: { id: string }[] };
type PickerView = {
  setMimeTypes(value: string): PickerView;
  setMode(value: string): PickerView;
};
type PickerBuilder = {
  addView(view: PickerView): PickerBuilder;
  setOAuthToken(value: string): PickerBuilder;
  setDeveloperKey(value: string): PickerBuilder;
  setAppId(value: string): PickerBuilder;
  setOrigin(value: string): PickerBuilder;
  enableFeature(value: string): PickerBuilder;
  setMaxItems(value: number): PickerBuilder;
  setCallback(callback: (selection: Selection) => void): PickerBuilder;
  build(): { setVisible(value: boolean): void };
};
type Picker = {
  DocsView: new () => PickerView;
  PickerBuilder: new () => PickerBuilder;
  Action: { PICKED: string; CANCEL: string };
  Feature: { MULTISELECT_ENABLED: string };
  DocsViewMode: { LIST: string };
};
type PickerWindow = Window & {
  gapi?: {
    load: (
      module: string,
      options: {
        callback: () => void;
        onerror: () => void;
        timeout: number;
        ontimeout: () => void;
      },
    ) => void;
  };
  google?: { picker?: Picker };
};
let pickerLoad: Promise<Picker> | undefined;
function loadPicker() {
  return (pickerLoad ??= new Promise<Picker>((resolve, reject) => {
    const win = window as PickerWindow;
    const failed = () =>
      reject(new Error("Google Picker could not load. Try again."));
    const load = () =>
      win.gapi?.load("picker", {
        callback: () => {
          const picker = win.google?.picker;
          if (picker) resolve(picker);
          else failed();
        },
        onerror: failed,
        timeout: 10000,
        ontimeout: failed,
      });
    if (win.gapi) load();
    else {
      const script = document.createElement("script");
      script.src = "https://apis.google.com/js/api.js";
      script.async = true;
      const timeout = setTimeout(() => {
        script.remove();
        failed();
      }, 10000);
      script.onload = () => {
        clearTimeout(timeout);
        if (win.gapi) load();
        else failed();
      };
      script.onerror = () => {
        clearTimeout(timeout);
        script.remove();
        failed();
      };
      document.head.append(script);
    }
  }).catch((error: unknown) => {
    pickerLoad = undefined;
    throw error;
  }));
}

const definitions = {
  drive: ["drive-files", "drive-policies"],
  hubspot: ["hubspot-records", "hubspot-segment", "hubspot-outcomes"],
  stripe: ["stripe-outcomes"],
  quickbooks: ["quickbooks-profit-loss"],
  notion: ["notion-pages"],
  gmail: ["gmail-label"],
  outlook: ["outlook-folder"],
  salesforce: ["salesforce-outcomes"],
  slack: ["slack-channel"],
  teams: ["teams-channel"],
} as const satisfies Record<Provider, readonly ScheduleSelection["kind"][]>;

type ImportKind = ScheduleSelection["kind"];
type Choice = { provider: Provider; kind: ImportKind };
type Target = { id: string; label: string; kind: "Offering" | "Location" };
type Change = "pause" | "resume" | "remove";
type ImportResult = { pending: number; checked: number; segment?: string };
type Notice = { text: string; error?: boolean };
const setupSections: Partial<Record<Provider, string>> = {
  drive: "google-drive",
  quickbooks: "quickbooks-online",
  stripe: "stripe-subscription-outcomes",
};

const actionByImport = {
  "drive-files": "import",
  "drive-policies": "import-policies",
  "hubspot-records": "import",
  "hubspot-segment": "import-segment",
  "hubspot-outcomes": "import-deal-outcomes",
  "stripe-outcomes": "import-subscription-outcomes",
  "quickbooks-profit-loss": "import-profit-loss",
  "notion-pages": "import-resource",
  "gmail-label": "import-resource",
  "outlook-folder": "import-resource",
  "slack-channel": "import-resource",
  "teams-channel": "import-resource",
  "salesforce-outcomes": "import-opportunity-outcomes",
} as const satisfies Record<ImportKind, string>;

class SourceError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

async function post<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new SourceError(
      data.error?.message ?? "The request could not be completed.",
      data.error?.code,
    );
  return data as T;
}

function call<T>(
  brain: string,
  provider: Provider,
  action: string,
  values: Record<string, unknown> = {},
) {
  return post<T>("/api/source-connections/" + provider, {
    brain,
    action,
    ...values,
  });
}

function errorNotice(error: unknown): Notice {
  return {
    text:
      error instanceof Error
        ? error.message
        : "The request could not be completed.",
    error: true,
  };
}

function Feedback({ notice }: { notice?: Notice }) {
  return notice ? (
    <p
      className={"set-message" + (notice.error ? " error" : "")}
      role={notice.error ? "alert" : "status"}
    >
      {notice.text}
    </p>
  ) : null;
}

function Dialog({
  title,
  subtitle,
  close,
  children,
  handle,
}: {
  title: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
  handle?: RefObject<HTMLDialogElement | null>;
}) {
  const root = useRef<HTMLDialogElement>(null);
  const dialog = handle ?? root;
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, [dialog]);
  return (
    <dialog
      ref={dialog}
      className="source-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="source-dialog-header">
        <div>
          {subtitle && <small>{subtitle}</small>}
          <h2 id={heading}>{title}</h2>
        </div>
        <button
          type="button"
          className="set-button source-close"
          aria-label="Close dialog"
          onClick={close}
        >
          <Cross2Icon />
        </button>
      </div>
      {children}
    </dialog>
  );
}

type ConnectionChoice = {
  id: Provider | AssistantProvider;
  name: string;
  description: string;
  category: string;
  available: boolean;
};

function AddConnection({
  brain,
  rows,
  assistants,
  initialRequest,
  initialStripe,
  close,
  updated,
}: {
  brain: string;
  rows: Row[];
  assistants: { name: AssistantProvider; grants: number }[];
  initialRequest: boolean;
  initialStripe: boolean;
  close: () => void;
  updated: (notice: Notice) => void;
}) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"catalog" | "request" | "stripe">(
    initialStripe ? "stripe" : initialRequest ? "request" : "catalog",
  );
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const options: ConnectionChoice[] = [
    ...rows
      .filter((row) => !row.linked)
      .map(({ provider, ready }) => ({
        id: provider,
        ...connectorCatalog[provider],
        available: ready,
      })),
    ...assistantProviders
      .filter(
        (name) => !assistants.some((assistant) => assistant.name === name),
      )
      .map((name) => ({
        id: name,
        name,
        description: "Connect with MCP and grant selected company context",
        category: "MCP assistants",
        available: true,
      })),
  ];
  const term = query.trim().toLowerCase();
  const matching = options.filter((option) =>
    [option.name, option.description, option.category].some((value) =>
      value.toLowerCase().includes(term),
    ),
  );
  function switchMode(value: typeof mode) {
    setNotice(undefined);
    setMode(value);
  }
  async function connect(provider: Provider) {
    if (provider === "stripe") {
      switchMode("stripe");
      return;
    }
    setBusy(true);
    setNotice(undefined);
    try {
      const { url } = await call<{ url: string }>(brain, provider, "connect");
      window.location.assign(url);
    } catch (error) {
      setNotice(errorNotice(error));
      setBusy(false);
    }
  }
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    setNotice(undefined);
    try {
      if (mode === "stripe") {
        const key = String(data.get("key") ?? "").trim();
        form.reset();
        await call(brain, "stripe", "connect-stripe", { key });
        updated({ text: "Stripe connected." });
      } else {
        await post("/api/connector-requests", {
          brain,
          name: data.get("name"),
          useCase: data.get("useCase"),
        });
        updated({ text: "Connector request sent to site administration." });
      }
    } catch (error) {
      setNotice(errorNotice(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        mode === "request"
          ? "Request a connector"
          : mode === "stripe"
            ? "Connect Stripe"
            : "Add a connection"
      }
      close={close}
    >
      <Feedback notice={notice} />
      {mode === "catalog" ? (
        <>
          <label className="source-field">
            <span>Search connections</span>
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="App or category"
            />
          </label>
          <div className="source-catalog">
            {matching.map((option) => (
              <div className="source-catalog-row" key={option.id}>
                <div>
                  <strong>{option.name}</strong>
                  <small>{option.description}</small>
                </div>
                {option.id === "ChatGPT" || option.id === "Claude" ? (
                  <Link
                    className="set-button"
                    href={
                      "/consent/grants?assistant=" +
                      option.id +
                      "#register-assistant"
                    }
                  >
                    Set up MCP
                  </Link>
                ) : option.available ? (
                  <button
                    className="set-button"
                    disabled={busy}
                    onClick={() => void connect(option.id as Provider)}
                  >
                    Connect
                  </button>
                ) : (
                  <a
                    className="source-setup-link"
                    href={
                      "https://github.com/upbiz/upbi/blob/main/docs/source-connections.md#" +
                      (setupSections[option.id as Provider] ?? option.id)
                    }
                  >
                    Needs setup
                  </a>
                )}
              </div>
            ))}
            {!matching.length && (
              <p className="source-muted">No matching connections.</p>
            )}
          </div>
          <div className="source-dialog-actions">
            <button
              className="set-button"
              disabled={busy}
              onClick={() => switchMode("request")}
            >
              Request a connector
            </button>
          </div>
        </>
      ) : (
        <form
          className="source-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(event.currentTarget);
          }}
        >
          {mode === "request" ? (
            <>
              <label className="source-field">
                App name
                <input
                  autoFocus
                  name="name"
                  defaultValue={query}
                  required
                  minLength={2}
                  maxLength={100}
                />
              </label>
              <label className="source-field">
                What should it import?
                <textarea
                  name="useCase"
                  required
                  minLength={4}
                  maxLength={800}
                  rows={4}
                />
              </label>
            </>
          ) : (
            <>
              <label className="source-field">
                Stripe restricted key
                <input
                  autoFocus
                  type="password"
                  name="key"
                  autoComplete="off"
                  maxLength={210}
                  required
                />
              </label>
              <a
                href="https://dashboard.stripe.com/apikeys"
                target="_blank"
                rel="noreferrer"
              >
                Stripe Dashboard · Subscriptions Read
              </a>
            </>
          )}
          <div className="source-dialog-actions">
            <button
              type="button"
              className="set-button"
              onClick={() => switchMode("catalog")}
            >
              Back
            </button>
            <button className="set-button" disabled={busy}>
              {mode === "request" ? "Send request" : "Save connection"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function ResourceSelector({
  brain,
  choice,
  selected,
  onSelect,
}: {
  brain: string;
  choice: Choice;
  selected?: ResourceChoice;
  onSelect: (choice?: ResourceChoice) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{
    resources: ResourceChoice[];
    more: boolean;
  }>();
  const [notice, setNotice] = useState<Notice>();
  const [needsScope, setNeedsScope] = useState(false);
  const [working, setWorking] = useState(false);
  const segment = choice.kind === "hubspot-segment";
  const label = segment
    ? "Company segment"
    : resourceImports[choice.kind as ResourceImport].selection;
  const { provider } = choice;
  async function find(search: string) {
    setWorking(true);
    setNeedsScope(false);
    setNotice(undefined);
    try {
      if (segment) {
        const data = await call<{ segments: ResourceChoice[]; more: boolean }>(
          brain,
          provider,
          "segments",
          { query: search },
        );
        setResults({ resources: data.segments, more: data.more });
      } else
        setResults(await call(brain, provider, "resources", { query: search }));
    } catch (error) {
      if (
        error instanceof SourceError &&
        error.code === "hubspot_segment_scope"
      )
        setNeedsScope(true);
      else setNotice(errorNotice(error));
    } finally {
      setWorking(false);
    }
  }
  useEffect(() => {
    void find("");
  }, [brain, provider, segment]);
  async function authorizeSegments() {
    setWorking(true);
    try {
      const { url } = await call<{ url: string }>(
        brain,
        provider,
        "connect-segments",
      );
      window.location.assign(url);
    } catch (error) {
      setNotice(errorNotice(error));
      setWorking(false);
    }
  }
  return (
    <div className="source-form">
      <Feedback notice={notice} />
      {needsScope ? (
        <button
          type="button"
          disabled={working}
          className="set-button source-align-start"
          onClick={() => void authorizeSegments()}
        >
          Authorize segment access
        </button>
      ) : (
        <>
          <form
            className="source-segment-controls"
            onSubmit={(event) => {
              event.preventDefault();
              onSelect(undefined);
              void find(query);
            }}
          >
            <input
              aria-label={"Find " + label.toLowerCase()}
              type="search"
              maxLength={120}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button className="set-button" disabled={working}>
              Find
            </button>
          </form>
          {results?.resources.length || selected ? (
            <label className="source-field">
              {label}
              <select
                value={selected?.id ?? ""}
                disabled={working}
                onChange={(event) => {
                  const id = event.target.value;
                  onSelect(
                    results?.resources.find((choice) => choice.id === id) ??
                      (selected?.id === id ? selected : undefined),
                  );
                }}
              >
                <option value="">Select {label.toLowerCase()}</option>
                {selected &&
                  !results?.resources.some(({ id }) => id === selected.id) && (
                    <option value={selected.id}>{selected.name}</option>
                  )}
                {results?.resources.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <small className="source-muted">
              {working ? "Loading…" : results ? "No matching selections." : ""}
            </small>
          )}
          {results?.more && (
            <small className="source-muted">
              More results are available from the provider. Try a narrower
              search.
            </small>
          )}
        </>
      )}
    </div>
  );
}

async function chooseDriveFiles(
  brain: string,
  dialog: HTMLDialogElement | null,
) {
  const [picker, config] = await Promise.all([
    loadPicker(),
    call<{ access: string; key: string; appId: string; mimeTypes: string }>(
      brain,
      "drive",
      "picker",
    ),
  ]);
  dialog?.close();
  try {
    return await new Promise<string[]>((resolve) => {
      new picker.PickerBuilder()
        .addView(
          new picker.DocsView()
            .setMimeTypes(config.mimeTypes)
            .setMode(picker.DocsViewMode.LIST),
        )
        .setOAuthToken(config.access)
        .setDeveloperKey(config.key)
        .setAppId(config.appId)
        .setOrigin(window.location.origin)
        .enableFeature(picker.Feature.MULTISELECT_ENABLED)
        .setMaxItems(10)
        .setCallback((result) => {
          if (result.action === picker.Action.PICKED)
            resolve(result.docs?.map((doc) => doc.id) ?? []);
          if (result.action === picker.Action.CANCEL) resolve([]);
        })
        .build()
        .setVisible(true);
    });
  } finally {
    if (dialog?.isConnected && !dialog.open) dialog.showModal();
  }
}

function reportMonthDefault() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
}

function isResourceImport(kind: ImportKind): kind is ResourceImport {
  return Object.hasOwn(resourceImports, kind);
}

function ImportDetails({
  brain,
  choice,
  schedules,
  targets,
  importedAt,
  close,
  changed,
}: {
  brain: string;
  choice: Choice;
  schedules: ImportSchedule[];
  targets: Target[];
  importedAt?: string | null;
  close: () => void;
  changed: () => void;
}) {
  const { provider, kind } = choice;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<ResourceChoice>();
  const [files, setFiles] = useState<string[]>([]);
  const [targetIds, setTargetIds] = useState<{
    Offering?: string;
    Location?: string;
  }>({});
  const [month, setMonth] = useState(reportMonthDefault);
  const [cadence, setCadence] = useState<Cadence>(
    kind === "quickbooks-profit-loss" ? "monthly" : "weekly",
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const needsSelection = kind === "hubspot-segment" || isResourceImport(kind);
  function selection(): ScheduleSelection {
    switch (kind) {
      case "drive-files":
        return { kind, files };
      case "drive-policies":
        return {
          kind,
          files,
          targets: Object.values(targetIds).filter(Boolean),
        };
      case "hubspot-segment":
        return { kind, segmentId: selected!.id, label: selected!.name };
      case "notion-pages":
      case "gmail-label":
      case "outlook-folder":
      case "slack-channel":
      case "teams-channel":
        return { kind, resourceId: selected!.id, label: selected!.name };
      default:
        return { kind };
    }
  }
  async function pickFiles() {
    setBusy(true);
    setNotice(undefined);
    try {
      const picked = await chooseDriveFiles(brain, dialog.current);
      if (picked.length) setFiles(picked);
    } catch (error) {
      setNotice(errorNotice(error));
    } finally {
      setBusy(false);
    }
  }
  async function execute(schedule: boolean) {
    setBusy(true);
    setNotice(undefined);
    try {
      const importSelection = selection();
      if (schedule) {
        await call(brain, provider, "save-schedule", {
          selection: importSelection,
          cadence,
        });
        setNotice({ text: "Schedule saved." });
      } else {
        let values: Record<string, unknown> = {};
        switch (importSelection.kind) {
          case "drive-files":
            values = { files };
            break;
          case "drive-policies":
            values = { files, targets: importSelection.targets };
            break;
          case "hubspot-segment":
            values = { segmentId: importSelection.segmentId };
            break;
          case "quickbooks-profit-loss":
            values = { month };
            break;
          case "notion-pages":
          case "gmail-label":
          case "outlook-folder":
          case "slack-channel":
          case "teams-channel":
            values = {
              kind: importSelection.kind,
              resourceId: importSelection.resourceId,
            };
            break;
        }
        const result = await call<ImportResult>(
          brain,
          provider,
          actionByImport[kind],
          values,
        );
        setNotice({
          text: result.pending
            ? result.pending +
              (result.pending === 1
                ? " finding ready for owner review."
                : " findings ready for owner review.")
            : result.checked
              ? "The imported records are up to date."
              : "The provider returned no records for this selection.",
        });
      }
      changed();
    } catch (error) {
      setNotice(errorNotice(error));
    } finally {
      setBusy(false);
    }
  }
  async function change(schedule: ImportSchedule, change: Change) {
    setBusy(true);
    setNotice(undefined);
    try {
      await call(brain, provider, "change-schedule", {
        schedule: schedule.id,
        change,
      });
      setNotice({
        text:
          change === "pause"
            ? "Schedule paused."
            : change === "resume"
              ? "Schedule resumed."
              : "Schedule removed.",
      });
      changed();
    } catch (error) {
      setNotice(errorNotice(error));
    } finally {
      setBusy(false);
    }
  }
  function useSchedule(schedule: ImportSchedule) {
    const value = schedule.selection;
    setCadence(schedule.cadence);
    if ("files" in value) setFiles(value.files);
    if ("targets" in value)
      setTargetIds(
        Object.fromEntries(
          targets
            .filter((target) => value.targets.includes(target.id))
            .map((target) => [target.kind, target.id]),
        ),
      );
    if ("resourceId" in value)
      setSelected({
        id: value.resourceId,
        name: value.label ?? value.resourceId,
      });
    if (value.kind === "hubspot-segment")
      setSelected({
        id: value.segmentId,
        name: value.label ?? value.segmentId,
      });
  }

  const ready =
    !busy &&
    (!needsSelection || !!selected) &&
    (provider !== "drive" || files.length > 0);
  return (
    <Dialog
      title={scheduleLabels[kind]}
      subtitle={connectorCatalog[provider].name}
      close={close}
      handle={dialog}
    >
      <Feedback notice={notice} />
      <div className="source-form">
        {needsSelection && (
          <ResourceSelector
            brain={brain}
            choice={choice}
            selected={selected}
            onSelect={setSelected}
          />
        )}
        {kind === "drive-policies" &&
          (["Offering", "Location"] as const).map((type) => {
            const options = targets.filter((target) => target.kind === type);
            return (
              options.length > 0 && (
                <label key={type} className="source-field">
                  {type}
                  <select
                    value={targetIds[type] ?? ""}
                    onChange={(event) =>
                      setTargetIds((value) => ({
                        ...value,
                        [type]: event.target.value,
                      }))
                    }
                  >
                    <option value="">None selected</option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )
            );
          })}
        {provider === "drive" && (
          <button
            className="set-button source-align-start"
            disabled={busy}
            onClick={() => void pickFiles()}
          >
            {files.length
              ? files.length + " files selected · Change"
              : "Choose files"}
          </button>
        )}
        {kind === "quickbooks-profit-loss" && (
          <label className="source-field">
            Report month
            <input
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
              max={reportMonthDefault()}
            />
          </label>
        )}
        <div className="source-inline">
          <button
            className="set-button"
            disabled={!ready || (kind === "quickbooks-profit-loss" && !month)}
            onClick={() => void execute(false)}
          >
            Run now
          </button>
          {importedAt && (
            <small className="source-muted">
              Connection last imported {importedAt.slice(0, 10)}
            </small>
          )}
        </div>
        <section
          className="source-import-schedule"
          aria-label="Import schedule"
        >
          <h3>Schedule</h3>
          <div className="source-inline">
            <label className="source-field">
              Frequency
              <select
                value={cadence}
                onChange={(event) => setCadence(event.target.value as Cadence)}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly on Mondays</option>
                <option value="monthly">Monthly on the 1st</option>
              </select>
            </label>
            <button
              className="set-button"
              disabled={!ready}
              onClick={() => void execute(true)}
            >
              Save schedule
            </button>
          </div>
          <small className="source-muted">
            06:00 UTC
            {kind === "quickbooks-profit-loss" && " · Previous completed month"}
          </small>
          {schedules.length > 0 && (
            <ul className="source-schedules">
              {schedules.map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>
                      {("label" in row.selection && row.selection.label) ||
                        ("files" in row.selection
                          ? row.selection.files.length + " selected files"
                          : scheduleLabels[kind])}
                    </strong>
                    <small>
                      {row.cadence} ·{" "}
                      {row.nextRunAt
                        ? "Next " + row.nextRunAt.slice(0, 10)
                        : "Paused"}
                    </small>
                    {row.lastRunAt && (
                      <small>
                        Last run {row.lastRunAt.slice(0, 10)} ·{" "}
                        {row.lastStatus === "completed"
                          ? row.checked +
                            " checked, " +
                            row.pending +
                            " findings"
                          : "Failed · check connection"}
                      </small>
                    )}
                  </div>
                  <div className="source-inline">
                    <button
                      className="set-button"
                      disabled={busy}
                      onClick={() => useSchedule(row)}
                    >
                      Edit
                    </button>
                    <button
                      className="set-button"
                      disabled={busy}
                      onClick={() =>
                        void change(row, row.nextRunAt ? "pause" : "resume")
                      }
                    >
                      {row.nextRunAt ? "Pause" : "Resume"}
                    </button>
                    <button
                      className="set-button"
                      disabled={busy}
                      onClick={() => void change(row, "remove")}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        {busy && <small role="status">Working…</small>}
      </div>
    </Dialog>
  );
}

export function SourceConnections({
  brain,
  initial,
  pending,
  targets,
  schedules,
  assistants,
  returned,
}: {
  brain: string;
  initial: Row[];
  pending: { id: string; label: string }[];
  targets: Target[];
  schedules: (ImportSchedule & { provider: Provider })[];
  assistants: { name: AssistantProvider; grants: number }[];
  returned?: string;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<"add" | "request" | Choice | null>(null);
  const [expanded, setExpanded] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | undefined>(
    returned === "success"
      ? { text: "Source connected." }
      : returned === "error"
        ? {
            text: "Authorization did not complete. You can try again.",
            error: true,
          }
        : undefined,
  );
  const [stripeReconnect, setStripeReconnect] = useState(false);
  async function connectionAction(
    provider: Provider,
    action: "connect" | "disconnect",
  ) {
    if (provider === "stripe" && action === "connect") {
      setStripeReconnect(true);
      return;
    }
    setBusy(true);
    setNotice(undefined);
    try {
      if (action === "connect") {
        const { url } = await call<{ url: string }>(brain, provider, action);
        window.location.assign(url);
      } else {
        await call(brain, provider, action);
        setNotice({ text: connectorCatalog[provider].name + " disconnected." });
        router.refresh();
      }
    } catch (error) {
      setNotice(errorNotice(error));
    } finally {
      setBusy(false);
    }
  }

  const connected = initial.filter((row) => row.linked);
  return (
    <main className="settings-index source-settings">
      <Link className="settings-back source-back" href={"/workspace/" + brain}>
        <ArrowLeftIcon /> Settings
      </Link>
      <div className="settings-titlebar">
        <h1>Connections</h1>
        <button className="set-button" onClick={() => setModal("add")}>
          <PlusIcon /> Add connection
        </button>
      </div>
      <Feedback notice={notice} />
      <div className="source-list">
        {!connected.length && !assistants.length && (
          <div className="source-row">
            <p className="source-muted">
              Your connected apps and assistants will appear here.
            </p>
          </div>
        )}
        {connected.map((row) => {
          const isOpen = expanded === row.provider;
          const details = connectorCatalog[row.provider];
          return (
            <section
              key={row.provider}
              className="source-row"
              aria-label={details.name}
            >
              <div className="source-info">
                <span className="source-icon" aria-hidden>
                  <Link2Icon />
                </span>
                <div>
                  <h2>{details.name}</h2>
                  <small>
                    {row.importedAt
                      ? "Last import " + row.importedAt.slice(0, 10)
                      : "Connected"}
                  </small>
                </div>
              </div>
              <div className="source-actions">
                <button
                  className="set-button"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : row.provider)}
                >
                  Imports <ChevronDownIcon />
                </button>
                <details className="source-management">
                  <summary aria-label={"Manage " + details.name}>
                    <DotsHorizontalIcon />
                  </summary>
                  <div>
                    <button
                      className="set-button"
                      disabled={busy || !row.ready}
                      onClick={() =>
                        void connectionAction(row.provider, "connect")
                      }
                    >
                      Reconnect
                    </button>
                    <button
                      className="set-button"
                      disabled={busy}
                      onClick={() =>
                        void connectionAction(row.provider, "disconnect")
                      }
                    >
                      Disconnect
                    </button>
                  </div>
                </details>
              </div>
              {isOpen && (
                <div className="source-import-list">
                  {definitions[row.provider].map((kind) => {
                    const count = schedules.filter(
                      (schedule) =>
                        schedule.provider === row.provider &&
                        schedule.selection.kind === kind &&
                        schedule.nextRunAt,
                    ).length;
                    return (
                      <button
                        key={kind}
                        className="source-import-row"
                        disabled={!row.ready}
                        onClick={() =>
                          setModal({ provider: row.provider, kind })
                        }
                      >
                        <span>{scheduleLabels[kind]}</span>
                        {count > 0 && <small>{count} scheduled</small>}
                        <ChevronRightIcon />
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
        {assistants.map(({ name, grants }) => (
          <section className="source-row" key={name} aria-label={name}>
            <div className="source-info">
              <span className="source-icon" aria-hidden>
                <Link2Icon />
              </span>
              <div>
                <h2>{name}</h2>
                <small>
                  MCP · {grants} active {grants === 1 ? "grant" : "grants"}
                </small>
              </div>
            </div>
            <Link
              className="set-button"
              href={"/consent/grants?assistant=" + name}
            >
              Manage access
            </Link>
          </section>
        ))}
      </div>
      {!!pending.length && (
        <details className="source-review">
          <summary>
            Awaiting review <small>{pending.length}</small>
          </summary>
          {pending.map((item) => (
            <Link
              key={item.id}
              href={
                "/?" + new URLSearchParams({ company: brain, record: item.id })
              }
            >
              <FileTextIcon /> {item.label} <ChevronRightIcon />
            </Link>
          ))}
        </details>
      )}
      <div className="source-footer">
        <a href="https://github.com/upbiz/upbi/blob/main/docs/source-connections.md">
          Provider setup
        </a>
        <button
          className="source-text-button"
          onClick={() => setModal("request")}
        >
          Request a connector
        </button>
      </div>
      {(modal === "add" || modal === "request" || stripeReconnect) && (
        <AddConnection
          brain={brain}
          rows={initial}
          assistants={assistants}
          initialRequest={modal === "request"}
          initialStripe={stripeReconnect}
          close={() => {
            setModal(null);
            setStripeReconnect(false);
          }}
          updated={(message) => {
            setModal(null);
            setStripeReconnect(false);
            setNotice(message);
            router.refresh();
          }}
        />
      )}
      {modal && typeof modal === "object" && (
        <ImportDetails
          brain={brain}
          choice={modal}
          schedules={schedules.filter(
            (item) =>
              item.provider === modal.provider &&
              item.selection.kind === modal.kind,
          )}
          targets={targets}
          importedAt={
            initial.find((item) => item.provider === modal.provider)?.importedAt
          }
          close={() => setModal(null)}
          changed={() => router.refresh()}
        />
      )}
    </main>
  );
}
