const links = {
  "README.md": "Owner walkthrough and fields",
  "openapi.json": "OpenAPI v1",
  "registry.json": "Field registry",
  "order-context.profile.json": "Order profile",
  "fixture-profiles.json": "Financial and migration fixture profiles",
  "fixture-reads.md": "Historical reads, migration and owner edits",
  "examples/evolution.json": "Historical reads and field split",
  "examples/partial-rule.json": "Partial-rule example",
  "examples/review-flow.json": "Approval and sharing",
};
export async function GET() {
  const items = Object.entries(links)
    .map(
      ([file, label]) =>
        '<li><a href="/contract/' + file + '">' + label + "</a></li>",
    )
    .join("");
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>UPBI contract</title><style>:root{color-scheme:light dark}body{font:15px/1.7 system-ui;max-width:640px;margin:10vh auto;padding:24px}a{color:inherit}li{margin:.5rem 0}</style><h1>UPBI contract</h1><p>Order context · 1.0.0-rc.1</p><ul>' +
    items +
    "</ul></html>";
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
