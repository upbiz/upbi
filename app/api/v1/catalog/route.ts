import { companyCatalog } from "@/server/catalog";
export function GET() {
  return Response.json(companyCatalog, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
