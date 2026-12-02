import {
  extractionSchema,
  instructions,
  MAX_OUTPUT_TOKENS,
  type ModelProvider,
  type TokenUsage,
} from "./types";

export const keyNames = {
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
} as const;

export function providerRequest(
  provider: ModelProvider,
  model: string,
  data: string,
  key: string,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  switch (provider) {
    case "gemini":
      headers["x-goog-api-key"] = key;
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        headers,
        body: {
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: "user", parts: [{ text: data }] }],
          generationConfig: {
            candidateCount: 1,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            responseMimeType: "application/json",
            responseJsonSchema: extractionSchema,
          },
        },
      };
    case "openai":
      headers.Authorization = `Bearer ${key}`;
      return {
        url: "https://api.openai.com/v1/responses",
        headers,
        body: {
          model,
          store: false,
          instructions,
          input: [{ role: "user", content: data }],
          max_output_tokens: MAX_OUTPUT_TOKENS,
          text: {
            format: {
              type: "json_schema",
              name: "website_observations",
              schema: extractionSchema,
              strict: true,
            },
          },
        },
      };
    case "anthropic":
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers,
        body: {
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: instructions,
          messages: [{ role: "user", content: data }],
          output_config: {
            format: { type: "json_schema", schema: extractionSchema },
          },
        },
      };
  }
}

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function objects(value: unknown) {
  return Array.isArray(value) ? value.map(object) : [];
}

const validCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function usage(
  input: unknown,
  output: unknown,
  total: unknown,
  cached?: unknown,
  written?: unknown,
  reasoning?: unknown,
): TokenUsage | null {
  if (!validCount(input) || !validCount(output)) return null;
  const combined = input + output;
  if (!validCount(combined) || (total != null && combined !== total))
    return null;
  if (cached != null && (!validCount(cached) || cached > input)) return null;
  if (
    written != null &&
    (!validCount(written) ||
      written > input - (cached == null ? 0 : (cached as number)))
  )
    return null;
  if (reasoning != null && (!validCount(reasoning) || reasoning > output))
    return null;
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: combined,
    cachedInputTokens: validCount(cached) ? cached : null,
    cacheWriteInputTokens: validCount(written) ? written : null,
    reasoningTokens: validCount(reasoning) ? reasoning : null,
  };
}

function optionalCount(value: unknown): number {
  // NaN propagates invalid metadata through the sum, which usage() rejects.
  return value == null ? 0 : validCount(value) ? value : NaN;
}

export function readUsage(
  provider: ModelProvider,
  payload: Record<string, unknown>,
): TokenUsage | null {
  const u = object(payload.usage);
  switch (provider) {
    case "openai":
      return usage(
        u.input_tokens,
        u.output_tokens,
        u.total_tokens,
        object(u.input_tokens_details).cached_tokens,
        null,
        object(u.output_tokens_details).reasoning_tokens,
      );
    case "anthropic": {
      // Anthropic reports uncached input, reads and writes as separate counts.
      if (!validCount(u.input_tokens)) return null;
      const input =
        u.input_tokens +
        optionalCount(u.cache_read_input_tokens) +
        optionalCount(u.cache_creation_input_tokens);
      return usage(
        input,
        u.output_tokens,
        null,
        u.cache_read_input_tokens,
        u.cache_creation_input_tokens,
      );
    }
    case "gemini": {
      const g = object(payload.usageMetadata);
      if (!validCount(g.promptTokenCount)) return null;
      const input =
        g.promptTokenCount + optionalCount(g.toolUsePromptTokenCount);
      // The total includes model thoughts and candidate text. A blocked response
      // may report only prompt and total; their difference is still exact usage.
      let output: number;
      if (validCount(g.totalTokenCount)) {
        output = g.totalTokenCount - input;
        const knownOutput =
          optionalCount(g.candidatesTokenCount) +
          optionalCount(g.thoughtsTokenCount);
        if (!validCount(knownOutput) || knownOutput > output) return null;
        if (
          g.candidatesTokenCount != null &&
          g.thoughtsTokenCount != null &&
          knownOutput !== output
        )
          return null;
      } else {
        if (!validCount(g.candidatesTokenCount)) return null;
        output = g.candidatesTokenCount + optionalCount(g.thoughtsTokenCount);
      }
      return usage(
        input,
        output,
        g.totalTokenCount,
        g.cachedContentTokenCount,
        null,
        g.thoughtsTokenCount,
      );
    }
  }
}

type Generation =
  { text: string } | { reason: "refused" | "incomplete" | "invalid_output" };

function joinText(parts: Record<string, unknown>[]): Generation {
  const text = parts
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
  return text ? { text } : { reason: "invalid_output" };
}

export function readGeneration(
  provider: ModelProvider,
  payload: Record<string, unknown>,
): Generation {
  switch (provider) {
    case "gemini": {
      const block = object(payload.promptFeedback).blockReason;
      if (block && block !== "BLOCK_REASON_UNSPECIFIED")
        return { reason: "refused" };
      const candidates = objects(payload.candidates);
      if (candidates.length !== 1) return { reason: "invalid_output" };
      const candidate = candidates[0];
      if (
        [
          "SAFETY",
          "BLOCKLIST",
          "PROHIBITED_CONTENT",
          "SPII",
          "RECITATION",
          "IMAGE_SAFETY",
        ].includes(String(candidate.finishReason))
      )
        return { reason: "refused" };
      if (candidate.finishReason !== "STOP") return { reason: "incomplete" };
      return joinText(
        objects(object(candidate.content).parts).filter(
          (p) => p.thought !== true,
        ),
      );
    }
    case "openai": {
      const parts = objects(payload.output)
        .filter((o) => o.type === "message")
        .flatMap((m) => objects(m.content));
      if (
        parts.some((p) => p.type === "refusal") ||
        object(payload.incomplete_details).reason === "content_filter"
      )
        return { reason: "refused" };
      if (payload.status !== "completed") return { reason: "incomplete" };
      return joinText(parts.filter((p) => p.type === "output_text"));
    }
    case "anthropic":
      if (payload.stop_reason === "refusal") return { reason: "refused" };
      if (payload.stop_reason !== "end_turn") return { reason: "incomplete" };
      return joinText(
        objects(payload.content).filter((p) => p.type === "text"),
      );
  }
}
