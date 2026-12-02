"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  BarChartIcon,
  ChevronRightIcon,
  FileTextIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import "./source-connections.css";

import type { Provider } from "@/server/connections/providers";
import {
  scheduleLabels,
  type Cadence,
  type ImportSchedule,
  type ScheduleSelection,
} from "@/server/connections/schedule-config";

type ImportAction =
  | "import"
  | "import-segment"
  | "import-deal-outcomes"
  | "import-policies"
  | "import-subscription-outcomes"
  | "import-profit-loss";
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

type HubSpotSegments = {
  segments: { id: string; name: string }[];
  more: boolean;
};
class SourceError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
async function call<T>(
  brain: string,
  provider: Provider,
  action: string,
  options?: {
    files?: string[];
    query?: string;
    segmentId?: string;
    key?: string;
    targets?: string[];
    month?: string;
    selection?: ScheduleSelection;
    cadence?: Cadence;
    schedule?: string;
    change?: "pause" | "resume" | "remove";
  },
): Promise<T> {
  const response = await fetch("/api/source-connections/" + provider, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brain, action, ...options }),
  });
  const body = await response.json();
  if (!response.ok)
    throw new SourceError(
      body.error?.message ?? "Could not update the source connection.",
      body.error?.code,
    );
  return body as T;
}

const cards = {
  drive: {
    title: "Google Drive",
    detail: "Choose Google Docs, Sheets, text, Markdown, or CSV files.",
    icon: FileTextIcon,
  },
  hubspot: {
    title: "HubSpot",
    detail: "Bring in companies, deals, and their associations.",
    icon: StackIcon,
  },
  stripe: {
    title: "Stripe",
    detail: "Subscription statuses grouped by recurring price.",
    icon: BarChartIcon,
  },
  quickbooks: {
    title: "QuickBooks Online",
    detail: "Monthly profit and loss totals from an authorized company.",
    icon: BarChartIcon,
  },
};
const emptyImports: Partial<Record<ImportAction, string>> = {
  "import-deal-outcomes": "No recently closed deals were found.",
  "import-subscription-outcomes": "No recurring subscriptions were found.",
  "import-profit-loss": "QuickBooks reported no data for this month.",
};
export function SourceConnections({
  brain,
  initial,
  pending,
  targets,
  schedules,
  returned,
}: {
  brain: string;
  initial: Row[];
  pending: { id: string; label: string }[];
  targets: { id: string; label: string; kind: "Offering" | "Location" }[];
  schedules: (ImportSchedule & { provider: Provider })[];
  returned?: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initial),
    [busy, setBusy] = useState<Provider | null>(null);
  const [status, setStatus] = useState(
    returned === "success" ? "Source connected." : "",
  );
  const [error, setError] = useState(
    returned === "error"
      ? "Authorization did not complete. You can try again."
      : "",
  );
  const [segmentsOpen, setSegmentsOpen] = useState(false);
  const [segmentQuery, setSegmentQuery] = useState("");
  const [segmentOptions, setSegmentOptions] = useState<HubSpotSegments>();
  const [segmentId, setSegmentId] = useState("");
  const [segmentPermission, setSegmentPermission] = useState(false);
  const [stripeForm, setStripeForm] = useState(false);
  const [policiesOpen, setPoliciesOpen] = useState(false);
  const [offering, setOffering] = useState("");
  const [location, setLocation] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [month, setMonth] = useState("");
  const [scheduleFor, setScheduleFor] = useState<Provider | null>(null);
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const workspace = "/workspace/" + encodeURIComponent(brain);

  async function searchSegments(query: string) {
    setSegmentsOpen(true);
    setBusy("hubspot");
    setStatus("");
    setError("");
    setSegmentOptions(undefined);
    setSegmentId("");
    setSegmentPermission(false);
    try {
      setSegmentOptions(
        await call<HubSpotSegments>(brain, "hubspot", "segments", { query }),
      );
    } catch (error) {
      if (
        error instanceof SourceError &&
        error.code === "hubspot_segment_scope"
      )
        setSegmentPermission(true);
      else
        setError(
          error instanceof Error
            ? error.message
            : "Could not load HubSpot segments.",
        );
    } finally {
      setBusy(null);
    }
  }

  async function take(
    provider: Provider,
    action: "connect" | "connect-segments" | ImportAction | "disconnect",
  ) {
    setBusy(provider);
    setStatus("");
    setError("");
    try {
      if (action === "connect" || action === "connect-segments") {
        if (provider === "stripe") {
          setStripeForm((previous) => !previous);
          return;
        }
        const { url } = await call<{ url: string }>(brain, provider, action);
        window.location.assign(url);
        return;
      }
      if (action === "disconnect") {
        await call(brain, provider, "disconnect");
        setRows((old) =>
          old.map((row) =>
            row.provider === provider
              ? { ...row, linked: false, importedAt: null }
              : row,
          ),
        );
        setStatus(cards[provider].title + " disconnected.");
        if (provider === "hubspot") setSegmentsOpen(false);
        if (scheduleFor === provider) setScheduleFor(null);
        router.refresh();
        return;
      }
      let files: string[] | undefined;
      if (provider === "drive") {
        const [picker, config] = await Promise.all([
          loadPicker(),
          call<{
            access: string;
            key: string;
            appId: string;
            mimeTypes: string;
          }>(brain, provider, "picker"),
        ]);
        files = await new Promise<string[]>((resolve) => {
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
              else if (result.action === picker.Action.CANCEL) resolve([]);
            })
            .build()
            .setVisible(true);
        });
        if (!files.length) return;
      }
      if (scheduleFor === provider) {
        const selection: ScheduleSelection =
          action === "import-policies"
            ? {
                kind: "drive-policies",
                files: files ?? [],
                targets: [offering, location].filter(Boolean),
              }
            : action === "import-segment"
              ? {
                  kind: "hubspot-segment",
                  segmentId,
                  label: segmentOptions?.segments.find(
                    (segment) => segment.id === segmentId,
                  )?.name,
                }
              : action === "import-deal-outcomes"
                ? { kind: "hubspot-outcomes" }
                : action === "import-subscription-outcomes"
                  ? { kind: "stripe-outcomes" }
                  : action === "import-profit-loss"
                    ? { kind: "quickbooks-profit-loss" }
                    : provider === "drive"
                      ? { kind: "drive-files", files: files ?? [] }
                      : { kind: "hubspot-records" };
        await call(brain, provider, "save-schedule", { selection, cadence });
        setScheduleFor(null);
        setStatus(`${scheduleLabels[selection.kind]} schedule saved.`);
        router.refresh();
        return;
      }
      const result = await call<{
        pending: number;
        checked: number;
        segment?: string;
      }>(
        brain,
        provider,
        action,
        action === "import-segment"
          ? { segmentId }
          : action === "import-policies"
            ? { files, targets: [offering, location].filter(Boolean) }
            : action === "import-profit-loss"
              ? { month }
              : { files },
      );
      router.refresh();
      setRows((old) =>
        old.map((row) =>
          row.provider === provider
            ? { ...row, importedAt: new Date().toISOString() }
            : row,
        ),
      );
      setStatus(
        result.segment
          ? `Checked ${result.checked} ${result.checked === 1 ? "company" : "companies"} in ${result.segment}. ${result.pending ? `${result.pending} ${result.pending === 1 ? "finding" : "findings"} ready for owner review.` : "The companies and ICP are up to date."}`
          : result.pending
            ? `${result.pending} ${result.pending === 1 ? "finding" : "findings"} ready for owner review.`
            : result.checked
              ? "The imported records are up to date."
              : (emptyImports[action] ??
                "No records were available to import."),
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not update the source connection.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function changeSchedule(
    provider: Provider,
    schedule: string,
    change: "pause" | "resume" | "remove",
  ) {
    setBusy(provider);
    setError("");
    setStatus("");
    try {
      await call(brain, provider, "change-schedule", { schedule, change });
      setStatus(
        change === "pause"
          ? "Schedule paused."
          : change === "resume"
            ? "Schedule resumed."
            : "Schedule removed.",
      );
      router.refresh();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not update the import schedule.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveStripe(form: HTMLFormElement) {
    const key = String(new FormData(form).get("key") ?? "").trim();
    form.reset();
    setBusy("stripe");
    setError("");
    setStatus("");
    try {
      await call(brain, "stripe", "connect-stripe", { key });
      setRows((old) =>
        old.map((row) =>
          row.provider === "stripe"
            ? { ...row, linked: true, importedAt: null }
            : row,
        ),
      );
      setStripeForm(false);
      setStatus("Stripe connected.");
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not connect Stripe.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="settings-index source-settings">
      <div className="settings-titlebar">
        <h1>Source connections</h1>
        <a className="settings-back" href={workspace}>
          <ArrowLeftIcon /> Settings
        </a>
      </div>
      {status && (
        <p className="set-message" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="set-message error" role="alert">
          {error}
        </p>
      )}
      <div className="source-list">
        {rows.map((row) => {
          const { title, detail, icon: Icon } = cards[row.provider];
          const scheduling = scheduleFor === row.provider;
          const activeSchedules = schedules.filter(
            (schedule) => schedule.provider === row.provider,
          );
          return (
            <section
              key={row.provider}
              className="source-row"
              aria-label={title}
            >
              <div className="source-info">
                <span className="source-icon" aria-hidden="true">
                  <Icon />
                </span>
                <div>
                  <h2>{title}</h2>
                  <small>{detail}</small>
                  <small className="source-state">
                    {row.linked
                      ? "Connected"
                      : row.ready
                        ? "Ready to connect"
                        : "Needs setup"}
                    {row.importedAt && (
                      <>
                        {" "}
                        · Last import{" "}
                        <time dateTime={row.importedAt}>
                          {new Date(row.importedAt).toISOString().slice(0, 10)}
                        </time>
                      </>
                    )}
                  </small>
                </div>
              </div>
              <div className="source-actions">
                {row.linked ? (
                  <>
                    <button
                      type="button"
                      className="set-button"
                      disabled={busy !== null || !row.ready}
                      onClick={() => void take(row.provider, "connect")}
                    >
                      Reconnect
                    </button>
                    <button
                      type="button"
                      className="set-button"
                      disabled={busy !== null}
                      onClick={() => void take(row.provider, "disconnect")}
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="set-button"
                    disabled={busy !== null || !row.ready}
                    onClick={() => void take(row.provider, "connect")}
                  >
                    Connect
                  </button>
                )}
              </div>
              {row.linked && (
                <section
                  className="source-segments"
                  aria-label={`${title} imports`}
                >
                  <h3>Imports</h3>
                  <div className="source-segment-controls source-import-actions">
                    <button
                      type="button"
                      className="set-button"
                      aria-expanded={scheduling}
                      disabled={busy !== null || !row.ready}
                      onClick={() => {
                        setScheduleFor(scheduling ? null : row.provider);
                        if (!scheduling)
                          setCadence(
                            row.provider === "quickbooks"
                              ? "monthly"
                              : "weekly",
                          );
                      }}
                    >
                      {scheduling ? "Cancel scheduling" : "Schedule an import"}
                    </button>
                    {scheduling && (
                      <label>
                        Frequency{" "}
                        <select
                          value={cadence}
                          onChange={(event) =>
                            setCadence(event.target.value as Cadence)
                          }
                        >
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly on Mondays</option>
                          <option value="monthly">Monthly on the 1st</option>
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="source-segment-controls source-import-actions">
                    {row.provider === "hubspot" && (
                      <>
                        <button
                          type="button"
                          className="set-button"
                          disabled={busy !== null || !row.ready}
                          aria-expanded={segmentsOpen}
                          onClick={() => {
                            if (segmentsOpen) setSegmentsOpen(false);
                            else void searchSegments(segmentQuery);
                          }}
                        >
                          Company segment to ICP
                        </button>
                        <button
                          type="button"
                          className="set-button"
                          disabled={busy !== null || !row.ready}
                          onClick={() =>
                            void take("hubspot", "import-deal-outcomes")
                          }
                        >
                          {scheduling
                            ? "Schedule deal outcomes"
                            : "Deal outcomes"}
                        </button>
                        <button
                          type="button"
                          className="set-button"
                          disabled={busy !== null || !row.ready}
                          onClick={() => void take("hubspot", "import")}
                        >
                          {scheduling
                            ? "Schedule companies and deals"
                            : "Companies and deals"}
                        </button>
                      </>
                    )}
                    {row.provider === "drive" && (
                      <>
                        <button
                          type="button"
                          className="set-button"
                          disabled={busy !== null || !row.ready}
                          aria-expanded={policiesOpen}
                          onClick={() => setPoliciesOpen((open) => !open)}
                        >
                          Policies and SOPs
                        </button>
                        <button
                          type="button"
                          className="set-button"
                          disabled={busy !== null || !row.ready}
                          onClick={() => void take("drive", "import")}
                        >
                          {scheduling ? "Choose files to schedule" : "Files"}
                        </button>
                      </>
                    )}
                    {row.provider === "stripe" && (
                      <button
                        type="button"
                        className="set-button"
                        disabled={busy !== null || !row.ready}
                        onClick={() =>
                          void take("stripe", "import-subscription-outcomes")
                        }
                      >
                        {scheduling
                          ? "Schedule subscription outcomes"
                          : "Subscription outcomes"}
                      </button>
                    )}
                    {row.provider === "quickbooks" && (
                      <button
                        type="button"
                        className="set-button"
                        disabled={busy !== null || !row.ready}
                        aria-expanded={scheduling ? undefined : reportOpen}
                        onClick={() =>
                          scheduling
                            ? void take("quickbooks", "import-profit-loss")
                            : setReportOpen((open) => !open)
                        }
                      >
                        {scheduling
                          ? "Schedule previous month’s profit and loss"
                          : "Monthly profit and loss"}
                      </button>
                    )}
                  </div>
                  {busy === row.provider && (
                    <small role="status">Working…</small>
                  )}
                </section>
              )}
              {row.provider === "stripe" && stripeForm && (
                <form
                  className="source-segments"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveStripe(event.currentTarget);
                  }}
                >
                  <label>
                    Stripe restricted key{" "}
                    <input
                      name="key"
                      type="password"
                      required
                      autoComplete="off"
                      maxLength={210}
                    />
                  </label>
                  <small>
                    Create a restricted key with Read access to Subscriptions in
                    your{" "}
                    <a
                      href="https://dashboard.stripe.com/apikeys"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Stripe Dashboard
                    </a>
                    .
                  </small>
                  <button className="set-button" disabled={busy !== null}>
                    Save connection
                  </button>
                </form>
              )}
              {row.provider === "quickbooks" &&
                row.linked &&
                reportOpen &&
                !scheduling && (
                  <form
                    className="source-segments"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void take("quickbooks", "import-profit-loss");
                    }}
                  >
                    <label>
                      Completed month{" "}
                      <input
                        type="month"
                        required
                        value={month}
                        onChange={(event) => setMonth(event.target.value)}
                      />
                    </label>
                    <button
                      className="set-button"
                      disabled={!month || busy !== null}
                    >
                      Import report
                    </button>
                  </form>
                )}
              {row.provider === "drive" && row.linked && policiesOpen && (
                <section
                  className="source-segments"
                  aria-label="Policy and SOP targets"
                >
                  {targets.some((target) => target.kind === "Offering") && (
                    <label>
                      Offering{" "}
                      <select
                        value={offering}
                        onChange={(event) => setOffering(event.target.value)}
                      >
                        <option value="">None selected</option>
                        {targets
                          .filter((target) => target.kind === "Offering")
                          .map((target) => (
                            <option key={target.id} value={target.id}>
                              {target.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {targets.some((target) => target.kind === "Location") && (
                    <label>
                      Location{" "}
                      <select
                        value={location}
                        onChange={(event) => setLocation(event.target.value)}
                      >
                        <option value="">None selected</option>
                        {targets
                          .filter((target) => target.kind === "Location")
                          .map((target) => (
                            <option key={target.id} value={target.id}>
                              {target.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    className="set-button"
                    disabled={busy !== null}
                    onClick={() => void take("drive", "import-policies")}
                  >
                    {scheduling
                      ? "Choose policy or SOP files to schedule"
                      : "Choose policy or SOP files"}
                  </button>
                </section>
              )}
              {row.provider === "hubspot" && row.linked && segmentsOpen && (
                <section
                  className="source-segments"
                  aria-label="HubSpot company segment import"
                >
                  {segmentPermission ? (
                    <>
                      <p>
                        Authorize read access to HubSpot segments to choose
                        which companies to import.
                      </p>
                      <button
                        type="button"
                        className="set-button"
                        disabled={busy !== null}
                        onClick={() => void take("hubspot", "connect-segments")}
                      >
                        Authorize segment access
                      </button>
                    </>
                  ) : (
                    <>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void searchSegments(segmentQuery);
                        }}
                      >
                        <label htmlFor="segment-query">
                          Find a company segment
                        </label>
                        <div className="source-segment-controls">
                          <input
                            id="segment-query"
                            type="search"
                            value={segmentQuery}
                            maxLength={120}
                            onChange={(event) => {
                              setSegmentQuery(event.target.value);
                              setSegmentId("");
                            }}
                          />
                          <button
                            className="set-button"
                            disabled={busy !== null}
                          >
                            Find
                          </button>
                        </div>
                      </form>
                      {segmentOptions ? (
                        segmentOptions.segments.length ? (
                          <label>
                            Company segment
                            <select
                              value={segmentId}
                              onChange={(event) =>
                                setSegmentId(event.target.value)
                              }
                              disabled={busy !== null}
                            >
                              <option value="" disabled>
                                Select a segment
                              </option>
                              {segmentOptions.segments.map((segment) => (
                                <option key={segment.id} value={segment.id}>
                                  {segment.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <small>No matching company segments.</small>
                        )
                      ) : (
                        busy === "hubspot" && (
                          <small role="status">Loading segments…</small>
                        )
                      )}
                      {segmentOptions?.more && (
                        <small>Search by name to narrow the results.</small>
                      )}
                      <button
                        type="button"
                        className="set-button"
                        disabled={!segmentId || busy !== null}
                        onClick={() => void take("hubspot", "import-segment")}
                      >
                        {scheduling
                          ? "Schedule segment to ICP"
                          : "Import segment and draft ICP"}
                      </button>
                    </>
                  )}
                </section>
              )}
              {row.linked && activeSchedules.length > 0 && (
                <section
                  className="source-segments"
                  aria-label={`${title} schedules`}
                >
                  <h3>Scheduled imports</h3>
                  <ul className="source-schedules">
                    {activeSchedules.map((schedule) => (
                      <li key={schedule.id}>
                        <div>
                          <strong>
                            {scheduleLabels[schedule.selection.kind]}
                          </strong>
                          {schedule.selection.kind === "hubspot-segment" && (
                            <small>
                              {schedule.selection.label ||
                                `Segment ${schedule.selection.segmentId}`}
                            </small>
                          )}
                          {"files" in schedule.selection && (
                            <small>
                              {schedule.selection.files.length} selected files
                            </small>
                          )}
                          <small className="source-schedule-time">
                            {schedule.cadence} ·{" "}
                            {schedule.nextRunAt ? (
                              <>
                                Next{" "}
                                <time dateTime={schedule.nextRunAt}>
                                  {schedule.nextRunAt.slice(0, 10)}
                                </time>{" "}
                                (UTC)
                              </>
                            ) : (
                              "Paused"
                            )}
                          </small>
                          {schedule.lastRunAt && (
                            <small>
                              Last run {schedule.lastRunAt.slice(0, 10)} ·{" "}
                              {schedule.lastStatus === "completed"
                                ? `${schedule.checked} checked, ${schedule.pending} findings`
                                : "Failed · check connection"}
                            </small>
                          )}
                        </div>
                        <div className="source-actions">
                          <button
                            type="button"
                            className="set-button"
                            disabled={busy !== null || !row.ready}
                            onClick={() =>
                              void changeSchedule(
                                row.provider,
                                schedule.id,
                                schedule.nextRunAt ? "pause" : "resume",
                              )
                            }
                          >
                            {schedule.nextRunAt ? "Pause" : "Resume"}
                          </button>
                          <button
                            type="button"
                            className="set-button"
                            disabled={busy !== null}
                            onClick={() =>
                              void changeSchedule(
                                row.provider,
                                schedule.id,
                                "remove",
                              )
                            }
                          >
                            Remove schedule
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </section>
          );
        })}
      </div>
      {pending.length > 0 && (
        <section className="source-review" aria-labelledby="imported-findings">
          <h2 id="imported-findings">
            Awaiting review <small>{pending.length}</small>
          </h2>
          {pending.map((item) => (
            <a
              key={item.id}
              href={
                "/?" + new URLSearchParams({ company: brain, record: item.id })
              }
            >
              <FileTextIcon /> {item.label} <ChevronRightIcon />
            </a>
          ))}
        </section>
      )}
      <div className="source-footer">
        <a href="https://github.com/upbiz/upbi/blob/main/docs/source-connections.md">
          Provider setup
        </a>
      </div>
    </main>
  );
}
