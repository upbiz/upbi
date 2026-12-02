"use client";

import { ChevronRightIcon } from "@radix-ui/react-icons";
import { branchContains, type Branch, type GraphField } from "./demo-graph";

export function KnowledgeTree({
  branches,
  selected,
  query,
  onSelect,
}: {
  branches: Branch[];
  selected: string;
  query: string;
  onSelect: (id: string) => void;
}) {
  const search = query.trim().toLowerCase();
  const matches = (field: GraphField, branch: Branch) =>
    [field.id, field.label, branch.name, ...field.path, field.value]
      .join(" ")
      .toLowerCase()
      .includes(search);
  if (search) {
    const fields = branches.flatMap((branch) =>
      branch.collections.flatMap((group) =>
        group.cards.flatMap((card) =>
          card.fields
            .filter((field) => matches(field, branch))
            .map((field) => ({
              field,
              path: [branch.name, group.name, card.name].join(" / "),
            })),
        ),
      ),
    );
    return fields.length ? (
      <ul className="demo-list">
        {fields.map(({ field, path }) => (
          <li key={field.id}>
            <button onClick={() => onSelect(field.id)}>
              <span>
                {field.label}
                <small>{path}</small>
              </span>
              <ChevronRightIcon />
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className="quiet">No matching knowledge.</p>
    );
  }
  return branches.map((branch) => (
    <details
      className="demo-disclosure"
      key={branch.id}
      open={
        branchContains(branch, selected) ||
        branch.collections.some((group) =>
          group.cards.some((card) =>
            card.fields.some((field) => field.id === selected),
          ),
        ) ||
        undefined
      }
    >
      <summary>{branch.name}</summary>
      {!branch.collections.length && <p className="quiet">No records yet.</p>}
      {branch.collections.map((group) => (
        <details
          className="demo-disclosure"
          key={group.id}
          open={
            selected === group.id ||
            selected.startsWith(group.id + "/") ||
            group.cards.some((card) =>
              card.fields.some((field) => field.id === selected),
            ) ||
            undefined
          }
        >
          <summary>{group.name}</summary>
          {group.cards.map((card) => (
            <details
              className="demo-disclosure"
              key={card.id}
              open={
                selected === card.id ||
                card.fields.some((field) => field.id === selected) ||
                undefined
              }
            >
              <summary>{card.name}</summary>
              <ul className="demo-list">
                {card.fields.map((field) => (
                  <li key={field.id}>
                    <button
                      onClick={() => onSelect(field.id)}
                      aria-current={selected === field.id ? "true" : undefined}
                    >
                      {field.label}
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
  ));
}
