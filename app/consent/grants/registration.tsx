"use client";
import { useActionState, useState } from "react";
type ClientDetails = { id?: string; secret?: string; error?: string };
export function Registration({
  action,
  initialAssistant = "ChatGPT",
  endpoint,
}: {
  action: (previous: ClientDetails, form: FormData) => Promise<ClientDetails>;
  initialAssistant?: "Claude" | "ChatGPT";
  endpoint?: string;
}) {
  const [result, submit, busy] = useActionState(action, {});
  const [kind, setKind] = useState<string>(initialAssistant);
  return (
    <form action={submit} className="id-form" id="register-assistant">
      <h2>Register an assistant</h2>
      {endpoint && (
        <label>
          MCP server <input type="url" readOnly value={endpoint} />
        </label>
      )}
      <label htmlFor="client-name">Assistant</label>
      <select
        id="client-name"
        name="name"
        value={kind}
        onChange={(event) => setKind(event.target.value)}
      >
        <option>ChatGPT</option>
        <option>Claude</option>
        <option>Reference CLI</option>
      </select>
      {kind !== "Reference CLI" && (
        <a
          href={
            kind === "Claude"
              ? "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
              : "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
          }
          target="_blank"
          rel="noreferrer"
        >
          {kind} setup guide
        </a>
      )}
      <label htmlFor="client-callback">
        OAuth callback URL from the assistant
      </label>
      <input
        key={kind}
        id="client-callback"
        name="callback"
        type="url"
        required
        defaultValue={
          kind === "Reference CLI"
            ? "http://127.0.0.1/oauth/callback"
            : kind === "Claude"
              ? "https://claude.ai/api/mcp/auth_callback"
              : ""
        }
        readOnly={kind === "Reference CLI"}
      />
      {kind === "ChatGPT" && (
        <>
          <label htmlFor="registration-method">Registration</label>
          <select
            name="registration"
            id="registration-method"
            defaultValue="confidential"
          >
            <option value="confidential">
              Private connector · client secret and PKCE
            </option>
            <option value="portable">
              Portable plugin · public client and PKCE
            </option>
          </select>
        </>
      )}
      <button className="id-button" disabled={busy}>
        Create OAuth client
      </button>
      {result.error && <p role="alert">{result.error}</p>}
      {result.id && (
        <>
          <strong>Client ID</strong>
          <code>{result.id}</code>
          {result.secret && (
            <>
              <strong>Client secret · shown once</strong>
              <code>{result.secret}</code>
            </>
          )}
        </>
      )}
    </form>
  );
}
