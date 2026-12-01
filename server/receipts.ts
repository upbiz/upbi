import { bad, digest, HttpError } from "./common";
import type { Db } from "./db";
export async function once<T>(
  db: Db,
  brain: string,
  actor: string,
  operation: string,
  key: string | null,
  input: unknown,
  fn: () => Promise<T>,
): Promise<T> {
  if (!key || key.length > 200) throw bad();
  const fingerprint = digest(input);
  const prior = (
    await db.query(
      "SELECT * FROM receipts WHERE brain=$1 AND principal=$2 AND operation=$3 AND key=$4",
      [brain, actor, operation, key],
    )
  ).rows[0];
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      throw new HttpError(409, "key_conflict", "Request key already used.");
    return prior.response as T;
  }
  const result = await fn();
  await db.query("INSERT INTO receipts VALUES($1,$2,$3,$4,$5,$6)", [
    brain,
    actor,
    operation,
    key,
    fingerprint,
    JSON.stringify(result),
  ]);
  return result;
}
