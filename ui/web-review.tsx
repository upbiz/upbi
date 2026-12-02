"use client";
import { useEffect, useState } from "react";
import {
  ArrowRightIcon,
  ArrowTopRightIcon,
  CheckIcon,
  ChevronRightIcon,
  Component1Icon,
  FileTextIcon,
  GlobeIcon,
  Link2Icon,
  LockClosedIcon,
  PersonIcon,
  PlusIcon,
  ReloadIcon,
} from "@radix-ui/react-icons";
import type { WebsiteBrain, WebRecord, WebPage } from "@/server/website/types";
import { assistantProviders } from "@/server/connections/catalog";
import { capabilities } from "@/server/auth/capabilities";
import { canRunWebsiteScan, websiteRoleLabel } from "@/server/website/types";
import { recordTitle } from "./site-model";
import type { Panel } from "./studio";
export type Action = (
  route: string,
  body?: Record<string, unknown>,
) => Promise<any>;
const contactQuestion = "How should a customer contact this company?";

function FindingSourceLink({ url }: { url: string | null }) {
  const source = url && URL.parse(url);
  if (!source || !["http:", "https:"].includes(source.protocol)) return null;
  return (
    <a href={source.href} target="_blank" rel="noreferrer">
      Open source · {source.hostname} <ArrowTopRightIcon />
    </a>
  );
}
export function RecordReview({
  brain: b,
  record: r,
  act,
  busy,
  question = false,
}: {
  brain: WebsiteBrain;
  record: WebRecord;
  act: Action;
  busy: boolean;
  question?: boolean;
}) {
  const owner = b.role === "owner",
    approved = r.approved;
  const hasConflict =
    approved &&
    r.findings.some((f) => f.status === "pending" && f.value !== r.value);
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(""),
    [source, setSource] = useState(""),
    [excerpt, setExcerpt] = useState("");
  const shared = b.grants
    .filter((g) => g.readRecordIds.includes(r.id))
    .map((g) => g.id);
  const [audience, setAudience] = useState<string[]>(shared);
  useEffect(() => {
    setAudience(
      b.grants.filter((g) => g.readRecordIds.includes(r.id)).map((g) => g.id),
    );
  }, [
    r.id,
    r.revision,
    b.grants.map((g) => g.id + g.readRecordIds.includes(r.id)).join("|"),
  ]);
  const decide = async (action: string, more: Record<string, unknown> = {}) => {
    const result = await act("review", {
      action,
      recordId: r.id,
      revision: r.revision,
      grantIds: r.visibility === "private" ? [] : audience,
      ...more,
    });
    return Boolean(result);
  };
  return (
    <>
      <div className="drawer-kicker">
        {question ? "Customer support" : r.kind}
      </div>
      <h2>{question ? contactQuestion : recordTitle(r)}</h2>
      <span className={"state-tag " + (approved ? "yes" : "")}>
        {approved ? <CheckIcon /> : <span className="amber-dot" />}
        {approved
          ? "Owner confirmed"
          : question && b.deferred
            ? "Left open"
            : r.findings.length
              ? "Awaiting review"
              : "Open question"}
      </span>
      {r.value && (
        <section className="sheet-section">
          <h3>{approved ? "Confirmed value" : "Suggested value"}</h3>
          <p className="record-value">{r.value}</p>
        </section>
      )}
      {hasConflict && (
        <span className="state-tag">
          <span className="amber-dot" /> Conflicting evidence
        </span>
      )}
      {owner && r.visibility === "private" && (
        <span
          className="state-tag"
          title="Private records stay inside this brain after approval."
        >
          <LockClosedIcon /> Private
        </span>
      )}
      {owner && r.visibility !== "private" && b.grants.length > 0 && (
        <fieldset className="audience-choices">
          <legend>Apps after approval</legend>
          {b.grants
            .filter(
              (g) =>
                ["Fact", "ICP"].includes(r.kind) ||
                g.readRecordIds.includes(r.id),
            )
            .map((g) => (
              <label key={g.id}>
                <input
                  type="checkbox"
                  checked={audience.includes(g.id)}
                  onChange={(e) =>
                    setAudience(
                      e.target.checked
                        ? [...audience, g.id]
                        : audience.filter((id) => id !== g.id),
                    )
                  }
                />
                {g.appName}
              </label>
            ))}
        </fieldset>
      )}
      {b.role !== "viewer" && (
        <div className="sheet-actions">
          <button
            className="studio-primary"
            onClick={() => setEditing(!editing)}
            disabled={busy}
          >
            {editing
              ? "Close editor"
              : owner
                ? approved
                  ? "Correct fact"
                  : question
                    ? "Clarify answer"
                    : "Enter a correction"
                : "Suggest a value"}
          </button>
          {question && owner && !approved && !b.deferred && (
            <button
              className="outline-button"
              disabled={busy}
              onClick={() => void decide("defer")}
            >
              Leave open
            </button>
          )}
        </div>
      )}
      {editing && b.role !== "viewer" && (
        <form
          className="studio-form inset-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await decide(owner ? "approve" : "suggest", {
                value,
                source,
                excerpt,
              })
            ) {
              setEditing(false);
              setValue("");
              setSource("");
              setExcerpt("");
            }
          }}
        >
          <label>
            {question ? "Answer" : "Value"}
            <textarea
              required
              maxLength={550}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoFocus
            />
          </label>
          <label>
            Source name
            <input
              required
              maxLength={110}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Company handbook"
            />
          </label>
          <label>
            Source excerpt
            <textarea
              required
              maxLength={2300}
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
            />
          </label>
          <label className="file-choice">
            <FileTextIcon /> Use a text document
            <input
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setSource(f.name.slice(0, 110));
                setExcerpt((await f.slice(0, 9000).text()).slice(0, 2300));
              }}
            />
          </label>
          <small>
            <LockClosedIcon /> Evidence visible to you and the owner.
          </small>
          <button className="studio-primary" disabled={busy}>
            {owner ? "Confirm value" : "Submit suggestion"}
            <ArrowRightIcon />
          </button>
        </form>
      )}
      {r.findings.length > 0 && (
        <section className="sheet-section">
          <h3>
            Evidence <span>{r.findings.length}</span>
          </h3>
          {r.findings.map((f) => (
            <article className="finding" key={f.id}>
              <div className="row-between">
                <b>{f.source}</b>
                <small>
                  {f.status === "accepted"
                    ? "Accepted"
                    : f.status === "dismissed"
                      ? "Dismissed"
                      : approved && f.value !== r.value
                        ? "Conflicting"
                        : "Pending"}
                </small>
              </div>
              <small>
                {f.author === "Website"
                  ? "Website"
                  : f.author + " · Private evidence"}
                {" · "}
                <time dateTime={f.at}>{f.at.slice(0, 10)}</time>
              </small>
              <p>{f.value}</p>
              <details>
                <summary>Source excerpt</summary>
                <blockquote>{f.excerpt}</blockquote>
                <FindingSourceLink url={f.url} />
              </details>
              {owner && f.status === "pending" && (
                <div className="sheet-actions">
                  <button
                    className="outline-button"
                    disabled={busy}
                    onClick={() => void decide("approve", { findingId: f.id })}
                  >
                    {approved ? "Approve change" : "Confirm fact"}
                  </button>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() => void decide("dismiss", { findingId: f.id })}
                  >
                    {approved ? "Keep current" : "Dismiss"}
                  </button>
                </div>
              )}
            </article>
          ))}
        </section>
      )}
    </>
  );
}
export function Contributors({
  brain: b,
  act,
  busy,
  select,
}: {
  brain: WebsiteBrain;
  act: Action;
  busy: boolean;
  select: (id: string) => void;
}) {
  const [proof, setProof] = useState<{ host: string; value: string } | null>(
    null,
  );
  const owner = b.role === "owner",
    pending = b.records.filter((r) =>
      r.findings.some((f) => f.status === "pending"),
    );
  return (
    <>
      <div className="drawer-kicker">Company access</div>
      <h2>Contributors</h2>
      <div className="role-card">
        <PersonIcon />
        <div>
          <b>
            {owner
              ? b.site
                ? "Verified owner"
                : "Workspace owner"
              : websiteRoleLabel[b.role]}
          </b>
          <p>
            {owner
              ? "Confirm facts, review suggestions, and give apps access."
              : b.role === "viewer"
                ? "Read approved company knowledge."
                : "Suggest facts and add evidence for the owner."}
          </p>
        </div>
      </div>
      {owner && (
        <a
          className="outline-button"
          href={"/workspace/" + encodeURIComponent(b.id) + "/team"}
        >
          <PersonIcon /> Manage team
        </a>
      )}
      {b.role === "contributor" && (
        <section className="sheet-section">
          <h3>{b.claimed ? "Claimed company" : "Unclaimed company"}</h3>
          {!b.claimed && (
            <>
              <button
                className="outline-button"
                onClick={async () => {
                  const res = await act("claim");
                  if (res) setProof(res.proof);
                }}
                disabled={busy}
              >
                Verify ownership
              </button>
              {proof && (
                <div className="dns-proof">
                  <small>DNS TXT name</small>
                  <code>{proof.host}</code>
                  <small>TXT value</small>
                  <code>{proof.value}</code>
                  <button
                    className="studio-primary"
                    onClick={() => void act("verify")}
                    disabled={busy}
                  >
                    Check DNS record
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
      <section className="sheet-section">
        <h3>
          {owner ? "Review queue" : "Visible suggestions"}{" "}
          <span>{pending.length}</span>
        </h3>
        {pending.map((r) => (
          <button className="sheet-row" key={r.id} onClick={() => select(r.id)}>
            <FileTextIcon />
            {recordTitle(r)}
            <ChevronRightIcon />
          </button>
        ))}
        {!pending.length && <p className="muted">No pending suggestions.</p>}
      </section>
      {b.role !== "viewer" && b.questionId && (
        <button className="outline-button" onClick={() => select(b.questionId)}>
          <PlusIcon /> Add a suggestion
        </button>
      )}
    </>
  );
}
export function SourcePanel({
  brain: b,
  page,
  act,
  busy,
  select,
}: {
  brain: WebsiteBrain;
  page: WebPage;
  act: Action;
  busy: boolean;
  select: (id: string) => void;
}) {
  const [url, setUrl] = useState(page.url);
  return (
    <>
      <div className="drawer-kicker">Source</div>
      <h2>{page.title}</h2>
      {
        <>
          <a
            className="source-url"
            href={page.url}
            target="_blank"
            rel="noreferrer"
          >
            {page.url}
            <ArrowTopRightIcon />
          </a>
          <span className="state-tag">{page.status}</span>
          {page.error && <p className="studio-error">{page.error}</p>}
          {page.excerpt && (
            <section className="sheet-section">
              <h3>Source excerpt</h3>
              <blockquote>{page.excerpt}</blockquote>
            </section>
          )}
          <section className="sheet-section">
            <h3>Linked knowledge</h3>
            {b.records
              .filter((r) => r.findings.some((f) => f.url === page.url))
              .map((r) => (
                <button
                  className="sheet-row"
                  key={r.id}
                  onClick={() => select(r.id)}
                >
                  <Link2Icon />
                  {recordTitle(r)}
                  <ChevronRightIcon />
                </button>
              ))}
          </section>
        </>
      }
      {canRunWebsiteScan(b.role) && (
        <form
          className="studio-form sheet-section"
          onSubmit={async (e) => {
            e.preventDefault();
            await act("rescan", { scope: "page", website: url });
          }}
        >
          <label>
            Page URL
            <input
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="company.com/contact"
            />
          </label>
          <button
            className="outline-button"
            disabled={
              busy ||
              b.pages.some((p) => ["queued", "reading"].includes(p.status))
            }
          >
            <GlobeIcon />
            Scan a page
          </button>
        </form>
      )}
    </>
  );
}
export function AppPanel({
  brain: b,
  act,
  busy,
  onPanel,
}: {
  brain: WebsiteBrain;
  act: Action;
  busy: boolean;
  onPanel: (p: Panel) => void;
}) {
  const owner = b.role === "owner",
    g = b.grants[0],
    org = b.records.find((r) => r.id === b.id);
  const [choosing, setChoosing] = useState(false),
    [ids, setIds] = useState<string[]>([b.id]),
    [days, setDays] = useState(14),
    [answer, setAnswer] = useState<{ known: boolean; answer: string } | null>(
      null,
    ),
    [readError, setReadError] = useState(""),
    [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let stop = false;
    setAnswer(null);
    setReadError("");
    if (owner && g)
      fetch("/onboarding/brains/" + b.id + "/answer", { cache: "no-store" })
        .then(async (res) => {
          const data = await res.json();
          if (!res.ok)
            throw Error(
              res.status === 401
                ? "This browser has no active Support connection."
                : data.error?.message,
            );
          if (!stop) setAnswer(data);
        })
        .catch((err) => {
          if (!stop) setReadError(err.message);
        });
    return () => {
      stop = true;
    };
  }, [
    owner,
    g?.id,
    b.id,
    b.records.map((r) => r.revision + ":" + r.approved).join("|"),
    refresh,
  ]);
  return (
    <>
      <h2>Apps &amp; assistants</h2>
      <div className="assistant-cards" aria-label="AI assistants">
        {assistantProviders.map((name) => {
          const grants =
            b.assistantGrants?.filter((grant) => grant.name === name) ?? [];
          const href =
            "/consent/grants?" +
            new URLSearchParams({ assistant: name, brain: b.id });
          return (
            <section key={name} className="assistant-card" aria-label={name}>
              <div className="row-between">
                <h3>{name}</h3>
                <span className={"state-tag" + (grants.length ? " yes" : "")}>
                  {grants.length
                    ? "Connected"
                    : owner
                      ? "Available"
                      : "Owner access"}
                </span>
              </div>
              {owner && (
                <a
                  className="outline-button"
                  href={href + (grants.length ? "" : "#register-assistant")}
                >
                  {grants.length ? "Manage " : "Connect "}
                  {name} <ArrowRightIcon />
                </a>
              )}
              {grants.map((grant) => (
                <div className="assistant-grant" key={grant.id}>
                  <span>
                    {grant.recordCount} selected records · Expires{" "}
                    {new Date(grant.expiresAt).toISOString().slice(0, 10)}
                  </span>
                  <ul>
                    {grant.scopes
                      .filter((scope) => Object.hasOwn(capabilities, scope))
                      .map((scope) => (
                        <li key={scope}>
                          {capabilities[scope as keyof typeof capabilities]}
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </section>
          );
        })}
      </div>
      <section className="sheet-section">
        <h3>Reference app</h3>
        <div className="role-card">
          <Component1Icon />
          <div>
            <b>Support</b>
            <p>
              {g
                ? "Read only · expires " +
                  new Date(g.expiresAt).toLocaleDateString()
                : owner
                  ? "No active grant"
                  : "Owner authorization required"}
            </p>
          </div>
        </div>
      </section>
      <section className="sheet-section">
        <h3>App preview</h3>
        <p className="question-line">{contactQuestion}</p>
        {owner && g ? (
          <>
            <small>Without a shared contact answer</small>
            <blockquote>
              I don’t have approved contact instructions for this company.
            </blockquote>
            <small>Current answer · published API</small>
            <blockquote className={answer?.known ? "confirmed-answer" : ""}>
              {readError || answer?.answer || "Reading grant…"}
            </blockquote>
            <button
              className="text-button"
              onClick={() => setRefresh((x) => x + 1)}
            >
              <ReloadIcon /> Refresh answer
            </button>
          </>
        ) : (
          <p className="muted">
            {owner
              ? "Authorize Support to preview its answer."
              : "The owner can authorize a Support preview."}
          </p>
        )}
      </section>
      <div className="sheet-actions">
        {canRunWebsiteScan(b.role) && (
          <button className="outline-button" onClick={() => onPanel("source")}>
            <Link2Icon /> Connect a source
          </button>
        )}
        {owner && (
          <button
            className="studio-primary"
            onClick={() => {
              setChoosing(!choosing);
              setIds(g?.readRecordIds ?? [b.id]);
            }}
          >
            {g ? "Edit app access" : "Give an app access"}
          </button>
        )}
      </div>
      {choosing && (
        <form
          className="studio-form inset-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act("grant", { recordIds: ids, days }))
              setChoosing(false);
          }}
        >
          <h3>Share with Support</h3>
          <fieldset className="audience-choices">
            <legend>Approved records</legend>
            {b.records
              .filter((r) => r.approved)
              .map((r) => (
                <label key={r.id}>
                  <input
                    type="checkbox"
                    disabled={r.id === b.id}
                    checked={ids.includes(r.id)}
                    onChange={(e) =>
                      setIds(
                        e.target.checked
                          ? [...ids, r.id]
                          : ids.filter((id) => id !== r.id),
                      )
                    }
                  />
                  {recordTitle(r)}
                </label>
              ))}
          </fieldset>
          {!org?.approved && (
            <p className="muted">Confirm the company name to issue a grant.</p>
          )}
          <label>
            Grant duration
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {[7, 14, 30].map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </select>
          </label>
          <button className="studio-primary" disabled={busy || !org?.approved}>
            Authorize Support
          </button>
        </form>
      )}
      {g && (
        <section className="sheet-section">
          <h3>
            Granted records <span>{g.readRecordIds.length}</span>
          </h3>
          {b.records
            .filter((r) => g.readRecordIds.includes(r.id))
            .map((r) => (
              <p className="grant-record" key={r.id}>
                <CheckIcon />
                {recordTitle(r)}
              </p>
            ))}
          <button
            className="text-button"
            disabled={busy}
            onClick={() => void act("revoke", { grantId: g.id })}
          >
            Revoke access
          </button>
        </section>
      )}
    </>
  );
}
