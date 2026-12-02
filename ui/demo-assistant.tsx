"use client";

import type { Dispatch, SetStateAction } from "react";
import {
  ArrowRightIcon,
  CheckCircledIcon,
  ClipboardCopyIcon,
  Component1Icon,
  MagicWandIcon,
} from "@radix-ui/react-icons";
import type { DemoDefinition, DemoField } from "./demo-schema";

export type AssistantState = {
  selected: string[] | null;
  grant: string[] | null;
  ran: boolean;
  supplied: boolean;
};
export const emptyAssistant: AssistantState = {
  selected: null,
  grant: null,
  ran: false,
  supplied: false,
};

export function DemoAssistant({
  business,
  fields,
  onRecord,
  state,
  setState,
  onApprove,
}: {
  business: DemoDefinition;
  fields: DemoField[];
  onRecord: (id: string) => void;
  state: AssistantState;
  setState: Dispatch<SetStateAction<AssistantState>>;
  onApprove: (ids: string[]) => void;
}) {
  const { title, action, prompt, results, grants, skill } = business.scenario;
  const { grant, ran, supplied } = state;
  const selected = state.selected ?? grants.map((group) => group.title);
  const values = new Map(fields.map((field) => [field.id, field]));
  const ready = grants.every((group) =>
    group.fields.every((id) => values.has(id)),
  );
  const chosen = grants.filter((group) => grant?.includes(group.title));
  const allowed = new Set(chosen.flatMap((group) => group.fields));
  const shown = results.filter((result) =>
    result.fields.every((id) => allowed.has(id)),
  );
  const update = (patch: Partial<AssistantState>) =>
    setState((current) => ({ ...current, ...patch }));
  const cite = (id: string, label?: string) => (
    <button key={id} className="demo-citation" onClick={() => onRecord(id)}>
      {label ?? values.get(id)?.label}
    </button>
  );
  return (
    <div className="demo-drawer">
      <div className="record-glyph">
        <Component1Icon />
      </div>
      <h2>AI assistant</h2>
      <p className="demo-muted">Simulated connection · Read-only grant</p>
      {!grant ? (
        <>
          <h3>Approve context to share</h3>
          <div className="demo-grant-options">
            {grants.map((group) => (
              <label key={group.title}>
                <input
                  type="checkbox"
                  checked={selected.includes(group.title)}
                  disabled={!ready}
                  onChange={() =>
                    update({
                      selected: selected.includes(group.title)
                        ? selected.filter((name) => name !== group.title)
                        : [...selected, group.title],
                    })
                  }
                />
                {group.title}
              </label>
            ))}
          </div>
          <p className="demo-muted">
            {ready
              ? "Only selected records will be shared."
              : "Available when the sample scan and import finish."}
          </p>
          <button
            className="studio-primary"
            disabled={!ready || !selected.length}
            onClick={() => {
              onApprove(
                grants
                  .filter((group) => selected.includes(group.title))
                  .flatMap((group) => group.fields),
              );
              update({ grant: selected });
            }}
          >
            Approve &amp; connect <ArrowRightIcon />
          </button>
        </>
      ) : (
        <>
          <div className="demo-connection">
            <span>
              <CheckCircledIcon /> Connected · {chosen.length} selections
            </span>
            <button
              className="text-button"
              onClick={() =>
                update({ grant: null, ran: false, supplied: false })
              }
            >
              Disconnect
            </button>
          </div>
          <details className="demo-disclosure">
            <summary>What the assistant can read</summary>
            {chosen.map((group) => (
              <div key={group.title}>
                <strong>{group.title}</strong>
                <div className="demo-citations">
                  {group.fields.map((id) => cite(id))}
                </div>
              </div>
            ))}
          </details>
          <h3>{title}</h3>
          <div className="demo-chat">
            <p>
              <strong>You</strong>
            </p>
            <p>{prompt}</p>
          </div>
          {!ran ? (
            <button
              className="studio-primary"
              onClick={() => update({ ran: true })}
            >
              {action} <MagicWandIcon />
            </button>
          ) : (
            <article className="demo-answer" aria-live="polite">
              <h4>
                AI assistant <small>Simulated result</small>
              </h4>
              {skill && allowed.has(skill.field) && (
                <>
                  <div className="demo-skill">
                    <ClipboardCopyIcon />
                    <div>
                      <strong>{skill.title}</strong>
                      <br />
                      <small>Draft agent · UPBI Skill</small>
                    </div>
                  </div>
                  <ol>
                    {skill.steps.map((step, index) => (
                      <li key={index}>{step}</li>
                    ))}
                  </ol>
                  <div className="demo-citations">
                    {cite(skill.field, "View Skill source")}
                  </div>
                </>
              )}
              {shown.map((result) => (
                <section key={result.title}>
                  <h4>{result.title}</h4>
                  <p className="demo-result">
                    {result.text.replace(
                      /\{\{(fld_\d{4})\}\}/g,
                      (_match, id: string) =>
                        allowed.has(id) ? (values.get(id)?.value ?? "") : "",
                    )}
                  </p>
                  <div className="demo-citations">
                    {result.fields.map((id) => cite(id))}
                  </div>
                </section>
              ))}
              {!shown.length && !skill && (
                <p>Share more records to see the sample result.</p>
              )}
              {skill &&
                (allowed.has(skill.field) ? (
                  <>
                    <h4>Dry run</h4>
                    {supplied ? (
                      <p>
                        <strong>Draft ready for review.</strong> {skill.draft}
                      </p>
                    ) : (
                      <>
                        <p>
                          <strong>Needs input.</strong> {skill.question}
                        </p>
                        <button
                          className="studio-primary"
                          onClick={() => update({ supplied: true })}
                        >
                          {skill.answerLabel} <ArrowRightIcon />
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <p>Share the UPBI Skill to build and try the agent.</p>
                ))}
            </article>
          )}
        </>
      )}
    </div>
  );
}
