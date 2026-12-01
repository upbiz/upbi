# Connect an assistant from the terminal

This independent example uses the official MCP client SDK. It discovers the UPBI issuer and the tools permitted for its own grant. It works with a self-hosted installation or UPBI Cloud.

## Authorize the client

1. Sign in to your UPBI installation as a company owner. Open **Workspace → App grants → Register an assistant**.
2. Choose **Reference CLI** and select **Create OAuth client**. Copy the public client ID. UPBI displays the registered loopback callback. At runtime the operating system assigns an available local port.
3. Set the endpoint and client ID in your terminal. For self-hosted local development the endpoint defaults to `http://127.0.0.1:4386/mcp`.

```sh
export UPBI_MCP_URL='https://your-upbi.example/mcp'
export UPBI_MCP_CLIENT_ID='your-public-client-id'
export UPBI_MCP_SCOPES='brain:read memory:read memory:write skill:read skill:propose'
pnpm assistant shell
```

In PowerShell, set a variable with `$env:UPBI_MCP_CLIENT_ID = 'your-public-client-id'`.

Open the authorization URL printed by the terminal. Select the company, records, permissions and expiry in UPBI. The callback returns to this process on your machine. The terminal keeps its tokens in memory until it exits. The default scope is `brain:read`.

## Use the grant

```text
tools
call get_context {}
call save_memory {"title":"Pickup follow-up","value":"Ask for the pickup time before giving directions.","source":"Owner clarification during this conversation","visibility":"private","requestId":"pickup-follow-up-001"}
call recall_memory {"query":"Pickup follow-up"}
call list_skills {}
exit
```

`tools` returns the current input schema for each permitted operation. The installation operator enables write tools with `UPBI_MCP_WRITES=1`, and the owner selects which ones a client receives. Use IDs returned by `get_context` or `list_skills` for subsequent requests. A repeated write uses the same `requestId` and arguments. A new write needs a fresh ID. A proposed Skill enters owner review. Once approved, the owner can select it and its required linked records in a new grant.

One-shot commands are available as `pnpm assistant tools` and `pnpm assistant call get_context '{}'`. For automation, supply an access token already issued to this client in `UPBI_MCP_TOKEN`. Owners can revoke the grant in **App grants**.
