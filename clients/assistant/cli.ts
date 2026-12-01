import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { authorizeCLI } from "./oauth";

const help = `UPBI assistant reference client

  pnpm assistant tools
  pnpm assistant call get_context '{}'
  pnpm assistant shell

Set UPBI_MCP_URL to your installation's /mcp endpoint. Register “Reference CLI”
under Assistant grants and set UPBI_MCP_CLIENT_ID to the resulting public ID.
Use UPBI_MCP_SCOPES to request specific permissions (default: brain:read).
An existing token for this client can be supplied through UPBI_MCP_TOKEN.
The terminal keeps credentials in memory. In shell mode enter "tools",
"call <name> <JSON>", or "exit".`;

export function serverURL(raw: string) {
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
      ))
  )
    throw new Error("Use an HTTPS MCP URL or an HTTP loopback address.");
  return url;
}
export async function connectAssistant(url: URL, token: () => Promise<string>) {
  const client = new Client({
    name: "upbi-reference-assistant",
    version: "1.0.0",
  });
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      if (new URL(target).href !== url.href)
        throw new Error("Unexpected MCP request destination.");
      const headers = new Headers(init?.headers);
      headers.set("Authorization", "Bearer " + (await token()));
      return fetch(input, { ...init, headers, redirect: "error" });
    },
  });
  try {
    await client.connect(transport);
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}
async function execute(
  client: Client,
  command: string,
  name?: string,
  json = "{}",
) {
  if (command === "tools") {
    const tools = [];
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor ? { cursor } : {});
      tools.push(...result.tools);
      cursor = result.nextCursor;
    } while (cursor);
    return tools;
  }
  if (command !== "call" || !name)
    throw new Error('Use "tools" or "call <tool> <JSON>".');
  const args = JSON.parse(json);
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw new Error("Tool arguments must be a JSON object.");
  const result = await client.callTool({ name, arguments: args });
  if (!Array.isArray(result.content)) return result;
  const content = result.content.map((block) => {
    if (block.type !== "text" || typeof block.text !== "string") return block;
    try {
      return JSON.parse(block.text);
    } catch {
      return block.text;
    }
  });
  if (result.isError)
    throw new Error(
      typeof content[0] === "string"
        ? content[0]
        : "The server declined the tool call.",
    );
  return content.length === 1 ? content[0] : content;
}

async function main(argv: string[]) {
  const [command = "tools", name, ...args] = argv;
  if (["--help", "-h", "help"].includes(command)) {
    console.log(help);
    return;
  }
  const url = serverURL(
    process.env.UPBI_MCP_URL || "http://127.0.0.1:4386/mcp",
  );
  const supplied = process.env.UPBI_MCP_TOKEN,
    clientId = process.env.UPBI_MCP_CLIENT_ID;
  if (!supplied && !clientId)
    throw new Error(
      "Set UPBI_MCP_CLIENT_ID or UPBI_MCP_TOKEN. Use --help for setup.",
    );
  const token = supplied
    ? async () => supplied
    : await authorizeCLI(
        url,
        clientId!,
        process.env.UPBI_MCP_SCOPES || "brain:read",
      );
  const client = await connectAssistant(url, token);
  try {
    if (command !== "shell") {
      console.log(
        JSON.stringify(
          await execute(client, command, name, args.join(" ") || "{}"),
          null,
          2,
        ),
      );
      return;
    }
    const lines = createInterface({
      input: process.stdin,
      output: process.stderr,
      terminal: Boolean(process.stdin.isTTY),
    });
    try {
      if (process.stdin.isTTY) {
        lines.setPrompt("upbi> ");
        lines.prompt();
      }
      for await (const line of lines) {
        const match = /^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/.exec(line.trim());
        if (match?.[1] === "exit") break;
        if (match)
          try {
            console.log(
              JSON.stringify(
                await execute(client, match[1], match[2], match[3]),
                null,
                2,
              ),
            );
          } catch (error) {
            console.error(
              error instanceof Error ? error.message : "Tool call failed.",
            );
          }
        if (process.stdin.isTTY) lines.prompt();
      }
    } finally {
      lines.close();
    }
  } finally {
    await client.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof Error ? error.message : "The MCP request failed.",
    );
    process.exitCode = 1;
  });
