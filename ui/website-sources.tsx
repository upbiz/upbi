"use client";

import { useState } from "react";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  GlobeIcon,
} from "@radix-ui/react-icons";
import { connectorCatalog } from "@/server/connections/catalog";
import type { Cadence } from "@/server/schedule-time";
import {
  canRunWebsiteScan,
  type ScanScope,
  type WebsiteBrain,
} from "@/server/website/types";
import { recordTitle } from "./site-model";
import type { Action } from "./web-review";
import { useWebsiteBrain } from "./use-website-brain";

const scheduleStatus = {
  running: "Scanning",
  completed: "Completed",
  partial: "Completed with failed pages",
  failed: "Failed",
};

const formatTime = (value: string) =>
  new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value)) + " UTC";

export function WebsiteSources({
  brain,
  busy,
  scanning,
  act,
  select,
  standalone = false,
}: {
  brain: WebsiteBrain;
  busy: boolean;
  scanning: boolean;
  act: Action;
  select: (id: string) => void;
  standalone?: boolean;
}) {
  const [siteUrl, setSiteUrl] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [schedule, setSchedule] = useState(false);
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState<ScanScope>("site");
  const [scheduledUrl, setScheduledUrl] = useState("");
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const owner = brain.role === "owner";
  const workspace = "/workspace/" + encodeURIComponent(brain.id);
  const sources = workspace + "/sources";
  const nextRun = brain.scanSchedules
    ?.map((s) => s.nextRunAt)
    .filter(Boolean)
    .sort()[0];
  const pending = brain.records
    .flatMap((record) => {
      const findings = record.findings.filter(
        (f) =>
          (f.author === "Website" || (!standalone && f.connector)) &&
          f.status === "pending",
      );
      return findings.length
        ? [
            {
              record,
              conflict:
                record.approved &&
                findings.some((finding) => finding.value !== record.value),
            },
          ]
        : [];
    })
    .sort((a, b) => Number(b.conflict) - Number(a.conflict));
  const scanned = brain.pages.filter((p) => p.status === "read").length;
  const failed = brain.pages.filter((p) => p.status === "failed").length;

  return (
    <>
      {!standalone && (
        <div className="row-between">
          <h2>Sources</h2>
          {owner && (
            <a className="outline-button" href={sources}>
              Manage sources <ArrowRightIcon />
            </a>
          )}
        </div>
      )}
      <section className="sheet-section">
        <div className="row-between">
          <h3>Website</h3>
          {owner && standalone && (
            <a className="text-button" href={workspace + "#scan"}>
              Crawl settings <ArrowRightIcon />
            </a>
          )}
        </div>
        {brain.url && <p className="source-url">{brain.url}</p>}
        {brain.pages.length > 0 && (
          <p className="muted" role="status">
            {scanning ? "Scan in progress" : "Latest scan"} · {scanned} read
            {failed > 0 && " · " + failed + " failed"}
          </p>
        )}
        {canRunWebsiteScan(brain.role) && (
          <>
            <form
              className="studio-form"
              onSubmit={(e) => {
                e.preventDefault();
                void act("rescan", {
                  scope: "site",
                  website: brain.url ? undefined : siteUrl.trim(),
                });
              }}
            >
              {!brain.url && (
                <label>
                  Website URL
                  <input
                    required
                    maxLength={2000}
                    value={siteUrl}
                    onChange={(e) => setSiteUrl(e.target.value)}
                    placeholder="company.com"
                  />
                </label>
              )}
              <button className="studio-primary" disabled={busy || scanning}>
                <GlobeIcon /> Scan site
              </button>
            </form>
            <form
              className="studio-form sheet-section"
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await act("rescan", {
                    scope: "page",
                    website: pageUrl.trim(),
                  })
                )
                  setPageUrl("");
              }}
            >
              <label>
                Page URL
                <input
                  required
                  maxLength={2000}
                  value={pageUrl}
                  onChange={(e) => setPageUrl(e.target.value)}
                  placeholder="company.com/contact"
                />
              </label>
              <button className="outline-button" disabled={busy || scanning}>
                Scan a page
              </button>
            </form>
          </>
        )}
      </section>
      {owner && !standalone && (
        <section className="sheet-section">
          <div className="row-between">
            <h3>Schedule</h3>
            <a className="text-button" href={sources + "#schedule"}>
              Manage schedule <ArrowRightIcon />
            </a>
          </div>
          <p className="muted">
            {nextRun ? "Next " + formatTime(nextRun) : "No upcoming scans"}
          </p>
        </section>
      )}
      {owner && standalone && (
        <section className="sheet-section" id="schedule">
          <div className="row-between">
            <h3>Schedule</h3>
            <button
              className="text-button"
              aria-expanded={schedule}
              onClick={() => {
                if (!schedule) {
                  setEditing(false);
                  setScope("site");
                  setCadence("weekly");
                  setScheduledUrl("");
                }
                setSchedule(!schedule);
              }}
            >
              {schedule ? "Close" : "Add schedule"}
            </button>
          </div>
          {schedule &&
            (!brain.url ? (
              <p className="muted">
                Enter a website and run its first scan to set a schedule.
              </p>
            ) : brain.scanMode !== "upbi" ? (
              <a href={workspace + "#scan"} className="outline-button">
                Choose UPBI crawl & extraction <ArrowRightIcon />
              </a>
            ) : (
              <form
                className="studio-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const saved = await act("website-schedules", {
                    action: "save",
                    scope,
                    cadence,
                    url: scope === "page" ? scheduledUrl.trim() : undefined,
                  });
                  if (saved) setSchedule(false);
                }}
              >
                <label>
                  Scan target
                  <select
                    disabled={editing}
                    value={scope}
                    onChange={(e) => setScope(e.target.value as ScanScope)}
                  >
                    <option value="site">Website</option>
                    <option value="page">Single page</option>
                  </select>
                </label>
                {scope === "page" && (
                  <label>
                    Scheduled page URL
                    <input
                      required
                      readOnly={editing}
                      maxLength={2000}
                      value={scheduledUrl}
                      onChange={(e) => setScheduledUrl(e.target.value)}
                      placeholder="company.com/contact"
                    />
                  </label>
                )}
                <label>
                  Frequency
                  <select
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value as Cadence)}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </label>
                {brain.scanUsesCredits && (
                  <small>
                    Scheduled runs use your workspace’s scan and extraction
                    credits.
                  </small>
                )}
                <button className="outline-button" disabled={busy}>
                  Save schedule
                </button>
              </form>
            ))}
          {brain.scanSchedules?.map((entry) => (
            <article className="finding website-schedule" key={entry.id}>
              <b>{entry.scope === "site" ? "Website" : entry.url}</b>
              <small>
                {entry.cadence[0].toUpperCase() + entry.cadence.slice(1)}
                {" · "}
                {entry.nextRunAt
                  ? "Next " + formatTime(entry.nextRunAt)
                  : "Paused"}
              </small>
              {entry.lastRunAt && entry.lastStatus && (
                <small>
                  Last run {formatTime(entry.lastRunAt)} ·{" "}
                  {scheduleStatus[entry.lastStatus]}
                </small>
              )}
              {entry.lastError && <p>{entry.lastError}</p>}
              <div className="sheet-actions">
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setScope(entry.scope);
                    setScheduledUrl(entry.url);
                    setCadence(entry.cadence);
                    setEditing(true);
                    setSchedule(true);
                  }}
                >
                  Edit
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void act("website-schedules", {
                      id: entry.id,
                      action: entry.nextRunAt ? "pause" : "resume",
                    })
                  }
                >
                  {entry.nextRunAt ? "Pause" : "Resume"}
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void act("website-schedules", {
                      id: entry.id,
                      action: "remove",
                    })
                  }
                >
                  Remove schedule
                </button>
              </div>
            </article>
          ))}
          {!brain.scanSchedules?.length && !schedule && (
            <p className="muted">No scheduled scans</p>
          )}
        </section>
      )}
      {pending.length > 0 && (
        <section className="sheet-section">
          <h3>
            {standalone ? "Website findings" : "Recent findings"}{" "}
            <span>{pending.length}</span>
          </h3>
          {(standalone ? pending : pending.slice(0, 4)).map(
            ({ record, conflict }) => (
              <button
                className="sheet-row"
                key={record.id}
                onClick={() => select(record.id)}
              >
                <span>
                  {recordTitle(record)}{" "}
                  <small className="state-tag">
                    {conflict ? "Conflict" : "Needs review"}
                  </small>
                </span>
                <ChevronRightIcon />
              </button>
            ),
          )}
        </section>
      )}
      {!standalone && owner && (
        <section className="sheet-section">
          <div className="row-between">
            <h3>Data connections</h3>
            <a className="text-button" href={sources + "?tab=connections"}>
              Connections <ArrowRightIcon />
            </a>
          </div>
          <p className="muted">
            {brain.connectedSources
              ?.map((provider) => connectorCatalog[provider]?.name)
              .filter(Boolean)
              .join(", ") || "No data connections"}
          </p>
        </section>
      )}
      {standalone && brain.pages.length > 0 && (
        <section className="sheet-section">
          <h3>
            Pages in latest scan <span>{brain.pages.length}</span>
          </h3>
          {brain.pages.map((page) => (
            <button
              className="sheet-row"
              key={page.id}
              onClick={() => select(page.id)}
            >
              <span>
                {page.title} <small className="muted">{page.status}</small>
              </span>
              <ChevronRightIcon />
            </button>
          ))}
        </section>
      )}
    </>
  );
}

export function WebsiteSourceSettings({ initial }: { initial: WebsiteBrain }) {
  const {
    brain,
    act,
    busy,
    error,
    scanning,
    scanError,
    assistantMode,
    retryScan,
  } = useWebsiteBrain(initial, true);
  if (!brain) return null;
  const graphRecord = (id: string) =>
    window.location.assign(
      "/?" + new URLSearchParams({ company: brain.id, record: id }),
    );
  return (
    <div className="source-website">
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {scanError && (
        <p role="status" className="studio-error">
          {scanError}{" "}
          <button className="text-button" onClick={retryScan}>
            Resume scan
          </button>
        </p>
      )}
      {scanning && assistantMode && (
        <a
          className="outline-button"
          href={"/workspace/" + encodeURIComponent(brain.id) + "#scan"}
        >
          Continue with an assistant <ArrowRightIcon />
        </a>
      )}
      <WebsiteSources
        brain={brain}
        busy={busy}
        scanning={scanning}
        act={act}
        select={graphRecord}
        standalone
      />
    </div>
  );
}
