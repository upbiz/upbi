"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRightIcon,
  ChevronRightIcon,
  Component1Icon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  MagnifyingGlassIcon,
  Share2Icon,
} from "@radix-ui/react-icons";
import {
  CanvasHeading,
  Drawer,
  NewCompany,
  NodeLegend,
  Studio,
  useAppearance,
  type Panel,
} from "./studio";
import { Graph } from "./graph";
import {
  inspectedFields,
  type DemoField,
  type DemoDefinition,
} from "./demo-schema";
import { demoGraph, demoIndex, shownGraph, type Branch } from "./demo-graph";
import {
  DemoAssistant,
  emptyAssistant,
  type AssistantState,
} from "./demo-assistant";

function IndexTree({
  branches,
  onSelect,
}: {
  branches: Branch[];
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = (field: Pick<DemoField, "id" | "path" | "value">) =>
    [field.id, ...field.path, field.value]
      .join(" ")
      .toLowerCase()
      .includes(search);
  return (
    <div className="demo-drawer">
      <h2>Knowledge index</h2>
      <label className="demo-search">
        <MagnifyingGlassIcon />
        <input
          aria-label="Search knowledge"
          placeholder="Find a field, card or value"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {search ? (
        <ul className="demo-list">
          {branches.flatMap((branch) =>
            branch.collections.flatMap((group) =>
              group.cards.flatMap((card) =>
                card.fields.filter(matches).map((field) => (
                  <li key={field.id}>
                    <button onClick={() => onSelect(field.id)}>
                      <span>
                        {field.label}
                        <small>{field.path.slice(1, 3).join(" / ")}</small>
                      </span>
                      <ChevronRightIcon />
                    </button>
                  </li>
                )),
              ),
            ),
          )}
        </ul>
      ) : (
        branches.map((branch) => (
          <details className="demo-disclosure" key={branch.id}>
            <summary>{branch.name}</summary>
            {branch.collections.map((group) => (
              <details className="demo-disclosure" key={group.id}>
                <summary>{group.name}</summary>
                {group.cards.map((card) => (
                  <details className="demo-disclosure" key={card.id}>
                    <summary>{card.name}</summary>
                    <ul className="demo-list">
                      {card.fields.map((f) => (
                        <li key={f.id}>
                          <button onClick={() => onSelect(f.id)}>
                            {f.label}
                            <ChevronRightIcon />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </details>
            ))}
          </details>
        ))
      )}
      {search &&
        !branches.some((b) =>
          b.collections.some((g) =>
            g.cards.some((c) => c.fields.some(matches)),
          ),
        ) && <p className="demo-muted">No matching knowledge.</p>}
    </div>
  );
}

export function DemoWorkspace({
  samples,
  preview,
}: {
  samples: DemoDefinition[];
  preview?: boolean;
}) {
  const appearance = useAppearance();
  const [business, setBusiness] = useState<DemoDefinition | null>(null);
  const [stage, setStage] = useState(0);
  const [newCompany, setNewCompany] = useState(true);
  const [panel, setPanel] = useState<Panel>("graph");
  const [selected, setSelected] = useState("");
  const [sourceIndex, setSourceIndex] = useState(0);
  const [approved, setApproved] = useState<string[]>([]);
  const [assistant, setAssistant] = useState<AssistantState>(emptyAssistant);
  const records = useMemo(
    () => (business ? inspectedFields(business) : []),
    [business],
  );
  const fields = useMemo(
    () => records.filter((f) => f.source < stage),
    [records, stage],
  );
  const branches = useMemo(() => demoIndex(fields), [fields]);
  const allBranches = useMemo(() => demoIndex(records), [records]);
  const completeGraph = useMemo(
    () =>
      business
        ? demoGraph(
            business.name,
            allBranches,
            selected,
            undefined,
            business.relationships,
          )
        : { nodes: [], edges: [] },
    [business, allBranches, selected],
  );
  const graph = useMemo(
    () => shownGraph(completeGraph, branches),
    [completeGraph, branches],
  );
  const currentField = fields.find((f) => f.id === selected);
  const branch = branches.find((b) => selected.startsWith(b.id));
  const group = branch?.collections.find((g) => selected.startsWith(g.id));
  const card = group?.cards.find((c) => c.id === selected);
  const sources = business?.sources ?? [];
  const activeSource = business && sources[stage];
  const running = Boolean(activeSource);

  useEffect(() => {
    if (!running) return;
    const next = window.setTimeout(
      () => setStage(stage + 1),
      stage < 5 ? 720 : 475,
    );
    return () => window.clearTimeout(next);
  }, [running, stage, business]);

  function start(website: string) {
    const host = website
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    const sample = samples.find((candidate) => candidate.website === host);
    if (!sample) throw Error("Choose one of the two sample websites.");
    setBusiness(sample);
    setStage(0);
    setSelected("");
    setPanel("graph");
    setNewCompany(false);
    setApproved([]);
    setAssistant(emptyAssistant);
  }

  function select(id: string) {
    setSelected(id === "demo-company" ? "" : id);
    setPanel(id === "demo-company" ? "graph" : "record");
  }
  function showSource(index: number) {
    setSourceIndex(index);
    setPanel("source");
  }
  function open(which: Panel) {
    setPanel(which);
  }
  function approve(ids: string[]) {
    setApproved((current) => [...new Set([...current, ...ids])]);
  }

  let content: React.ReactNode;
  let section = "Knowledge";
  if (business && panel === "index") {
    section = "Index";
    content = <IndexTree branches={branches} onSelect={select} />;
  } else if (business && panel === "apps") {
    section = "Apps";
    content = (
      <DemoAssistant
        business={business}
        fields={fields}
        onRecord={select}
        state={assistant}
        setState={setAssistant}
        onApprove={approve}
      />
    );
  } else if (business && panel === "record") {
    const displayName =
      currentField?.label ?? card?.name ?? group?.name ?? branch?.name;
    content = (
      <div className="demo-drawer">
        <div className="record-glyph">
          <LayersIcon />
        </div>
        <p className="demo-path">
          {currentField?.path.slice(0, 3).join(" / ") ??
            [branch?.name, group?.name].filter(Boolean).join(" / ")}
        </p>
        <h2>{displayName}</h2>
        {currentField ? (
          <>
            <p className="demo-record-value">{currentField.value}</p>
            <dl className="demo-properties">
              <div>
                <dt>Review</dt>
                <dd>
                  {approved.includes(currentField.id)
                    ? "Approved"
                    : "Needs review"}
                </dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>
                  <button
                    className="text-button"
                    onClick={() => showSource(currentField.source)}
                  >
                    {sources[currentField.source].title}
                    <ChevronRightIcon />
                  </button>
                </dd>
              </div>
              <div>
                <dt>Field ID</dt>
                <dd>
                  <code>{currentField.id}</code>
                </dd>
              </div>
            </dl>
            <p className="demo-muted">{currentField.meaning}</p>
            {!approved.includes(currentField.id) && (
              <button
                className="studio-primary"
                onClick={() => approve([currentField.id])}
              >
                Approve sample value <ArrowRightIcon />
              </button>
            )}
            <button
              className="text-button demo-back"
              onClick={() => {
                const parent = branches
                  .flatMap((b) => b.collections.flatMap((g) => g.cards))
                  .find((c) => c.fields.some((f) => f.id === currentField.id));
                if (parent) select(parent.id);
              }}
            >
              Back to card
            </button>
          </>
        ) : (
          <ul className="demo-list">
            {(card
              ? card.fields.map((f) => ({
                  id: f.id,
                  name: f.label,
                  value: f.value,
                }))
              : (group?.cards ?? branch?.collections ?? []).map((entry) => ({
                  id: entry.id,
                  name: entry.name,
                  value: "",
                }))
            ).map((entry) => (
              <li key={entry.id}>
                <button onClick={() => select(entry.id)}>
                  <span>
                    {entry.name}
                    {entry.value && <small>{entry.value}</small>}
                  </span>
                  <ChevronRightIcon />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  } else if (business && panel === "source") {
    section = "Source";
    const source = sources[sourceIndex];
    content = (
      <div className="demo-drawer">
        <div className="record-glyph">
          {source.path === null ? <FileTextIcon /> : <GlobeIcon />}
        </div>
        <h2>{source.title}</h2>
        <p className="demo-muted">
          {source.url ??
            (source.path
              ? business.website + source.path
              : "Owner import · Private by default")}
        </p>
        {source.excerpt ? (
          <blockquote className="demo-chat">{source.excerpt}</blockquote>
        ) : (
          <p className="demo-muted">Fictional sample evidence</p>
        )}
        <ul className="demo-list">
          {fields
            .filter((f) => f.source === sourceIndex)
            .map((f) => (
              <li key={f.id}>
                <button onClick={() => select(f.id)}>
                  <span>
                    {f.label}
                    <small>{f.value}</small>
                  </span>
                  <ChevronRightIcon />
                </button>
              </li>
            ))}
        </ul>
      </div>
    );
  } else if (business && panel === "people") {
    section = "Contributors";
    content = (
      <div className="demo-drawer">
        <h2>Sources</h2>
        <ul className="demo-list">
          {sources.slice(0, stage).map((source, i) => (
            <li key={source.title}>
              <button onClick={() => showSource(i)}>
                <span>
                  {source.title}
                  <small>
                    {source.path === null
                      ? "Sample owner import"
                      : "Sample website"}
                  </small>
                </span>
                <ChevronRightIcon />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  } else if (business && panel === "questions") {
    section = "Questions";
    content = (
      <div className="demo-drawer">
        <h2>Review queue</h2>
        <p className="demo-muted">
          {fields.length - approved.length} sample values await review.
        </p>
        <ul className="demo-list">
          {fields
            .filter((f) => !approved.includes(f.id))
            .slice(0, 20)
            .map((f) => (
              <li key={f.id}>
                <button onClick={() => select(f.id)}>
                  {f.path.slice(2).join(" / ")}
                  <ChevronRightIcon />
                </button>
              </li>
            ))}
        </ul>
        <button className="text-button demo-back" onClick={() => open("index")}>
          Browse all fields <ArrowRightIcon />
        </button>
      </div>
    );
  }
  return (
    <div className="interactive-demo">
      <Studio
        name={business?.name ?? "Company brains"}
        companies={samples}
        role={preview ? "Draft preview" : "Demo owner"}
        panel={panel}
        onPanel={open}
        onFind={() => (business ? open("index") : setNewCompany(true))}
        onNew={() => setNewCompany(true)}
        onCompany={(id) => {
          const sample = samples.find((candidate) => candidate.id === id);
          if (sample && sample.id !== business?.id) start(sample.website);
        }}
        exampleHref="/demo/orders"
        homeHref="/welcome"
        appearance={appearance}
        drawer={
          content && (
            <Drawer section={section} onClose={() => open("graph")}>
              {content}
            </Drawer>
          )
        }
        overlay={
          newCompany && (
            <NewCompany
              onClose={() => setNewCompany(false)}
              simulation={{ samples, onScan: start }}
            />
          )
        }
      >
        <div className="map-region">
          <CanvasHeading
            title="Knowledge graph"
            status={
              activeSource
                ? activeSource.path === null
                  ? "Importing sample records"
                  : "Scanning sample website"
                : business
                  ? "Sample scan complete"
                  : "Interactive demo"
            }
            working={running}
            detail={
              business
                ? fields.length + " / 401 fields · " + stage + " sources"
                : preview
                  ? "Admin preview · " + samples[0].name
                  : "Choose a sample company"
            }
          />
          {business ? (
            <Graph
              dynamicLayout
              {...graph}
              selected={selected}
              onSelect={select}
              onFind={() => open("index")}
              theme={appearance.shade}
              label={business.name + " knowledge graph"}
            />
          ) : (
            <div className="demo-empty">
              <Share2Icon />
              <button
                className="studio-primary"
                onClick={() => setNewCompany(true)}
              >
                New company <ArrowRightIcon />
              </button>
            </div>
          )}
          {business && (
            <>
              {!running && (
                <div className="workspace-shortcuts">
                  {selected && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setSelected("");
                        open("graph");
                      }}
                    >
                      Full graph
                    </button>
                  )}
                  <button className="text-button" onClick={() => open("apps")}>
                    <Component1Icon />{" "}
                    {assistant.grant
                      ? "Open assistant"
                      : "Connect an assistant"}
                  </button>
                </div>
              )}
              <NodeLegend
                items={[
                  ["Company", "company"],
                  ["Function", "attribute"],
                  ["Collection", "rule"],
                  ["Card", "offer"],
                ]}
              />
            </>
          )}
          {activeSource && (
            <div className="scan-strip" role="status">
              <span className="scan-dot live" />
              <span>
                {activeSource.path
                  ? business!.website + activeSource.path
                  : activeSource.title}
              </span>
              <b>
                {stage + 1}/{sources.length}
              </b>
              <button onClick={() => setStage(sources.length)}>
                Skip to results
              </button>
            </div>
          )}
        </div>
      </Studio>
    </div>
  );
}
