// The optional hosting layer forwards only Vercel's access proof to the same protected
// deployment. App grants still travel independently on the public UPBI HTTP contract.
export function demoTransport(req: Request, origin: string): typeof fetch {
  if (process.env.VERCEL !== "1") return fetch;
  const session = req.headers
    .get("cookie")
    ?.split(/;\s*/)
    .filter(
      (v) =>
        v.startsWith("_vercel_jwt=") ||
        v.startsWith("_vercel_protection_bypass="),
    )
    .join("; ");
  const bypass =
    req.headers.get("x-vercel-protection-bypass") ??
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return (input, init) => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
      origin,
    );
    if (url.origin !== origin) throw new Error("Unexpected deployment origin.");
    const headers = new Headers(init?.headers);
    if (session) headers.set("Cookie", session);
    if (bypass) headers.set("x-vercel-protection-bypass", bypass);
    return fetch(url, { ...init, headers, redirect: "error" });
  };
}
