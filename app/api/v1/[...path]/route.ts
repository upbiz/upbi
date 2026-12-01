import type { NextRequest } from "next/server";
import { transaction, lockBrain } from "@/server/db";
import {
  bad,
  digest,
  forbidden,
  HttpError,
  id,
  originCheck,
  profile,
  profileId,
  registry,
  unavailable,
} from "@/server/common";
import {
  authenticate,
  owner,
  business,
  action,
  profileAccess,
  activeGrants,
  validateGrant,
  prospective,
  publicGrant,
  issue,
  revoke,
} from "@/server/permissions";
import {
  project,
  readKnowledge,
  searchRecords,
  evidenceFor,
} from "@/server/knowledge";
import { submit, decide, reviews, once } from "@/server/reviews";
import { evidence } from "@/server/ingestion";
import { fixtureRead } from "@/server/evolution";
import { shareEntry, presentCard } from "@/server/owner-edits";
import { json, problem, input } from "@/server/http";
export const dynamic = "force-dynamic";
type Route = { params: Promise<{ path: string[] }> };
async function handle(req: NextRequest, { params }: Route) {
  try {
    const { path } = await params,
      endpoint = path.join("/"),
      write = req.method === "POST",
      q = req.nextUrl.searchParams;
    const token =
      req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "";
    const body = write ? await inputIfNeeded(req, endpoint) : undefined,
      key = req.headers.get("idempotency-key");
    return await transaction(async (db) => {
      if (path[0] === "owner") {
        const brain = await owner(
          db,
          req.cookies.get("upbi_owner")?.value ?? "",
        );
        if (write) {
          originCheck(req);
          await lockBrain(db, brain.id);
        }
        if (
          write &&
          path.length === 4 &&
          path[1] === "entries" &&
          path[3] === "sharing"
        )
          return json(await shareEntry(db, brain, path[2], body));
        if (
          write &&
          path.length === 4 &&
          path[1] === "records" &&
          path[3] === "presentation"
        )
          return json(await presentCard(db, brain, path[2], body));
        if (!write && endpoint === "owner/reviews")
          return json({
            items: (
              await reviews(
                db,
                await readKnowledge(db, brain),
                await activeGrants(db, brain.id),
              )
            ).filter((r) => r.status === "pending"),
          });
        if (
          write &&
          path.length === 4 &&
          path[1] === "reviews" &&
          path[3] === "decision"
        )
          return json(await decide(db, brain, path[2], body, key));
        if (
          write &&
          path.length === 4 &&
          path[1] === "grants" &&
          path[3] === "revoke"
        ) {
          await revoke(db, brain.id, path[2]);
          return new Response(null, {
            status: 204,
            headers: { "Cache-Control": "private, no-store" },
          });
        }
        if (
          write &&
          (endpoint === "owner/grants/preview" || endpoint === "owner/grants")
        ) {
          await validateGrant(db, brain, body);
          const name =
            (
              await db.query(
                "SELECT app_name FROM grants WHERE brain=$1 AND app_id=$2 LIMIT 1",
                [brain.id, body.appId],
              )
            ).rows[0]?.app_name ?? body.appId;
          if (endpoint.endsWith("/preview") && body.profile !== profileId) {
            const grant = prospective(brain, body, name);
            // Preview uses the identical release/ACL projection as issuance, rolled back before replying.
            await db.query("SAVEPOINT fixture_preview");
            try {
              const temporary = await issue(db, brain, body, name);
              const context = await fixtureRead(
                db,
                brain,
                temporary.grant,
                ["context"],
                new URLSearchParams({ profile: grant.scope.profile }),
              );
              return json({ requested: body, context });
            } finally {
              await db.query("ROLLBACK TO SAVEPOINT fixture_preview");
            }
          }
          if (endpoint.endsWith("/preview"))
            return json({
              requested: body,
              context: project(
                await readKnowledge(db, brain),
                prospective(brain, body, name),
                true,
              ).context,
            });
          let credential: string | undefined;
          const grant = await once(
            db,
            brain.id,
            "owner",
            "grant",
            key,
            body,
            async () => {
              const g = await issue(db, brain, body, name);
              credential = g.credential;
              return publicGrant(brain, g.grant);
            },
          );
          return credential ? json({ grant, credential }, 201) : json(grant);
        }
        if (
          !write &&
          path.length === 4 &&
          path[1] === "records" &&
          path[3] === "history"
        ) {
          const visible = project(await readKnowledge(db, brain)).byId;
          if (!visible.has(path[2])) throw unavailable();
          const revisionRows = await db.query(
            "SELECT h.*,s.label,s.active FROM record_history h JOIN sources s ON s.brain=h.brain AND s.id=h.source_id WHERE h.brain=$1 AND h.record_id=$2 ORDER BY revision",
            [brain.id, path[2]],
          );
          return json({
            items: revisionRows.rows
              .filter((h) => h.active)
              .map((h) => ({
                revision: h.revision,
                value: h.value,
                recordedAt: h.recorded_at.toISOString(),
                sourceIds: [h.source_id],
                sourceLabel: h.label,
                decidedBy: { id: "owner", label: h.reviewer },
              })),
          });
        }
        if (write && endpoint === "owner/entries") {
          const created = await once(
            db,
            brain.id,
            "owner",
            "entry",
            key,
            body,
            async () => {
              const view = project(await readKnowledge(db, brain));
              if (
                !Array.isArray(body.about) ||
                !body.about.length ||
                !body.about.every((k: string) => view.byId.has(k)) ||
                new Set(body.about).size !== body.about.length ||
                typeof body.body !== "string" ||
                !body.body.trim() ||
                !body.source?.label ||
                !body.source?.excerpt ||
                !["private", "grantable"].includes(body.visibility) ||
                !["approved", "pending"].includes(body.reviewStatus)
              )
                throw bad();
              if (
                body.condition &&
                (body.condition.kind !== "beforeLocalTime" ||
                  !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.condition.time))
              )
                throw bad();
              if (body.condition) {
                try {
                  new Intl.DateTimeFormat("en", {
                    timeZone: body.condition.timeZone,
                  });
                } catch {
                  throw bad();
                }
              }
              const record = id(),
                src = await evidence(
                  db,
                  brain.id,
                  body.source.label,
                  body.source.excerpt,
                );
              const data = {
                about: body.about.sort(),
                body: body.body,
                ...(body.condition ? { condition: body.condition } : {}),
              };
              const approved = body.reviewStatus === "approved",
                at = new Date().toISOString(),
                actor = { id: "owner", label: brain.name + " owner" };
              await db.query(
                "INSERT INTO knowledge(brain,id,type,data,source_id,approved,visibility) VALUES($1,$2,'KnowledgeEntry',$3,$4,$5,$6)",
                [brain.id, record, data, src, approved, body.visibility],
              );
              return {
                id: record,
                type: "KnowledgeEntry",
                revision: 1,
                ...data,
                sourceIds: [src],
                sourceLabel: body.source.label,
                visibility: body.visibility,
                reviewStatus: body.reviewStatus,
                submittedBy: actor,
                submittedAt: at,
                decidedBy: approved ? actor : null,
                decidedAt: approved ? at : null,
              };
            },
          );
          return json(created, 201);
        }
        throw unavailable();
      }
      const ownerCookie = req.cookies.get("upbi_owner")?.value;
      let grant =
        token || !ownerCookie ? await authenticate(db, token) : undefined;
      if (write && grant) {
        await lockBrain(db, grant.brain);
        grant = await authenticate(db, token);
      }
      const brain = grant
        ? await business(db, grant.brain)
        : await owner(db, ownerCookie!);
      if (write && endpoint === "proposals" && grant)
        return json(await submit(db, brain, grant, body, key), 201);
      if (write) throw unavailable();
      if (grant && grant.scope.profile !== profileId)
        return json(await fixtureRead(db, brain, grant, path, q));
      if (grant) action(grant, "context:read");
      if (endpoint === "discover")
        return json({
          issuer: brain.issuer,
          businessId: brain.id,
          registryVersion: registry.version,
          registryHref: "/api/v1/registry",
          registrySha256: digest(registry),
          profiles: [
            {
              id: profileId,
              readHref: "/api/v1/context?profile=" + profileId,
              sha256: digest(profile),
            },
          ],
          actions: grant?.scope.actions ?? ["context:read"],
        });
      if (endpoint === "registry") return json(registry);
      if (grant) profileAccess(grant, q.get("profile"));
      else if (q.get("profile") !== profileId)
        throw new HttpError(406, "unsupported_profile", "Profile unavailable.");
      if (q.has("knownAt")) throw forbidden();
      const knowledge = await readKnowledge(db, brain),
        view = project(knowledge, grant);
      if (endpoint === "context") return json(view.context);
      if (endpoint === "topics/customer-contact") {
        const topic = await db.query("SELECT id FROM website_records WHERE brain=$1 AND natural_key='contact'", [brain.id]);
        return json({items:view.context.entries.filter(entry=>entry.id===topic.rows[0]?.id && entry.about.includes(brain.id))});
      }
      if (endpoint === "search") {
        if (!q.get("q")?.trim()) throw bad();
        return json({ items: searchRecords(view.byId, q.get("q")!) });
      }
      if (path[0] === "records") {
        const record = view.byId.get(path[1]);
        if (!record) throw unavailable();
        if (path.length === 2) return json(record);
        if (path.length === 3 && path[2] === "related") {
          if (
            q.get("relation") === "entry:about" &&
            q.get("direction") === "in"
          )
            return json({
              items: view.context.entries.filter((e) =>
                e.about.includes(record.id),
              ),
            });
          if (
            q.get("relation") === "evidence:supportedBy" &&
            q.get("direction") === "out"
          )
            return json({
              items: evidenceFor(knowledge, record.id, view.byId),
            });
          throw bad();
        }
      }
      throw unavailable();
    }, !write);
  } catch (e) {
    return problem(e);
  }
}
async function inputIfNeeded(req: Request, endpoint: string) {
  return endpoint.endsWith("/revoke") ? {} : input(req);
}
export { handle as GET, handle as POST };
