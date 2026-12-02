import { z } from "zod";
import { id } from "../common";
import type { Db } from "../db";
import { actorForUser } from "../auth/settings";
import { adminRole, requireOwner } from "../site-access";
import { unavailable } from "../common";

export const connectorRequestInput = z.strictObject({
  brain: z.uuid(),
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .refine((value) => !value.includes("\u0000")),
  useCase: z
    .string()
    .trim()
    .min(4)
    .max(800)
    .refine((value) => !value.includes("\u0000")),
});
type AdminUser = Parameters<typeof adminRole>[1];

export async function submitConnectorRequest(
  db: Db,
  userId: string,
  request: z.infer<typeof connectorRequestInput>,
) {
  await requireOwner(db, request.brain, actorForUser(userId));
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO connector_requests(id,brain,requester,name,name_key,use_case) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT (brain,name_key) DO UPDATE SET requester=excluded.requester,name=excluded.name,use_case=excluded.use_case,
       created_at=now(),reviewed_at=NULL,reviewed_by=NULL
     WHERE connector_requests.use_case IS DISTINCT FROM excluded.use_case
     RETURNING id`,
    [
      id(),
      request.brain,
      userId,
      request.name,
      request.name.toLowerCase().replace(/\s+/g, " "),
      request.useCase,
    ],
  );
  return { submitted: rows.length > 0 };
}

export async function connectorRequests(db: Db, user: AdminUser) {
  if (!(await adminRole(db, user))) throw unavailable();
  return (
    await db.query<{
      id: string;
      name: string;
      use_case: string;
      company: string;
      email: string | null;
      created_at: Date;
      reviewed_at: Date | null;
    }>(
      `SELECT r.id,r.name,r.use_case,b.name AS company,u.email,r.created_at,r.reviewed_at
     FROM connector_requests r JOIN brains b ON b.id=r.brain LEFT JOIN "user" u ON u.id=r.requester
     ORDER BY (r.reviewed_at IS NOT NULL),r.created_at DESC LIMIT 200`,
    )
  ).rows;
}

export async function reviewConnectorRequest(
  db: Db,
  user: AdminUser,
  request: string,
) {
  if (!(await adminRole(db, user))) throw unavailable();
  await db.query(
    "UPDATE connector_requests SET reviewed_at=now(),reviewed_by=$2 WHERE id=$1 AND reviewed_at IS NULL",
    [request, user.id],
  );
}
