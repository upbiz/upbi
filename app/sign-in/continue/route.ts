import { siteOrigin, userSession } from "@/server/auth";
import { verifiedRequest } from "@/server/auth/consent";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const parsed = new URL(request.url),
    signed = await verifiedRequest(parsed.searchParams.toString());
  const base = siteOrigin();
  if (!base || !signed)
    return Response.json(
      { error: "invalid_authorization_request" },
      { status: 400 },
    );
  const session = await userSession(request.headers);
  if (!session)
    return Response.redirect(
      base + "/sign-in?" + parsed.searchParams.toString(),
      303,
    );
  const prompts = (signed.get("prompt") || "").split(" ").filter(Boolean);
  const issued = Number(signed.get("ba_iat"));
  const age = signed.has("max_age") ? Number(signed.get("max_age")) : null;
  const loginTime = new Date(session.session.createdAt).getTime();
  if (
    ((prompts.includes("login") || age === 0) &&
      (!Number.isFinite(issued) || loginTime < issued - 1000)) ||
    (age !== null && age > 0 && Date.now() - loginTime > age * 1000 + 1000)
  )
    return Response.redirect(
      base + "/sign-in?" + parsed.searchParams.toString(),
      303,
    );
  for (const key of ["sig", "exp", "ba_iat", "ba_pl", "ba_param"])
    signed.delete(key);
  const rest = prompts.filter((p) => p !== "login");
  if (rest.length) signed.set("prompt", rest.join(" "));
  else signed.delete("prompt");
  if (age === 0) signed.delete("max_age");
  return Response.redirect(
    base + "/api/auth/oauth2/authorize?" + signed.toString(),
    303,
  );
}
