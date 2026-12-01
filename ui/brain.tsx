"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightIcon,
  ArrowTopRightIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Cross2Icon,
  DesktopIcon,
  FileTextIcon,
  Link2Icon,
  ListBulletIcon,
  MagnifyingGlassIcon,
  MixerHorizontalIcon,
  MoonIcon,
  ReloadIcon,
  Share2Icon,
  SunIcon,
} from "@radix-ui/react-icons";
import type { Workspace } from "@/server/workspace";
import { Graph } from "./graph";
import { OwnerEditor, type EditorMode } from "./owner-editor";
import { graphModel } from "./model";
type View = "Graph" | "Index" | "Apps";
type ClientResult = {
  status: number;
  eligibility?: string;
  minimum?: number | null;
  revision?: number | null;
  answer?: string;
  audience?: string[];
  approvedCopy?: string[];
  pickup?: { mode: string; text: string | null };
  pickupEntries?: number;
};
type Pair = Record<string, ClientResult>;
const clientNames = ["Promotions", "Support"];
const cap = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);
function verdict(r?: ClientResult, expired = false) {
  return !r
    ? "Reading…"
    : r.status === 401
      ? expired
        ? "Grant expired"
        : "Grant revoked"
      : r.status !== 200
        ? "Unavailable"
        : cap(r.eligibility ?? "unknown");
}
function testCount(
  participation: string | undefined,
  values: unknown,
  count: number,
) {
  if (participation === "excluded") return "Ineligible";
  if (
    participation !== "included" ||
    !Array.isArray(values) ||
    new Set(values).size !== 1 ||
    !Number.isSafeInteger(values[0]) ||
    values[0] <= 0
  )
    return "Unknown";
  return count >= values[0] ? "Eligible" : "Ineligible";
}
export function BrainView({ initial }: { initial: Workspace }) {
  const [w, setW] = useState(initial),
    m = useMemo(() => graphModel(w), [w]),
    [view, setView] = useState<View>("Graph");
  const [selected, setSelected] = useState(m.market.id),
    [place, setPlace] = useState(m.location.id),
    [results, setResults] = useState<Pair>({});
  const [editor, setEditor] = useState<EditorMode | null>(null);
  const entry = w.entryDetails.find((e) => e.id === selected);
  const ruleTitle = m.presentation?.title ?? "Order eligibility",
    collection = m.presentation?.collection ?? "Catering";
  const guests = w.order.guestCount;
  const localTime = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Chicago",
  }).format(new Date(w.order.pickupAt));
  const [query, setQuery] = useState(""),
    [searching, setSearching] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState(false),
    [theme, setTheme] = useState("System"),
    [dark, setDark] = useState(false);
  const search = useRef<HTMLInputElement>(null),
    epoch = useRef(0);
  const placeRow = w.context.locations.find((l) => l.id === place)!,
    rule = w.context.rules.find(
      (r) => r.locationId === place && r.offeringId === m.offer.id,
    );
  const onAudience = selected === m.audience.id;
  const targetReviews = w.reviews.filter(
    (r) => r.recordId === (onAudience ? selected : rule?.id),
  );
  const review =
      targetReviews.find((r) => r.status === "pending") ?? targetReviews[0],
    pending = review?.status === "pending";
  const onRule = selected === rule?.id || selected === place;
  const queryString = new URLSearchParams({
    offering: m.offer.id,
    location: place,
    guests: String(guests),
    pickupAt: w.order.pickupAt,
  }).toString();
  const currentOrder = useRef(queryString);
  currentOrder.current = queryString;
  const refresh = useCallback(async () => {
    const selectedOrder = currentOrder.current;
    const seq = ++epoch.current;
    setResults({});
    const pairs = await Promise.all(
      clientNames.map(async (name) => {
        try {
          const res = await fetch(
            "/demo/clients/" + name.toLowerCase() + "?" + selectedOrder,
            { cache: "no-store" },
          );
          return [name, { ...(await res.json()), status: res.status }];
        } catch {
          return [name, { status: 503 }];
        }
      }),
    );
    if (seq === epoch.current && selectedOrder === currentOrder.current)
      setResults(Object.fromEntries(pairs));
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      epoch.current++;
    };
  }, [refresh, queryString]);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const d = theme === "Dark" || (theme === "System" && system.matches);
      setDark(d);
      document.documentElement.dataset.mode = d ? "dark" : "light";
    };
    update();
    system.addEventListener("change", update);
    return () => system.removeEventListener("change", update);
  }, [theme]);
  async function mutate(url: string, body?: unknown) {
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const updated = await fetch("/demo/workspace", { cache: "no-store" });
      if (updated.ok) setW(await updated.json());
      if (!res.ok) {
        const e = await res.json();
        setNotice(e.error?.message ?? "Request failed.");
      }
      await refresh();
    } catch {
      setNotice("Connection unavailable. Refresh to try again.");
    } finally {
      setBusy(false);
    }
  }
  function select(k: string) {
    if (w.context.locations.some((l) => l.id === k)) setPlace(k);
    const match = w.context.rules.find((r) => r.id === k);
    if (match) setPlace(match.locationId);
    setSelected(k);
    setExpanded(false);
    setSearching(false);
    setQuery("");
    setNotice("");
  }
  function find() {
    search.current?.focus();
    setSearching(true);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        find();
      }
      if (e.key === "Escape") setSearching(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const rows = m.nodes.filter((n) => n.label),
    chosen = rows.find((n) => n.id === selected);
  const selectionLabel =
    selected === m.evidence
      ? "Evidence"
      : (chosen?.label.replaceAll("\n", " ") ??
        (entry ? "Knowledge entry" : ruleTitle));
  const setMode = (v: View) => {
    setView(v);
    setSearching(false);
  };
  function revealRule() {
    select(rule?.id ?? m.market.id);
  }
  const indexRow = (id: string, title: string, level = 0) => (
    <button
      key={id + title}
      className={"index-row " + (selected === id ? "on" : "")}
      style={{ paddingLeft: 16 + level * 20 }}
      onClick={() => select(id)}
    >
      {level === 3 ? <FileTextIcon /> : <ChevronRightIcon />}
      {title}
    </button>
  );
  const clientResult = (name: string) => {
    const result = results[name],
      g = w.grants.find((g) => g.appName === name)!;
    return (
      <article className="client-card" key={name}>
        <div className="client-head">
          <h3>{name}</h3>
          <span className="tag">
            {!g.active
              ? "Inactive"
              : g.actions.includes("change:propose")
                ? "Read & propose"
                : "Read only"}
          </span>
        </div>
        <div className={"outcome " + (result?.eligibility ?? "")}>
          <i />
          {verdict(result, g.state === "expired")}
        </div>
        {result?.status === 200 ? (
          <>
            <p>{result.answer}</p>
            {result.approvedCopy?.map((s) => (
              <blockquote key={s}>{s}</blockquote>
            ))}
            {result.audience?.length ? (
              <small>Audience · {result.audience.join(", ")}</small>
            ) : null}
            {result.pickup?.text && (
              <blockquote>{result.pickup.text}</blockquote>
            )}
            <dl className="client-meta">
              <div>
                <dt>Rule revision</dt>
                <dd>{result.revision ?? "—"}</dd>
              </div>
              <div>
                <dt>Minimum guests</dt>
                <dd>{result.minimum ?? "—"}</dd>
              </div>
              <div>
                <dt>Pickup entries retrieved</dt>
                <dd>{result.pickupEntries}</dd>
              </div>
            </dl>
          </>
        ) : result?.status === 401 ? (
          <p>HTTP 401 · invalid_grant</p>
        ) : null}
        <footer>
          <span className={"grant-status " + (g.active ? "active" : "")}>
            {g.active
              ? "Active grant"
              : g.state === "expired"
                ? "Expired grant"
                : "Revoked grant"}
          </span>
          {g.active && (
            <button
              className="text-button"
              disabled={busy}
              onClick={() =>
                void mutate("/api/v1/owner/grants/" + g.id + "/revoke")
              }
            >
              Revoke {name}
            </button>
          )}
        </footer>
      </article>
    );
  };
  return (
    <main className="shell">
      {editor && (
        <OwnerEditor
          mode={editor}
          workspace={w}
          ruleId={m.market.id}
          offeringId={m.offer.id}
          locationId={place}
          entryId={selected}
          title={ruleTitle}
          collection={collection}
          close={() => setEditor(null)}
          saved={async (id) => {
            const res = await fetch("/demo/workspace", { cache: "no-store" });
            if (!res.ok) throw new Error("Refresh failed.");
            setW(await res.json());
            select(id);
            await refresh();
          }}
        />
      )}
      <header className="top">
        <a className="wordmark" href="/">
          upbi.dev
        </a>
        <span className="divider" />
        <strong className="business-name">{m.business.name}</strong>
        <div className="searchbox">
          <MagnifyingGlassIcon />
          <input
            ref={search}
            aria-label="Search records"
            placeholder="Search offerings, locations, apps, or records"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearching(true);
            }}
            onFocus={() => setSearching(true)}
          />
        </div>
        <nav className="tabs" aria-label="Workspace view">
          {(["Graph", "Index", "Apps"] as View[]).map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              onClick={() => setMode(v)}
            >
              {v === "Graph" ? (
                <Share2Icon />
              ) : v === "Index" ? (
                <ListBulletIcon />
              ) : (
                <MixerHorizontalIcon />
              )}
              {v}
            </button>
          ))}
        </nav>
        <a className="docs" href="/contract" target="_blank" rel="noreferrer">
          Docs <ArrowTopRightIcon />
        </a>
        <button
          className="theme"
          title="Change appearance"
          onClick={() =>
            setTheme(
              theme === "System"
                ? "Dark"
                : theme === "Dark"
                  ? "Light"
                  : "System",
            )
          }
        >
          {theme === "System" ? (
            <DesktopIcon />
          ) : theme === "Dark" ? (
            <MoonIcon />
          ) : (
            <SunIcon />
          )}
          <span>{theme}</span>
        </button>
      </header>
      {searching && (
        <div className="search-pop">
          <div className="pop-head">
            Records
            <button
              aria-label="Close search"
              onClick={() => setSearching(false)}
            >
              <Cross2Icon />
            </button>
          </div>
          {rows
            .filter((n) =>
              n.label
                .replaceAll("\n", " ")
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  select(n.id);
                  if (view === "Apps") setView("Graph");
                }}
              >
                <i className={"dot " + n.kind} />
                {n.label.replaceAll("\n", " ")}
              </button>
            ))}
          {clientNames
            .filter((n) => n.toLowerCase().includes(query.toLowerCase()))
            .map((n) => (
              <button key={n} onClick={() => setMode("Apps")}>
                <Link2Icon />
                {n}
              </button>
            ))}
        </div>
      )}
      <div className="split">
        <section className="workarea">
          {view === "Graph" ? (
            <Graph
              nodes={m.nodes}
              edges={m.edges}
              selected={selected === rule?.id ? place : selected}
              onSelect={select}
              onFind={find}
              theme={dark ? "dark" : "light"}
            />
          ) : view === "Index" ? (
            <div className="index-pane">
              <div className="eyebrow">Company knowledge</div>
              <div className="index-tools">
                <h1>Index</h1>
                <button onClick={() => setEditor("entry")}>Add entry</button>
              </div>
              <div className="tree">
                <h3>Operations</h3>
                <div className="collection">
                  <ChevronDownIcon /> Catering
                </div>
                {indexRow(m.offer.id, m.offer.name, 1)}
                {collection === "Catering" && (
                  <>
                    {indexRow(m.market.id, ruleTitle, 2)}
                    {indexRow(m.market.id, "Minimum guests", 3)}
                  </>
                )}
                {indexRow(m.pickup.id, "Pickup instruction", 2)}
                {w.entryDetails
                  .filter((e) => e.id !== m.pickup.id)
                  .map((e) => indexRow(e.id, e.body, 2))}
                {collection !== "Catering" && (
                  <>
                    <div className="collection">
                      <ChevronDownIcon />
                      {collection}
                    </div>
                    {indexRow(m.market.id, ruleTitle, 1)}
                    {indexRow(m.market.id, "Minimum guests", 3)}
                  </>
                )}
                <div className="collection">
                  <ChevronDownIcon /> Locations
                </div>
                {w.context.locations.map((l) => indexRow(l.id, l.name, 1))}
                <h3>Marketing</h3>
                <div className="collection">
                  <ChevronDownIcon /> Offering brief
                </div>
                {indexRow(m.audience.id, "Intended audience", 1)}
                {indexRow(m.copy.id, "Approved message", 1)}
                {w.migrationReview.length > 0 && (
                  <>
                    <h3>Needs review</h3>
                    {w.migrationReview.map((r) => (
                      <p key={r.predecessor}>
                        Target company size · {String(r.value)} · {r.reason} ·{" "}
                        {r.source}
                      </p>
                    ))}
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="apps-pane">
              <div className="eyebrow">
                <Link2Icon /> Connected apps
              </div>
              <h1>Order responses</h1>
              <div className="order-line">
                <strong>{m.offer.name}</strong>
                <span>{guests} guests</span>
              </div>
              <div className="order-loc">
                <select
                  aria-label="Order location"
                  value={place}
                  onChange={(e) => select(e.target.value)}
                >
                  {w.context.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <span>2 Dec · {localTime} Chicago</span>
              </div>
              <div className="response-toolbar">
                <h2>Client reads</h2>
                <button onClick={() => void refresh()}>
                  <ReloadIcon /> Refresh both
                </button>
              </div>
              <div className="client-grid">{clientNames.map(clientResult)}</div>
            </div>
          )}
          {view !== "Apps" && (
            <button className="proof-strip" onClick={() => setMode("Apps")}>
              <span className="proof-title">{guests}-person order</span>
              {clientNames.map((n) => (
                <span key={n}>
                  {n}
                  <b className={results[n]?.eligibility ?? ""}>
                    {verdict(
                      results[n],
                      w.grants.find((g) => g.appName === n)?.state ===
                        "expired",
                    )}
                  </b>
                </span>
              ))}
              <ArrowRightIcon />
            </button>
          )}
          <div className="canvas-footer">
            <span>
              <CalendarIcon /> 2 December 2026
            </span>
            <span>
              {view === "Graph"
                ? "Knowledge graph"
                : view === "Index"
                  ? "Knowledge index"
                  : "Published API"}{" "}
              <i className="status-dot" />
            </span>
          </div>
        </section>
        <aside className="drawer">
          <div className="drawer-content">
            <h1>
              {onRule
                ? rule?.id === m.market.id
                  ? ruleTitle
                  : "Order eligibility"
                : selectionLabel}
            </h1>
            <p className="subtitle">
              {m.offer.name} <span>·</span>{" "}
              {onAudience ? "All locations" : placeRow.name}
            </p>
            {onRule ? (
              <>
                <section>
                  <h2>Minimum guests</h2>
                  <div className="compare">
                    <div className="value">
                      <small>Current</small>
                      <strong>
                        {rule?.participation === "excluded"
                          ? "Excluded"
                          : rule?.minimumGuests.join(", ") || "Unknown"}
                      </strong>
                    </div>
                    {pending && (
                      <>
                        <ArrowRightIcon />
                        <div className="value proposed">
                          <small>Proposed</small>
                          <strong>{review.proposedValue.join(", ")}</strong>
                        </div>
                      </>
                    )}
                  </div>
                </section>
                <section>
                  <h2>{guests}-person order</h2>
                  <div className="compare">
                    <div className="value">
                      <small>Now</small>
                      <strong>
                        {testCount(
                          rule?.participation,
                          rule?.minimumGuests,
                          guests,
                        )}
                      </strong>
                    </div>
                    {pending && (
                      <>
                        <ArrowRightIcon />
                        <div className="value positive">
                          <small>After approval</small>
                          <strong>
                            {testCount(
                              rule?.participation,
                              review.proposedValue,
                              guests,
                            )}
                          </strong>
                        </div>
                      </>
                    )}
                  </div>
                </section>
                {review && (
                  <section className="meta">
                    <div>
                      <span>Submitted by</span>
                      <b>{review.submittedBy.label}</b>
                    </div>
                    <div>
                      <span>Evidence</span>
                      <button
                        className="linkish"
                        aria-expanded={expanded}
                        onClick={() => setExpanded(!expanded)}
                      >
                        {review.evidence.label} <ChevronDownIcon />
                      </button>
                    </div>
                    {expanded && (
                      <blockquote>{review.evidence.excerpt}</blockquote>
                    )}
                    {review.baseRevision !== review.currentRevision &&
                      pending && (
                        <div className="notice">
                          Conflict · base {review.baseValue.join(", ")} ·
                          current {review.currentValue.join(", ")}
                        </div>
                      )}
                  </section>
                )}
                <section>
                  <h2>{pending ? "Apps after approval" : "Shared with"}</h2>
                  <dl className="grant-list">
                    {w.grants
                      .filter(
                        (g) =>
                          g.active && g.readRecordIds.includes(rule?.id ?? ""),
                      )
                      .map((g) => (
                        <div key={g.id}>
                          <dt>{g.appName}</dt>
                          <dd>
                            {g.actions.includes("change:propose")
                              ? "Read and propose"
                              : "Read only"}
                          </dd>
                        </div>
                      ))}
                  </dl>
                </section>
                {view === "Index" && rule?.id === m.market.id && (
                  <button onClick={() => setEditor("card")}>Edit card</button>
                )}
                {review?.status === "approved" && (
                  <section>
                    <h2>Revision history</h2>
                    {w.history
                      .filter((h) => h.recordId === rule?.id)
                      .map((h) => (
                        <div key={h.revision} className="history-row">
                          <span>
                            r{h.revision} · {h.value.join(", ")} guests
                          </span>
                          <small>{h.source}</small>
                        </div>
                      ))}
                  </section>
                )}
              </>
            ) : (
              <section className="detail">
                {entry ? (
                  <>
                    <h2>
                      {selected === m.pickup.id
                        ? "Pickup instruction"
                        : "Standalone entry"}
                    </h2>
                    <blockquote>{entry.body}</blockquote>
                    {entry.status === "Approved" &&
                      entry.visibility === "grantable" && (
                        <button onClick={() => setEditor("sharing")}>
                          Share entry
                        </button>
                      )}
                    <small>
                      App audience ·{" "}
                      {w.grants
                        .filter(
                          (g) => g.active && g.readRecordIds.includes(entry.id),
                        )
                        .map((g) => g.appName)
                        .join(", ") || "None"}
                    </small>
                    {w.entryDetails
                      .filter((e) => e.id === selected)
                      .map((e) => (
                        <dl key={e.id}>
                          <dt>Source</dt>
                          <dd>{e.source}</dd>
                          <dt>Visibility</dt>
                          <dd>{cap(e.visibility)}</dd>
                          <dt>Review</dt>
                          <dd>{e.status}</dd>
                        </dl>
                      ))}
                  </>
                ) : selected === m.evidence ? (
                  <>
                    <h2>{m.proof?.evidence.label}</h2>
                    <blockquote>{m.proof?.evidence.excerpt}</blockquote>
                    <small>Reviewer only</small>
                  </>
                ) : selected === m.audience.id || selected === m.copy.id ? (
                  <>
                    <h2>
                      {onAudience ? "Current audience" : "Approved message"}
                    </h2>
                    <blockquote>
                      {onAudience ? m.audience.text : m.copy.text}
                    </blockquote>
                    {onAudience && review && (
                      <>
                        <h2>
                          {pending ? "Proposed audience" : "Reviewed audience"}
                        </h2>
                        <blockquote>{review.proposedValue}</blockquote>
                        <dl>
                          <dt>Submitted by</dt>
                          <dd>{review.submittedBy.label}</dd>
                          <dt>Evidence · Reviewer only</dt>
                          <dd>{review.evidence.label}</dd>
                          <dt>Source excerpt</dt>
                          <dd>{review.evidence.excerpt}</dd>
                          <dt>
                            Existing record · Apps{" "}
                            {pending ? "after approval" : "with access"}
                          </dt>
                          <dd>
                            {w.grants
                              .filter((g) =>
                                review.eligibleGrantIds.includes(g.id),
                              )
                              .map((g) => g.appName)
                              .join(", ") || "None"}
                          </dd>
                        </dl>
                        {pending &&
                          review.baseRevision !== review.currentRevision && (
                            <p role="alert">
                              Conflict · originally {review.baseValue} · now{" "}
                              {review.currentValue}
                            </p>
                          )}
                      </>
                    )}
                  </>
                ) : (
                  <h2>Linked records</h2>
                )}
                {(entry
                  ? [
                      m.offer,
                      ...w.context.locations,
                      m.market,
                      m.audience,
                      m.copy,
                    ].filter((r) => entry.about.includes(r.id))
                  : [m.offer, m.location, m.excluded, m.market, m.pickup]
                )
                  .filter((r) => r && r.id !== selected)
                  .map((r) => (
                    <button key={r!.id} onClick={() => select(r!.id)}>
                      <Link2Icon />
                      {r!.name ??
                        (r!.type === "OrderEligibility"
                          ? "Order eligibility"
                          : "Pickup instruction")}
                      <ChevronRightIcon />
                    </button>
                  ))}
              </section>
            )}
            {notice && (
              <p role="alert" className="notice">
                {notice}
              </p>
            )}
          </div>
          <footer className="drawer-actions">
            {(onRule || onAudience) && pending ? (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      "/api/v1/owner/reviews/" + review.id + "/decision",
                      { decision: "reject", baseRevision: review.baseRevision },
                    )
                  }
                >
                  Reject
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      "/api/v1/owner/reviews/" + review.id + "/decision",
                      {
                        decision: "approve",
                        baseRevision: review.baseRevision,
                        releaseToGrantIds: review.eligibleGrantIds,
                      },
                    )
                  }
                >
                  {busy ? "Saving…" : "Approve change"}
                </button>
              </>
            ) : onRule ? (
              <>
                <span className="saved">
                  <CheckIcon />
                  {review?.status === "rejected"
                    ? "Proposal rejected"
                    : "Approved record"}
                </span>
                <button className="primary" onClick={() => setMode("Apps")}>
                  View client reads
                </button>
              </>
            ) : (
              <button className="primary" onClick={revealRule}>
                Order eligibility <ArrowRightIcon />
              </button>
            )}
          </footer>
        </aside>
      </div>
    </main>
  );
}
