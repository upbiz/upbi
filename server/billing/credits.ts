import type { Db } from "../db";
import { lockBrain } from "../db";
import { forbidden, HttpError } from "../common";
import { keyNames } from "../model-providers/wire";

export const cloudBilling = () => process.env.UPBI_CLOUD_BILLING === "1";
export const modelKeys = keyNames;
export type Provider = keyof typeof modelKeys;
const paymentRequired = () =>
  new HttpError(
    402,
    "plan_required",
    "Your graph is available. A paid plan with credits is required for another scan or AI job.",
  );

export async function activePeriod(db: Db, brain: string) {
  return (
    await db.query(
      "SELECT *,period_start::text AS period_key FROM cloud_billing_periods WHERE brain=$1 AND period_start<=now() AND period_end>now() ORDER BY period_start DESC LIMIT 1",
      [brain],
    )
  ).rows[0];
}

async function debit(db: Db, brain: string, credits: number) {
  const period = await activePeriod(db, brain);
  if (!period) throw paymentRequired();
  const result = await db.query(
    "UPDATE cloud_billing_periods SET spent=spent+$3 WHERE brain=$1 AND period_start=$2 AND spent+$3<=allowance RETURNING period_start",
    [brain, period.period_key, credits],
  );
  if (!result.rowCount) throw paymentRequired();
  return period.period_key as string;
}

// Older installations may have a run in progress when Cloud metering is enabled.
export async function adoptExistingScan(db: Db, brain: string, run: string) {
  if (!cloudBilling()) return;
  await db.query(
    `INSERT INTO cloud_scan_runs(brain,run_id,free,page_limit)
     SELECT $1,$2,true,20 WHERE NOT EXISTS(SELECT 1 FROM cloud_scan_runs WHERE brain=$1)
       AND EXISTS(SELECT 1 FROM website_pages WHERE brain=$1 AND run_id=$2)
     ON CONFLICT DO NOTHING`,
    [brain, run],
  );
}

export async function authorizeScan(
  db: Db,
  brain: string,
  run: string,
  actor: string,
  owner: boolean,
) {
  if (!cloudBilling()) return;
  await lockBrain(db, brain);
  const trial = await db.query(
    "INSERT INTO cloud_scan_runs(brain,run_id,free,trial_actor,page_limit) VALUES($1,$2,true,$3,20) ON CONFLICT DO NOTHING RETURNING run_id",
    [brain, run, actor],
  );
  if (trial.rowCount) return;
  if (!owner) {
    if (!(await activePeriod(db, brain))) throw paymentRequired();
    throw forbidden();
  }
  await releaseAbandonedUsage(db, brain);
  const period = await debit(db, brain, 1);
  await db.query(
    "INSERT INTO cloud_scan_runs(brain,run_id,free) VALUES($1,$2,false)",
    [brain, run],
  );
  await db.query(
    "INSERT INTO cloud_credit_usage(brain,run_id,work_key,state,credits,period_start) VALUES($1,$2,'scan','complete',1,$3)",
    [brain, run, period],
  );
}

// Adding a subdomain after the trial has finished starts another paid scan.
export async function extendScan(
  db: Db,
  brain: string,
  currentRun: string,
  newRun: string,
  actor: string,
) {
  if (!cloudBilling()) return currentRun;
  await adoptExistingScan(db, brain, currentRun);
  await authorizeScan(db, brain, newRun, actor, true);
  await db.query(
    "UPDATE website_brains SET run_id=$2,model_calls=0,started_at=now() WHERE brain=$1",
    [brain, newRun],
  );
  return newRun;
}

export async function reserveExtraction(
  db: Db,
  brain: string,
  run: string,
  page: string,
) {
  await lockBrain(db, brain);
  await releaseAbandonedUsage(db, brain);
  await adoptExistingScan(db, brain, run);
  const config = (
    await db.query<{
      provider: Provider;
      model: string;
      credits: number;
      free: boolean;
    }>(
      `SELECT m.provider,m.model,m.credits,s.free FROM cloud_model_settings m,cloud_scan_runs s
     JOIN website_brains w ON w.brain=s.brain AND w.run_id=s.run_id
     WHERE m.active AND s.brain=$1 AND s.run_id=$2 AND w.scan_mode='upbi'
       AND NOT EXISTS(SELECT 1 FROM site_workspace_status x WHERE x.brain=s.brain AND x.suspended)`,
      [brain, run],
    )
  ).rows[0];
  if (!config || !process.env[modelKeys[config.provider]]) return;
  const amount = config.free ? 0 : config.credits;
  const row = await db.query(
    "INSERT INTO cloud_credit_usage(brain,run_id,work_key,provider,model,state,credits) VALUES($1,$2,$3,$4,$5,'reserved',$6) ON CONFLICT DO NOTHING RETURNING work_key",
    [brain, run, page, config.provider, config.model, amount],
  );
  if (!row.rowCount) return;
  if (amount) {
    let period: string;
    try {
      period = await debit(db, brain, amount);
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 402) throw error;
      await finishExtraction(db, brain, run, page, {
        ok: false,
        reason: "insufficient_credits",
        usage: null,
      });
      return;
    }
    await db.query(
      "UPDATE cloud_credit_usage SET period_start=$4 WHERE brain=$1 AND run_id=$2 AND work_key=$3",
      [brain, run, page, period],
    );
  }
  return { provider: config.provider, model: config.model };
}

export async function finishExtraction(
  db: Db,
  brain: string,
  run: string,
  page: string,
  result: {
    ok: boolean;
    usage: unknown;
    providerRequestId?: string | null;
    reason?: string;
  },
) {
  await lockBrain(db, brain);
  const usage = (
    await db.query(
      "SELECT credits,period_start::text AS period_start FROM cloud_credit_usage WHERE brain=$1 AND run_id=$2 AND work_key=$3 AND state='reserved' FOR UPDATE",
      [brain, run, page],
    )
  ).rows[0];
  if (!usage) return;
  if (!result.ok && usage.credits && usage.period_start) {
    await db.query(
      "UPDATE cloud_billing_periods SET spent=spent-$3 WHERE brain=$1 AND period_start=$2",
      [brain, usage.period_start, usage.credits],
    );
  }
  await db.query(
    "UPDATE cloud_credit_usage SET state=$4,credits=$5,provider_usage=$6,request_id=$7,failure=$8 WHERE brain=$1 AND run_id=$2 AND work_key=$3",
    [
      brain,
      run,
      page,
      result.ok ? "complete" : "failed",
      result.ok ? usage.credits : 0,
      result.usage && JSON.stringify(result.usage),
      result.providerRequestId ?? null,
      result.ok ? null : (result.reason ?? "provider_error"),
    ],
  );
}

export async function releaseAbandonedUsage(db: Db, brain: string) {
  const abandoned = await db.query(
    "SELECT run_id,work_key FROM cloud_credit_usage WHERE brain=$1 AND state='reserved' AND recorded_at < now()-interval '10 minutes'",
    [brain],
  );
  for (const row of abandoned.rows)
    await finishExtraction(db, brain, row.run_id, row.work_key, {
      ok: false,
      usage: null,
      reason: "interrupted",
    });
}
