import test from "node:test";
import assert from "node:assert/strict";
import { HttpError, localDemo, originCheck } from "../server/common";

test("hosted consent binds each enabled target and checks the browser origin", (t) => {
  const keys = [
    "VERCEL",
    "VERCEL_ENV",
    "VERCEL_URL",
    "VERCEL_BRANCH_URL",
    "UPBI_PRIVATE_PREVIEW",
    "UPBI_PRIVATE_PILOT_HOSTS",
  ] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, {
    VERCEL: "1",
    VERCEL_ENV: "production",
    VERCEL_URL: "unique.example",
  });
  const req = (host: string, origin = "https://" + host) =>
    new Request("https://" + host + "/demo/start", {
      headers: { Host: host, Origin: origin },
    });
  const denied = (fn: () => unknown, status: number) =>
    assert.throws(
      fn,
      (e: unknown) => e instanceof HttpError && e.status === status,
    );
  denied(() => localDemo(req("unique.example")), 404);
  process.env.UPBI_PRIVATE_PILOT_HOSTS = "stable.example, second.example";
  for (const host of ["stable.example", "second.example", "unique.example"])
    assert.equal(localDemo(req(host)), "https://" + host);
  denied(() => localDemo(req("wrong.example")), 404);
  denied(
    () => originCheck(req("stable.example", "https://wrong.example")),
    403,
  );
  process.env.VERCEL_ENV = "preview";
  denied(() => localDemo(req("stable.example")), 404);
  process.env.UPBI_PRIVATE_PREVIEW = "1";
  assert.equal(localDemo(req("unique.example")), "https://unique.example");
  denied(() => localDemo(req("stable.example")), 404);
});
