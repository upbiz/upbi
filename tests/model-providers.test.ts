import assert from "node:assert/strict";
import test from "node:test";
import {
  extractWithProvider,
  MAX_CANDIDATES,
  MAX_EXCERPT_CHARS,
  MAX_OUTPUT_TOKENS,
  type ModelProvider,
} from "../server/model-providers";

const providers: ModelProvider[] = ["gemini", "openai", "anthropic"];
const page = {
  url: "https://example.test/daybreak",
  excerpt: "Daybreak serves groups of 10 or more at Market Kitchen.",
};
const row = {
  key: "market-minimum",
  kind: "Fact",
  label: "Group minimum",
  value: "10 guests",
  quote: "groups of 10 or more",
};
const env = {
  GEMINI_API_KEY: "fixture-google",
  OPENAI_API_KEY: "fixture-openai",
  ANTHROPIC_API_KEY: "fixture-anthropic",
};
const request = (provider: ModelProvider) => ({
  ...page,
  provider,
  model: "fixture-model",
});
const read =
  (payload: unknown, status = 200): typeof fetch =>
  async () =>
    Response.json(payload, { status });

function frame(provider: ModelProvider, text: string) {
  switch (provider) {
    case "gemini":
      return {
        responseId: "gemini_fixture",
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [{ thought: true, text: "private thought" }, { text }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 111,
          candidatesTokenCount: 15,
          thoughtsTokenCount: 3,
          cachedContentTokenCount: 9,
          totalTokenCount: 129,
        },
      };
    case "openai":
      return {
        id: "resp_fixture",
        status: "completed",
        output: [
          { type: "reasoning" },
          { type: "message", content: [{ type: "output_text", text }] },
        ],
        usage: {
          input_tokens: 111,
          input_tokens_details: { cached_tokens: 9 },
          output_tokens: 18,
          output_tokens_details: { reasoning_tokens: 3 },
          total_tokens: 129,
        },
      };
    case "anthropic":
      return {
        id: "msg_fixture",
        stop_reason: "end_turn",
        content: [
          { type: "thinking", thinking: "private thought" },
          { type: "text", text },
        ],
        usage: {
          input_tokens: 100,
          cache_read_input_tokens: 9,
          cache_creation_input_tokens: 2,
          output_tokens: 18,
        },
      };
  }
}

for (const provider of providers) {
  test(`${provider} sends bounded structured data and returns source-linked observations with inclusive usage`, async () => {
    let calls = 0;
    const fixture: typeof fetch = async (url, options) => {
      calls++;
      const headers = new Headers(options?.headers);
      const body = JSON.parse(String(options?.body));
      assert.ok(
        !String(options?.body).includes("fixture-google") &&
          !String(options?.body).includes("fixture-openai") &&
          !String(options?.body).includes("fixture-anthropic"),
      );
      assert.equal(options?.redirect, "error");
      assert.equal(options?.method, "POST");
      switch (provider) {
        case "gemini":
          assert.equal(
            String(url),
            "https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent",
          );
          assert.equal(headers.get("x-goog-api-key"), env.GEMINI_API_KEY);
          assert.equal(
            body.generationConfig.responseMimeType,
            "application/json",
          );
          assert.equal(
            body.generationConfig.responseJsonSchema.additionalProperties,
            false,
          );
          assert.equal(
            body.generationConfig.maxOutputTokens,
            MAX_OUTPUT_TOKENS,
          );
          assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), page);
          break;
        case "openai":
          assert.equal(String(url), "https://api.openai.com/v1/responses");
          assert.equal(
            headers.get("Authorization"),
            "Bearer " + env.OPENAI_API_KEY,
          );
          assert.equal(body.text.format.strict, true);
          assert.equal(body.text.format.schema.additionalProperties, false);
          assert.equal(body.store, false);
          assert.equal(body.max_output_tokens, MAX_OUTPUT_TOKENS);
          assert.deepEqual(JSON.parse(body.input[0].content), page);
          break;
        case "anthropic":
          assert.equal(String(url), "https://api.anthropic.com/v1/messages");
          assert.equal(headers.get("x-api-key"), env.ANTHROPIC_API_KEY);
          assert.equal(headers.get("anthropic-version"), "2023-06-01");
          assert.equal(body.output_config.format.type, "json_schema");
          assert.equal(
            body.output_config.format.schema.additionalProperties,
            false,
          );
          assert.equal(body.max_tokens, MAX_OUTPUT_TOKENS);
          assert.deepEqual(JSON.parse(body.messages[0].content), page);
          break;
      }
      const generated = JSON.stringify({
        observations: [
          row,
          row,
          { ...row, key: "invented", quote: "unsubstantiated claim" },
        ],
      });
      return Response.json(frame(provider, generated), {
        headers: { "x-request-id": "fixture_request_id" },
      });
    };
    const result = await extractWithProvider(request(provider), {
      env,
      fetch: fixture,
    });
    assert.ok(result.ok);
    assert.equal(calls, 1);
    assert.equal(result.providerRequestId, "fixture_request_id");
    assert.equal(result.dispatched, true);
    assert.deepEqual(result.candidates, [
      {
        key: "model:Fact:market-minimum",
        kind: "Fact",
        label: row.label,
        value: row.value,
        excerpt: row.quote,
      },
    ]);
    assert.deepEqual(result.usage, {
      inputTokens: 111,
      outputTokens: 18,
      totalTokens: 129,
      cachedInputTokens: 9,
      cacheWriteInputTokens: provider === "anthropic" ? 2 : null,
      reasoningTokens: provider === "anthropic" ? null : 3,
    });
  });

  test(`${provider} retains metering for refusals, partial output and invalid evidence shapes`, async () => {
    const base = frame(provider, JSON.stringify({ observations: [] }));
    const blocked =
      provider === "gemini"
        ? { promptFeedback: { blockReason: "SAFETY" }, candidates: [] }
        : provider === "anthropic"
          ? { stop_reason: "refusal" }
          : {
              output: [
                {
                  type: "message",
                  content: [{ type: "refusal", refusal: "fixture" }],
                },
              ],
            };
    const incomplete =
      provider === "gemini"
        ? { candidates: [{ finishReason: "MAX_TOKENS" }] }
        : provider === "anthropic"
          ? { stop_reason: "max_tokens" }
          : {
              status: "incomplete",
              incomplete_details: { reason: "max_output_tokens" },
            };
    for (const [body, expected] of [
      [{ ...base, ...blocked }, "refused"],
      [{ ...base, ...incomplete }, "incomplete"],
      [
        frame(
          provider,
          JSON.stringify({ observations: Array(MAX_CANDIDATES + 1).fill(row) }),
        ),
        "invalid_output",
      ],
      [
        frame(
          provider,
          JSON.stringify({ observations: [{ ...row, extra: "unpublished" }] }),
        ),
        "invalid_output",
      ],
      [frame(provider, "{invalid}"), "invalid_output"],
    ] as const) {
      const result = await extractWithProvider(request(provider), {
        env,
        fetch: read(body),
      });
      assert.ok(!result.ok);
      assert.equal(result.reason, expected);
      assert.equal(result.usage?.totalTokens, 129);
      assert.ok(result.dispatched);
    }
  });

  test(`${provider} never estimates or substitutes zero for unavailable or inconsistent usage`, async () => {
    const base = frame(provider, JSON.stringify({ observations: [] }));
    const usageKey = provider === "gemini" ? "usageMetadata" : "usage";
    const wrong =
      provider === "gemini"
        ? { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 2 }
        : provider === "anthropic"
          ? { input_tokens: 2, output_tokens: 1, cache_read_input_tokens: -2 }
          : { input_tokens: 100, output_tokens: 2, total_tokens: 5 };
    for (const data of [undefined, wrong]) {
      const result = await extractWithProvider(request(provider), {
        env,
        fetch: read({ ...base, [usageKey]: data }),
      });
      assert.ok(!result.ok);
      assert.equal(result.reason, "usage_unavailable");
      assert.equal(result.usage, null);
      assert.ok(result.dispatched);
    }
  });
}

test("only text in the submitted excerpt may be returned as evidence", async () => {
  const excerpt = "x".repeat(MAX_EXCERPT_CHARS) + row.quote;
  const result = await extractWithProvider(
    { ...request("openai"), excerpt },
    {
      env,
      fetch: async (_url, options) => {
        const data = JSON.parse(
          JSON.parse(String(options?.body)).input[0].content,
        );
        assert.equal(data.excerpt, "x".repeat(MAX_EXCERPT_CHARS));
        return Response.json(
          frame("openai", JSON.stringify({ observations: [row] })),
        );
      },
    },
  );
  assert.ok(result.ok);
  assert.deepEqual(result.candidates, []);
});

test("configuration and invalid inputs do not dispatch, and failures retain no secrets", async () => {
  const wouldSend: typeof fetch = async () => {
    assert.fail("Attempted an outbound request");
  };
  for (const [input, options, reason] of [
    [request("openai"), { env: {} }, "not_configured"],
    [
      request("gemini"),
      { env: { GEMINI_API_KEY: "bad\nfixture" } },
      "not_configured",
    ],
    [
      { ...request("gemini"), model: "../../unrelated" },
      { env },
      "invalid_input",
    ],
    [
      { ...request("openai"), url: "https://name:secret@example.test" },
      { env },
      "invalid_input",
    ],
    [{ ...request("anthropic"), excerpt: "   " }, { env }, "invalid_input"],
    [request("openai"), { env, signal: AbortSignal.abort() }, "aborted"],
  ] as const) {
    const result = await extractWithProvider(input, {
      ...options,
      fetch: wouldSend,
    });
    assert.ok(!result.ok);
    assert.equal(result.dispatched, false);
    assert.equal(result.reason, reason);
    assert.equal(result.usage, null);
    assert.equal(result.httpStatus, null);
  }
  let count = 0;
  const broken = await extractWithProvider(request("openai"), {
    env,
    fetch: async () => {
      count++;
      throw new Error("fixture-openai must stay private");
    },
  });
  assert.ok(!broken.ok);
  assert.equal(broken.reason, "network_error");
  assert.ok(broken.dispatched);
  assert.equal(broken.usage, null);
  assert.equal(count, 1);
  assert.ok(!JSON.stringify(broken).includes("fixture-openai"));
});

test("upstream HTTP errors report safe statuses and preserve any reported usage", async () => {
  for (const [status, expected] of [
    [401, "authentication_failed"],
    [403, "authentication_failed"],
    [429, "rate_limited"],
    [503, "provider_error"],
  ] as const) {
    const result = await extractWithProvider(request("openai"), {
      env,
      fetch: read(
        { error: { message: "fixture-openai must stay private" } },
        status,
      ),
    });
    assert.ok(!result.ok);
    assert.equal(result.reason, expected);
    assert.equal(result.httpStatus, status);
    assert.equal(result.usage, null);
    assert.ok(!JSON.stringify(result).includes("fixture-openai"));
  }
  const result = await extractWithProvider(request("openai"), {
    env,
    fetch: read(
      { usage: { input_tokens: 3, output_tokens: 0, total_tokens: 3 } },
      500,
    ),
  });
  assert.ok(!result.ok);
  assert.equal(result.reason, "provider_error");
  assert.equal(result.usage?.totalTokens, 3);
});

test("an interruption after dispatch preserves uncertainty without a second request", async () => {
  const stop = new AbortController();
  let calls = 0;
  const result = await extractWithProvider(request("openai"), {
    env,
    signal: stop.signal,
    fetch: async (_url, init) => {
      calls++;
      stop.abort();
      assert.ok(init?.signal?.aborted);
      throw new Error("aborted by transport");
    },
  });
  assert.ok(!result.ok);
  assert.equal(result.reason, "aborted");
  assert.ok(result.dispatched);
  assert.equal(result.usage, null);
  assert.equal(calls, 1);
});

test("a successful empty extraction is still billable at the reported usage", async () => {
  for (const provider of providers) {
    const result = await extractWithProvider(request(provider), {
      env,
      fetch: read(frame(provider, JSON.stringify({ observations: [] }))),
    });
    assert.ok(result.ok);
    assert.deepEqual(result.candidates, []);
    assert.equal(result.usage.totalTokens, 129);
  }
});

test("a blocked Gemini prompt accounts for prompt-only usage; oversized responses remain bounded", async () => {
  const denied = await extractWithProvider(request("gemini"), {
    env,
    fetch: read({
      promptFeedback: { blockReason: "BLOCKLIST" },
      usageMetadata: { promptTokenCount: 8, totalTokenCount: 8 },
    }),
  });
  assert.ok(!denied.ok);
  assert.equal(denied.reason, "refused");
  assert.equal(denied.usage?.outputTokens, 0);
  assert.equal(denied.usage?.inputTokens, 8);
  const oversized = await extractWithProvider(request("gemini"), {
    env,
    fetch: async () => new Response("x".repeat(192 * 1024)),
  });
  assert.ok(!oversized.ok);
  assert.equal(oversized.reason, "invalid_output");
  assert.equal(oversized.usage, null);
});
