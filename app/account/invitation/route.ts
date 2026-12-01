import { currentUser } from "@/server/site-access";
import { hash, invalid, unavailable } from "@/server/common";
import { transaction } from "@/server/db";
import { sameOrigin } from "@/server/requests";
import { problem } from "@/server/http";
export async function POST(req: Request) {
  try {
    sameOrigin(req);
    const user = await currentUser(req.headers);
    if (!user?.emailVerified) throw invalid();
    const code = (await req.formData()).get("code");
    if (typeof code !== "string") throw unavailable();
    const done = await transaction((db) =>
      db.query(
        "UPDATE site_invitations SET accepted_at=now() WHERE token_hash=$1 AND email=$2 AND expires_at>now() AND accepted_at IS NULL RETURNING issuer",
        [hash(code), user.email.toLowerCase()],
      ),
    );
    if (!done.rowCount) throw unavailable();
    return Response.redirect(
      new URL("/workspace", process.env.UPBI_BASE_URL),
      303,
    );
  } catch (e) {
    return problem(e);
  }
}
