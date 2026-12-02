"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import "./source-connections.css";

type Provider = "drive" | "hubspot";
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
  options?: { files?: string[]; query?: string; segmentId?: string },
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
};
export function SourceConnections({
  brain,
  initial,
  pending,
  returned,
}: {
  brain: string;
  initial: Row[];
  pending: { id: string; label: string }[];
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
    action:
      | "connect"
      | "connect-segments"
      | "import"
      | "import-segment"
      | "disconnect",
  ) {
    setBusy(provider);
    setStatus("");
    setError("");
    try {
      if (action === "connect" || action === "connect-segments") {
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
      const result = await call<{
        pending: number;
        checked: number;
        segment?: string;
      }>(
        brain,
        provider,
        action,
        action === "import-segment" ? { segmentId } : { files },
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
              : "No records were available to import.",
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
                    {row.provider === "hubspot" && (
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
                        Choose company segment
                      </button>
                    )}
                    <button
                      type="button"
                      className="set-button"
                      disabled={busy !== null || !row.ready}
                      onClick={() => void take(row.provider, "import")}
                    >
                      {busy === row.provider
                        ? "Working…"
                        : row.provider === "drive"
                          ? "Choose files"
                          : "Import companies and deals"}
                    </button>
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
                        Import segment and draft ICP
                      </button>
                    </>
                  )}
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
