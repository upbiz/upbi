export const providerNames = {
  gemini: "Gemini",
  openai: "OpenAI GPT",
  anthropic: "Claude",
} as const;
export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
export const count = (n: number) => new Intl.NumberFormat("en-US").format(n);
export const billingDate = (s: string, time = false) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
    ...(time
      ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" }
      : {}),
  }).format(new Date(s));
