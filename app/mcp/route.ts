import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { resourceAccess } from "@/server/auth";
import { enabledTools, invoke } from "@/server/assistant";
import { HttpError, forbidden, invalid } from "@/server/common";
import { problem } from "@/server/http";
import { limitedJson } from "@/server/requests";
export const dynamic = "force-dynamic";
const discovery = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
]);
export async function POST(req: Request) {
  try {
    const base = new URL(process.env.UPBI_BASE_URL!);
    if (req.headers.has("origin") && req.headers.get("origin") !== base.origin)
      throw forbidden();
    const grant = req.headers.has("authorization")
      ? await resourceAccess(req)
      : null;
    if (!grant && !req.body) throw invalid();
    const message = await limitedJson(req);
    if (!grant && !discovery.has(message.method)) throw invalid();
    const server = new Server(
      { name: "UPBI", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: enabledTools(grant).map(
        ({ name, description, inputSchema, scopes, write }) => ({
          name,
          description,
          inputSchema,
          annotations: { readOnlyHint: !write, destructiveHint: false },
          _meta: { securitySchemes: [{ type: "oauth2", scopes }] },
        }),
      ),
    }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      if (!grant) throw invalid();
      try {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await invoke(grant, params.name, params.arguments ?? {}),
              ),
            },
          ],
        };
      } catch (e) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                e instanceof HttpError
                  ? e.code + ": " + e.message
                  : "Request could not be completed.",
            },
          ],
        };
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return await transport.handleRequest(req, {
      parsedBody: message,
    });
  } catch (e) {
    // A host may probe the resource with an empty POST before sending valid MCP.
    const res = problem(
      !req.headers.has("authorization") &&
        e instanceof HttpError &&
        e.status === 400
        ? invalid()
        : e,
    );
    if (res.status === 401)
      res.headers.set(
        "WWW-Authenticate",
        'Bearer resource_metadata="' +
          new URL(
            "/.well-known/oauth-protected-resource/mcp",
            process.env.UPBI_BASE_URL,
          ).href +
          '"',
      );
    return res;
  }
}
export async function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
