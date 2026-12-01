import { NextRequest } from "next/server";
import { transaction } from "@/server/db";
import { owner } from "@/server/permissions";
import { workspace } from "@/server/workspace";
import { json, problem } from "@/server/http";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  try {
    return json(
      await transaction(
        async (db) =>
          workspace(
            db,
            await owner(db, req.cookies.get("upbi_owner")?.value ?? ""),
          ),
        true,
      ),
    );
  } catch (e) {
    return problem(e);
  }
}
