"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { canRunWebsiteScan, type WebsiteBrain } from "@/server/website/types";

const hasWork = (brain: WebsiteBrain | null) =>
  Boolean(
    brain?.pages.some(
      ({ status }) => status === "queued" || status === "reading",
    ),
  );

export function useWebsiteBrain(
  initial: WebsiteBrain | null,
  watchSources: boolean,
) {
  const [brain, setBrain] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scanError, setScanError] = useState("");
  const [retry, setRetry] = useState(0);
  const mutation = useRef(0);
  const currentId = useRef(initial?.id);
  const id = brain?.id;
  const run = brain?.run;
  const scanning = hasWork(brain);
  const assistantMode = brain?.scanMode === "assistant";
  const observeScan =
    assistantMode || (brain ? !canRunWebsiteScan(brain.role) : false);

  const refresh = useCallback(async (id: string) => {
    const seq = mutation.current;
    const res = await fetch("/onboarding/brains/" + encodeURIComponent(id), {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (id === currentId.current && seq === mutation.current)
      setBrain(data.brain);
  }, []);

  useEffect(() => {
    if (!id || !scanning || observeScan) return;
    const ctl = new AbortController();
    setScanError("");
    (async () => {
      try {
        while (!ctl.signal.aborted) {
          const seq = mutation.current;
          const res = await fetch(
            "/onboarding/brains/" + encodeURIComponent(id) + "/next",
            {
              method: "POST",
              signal: ctl.signal,
            },
          );
          const data = await res.json();
          if (!res.ok) throw Error(data.error?.message ?? "Scan interrupted.");
          if (ctl.signal.aborted || currentId.current !== id) return;
          const next: WebsiteBrain = data.brain;
          if (next.run !== run) return;
          if (seq === mutation.current) setBrain(next);
          else await refresh(id);
          if (!hasWork(next)) return;
          if (next.pages.some(({ status }) => status === "reading"))
            await new Promise((resolve) => setTimeout(resolve, 650));
        }
      } catch (e) {
        if (!ctl.signal.aborted) setScanError((e as Error).message);
      }
    })();
    return () => ctl.abort();
  }, [id, run, scanning, retry, refresh, observeScan]);

  useEffect(() => {
    if (!id || !(scanning ? observeScan : watchSources && !busy)) return;
    const timer = setInterval(
      () => void refresh(id).catch(() => undefined),
      scanning ? 5000 : 12000,
    );
    return () => clearInterval(timer);
  }, [id, watchSources, scanning, busy, refresh, observeScan]);

  async function act(route: string, body?: Record<string, unknown>) {
    if (!id) return null;
    mutation.current++;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        "/onboarding/brains/" + encodeURIComponent(id) + "/" + route,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body ?? {}),
        },
      );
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
  }

  function replaceBrain(next: WebsiteBrain) {
    mutation.current++;
    currentId.current = next.id;
    setBrain(next);
    setBusy(false);
    setError("");
    setScanError("");
  }

  return {
    brain,
    act,
    replaceBrain,
    busy,
    error,
    setError,
    scanError,
    scanning,
    assistantMode,
    retryScan: () => setRetry((n) => n + 1),
  };
}
