import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { migrate } from "./migrate";
import { pool } from "../server/db";

async function setup() {
  const dir = path.resolve(".local");
  const data = path.join(dir, "database");
  const port = 55487;
  const bin =
    process.env.PG_BIN ??
    (process.platform === "win32"
      ? ["18", "17", "16"]
          .map((v) => path.join("C:/Program Files/PostgreSQL", v, "bin"))
          .find((p) => existsSync(path.join(p, "initdb.exe")))
      : "");
  const command = (name: string, args: string[], quiet = false) => {
    const launch = name === "pg_ctl" && args[0] === "start";
    const log = path.join(dir, "pg-control.log");
    const fd = launch ? openSync(log, "w") : undefined;
    const res = spawnSync(bin ? path.join(bin, name) : name, args, {
      encoding: "utf8",
      windowsHide: true,
      stdio: fd !== undefined ? ["ignore", fd, fd] : "pipe",
    });
    if (fd !== undefined) closeSync(fd);
    if (!quiet && res.status !== 0)
      throw new Error(
        res.error?.message ??
          (res.stderr ||
            res.stdout ||
            (launch ? readFileSync(log, "utf8") : name + " failed")),
      );
    return res.status;
  };
  mkdirSync(dir, { recursive: true });
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  if (!process.env.DATABASE_URL || existsSync(path.join(data, "PG_VERSION"))) {
    if (!existsSync(path.join(data, "PG_VERSION"))) {
      const pw = randomBytes(32).toString("hex");
      const tmp = path.join(dir, "init-" + randomBytes(8).toString("hex"));
      writeFileSync(tmp, pw + "\n", { mode: 0o600, flag: "wx" });
      try {
        command("initdb", [
          "-D",
          data,
          "-U",
          "upbi_demo",
          "-A",
          "scram-sha-256",
          "--pwfile",
          tmp,
          "--encoding=UTF8",
          "--locale=C",
        ]);
      } finally {
        unlinkSync(tmp);
      }
      const url =
        "postgresql://upbi_demo:" + pw + "@127.0.0.1:" + port + "/postgres";
      writeFileSync(
        ".env.local",
        "DATABASE_URL=" +
          url +
          "\nUPBI_BASE_URL=http://127.0.0.1:4386\nUPBI_DEMO=1\n",
        { flag: "wx", mode: 0o600 },
      );
      process.env.DATABASE_URL = url;
    }
    if (command("pg_ctl", ["status", "-D", data], true) !== 0) {
      command("pg_ctl", [
        "start",
        "-w",
        "-t",
        "20",
        "-D",
        data,
        "-l",
        path.join(dir, "database.log"),
        "-o",
        "-h 127.0.0.1 -p " + port,
      ]);
    }
  }
  await migrate();
  console.log("PostgreSQL is ready. Start the app on port 4386.");
}
setup()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (process.env.DATABASE_URL) await pool().end();
  });
