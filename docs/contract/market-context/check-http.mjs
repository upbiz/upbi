import Ajv from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { readFile } from "node:fs/promises";
import { run } from "./conformance.mjs";
const schema = JSON.parse(
  await readFile(new URL("./response.schema.json", import.meta.url)),
);
const ajv = new Ajv({ strictRequired: false, strictTypes: false });
formats(ajv);
const cfg = JSON.parse(await readFile(process.argv[2], "utf8"));
if (
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(cfg.origin) ||
  !cfg.brain.startsWith("market-test-")
)
  throw Error("Synthetic loopback conformance fixture required");
console.log(JSON.stringify(await run(cfg, ajv.compile(schema))));
