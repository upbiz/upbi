"use client";
import { useEffect, useState } from "react";
import {
  DashboardIcon,
  DoubleArrowLeftIcon,
  EnvelopeClosedIcon,
  GlobeIcon,
  LockClosedIcon,
  PersonIcon,
  ReloadIcon,
} from "@radix-ui/react-icons";
import {
  Activity,
  Notices,
  printValue,
  runAction,
  showDate,
  useManagement,
  type Action,
  type AuditRow,
} from "./company-settings";

type Account = { id: string; email: string; suspended: boolean };
type SiteWorkspace = { id: string; suspended: boolean };
type SupportAccess = {
  id: string;
  brain: string;
  expires_at: string;
  reason: string;
};
type AdminState = {
  accounts: Account[];
  workspaces: SiteWorkspace[];
  audit: AuditRow[];
  access: SupportAccess[];
};
const sections = [
  ["accounts", "Accounts", PersonIcon],
  ["workspaces", "Workspaces", GlobeIcon],
  ["support", "Support sessions", LockClosedIcon],
  ["activity", "Activity", DashboardIcon],
] as const;
type Section = (typeof sections)[number][0];

function StatusAction({
  id,
  label,
  suspended,
  action,
  run,
  busy,
}: {
  id: string;
  label: string;
  suspended: boolean;
  action: "account" | "workspace";
  run: Action;
  busy: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  if (!confirm && !suspended)
    return (
      <button className="set-button compact" onClick={() => setConfirm(true)}>
        Suspend
      </button>
    );
  return (
    <div className="set-actions">
      <button
        className={"set-button compact" + (suspended ? "" : " destructive")}
        disabled={busy}
        aria-label={(suspended ? "Restore " : "Confirm suspension of ") + label}
        onClick={() =>
          runAction(
            run(
              action,
              { id, suspended: !suspended },
              suspended ? "Access restored." : "Access suspended.",
            ).then(() => setConfirm(false)),
          )
        }
      >
        {suspended ? "Restore access" : "Confirm suspension"}
      </button>
      {confirm && (
        <button
          className="set-button compact"
          onClick={() => setConfirm(false)}
        >
          Cancel
        </button>
      )}
    </div>
  );
}
type Inspection = { brain: string; expires: string; value: unknown };
function ScopedView({ data }: { data: unknown }) {
  const obj =
    data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.records)
        ? obj.records
        : null;
  if (!rows) return <pre className="set-value">{printValue(data)}</pre>;
  return (
    <div className="set-list">
      {rows.length ? (
        rows.map((row, i) => {
          if (!row || typeof row !== "object")
            return (
              <pre key={i} className="set-value">
                {printValue(row)}
              </pre>
            );
          const r = row as Record<string, unknown>;
          return (
            <details
              key={typeof r.id === "string" ? r.id : i}
              className="set-item"
            >
              <summary>
                <strong>
                  {String(r.title ?? r.label ?? r.name ?? r.id ?? "Record")}
                </strong>
              </summary>
              <div className="set-item-body">
                <pre className="set-value">{printValue(r.value ?? r)}</pre>
              </div>
            </details>
          );
        })
      ) : (
        <p className="set-empty">No approved records in this support view.</p>
      )}
    </div>
  );
}
export function AdminConsole({ userId }: { userId: string }) {
  const { state, run, busy, error, loading, notice, refresh, dismissNotice } =
    useManagement<AdminState>("/site-admin");
  const [section, setSection] = useState<Section>("accounts"),
    [query, setQuery] = useState(""),
    [email, setEmail] = useState("");
  const [inspection, setInspection] = useState<Inspection | null>(null);
  useEffect(() => {
    const update = () => {
      dismissNotice();
      setSection(
        sections.find(([id]) => id === window.location.hash.slice(1))?.[0] ??
          "accounts",
      );
      setQuery("");
      setInspection(null);
    };
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [dismissNotice]);
  useEffect(() => {
    if (!inspection) return;
    const valid = state?.access.some(
      (a) =>
        a.brain === inspection.brain && Date.parse(a.expires_at) > Date.now(),
    );
    if (!valid) {
      setInspection(null);
      return;
    }
    const timer = window.setTimeout(
      () => setInspection(null),
      Math.max(0, Date.parse(inspection.expires) - Date.now()),
    );
    const clear = () => {
      if (document.hidden) setInspection(null);
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [inspection, state]);
  const q = query.trim().toLowerCase();
  const accounts =
    state?.accounts.filter((a) =>
      (a.email + " " + a.id).toLowerCase().includes(q),
    ) ?? [];
  const spaces =
    state?.workspaces.filter((w) => w.id.toLowerCase().includes(q)) ?? [];
  return (
    <main className="settings-layout">
      <aside className="settings-nav">
        <a className="settings-back" href="/workspace">
          <DoubleArrowLeftIcon />
          Workspaces
        </a>
        <div className="settings-company">
          <span className="set-row-icon">
            <LockClosedIcon />
          </span>
          <div>
            <strong>Site administration</strong>
            <small>Installation controls</small>
          </div>
        </div>
        <nav aria-label="Site administration">
          {sections.map(([id, title, Icon]) => (
            <a
              key={id}
              href={"#" + id}
              aria-current={section === id ? "page" : undefined}
            >
              <Icon />
              {title}
            </a>
          ))}
          <a href="/admin/billing">
            <DashboardIcon /> Billing configuration
          </a>
          <a href="/admin/demos">
            <GlobeIcon /> Demo workspaces
          </a>
          <a href="/admin/connector-requests">
            <DashboardIcon /> Connector requests
          </a>
        </nav>
      </aside>
      <div className="settings-content">
        <div className="settings-titlebar">
          <div>
            <p className="settings-kicker">Site administration</p>
            <h1>{sections.find(([id]) => id === section)?.[1]}</h1>
          </div>
          <button
            className="set-icon-button"
            title="Refresh"
            aria-label="Refresh administration"
            disabled={busy || loading}
            onClick={() => {
              setInspection(null);
              void refresh();
            }}
          >
            <ReloadIcon />
          </button>
        </div>
        <Notices error={error} notice={notice} />
        {loading && !state && (
          <p className="set-empty" role="status">
            Loading installation…
          </p>
        )}
        {state && section === "accounts" && (
          <>
            <section className="set-section">
              <div className="set-section-head">
                <h2>Installation accounts</h2>
              </div>
              <label className="set-search">
                Find an account
                <input
                  type="search"
                  placeholder="Email or account ID"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="set-list">
                {accounts.length ? (
                  accounts.map((a) => (
                    <article className="set-row" key={a.id}>
                      <div>
                        <strong>{a.email}</strong>
                        <small>
                          {a.suspended ? "Suspended" : "Active"}
                          {a.id === userId ? " · Your account" : ""}
                        </small>
                      </div>
                      {a.id !== userId && (
                        <StatusAction
                          id={a.id}
                          label={a.email}
                          suspended={a.suspended}
                          action="account"
                          run={run}
                          busy={busy}
                        />
                      )}
                    </article>
                  ))
                ) : (
                  <p className="set-empty">No matching accounts.</p>
                )}
              </div>
            </section>
            <section className="set-section">
              <div className="set-section-head">
                <h2>Invite a user</h2>
              </div>
              <p className="set-inline-note">
                An invitation allows sign-in on this installation. Owners grant
                access to company workspaces separately.
              </p>
              <form
                className="set-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  runAction(
                    run(
                      "invite",
                      { email: email.trim() },
                      "Invitation sent.",
                    ).then(() => setEmail("")),
                  );
                }}
              >
                <label>
                  Email address
                  <input
                    type="email"
                    required
                    autoComplete="off"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <button className="set-button" disabled={busy || !email.trim()}>
                  <EnvelopeClosedIcon />
                  Send invitation
                </button>
              </form>
            </section>
          </>
        )}
        {state && section === "workspaces" && (
          <section className="set-section">
            <label className="set-search">
              Find a workspace
              <input
                type="search"
                placeholder="Workspace ID"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="set-list">
              {spaces.length ? (
                spaces.map((w) => (
                  <article className="set-row" key={w.id}>
                    <div>
                      <strong className="set-id">{w.id}</strong>
                      <small>{w.suspended ? "Suspended" : "Active"}</small>
                    </div>
                    <StatusAction
                      id={w.id}
                      label={w.id}
                      suspended={w.suspended}
                      action="workspace"
                      run={run}
                      busy={busy}
                    />
                  </article>
                ))
              ) : (
                <p className="set-empty">No matching workspaces.</p>
              )}
            </div>
          </section>
        )}
        {state && section === "support" && (
          <section className="set-section">
            <div className="set-section-head">
              <h2>Owner-authorized sessions</h2>
            </div>
            <div className="set-list">
              {state.access.length ? (
                state.access.map((a) => (
                  <article className="set-row" key={a.id}>
                    <div>
                      <strong className="set-id">{a.brain}</strong>
                      <small>{a.reason}</small>
                      <small>Expires {showDate(a.expires_at)}</small>
                    </div>
                    <button
                      className="set-button compact"
                      disabled={busy || Date.parse(a.expires_at) <= Date.now()}
                      onClick={() => {
                        setInspection(null);
                        runAction(
                          run(
                            "inspect",
                            { brain: a.brain },
                            "Opened approved support view.",
                          ).then((value) =>
                            setInspection({
                              brain: a.brain,
                              expires: a.expires_at,
                              value,
                            }),
                          ),
                        );
                      }}
                    >
                      Inspect approved view
                    </button>
                  </article>
                ))
              ) : (
                <p className="set-empty">
                  No owner has granted you a current support session.
                </p>
              )}
            </div>
            {inspection && (
              <section className="set-review">
                <div className="set-section-head">
                  <h3>Approved support view</h3>
                  <button
                    className="set-button compact"
                    onClick={() => setInspection(null)}
                  >
                    Close
                  </button>
                </div>
                <p className="set-inline-note">
                  Workspace {inspection.brain} · Expires{" "}
                  {showDate(inspection.expires)}
                </p>
                <ScopedView data={inspection.value} />
              </section>
            )}
          </section>
        )}
        {state && section === "activity" && (
          <section className="set-section">
            <div className="set-section-head">
              <h2>Installation activity</h2>
            </div>
            <Activity rows={state.audit} />
          </section>
        )}
      </div>
    </main>
  );
}
