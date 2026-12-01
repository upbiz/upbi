"use client";
import { useState } from "react";
type Brain = {
  id: string;
  name: string;
  records: {
    id: string;
    label: string;
    privateSource: boolean;
    revision: number;
    summary: string | null;
  }[];
};
export function BrainSelection({ brains }: { brains: Brain[] }) {
  const [id, select] = useState(brains[0]?.id || "");
  const brain = brains.find((b) => b.id === id);
  return (
    <>
      <label htmlFor="grant-brain">Company brain</label>
      <select
        name="brain"
        id="grant-brain"
        required
        value={id}
        onChange={(e) => select(e.target.value)}
      >
        {brains.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      {brain && (
        <fieldset key={id}>
          <legend>Shared company records</legend>
          {brain.records.length ? (
            brain.records.map((r) => (
              <label key={r.id}>
                <input type="checkbox" name="record" value={r.id} />
                <input
                  type="hidden"
                  name={"revision:" + r.id}
                  value={r.revision}
                />
                <span>
                  {r.label}
                  {r.summary && r.summary !== r.label && (
                    <small className="id-detail">{r.summary}</small>
                  )}
                  {r.privateSource && (
                    <small className="id-detail">
                      Approved summary · revision {r.revision} · source stays
                      private
                    </small>
                  )}
                </span>
              </label>
            ))
          ) : (
            <p>No approved records are available to share.</p>
          )}
        </fieldset>
      )}
    </>
  );
}
