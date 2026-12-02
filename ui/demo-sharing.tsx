"use client";

import { useState } from "react";
import { Link2Icon } from "@radix-ui/react-icons";

export function DemoSharing({
  demo,
  revision,
}: {
  demo: string;
  revision: number;
}) {
  const [links, setLinks] = useState<{ id: string; expires: string }[] | null>(
    null,
  );
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function change(action: "create" | "list" | "revoke", link?: string) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch("/api/demo-editor/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo, action, link, revision }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw Error(payload.error?.message ?? "Unable to update demo links.");
      setLinks(payload.links);
      if (payload.url) setUrl(payload.url);
      if (action === "revoke") {
        setUrl("");
        setStatus("Share link revoked.");
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="demo-admin-json">
      <summary>Share an unlisted link</summary>
      <p>
        This link shares the saved revision for 30 days. A signed-in recipient
        can accept it into their own workspace.
      </p>
      <div className="set-actions">
        <button
          className="set-button"
          disabled={busy}
          onClick={() => void change("create")}
        >
          <Link2Icon /> Create share link
        </button>
        <button
          className="set-button"
          disabled={busy}
          onClick={() => void change("list")}
        >
          List active links
        </button>
      </div>
      {url && (
        <label className="demo-admin-block">
          Copy this share link
          <input value={url} readOnly onFocus={(e) => e.target.select()} />
        </label>
      )}
      {links &&
        (links.length ? (
          <ul className="demo-share-list">
            {links.map((link) => (
              <li key={link.id}>
                <span>
                  Expires {new Date(link.expires).toLocaleDateString()}
                </span>
                <button
                  className="set-button compact"
                  disabled={busy}
                  onClick={() => void change("revoke", link.id)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No active links.</p>
        ))}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
