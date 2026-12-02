import { env as serverEnv } from "node:process";
import { z } from "zod";
import type { Candidate } from "../website/extract";
import {
  MAX_CANDIDATES,
  MAX_EXCERPT_CHARS,
  type ExtractionFailure,
  type ExtractionInput,
  type ExtractionOptions,
  type ExtractionResult,
  type TokenUsage,
} from "./types";
import {
  keyNames,
  object,
  providerRequest,
  readGeneration,
  readUsage,
} from "./wire";

export type {
  ModelProvider,
  ExtractionInput,
  ExtractionOptions,
  ExtractionResult,
  ExtractionFailure,
  TokenUsage,
} from "./types";
export { MAX_CANDIDATES, MAX_EXCERPT_CHARS, MAX_OUTPUT_TOKENS } from "./types";

const maxResponseBytes = 160 * 1024;
const observations = z.strictObject({
  observations: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[a-z0-9-]{1,90}$/),
        kind: z.enum(["Offering", "Location", "Fact"]),
        label: z.string().trim().min(1).max(120),
        value: z.string().trim().min(1).max(450),
        quote: z.string().trim().min(4).max(600),
      }),
    )
    .max(MAX_CANDIDATES),
});

function candidates(text: string, excerpt: string): Candidate[] {
  const rows = observations.parse(JSON.parse(text)).observations;
  const found = new Map<string, Candidate>();
  for (const row of rows) {
    const key = `model:${row.kind}:${row.key}`;
    if (excerpt.includes(row.quote) && !found.has(key)) {
      found.set(key, {
        key,
        kind: row.kind,
        label: row.label,
        value: row.value,
        excerpt: row.quote,
      });
    }
  }
  return [...found.values()];
}

function requestId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_.:+/=\-]{1,180}$/.test(value)
    ? value
    : null;
}

async function readLimited(
  response: Response,
): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("empty_response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > maxResponseBytes)
      throw new Error("response_too_large");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) throw new Error("response_too_large");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const decoder = new TextDecoder();
  return object(
    JSON.parse(
      chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") +
        decoder.decode(),
    ),
  );
}

function usableUrl(value: string): boolean {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function httpFailure(status: number): ExtractionFailure {
  if (status === 401 || status === 403) return "authentication_failed";
  if (status === 429) return "rate_limited";
  return "provider_error";
}

/** One outbound attempt. The caller owns booking, retries, and settlement. */
export async function extractWithProvider(
  input: ExtractionInput,
  options: ExtractionOptions = {},
): Promise<ExtractionResult> {
  let dispatched = false;
  let httpStatus: number | null = null;
  let providerRequestId: string | null = null;
  let usage: TokenUsage | null = null;
  const fail = (reason: ExtractionFailure): ExtractionResult => ({
    ok: false,
    dispatched,
    reason,
    httpStatus,
    providerRequestId,
    usage,
  });
  if (
    !Object.hasOwn(keyNames, input.provider) ||
    typeof input.model !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,100}$/.test(input.model) ||
    !usableUrl(input.url) ||
    typeof input.excerpt !== "string"
  )
    return fail("invalid_input");
  const excerpt = input.excerpt.slice(0, MAX_EXCERPT_CHARS);
  if (!excerpt.trim()) return fail("invalid_input");
  const key = (options.env ?? serverEnv)[keyNames[input.provider]]?.trim();
  if (!key || /[\r\n]/.test(key)) return fail("not_configured");
  const timeout = AbortSignal.timeout(20_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  if (signal.aborted) return fail("aborted");
  const request = providerRequest(
    input.provider,
    input.model,
    JSON.stringify({ url: input.url, excerpt }),
    key,
  );
  let response: Response;
  try {
    dispatched = true;
    response = await (options.fetch ?? fetch)(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      redirect: "error",
      cache: "no-store",
      signal,
    });
  } catch {
    return fail(signal.aborted ? "aborted" : "network_error");
  }
  httpStatus = response.status;
  providerRequestId =
    requestId(response.headers.get("x-request-id")) ??
    requestId(response.headers.get("request-id")) ??
    requestId(response.headers.get("x-goog-request-id"));
  let payload: Record<string, unknown>;
  try {
    payload = await readLimited(response);
  } catch {
    if (signal.aborted) return fail("aborted");
    return fail(response.ok ? "invalid_output" : httpFailure(response.status));
  }
  providerRequestId ??= requestId(
    input.provider === "gemini" ? payload.responseId : payload.id,
  );
  usage = readUsage(input.provider, payload);
  if (!response.ok) return fail(httpFailure(response.status));
  const generation = readGeneration(input.provider, payload);
  if ("reason" in generation) return fail(generation.reason);
  if (!usage) return fail("usage_unavailable");
  try {
    return {
      ok: true,
      dispatched: true,
      candidates: candidates(generation.text, excerpt),
      httpStatus,
      providerRequestId,
      usage,
    };
  } catch {
    return fail("invalid_output");
  }
}
