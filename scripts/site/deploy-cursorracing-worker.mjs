import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";

// Deliberate deployment only. The secret file exists briefly outside the repository.
if (!process.argv.includes("--deploy")) throw new Error("Pass --deploy to publish the CursorRacing Worker");
const origin = process.env.CURSORRACING_WEB_ORIGIN;
if (!origin || new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin) {
  throw new Error("Set CURSORRACING_WEB_ORIGIN to the exact HTTPS website origin");
}
if (!process.env.CLOUDFLARE_ACCOUNT_ID) throw new Error("Set CLOUDFLARE_ACCOUNT_ID to your CursorRacing Cloudflare account");
const local = parseEnv(readFileSync(".env", "utf8"));
const project = process.env.BATON_PROJECT || local.BATON_PROJECT;
const secret = process.env.BATON_TURN_SECRET || local.BATON_TURN_SECRET;
const host = process.env.BATON_HOST || local.BATON_HOST;
if (!project || !/^[a-zA-Z0-9_.-]{1,128}$/.test(project) || !secret?.trim()) {
  throw new Error("Valid BATON_PROJECT and BATON_TURN_SECRET are required in .env or the environment");
}
if (host && !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) throw new Error("Invalid BATON_HOST");
const dir = mkdtempSync(join(tmpdir(), "cursorracing-worker-"));
try {
  const file = join(dir, "secrets.json");
  writeFileSync(file, JSON.stringify({ BATON_PROJECT: project, BATON_TURN_SECRET: secret, ...(host ? { BATON_HOST: host } : {}) }), { mode: 0o600 });
  const env = { ...process.env };
  delete env.BATON_TURN_SECRET;
  delete env.BATON_PROJECT;
  delete env.BATON_HOST;
  // Wrangler derives an unregistered workers.dev subdomain from its working directory.
  const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");
  const config = resolve("cloudflare/cursorracing/wrangler.jsonc");
  execFileSync(process.execPath, [wrangler, "deploy", "--config", config,
    "--var", `DEV_ORIGINS:${origin}`, "--secrets-file", file], { env, cwd: resolve("cloudflare/cursorracing"), stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
