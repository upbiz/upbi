import { HttpError, bad, forbidden } from "./common";
export function sameOrigin(request: Request) {
  const base = process.env.UPBI_BASE_URL;
  if (!base || request.headers.get("origin") !== new URL(base).origin)
    throw forbidden();
}
export async function limitedJson(
  request: Request,
  limit = 150000,
): Promise<Record<string, any>> {
  const stream = request.body?.getReader();
  if (!stream) throw bad();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await stream.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await stream.cancel();
      throw new HttpError(413, "too_large", "Request is too large.");
    }
    chunks.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw bad();
}
