import { currentUser } from "@/server/site-access";
import { actorForUser } from "@/server/auth";
import { NextRequest } from "next/server";
import {
  hash,
  secret,
  localDemo,
  invalid,
  unavailable,
  bad,
  HttpError,
} from "@/server/common";
import { json, problem } from "@/server/http";
import { transaction, lockBrain } from "@/server/db";
import {
  membership,
  ownerOnly,
  startCompany,
  snapshot,
  rescan,
  scanNext,
} from "@/server/website/store";
import {
  challenge,
  verifyOwner,
  reviewFinding,
  giveAccess,
} from "@/server/website/review";
import { revoke } from "@/server/permissions";
import { changeWebsiteSchedule } from "@/server/website/schedules";
import { demoTransport } from "@/server/demo-transport";
import { support, SupportError } from "@/clients/support";
export const dynamic = "force-dynamic";
export const maxDuration = 35;
type Route = { params: Promise<{ path: string[] }> };

function websiteOrigin(req: Request) {
  const configured = process.env.UPBI_BASE_URL;
  if (
    process.env.VERCEL === "1" &&
    (!configured || req.headers.get("host") !== new URL(configured).host)
  )
    return localDemo(req);
  if (!configured) throw unavailable();
  const origin = new URL(configured);
  if (
    origin.host !== req.headers.get("host") ||
    (origin.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
  )
    throw unavailable();
  return origin.origin;
}
async function body(req: Request) {
  if (!req.body) return {};
  const reader = req.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > 16000) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "Use a shorter excerpt.");
    }
    parts.push(next.value);
  }
  if (!size) return {};
  try {
    const obj = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
  } catch {}
  throw bad();
}
async function handle(req: NextRequest, ctx: Route) {
  try {
    const origin = websiteOrigin(req),
      path = (await ctx.params).path,
      write = req.method === "POST";
    if (write && req.headers.get("origin") !== origin)
      throw new HttpError(403, "forbidden", "Origin mismatch.");
    const human = await currentUser(req.headers);
    if (!human && process.env.UPBI_REQUIRE_SIGNIN === "1") throw invalid();
    const input = write ? await body(req) : {},
      token = req.cookies.get("upbi_actor")?.value;
    const options = {
      httpOnly: true,
      sameSite: "strict" as const,
      secure: origin.startsWith("https:"),
      path: "/",
      maxAge: 180 * 86400,
    };
    if (write && path.length === 1 && path[0] === "companies") {
      const key = token || secret(),
        actor = human ? actorForUser(human.id) : hash(key);
      const brain = await transaction(async (db) => {
        const id = await startCompany(db, origin, actor, input);
        return snapshot(db, id, actor);
      });
      const res = json({ brain }, 201);
      if (!human) res.cookies.set("upbi_actor", key, options);
      res.cookies.set("upbi_company", brain.id, options);
      return res;
    }
    if (!token && !human) throw invalid();
    const [collection, id, action] = path,
      actor = human ? actorForUser(human.id) : hash(token!);
    if (collection !== "brains" || !id || path.length > 3) throw unavailable();
    const state = () => transaction((db) => snapshot(db, id, actor), true);
    if (!write && !action) return json({ brain: await state() });
    if (!write && action === "answer") {
      await transaction(
        async (db) => ownerOnly(await membership(db, id, actor)),
        true,
      );
      const key = req.cookies.get("upbi_web_support")?.value;
      if (!key) throw invalid();
      // Scope the preview credential to this company even when a caller constructs its own cookie header.
      const { authenticate } = await import("@/server/permissions");
      await transaction(async (db) => {
        const grant = await authenticate(db, key);
        if (grant.brain !== id || grant.app_id !== "reference-support")
          throw invalid();
      }, true);
      return json(
        await support(origin, key, demoTransport(req, origin)).companyAnswer(),
      );
    }
    if (!write) throw unavailable();
    if (action === "next") {
      await scanNext(id, actor);
      return json({ brain: await state() });
    }
    if (action === "verify") {
      await verifyOwner(id, actor);
      return json({ brain: await state() });
    }
    const result = await transaction(async (db) => {
      await lockBrain(db, id);
      await membership(db, id, actor);
      let proof, issued;
      if (action === "rescan") {
        if (
          input.scope !== undefined &&
          input.scope !== "site" &&
          input.scope !== "page"
        )
          throw bad();
        const run = await rescan(db, id, actor, input.website, input.scope);
        if (!run)
          throw new HttpError(
            409,
            "scan_running",
            "A website scan is already running.",
          );
      } else if (action === "website-schedules")
        await changeWebsiteSchedule(db, id, actor, input);
      else if (action === "claim") proof = await challenge(db, id, actor);
      else if (action === "review") await reviewFinding(db, id, actor, input);
      else if (action === "grant")
        issued = await giveAccess(db, id, actor, input);
      else if (action === "revoke") {
        ownerOnly(await membership(db, id, actor));
        await revoke(db, id, input.grantId);
      } else throw unavailable();
      return { brain: await snapshot(db, id, actor), proof, issued };
    });
    const res = json({ brain: result.brain, proof: result.proof });
    if (result.issued)
      res.cookies.set("upbi_web_support", result.issued.credential, {
        ...options,
        path: "/onboarding/brains/" + id + "/answer",
        maxAge: Math.floor(
          (result.issued.grant.expires_at.valueOf() - Date.now()) / 1000,
        ),
      });
    return res;
  } catch (e) {
    return problem(
      e instanceof SupportError
        ? new HttpError(
            e.status,
            "app_unavailable",
            "Support could not read its grant.",
          )
        : e,
    );
  }
}
export { handle as GET, handle as POST };
