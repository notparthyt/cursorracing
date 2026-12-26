import { execFileSync } from "node:child_process";

const api = process.env.CURSORRACING_API_URL || process.env.NEXT_PUBLIC_ONLINE_API;
const site = process.env.CURSORRACING_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
function httpsUrl(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`Set ${name} to an HTTPS URL`); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error(`Invalid ${name}`);
  return url;
}
const apiUrl = httpsUrl(api, "CURSORRACING_API_URL");
if (apiUrl.pathname.replace(/\/$/, "") !== "/api") throw new Error("CURSORRACING_API_URL must end in /api");
const siteUrl = httpsUrl(site, "CURSORRACING_SITE_URL");
if (siteUrl.pathname !== "/") throw new Error("CURSORRACING_SITE_URL must be an origin");

const ids = execFileSync(process.execPath, ["scripts/site/asset-clearance.mjs", "--print-track-ids"], { encoding: "utf8" })
  .trim().split(/\r?\n/).at(-1);
if (!ids || !/^[a-z0-9_,]+$/.test(ids) || !ids.split(",").includes("interlagos_f1_2023")) throw new Error("Invalid cleared track list");
const env = {
  ...process.env,
  NEXT_PUBLIC_BASE_PATH: "", NEXT_PUBLIC_GITHUB_PAGES: "1", NEXT_PUBLIC_SITE_URL: siteUrl.origin,
  NEXT_PUBLIC_ONLINE_API: apiUrl.origin + "/api", NEXT_PUBLIC_HOSTED_CONTENT: "0",
  NEXT_PUBLIC_TRACK_ALLOW: ids, NEXT_PUBLIC_DEFAULT_TRACK_ID: "interlagos_f1_2023",
  NEXT_PUBLIC_DISABLE_MODEL_BUILDS: "1", NEXT_PUBLIC_ONLINE_SOCKET_BASE: "",
  NEXT_PUBLIC_BUILD: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_BUILD || "local",
  BATON_PROJECT: "", BATON_HOST: "", BATON_TURN_SECRET: "", LIBRECORSA_CONTENT_KEY: "",
};
for (const key of Object.keys(env)) if (/^NEXT_PUBLIC_.*(?:TURN|CREDENTIAL|SECRET|TOKEN)/i.test(key)) delete env[key];
const run = (args) => execFileSync(process.execPath, args, { env, stdio: "inherit" });
run(["scripts/assets/build-model-streams.mjs"]);
run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
run(["scripts/site/build-offline-manifest.mjs"]);
run(["scripts/site/asset-clearance.mjs", "--prune", "out"]);
run(["scripts/assets/prune-streamed-models.mjs", "out"]);
