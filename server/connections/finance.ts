import { z } from "zod";
import { bad, HttpError } from "../common";
import {
  bearer,
  sourceJson,
  type Credentials,
  type SourceItem,
} from "./providers";

const stripePrice = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  nickname: z.string().nullable().optional(),
  recurring: z
    .object({
      interval: z.enum(["day", "week", "month", "year"]),
      interval_count: z.number().int().positive(),
    })
    .nullable(),
});
const subscriptionStatus = z.enum([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "canceled",
  "incomplete",
  "incomplete_expired",
  "paused",
]);
const stripePage = z.object({
  has_more: z.boolean(),
  data: z
    .array(
      z.object({
        id: z.string().regex(/^sub_[A-Za-z0-9]+$/),
        livemode: z.boolean(),
        status: subscriptionStatus,
        cancel_at_period_end: z.boolean(),
        items: z.object({
          has_more: z.boolean(),
          data: z.array(z.object({ price: stripePrice })),
        }),
      }),
    )
    .max(25),
});
export const restrictedStripeKey = z
  .string()
  .regex(/^rk_(test|live)_[A-Za-z0-9]{12,200}$/);
const incompleteStripe = () =>
  new HttpError(
    422,
    "stripe_incomplete",
    "Stripe returned an incomplete subscription snapshot. No outcomes were imported.",
  );

async function subscriptions(access: string, limit: number, cursor?: string) {
  const query = new URLSearchParams({ status: "all", limit: String(limit) });
  if (cursor) query.set("starting_after", cursor);
  const auth = bearer(access);
  const parsed = stripePage.safeParse(
    await sourceJson(`https://api.stripe.com/v1/subscriptions?${query}`, {
      headers: { ...auth.headers, "Stripe-Version": "2026-11-18.endive" },
    }),
  );
  if (
    !parsed.success ||
    parsed.data.data.some(
      (row) => row.livemode !== access.startsWith("rk_live_"),
    )
  )
    throw incompleteStripe();
  return parsed.data;
}

export async function verifyStripeKey(value: string): Promise<Credentials> {
  if (!restrictedStripeKey.safeParse(value).success) throw bad();
  await subscriptions(value, 1);
  const sandbox = value.startsWith("rk_test_");
  return {
    access: value,
    refresh: "",
    expires: Number.MAX_SAFE_INTEGER,
    account: sandbox ? "sandbox" : "live",
    sandbox,
  };
}

export async function stripeOutcomes(tokens: Credentials, date: Date) {
  const groups = new Map<
    string,
    {
      price: z.infer<typeof stripePrice>;
      counts: Map<z.infer<typeof subscriptionStatus>, number>;
      ending: number;
    }
  >();
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 8; page++) {
    const response = await subscriptions(tokens.access, 25, cursor);
    for (const row of response.data) {
      if (seen.has(row.id) || row.items.has_more || !row.items.data.length)
        throw incompleteStripe();
      seen.add(row.id);
      const prices = new Map(
        row.items.data.map(({ price }) => [price.id, price]),
      );
      for (const price of prices.values()) {
        if (!price.recurring) continue;
        const group = groups.get(price.id) ?? {
          price,
          counts: new Map(),
          ending: 0,
        };
        group.counts.set(row.status, (group.counts.get(row.status) ?? 0) + 1);
        if (
          ["active", "trialing"].includes(row.status) &&
          row.cancel_at_period_end
        )
          group.ending++;
        groups.set(price.id, group);
      }
    }
    if (!response.has_more) {
      const day = date.toISOString().slice(0, 10),
        mode = tokens.sandbox ? "sandbox" : "live";
      return Array.from(
        groups,
        ([id, { price, counts, ending }]): SourceItem => {
          const name = (price.nickname?.trim() || id)
            .replace(/\u0000/g, "")
            .slice(0, 75);
          const cadence = price.recurring
            ? `every ${price.recurring.interval_count} ${price.recurring.interval}${price.recurring.interval_count === 1 ? "" : "s"}`
            : "";
          const labels = subscriptionStatus.options.map(
            (status) =>
              `${counts.get(status) ?? 0} ${status.replaceAll("_", " ")}`,
          );
          const value = `${day} UTC · ${mode} · ${name} · ${cadence} · ${labels.join(", ")} · ${ending} active or trialing set to cancel at period end.`;
          return {
            key: `${id}:${day}`,
            title: `Subscription outcomes · ${name} · ${day}`,
            value,
            private: true,
            excerpt: `${value}\nStripe recurring price: ${id}. Snapshot of current subscription statuses by price. A subscription can be counted under multiple prices.`,
            url: `https://dashboard.stripe.com/${tokens.sandbox ? "test/" : ""}subscriptions`,
          };
        },
      );
    }
    cursor = response.data.at(-1)?.id;
    if (!cursor) throw incompleteStripe();
  }
  throw new HttpError(
    422,
    "stripe_subscription_limit",
    "This import supports up to 200 subscriptions. No partial outcomes were imported.",
  );
}

export const quickbooksRealm = z.string().regex(/^\d{1,30}$/);
export const reportMonth = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
const quickbooksBase = (account: string, sandbox: boolean) =>
  `https://${sandbox ? "sandbox-" : ""}quickbooks.api.intuit.com/v3/company/${account}`;

export async function verifyQuickBooksAccount(
  tokens: Credentials,
  realm: string,
) {
  if (!quickbooksRealm.safeParse(realm).success) throw bad();
  const sandbox = process.env.QUICKBOOKS_ENVIRONMENT !== "production";
  // The authorized request is realm-scoped. CompanyInfo.Id identifies the
  // returned entity within that company and can differ from the realm ID.
  const account = z
    .object({ CompanyInfo: z.object({ Id: z.string().min(1) }) })
    .safeParse(
      await sourceJson(
        `${quickbooksBase(realm, sandbox)}/companyinfo/${realm}`,
        bearer(tokens.access),
      ),
    );
  if (!account.success)
    throw new HttpError(
      422,
      "quickbooks_company",
      "Could not verify the selected QuickBooks company.",
    );
  return { ...tokens, account: realm, sandbox };
}

const reportSchema = z.object({
  Header: z.object({
    ReportName: z.literal("ProfitAndLoss"),
    StartPeriod: z.string(),
    EndPeriod: z.string(),
    Currency: z.string().regex(/^[A-Z]{3}$/),
    ReportBasis: z.literal("Accrual"),
    Option: z
      .array(z.object({ Name: z.string(), Value: z.string() }))
      .optional(),
  }),
  Columns: z.object({ Column: z.array(z.object({ ColType: z.string() })) }),
  Rows: z
    .object({
      Row: z
        .array(
          z.object({
            group: z.string().optional(),
            Summary: z
              .object({ ColData: z.array(z.object({ value: z.string() })) })
              .optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});
const totals = {
  Income: "Income",
  COGS: "Cost of goods sold",
  GrossProfit: "Gross profit",
  Expenses: "Operating expenses",
  NetIncome: "Net income",
} as const;
export async function quickbooksProfitAndLoss(
  tokens: Credentials,
  month: string,
  now: Date,
): Promise<SourceItem[]> {
  if (
    !tokens.account ||
    !quickbooksRealm.safeParse(tokens.account).success ||
    !reportMonth.safeParse(month).success ||
    month >= now.toISOString().slice(0, 7)
  )
    throw new HttpError(
      422,
      "quickbooks_period",
      "Choose a completed calendar month for the report.",
    );
  const [year, monthNumber] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(year, monthNumber, 0))
    .toISOString()
    .slice(0, 10);
  const query = new URLSearchParams({
    start_date: start,
    end_date: end,
    accounting_method: "Accrual",
    summarize_column_by: "Total",
  });
  const parsed = reportSchema.safeParse(
    await sourceJson(
      `${quickbooksBase(tokens.account, Boolean(tokens.sandbox))}/reports/ProfitAndLoss?${query}`,
      bearer(tokens.access),
    ),
  );
  const invalid = () =>
    new HttpError(
      422,
      "quickbooks_report",
      "QuickBooks returned an unexpected profit and loss report. No financial records were imported.",
    );
  if (
    !parsed.success ||
    parsed.data.Header.StartPeriod !== start ||
    parsed.data.Header.EndPeriod !== end
  )
    throw invalid();
  const { Header, Rows } = parsed.data;
  if (
    Header.Option?.some(
      ({ Name, Value }) => Name === "NoReportData" && Value === "true",
    )
  )
    return [];
  const columns = parsed.data.Columns.Column;
  if (
    !Rows ||
    columns.length !== 2 ||
    columns[0].ColType !== "Account" ||
    columns[1].ColType !== "Money"
  )
    throw invalid();
  const amounts = new Map<string, string>();
  for (const row of Rows.Row ?? []) {
    if (!row.group || !Object.hasOwn(totals, row.group)) continue;
    const amount = row.Summary?.ColData[1]?.value;
    if (
      amounts.has(row.group) ||
      !amount ||
      !/^-?\d{1,24}(?:\.\d{1,8})?$/.test(amount)
    )
      throw invalid();
    amounts.set(row.group, amount);
  }
  if (!amounts.has("NetIncome")) throw invalid();
  const mode = tokens.sandbox ? "sandbox" : "production";
  const value =
    `${month} · ${mode} · Accrual · ${Header.Currency}\n` +
    [...amounts]
      .map(
        ([group, amount]) =>
          `${totals[group as keyof typeof totals]}: ${amount}`,
      )
      .join("\n");
  return [
    {
      key: `${mode}:profit-and-loss:${month}`,
      title: `Profit and loss · ${month} · ${mode}`,
      value,
      private: true,
      excerpt: `${value}\nQuickBooks Profit and Loss, ${start} through ${end}. Top-level report totals only.`,
    },
  ];
}
