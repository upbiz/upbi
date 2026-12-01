import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

async function main() {
  const url = process.env.UPBI_BASE_URL;
  if (
    !url ||
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)
  )
    throw new Error("Set UPBI_BASE_URL to the local demo.");
  const res = await fetch(url + "/demo/start", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: url },
  });
  if (res.status !== 303)
    throw new Error("Demo consent returned " + res.status);
  const cookies = Object.fromEntries(
    res.headers.getSetCookie().map((c) => c.split(";")[0].split("=")),
  );
  const dir = join(".local", "cli-" + randomUUID().slice(0, 8));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const client of ["promotions", "support"]) {
    const token = cookies["upbi_" + client];
    if (!token) throw new Error("Missing " + client + " grant");
    const filename = join(dir, client + ".env");
    await writeFile(
      filename,
      "UPBI_URL=" + url + "\nUPBI_TOKEN=" + token + "\n",
      { flag: "wx", mode: 0o600 },
    );
    console.log(
      'node --env-file="' +
        filename +
        '" --import tsx clients/' +
        client +
        "/cli.ts --list",
    );
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
