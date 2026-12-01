import { readFile } from "node:fs/promises";
import { join } from "node:path";
const rootFiles = new Set([
  "openapi.json",
  "registry.json",
  "order-context.profile.json",
  "fixture-profiles.json",
  "fixture-reads.md",
  "README.md",
  "compatibility.md",
]);
const examples = new Set(
  [
    "access-cases",
    "daybreak-promotions",
    "daybreak-promotions-after",
    "daybreak-support",
    "daybreak-support-after",
    "decision-cases",
    "evolution",
    "grant-previews",
    "juniper-promotions",
    "juniper-support",
    "partial-rule",
    "review-flow",
  ].map((n) => n + ".json"),
);
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string[] }> },
) {
  const { file } = await params;
  if (!(
    (file.length === 1 && rootFiles.has(file[0])) ||
    (file.length === 2 && file[0] === "examples" && examples.has(file[1]))
  ))
    return new Response(null, { status: 404 });
  return new Response(
    await readFile(join(process.cwd(), "docs", "contract", ...file), "utf8"),
    {
      headers: {
        "Content-Type": file.at(-1)?.endsWith(".json")
          ? "application/json"
          : "text/plain; charset=utf-8",
      },
    },
  );
}
