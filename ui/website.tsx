"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  ReloadIcon,
} from "@radix-ui/react-icons";
import type { WebsiteBrain } from "@/server/website/types";
import { canRunWebsiteScan, websiteRoleLabel } from "@/server/website/types";
import { Graph } from "./graph";
import {
  CanvasHeading,
  Drawer,
  Modal,
  NewCompany,
  NodeLegend,
  Studio,
  useAppearance,
  type Panel,
} from "./studio";
import {
  websiteGraph,
  recordTitle,
  exampleEdges,
  exampleNodes,
} from "./site-model";
import {
  AppPanel,
  Contributors,
  RecordReview,
  SourcePanel,
} from "./web-review";
const labels: Record<Panel, string> = {
  graph: "Graph",
  index: "Knowledge index",
  people: "Contributors",
  questions: "Open questions",
  apps: "App access",
  record: "Record inspector",
  source: "Sources",
};
export function WebsiteView({
  initial = null,
  initialRecord,
  openNew = false,
  sampleConsent,
  companies = [],
}: {
  initial?: WebsiteBrain | null;
  initialRecord?: string;
  openNew?: boolean;
  sampleConsent?: ReactNode;
  companies?: { id: string; name: string }[];
}) {
  const [b, setBrain] = useState(initial),
    [creating, setCreating] = useState(openNew),
    [consent, setConsent] = useState(Boolean(sampleConsent)),
    [panel, setPanel] = useState<Panel>(initialRecord ? "record" : "graph");
  const [selected, setSelected] = useState(initialRecord ?? initial?.id ?? ""),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [scanError, setScanError] = useState(""),
    [retry, setRetry] = useState(0);
  const [focusSearch, setFocusSearch] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null),
    mutation = useRef(0),
    currentId = useRef(b?.id);
  currentId.current = b?.id;
  const appearance = useAppearance(),
    map = useMemo(
      () =>
        b
          ? websiteGraph(b, selected)
          : { nodes: exampleNodes, edges: exampleEdges },
      [b, selected],
    );
  const pending =
      b?.pages.filter((p) => p.status === "queued" || p.status === "reading")
        .length ?? 0,
    failed = b?.pages.filter((p) => p.status === "failed") ?? [];
  const id = b?.id,
    run = b?.run,
    scanning = pending > 0,
    assistantMode = b?.scanMode === "assistant",
    observeScan = assistantMode || (b ? !canRunWebsiteScan(b.role) : false);
  const select = (id: string) => {
    setSelected(id);
    if (id.startsWith("function:")) {
      setQuery(
        id
          .split("/")
          .at(-1)!
          .replace(/^function:/, ""),
      );
      setPanel("index");
    } else setPanel("record");
    setError("");
  };
  const navigate = (p: Panel) => {
    setPanel(p);
    setError("");
    if (p === "index") setQuery("");
  };
  const find = () => {
    setPanel("index");
    setFocusSearch(true);
  };
  useEffect(() => {
    if (focusSearch && panel === "index") {
      searchRef.current?.focus();
      setFocusSearch(false);
    }
  }, [focusSearch, panel]);
  const refresh = useCallback(async (company: string) => {
    const seq = mutation.current;
    const res = await fetch("/onboarding/brains/" + company, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (company === currentId.current && seq === mutation.current)
      setBrain(data.brain);
  }, []);
  useEffect(() => {
    if (!id || !scanning) return;
    if (observeScan) {
      const timer = setInterval(() => void refresh(id), 5000);
      return () => clearInterval(timer);
    }
    const ctl = new AbortController();
    setScanError("");
    (async () => {
      try {
        while (!ctl.signal.aborted) {
          const seq = mutation.current,
            res = await fetch("/onboarding/brains/" + id + "/next", {
              method: "POST",
              signal: ctl.signal,
            });
          const data = await res.json();
          if (!res.ok) throw Error(data.error?.message ?? "Scan interrupted.");
          if (ctl.signal.aborted || currentId.current !== id) return;
          const next: WebsiteBrain = data.brain;
          if (next.run !== run) return;
          if (seq === mutation.current) setBrain(next);
          else await refresh(id);
          if (
            !next.pages.some(
              (p) => p.status === "queued" || p.status === "reading",
            )
          )
            return;
          if (next.pages.some((p) => p.status === "reading"))
            await new Promise((r) => setTimeout(r, 650));
        }
      } catch (e) {
        if (!ctl.signal.aborted) setScanError((e as Error).message);
      }
    })();
    return () => ctl.abort();
  }, [id, run, scanning, retry, refresh, observeScan]);
  const act = async (route: string, body?: Record<string, unknown>) => {
    if (!id) return null;
    mutation.current++;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/onboarding/brains/" + id + "/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const data = await res.json();
      if (currentId.current !== id) return null;
      if (!res.ok) {
        if (res.status === 409) await refresh(id);
        throw Error(data.error?.message ?? "The change could not be saved.");
      }
      mutation.current++;
      setBrain(data.brain);
      return data;
    } catch (err) {
      if (currentId.current === id) setError((err as Error).message);
      return null;
    } finally {
      if (currentId.current === id) setBusy(false);
    }
  };
  const start = (next: WebsiteBrain) => {
    mutation.current++;
    currentId.current = next.id;
    setBrain(next);
    setSelected(next.id);
    setPanel("graph");
    setCreating(false);
    setConsent(false);
    setError("");
    setScanError("");
    window.history.replaceState(
      null,
      "",
      "/?company=" + encodeURIComponent(next.id),
    );
  };
  const r = b?.records.find((r) => r.id === selected),
    page = b?.pages.find((p) => p.id === selected),
    question = b?.records.find((r) => r.id === b.questionId);
  const example = exampleNodes.find((n) => n.id === selected),
    filter = (s: string) => s.toLowerCase().includes(query.toLowerCase());
  const list = panel === "index" && (
    <>
      <div className="drawer-kicker">Company knowledge</div>
      <h2>Index</h2>
      <div className="drawer-search">
        <MagnifyingGlassIcon />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search records"
          placeholder="Find a record"
        />
      </div>
      {b ? (
        <>
          {[
            [
              "Company profile",
              "Identity",
              b.records.filter((r) => r.kind === "Company"),
            ],
            [
              "Operations",
              "Offerings & locations",
              b.records.filter(
                (r) => r.kind === "Offering" || r.kind === "Location",
              ),
            ],
            [
              "Knowledge",
              "Company facts",
              b.records.filter((r) => r.kind === "Fact"),
            ],
            [
              "Marketing and sales",
              "Ideal customer profiles",
              b.records.filter((r) => r.kind === "ICP"),
            ],
          ].map(([fn, col, rows]) => {
            const matches = (rows as WebsiteBrain["records"]).filter(
              (r) =>
                filter(recordTitle(r)) ||
                filter(r.label) ||
                Boolean(r.catalogPath?.some(filter)),
            );
            if (!matches.length) return null;
            return (
              <section key={String(fn)} className="sheet-section">
                <h3>{String(fn)}</h3>
                <div className="index-collection">
                  <LayersIcon />
                  {String(col)}
                </div>
                {matches.map((r) => (
                  <button
                    className={
                      "sheet-row" + (selected === r.id ? " chosen" : "")
                    }
                    key={r.id}
                    onClick={() => select(r.id)}
                  >
                    <FileTextIcon />
                    <span>
                      {recordTitle(r)}
                      <small>
                        {r.catalogPath
                          ? r.catalogPath.slice(0, 3).join(" / ")
                          : r.label}
                      </small>
                    </span>
                    <ChevronRightIcon />
                  </button>
                ))}
              </section>
            );
          })}
          <section className="sheet-section">
            <h3>Website sources</h3>
            {b.pages
              .filter((p) => filter(p.title) || filter(p.url))
              .map((p) => (
                <button
                  key={p.id}
                  className="sheet-row"
                  onClick={() => select(p.id)}
                >
                  <GlobeIcon />
                  {p.title}
                  <ChevronRightIcon />
                </button>
              ))}
          </section>
        </>
      ) : (
        exampleNodes
          .filter((n) => filter(n.label))
          .map((n) => (
            <button
              key={n.id}
              className="sheet-row"
              onClick={() => select(n.id)}
            >
              <FileTextIcon />
              {n.label}
              <ChevronRightIcon />
            </button>
          ))
      )}
    </>
  );
  const drawer = panel !== "graph" && (
    <Drawer section={labels[panel]} onClose={() => navigate("graph")}>
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {list}
      {b ? (
        <>
          {panel === "people" && (
            <Contributors brain={b} act={act} busy={busy} select={select} />
          )}
          {panel === "questions" && question && (
            <RecordReview
              key={question.id}
              question
              brain={b}
              record={question}
              act={act}
              busy={busy}
            />
          )}
          {panel === "record" && r && (
            <RecordReview
              key={r.id}
              brain={b}
              record={r}
              act={act}
              busy={busy}
            />
          )}
          {(panel === "source" || (panel === "record" && page)) && (
            <SourcePanel
              key={page?.id ?? "new"}
              brain={b}
              page={panel === "record" ? page : undefined}
              act={act}
              busy={busy}
              select={select}
            />
          )}
          {panel === "apps" && (
            <AppPanel brain={b} act={act} busy={busy} onPanel={navigate} />
          )}
        </>
      ) : (
        panel !== "index" && (
          <>
            <div className="drawer-kicker">Example brain · Daybreak Coffee</div>
            <h2>{panel === "record" ? example?.label : labels[panel]}</h2>
            {example?.hint && panel === "record" && (
              <blockquote>{example.hint}</blockquote>
            )}
            <a className="outline-button" href="/?fresh=1">
              Open example workspace <ArrowRightIcon />
            </a>
            <button className="text-button" onClick={() => setCreating(true)}>
              <PlusIcon /> New company
            </button>
          </>
        )
      )}
    </Drawer>
  );
  const status = !b
    ? "Example brain"
    : scanError
      ? "Scan interrupted"
      : scanning
        ? assistantMode
          ? "Awaiting assistant"
          : "Scanning website"
        : failed.length
          ? failed.length === b.pages.length
            ? "Website unavailable"
            : "Scan partially complete"
          : b.pages.length
            ? "Scan complete"
            : b.records.some((r) => r.catalogPath)
              ? "Shared demo imported"
              : "Manual entry";
  return (
    <Studio
      name={b?.name ?? "Company brains"}
      companies={b?.companies ?? companies}
      role={b ? websiteRoleLabel[b.role] : "Guest"}
      panel={panel}
      onPanel={navigate}
      onFind={find}
      onNew={() => setCreating(true)}
      appearance={appearance}
      drawer={drawer}
      overlay={
        creating ? (
          <NewCompany onClose={() => setCreating(false)} onStart={start} />
        ) : consent ? (
          <Modal label="Example brains" onClose={() => setConsent(false)}>
            {sampleConsent}
          </Modal>
        ) : null
      }
    >
      <div className="map-region">
        <CanvasHeading
          title="Knowledge graph"
          status={status}
          working={scanning && !scanError && !assistantMode}
          detail={
            b
              ? b.records.length +
                " records · " +
                b.pages.length +
                (b.pages.length === 1 ? " source" : " sources")
              : "Daybreak Coffee"
          }
        />
        <Graph
          dynamicLayout
          nodes={map.nodes}
          edges={map.edges}
          selected={selected}
          onSelect={select}
          onFind={find}
          theme={appearance.shade}
          label={(b?.name ?? "Example Daybreak Coffee") + " knowledge graph"}
        />
        {b && (
          <div className="workspace-shortcuts">
            {selected !== b.id && b.records.some((r) => r.catalogPath) && (
              <button
                className="text-button"
                onClick={() => {
                  setSelected(b.id);
                  navigate("graph");
                }}
              >
                Full graph
              </button>
            )}
            <a href={"/workspace/" + b.id}>Workspace settings</a>
            {b.role === "owner" && (
              <a href={"/workspace/" + b.id + "/sources"}>Connect a source</a>
            )}
            {assistantMode && scanning && b.role === "owner" && (
              <a href={"/workspace/" + b.id + "#scan"}>
                Continue with an assistant
              </a>
            )}
          </div>
        )}
        <NodeLegend
          items={
            [
              ["Company", "company"],
              ...(b
                ? [
                    ["Source", "evidence"],
                    ["Fact", "attribute"],
                    ["Question", "rule"],
                  ]
                : [
                    ["Offering", "offer"],
                    ["Location", "place"],
                    ["Rule", "rule"],
                  ]),
            ] as [string, string][]
          }
        />
        {(scanning || failed.length > 0 || scanError) && (
          <div className="scan-strip" role="status">
            {scanning && !scanError ? (
              <>
                <span className="scan-dot live" />
                <span>
                  {b?.pages
                    .find(
                      (p) => p.status === "reading" || p.status === "queued",
                    )
                    ?.url.replace(/^https?:\/\//, "")}
                </span>
                <b>
                  {
                    b!.pages.filter((p) =>
                      ["read", "failed"].includes(p.status),
                    ).length
                  }
                  /{b!.pages.length}
                </b>
              </>
            ) : (
              <>
                <GlobeIcon />
                {scanError || failed[0]?.error}
                {scanError ? (
                  <button
                    title="Resume scan"
                    onClick={() => setRetry((n) => n + 1)}
                  >
                    <ReloadIcon />
                  </button>
                ) : (
                  <button onClick={() => select(failed[0].id)}>Inspect</button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </Studio>
  );
}
