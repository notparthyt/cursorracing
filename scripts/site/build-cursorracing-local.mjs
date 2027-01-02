// Produce one identical, network-independent racing export for the two local shells.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const tracked = new Set(execFileSync("git", ["ls-files", "public"], {encoding:"utf8"})
  .trim().split(/\r?\n/).map(name => name.slice("public/".length)));
const clearance = JSON.parse(readFileSync("scripts/site/asset-clearance.json", "utf8"));
if (clearance.publicAssetRule?.modification !== true || clearance.publicAssetRule?.redistribution !== true || !clearance.publicAssetRule?.evidence?.trim()) {
  throw new Error("Non-track public assets lack an explicit packaging clearance record");
}
const clearedTracks = new Set(Object.entries(clearance.tracks ?? {})
  .filter(([, rights]) => rights?.modification === true && rights?.redistribution === true && typeof rights?.evidence === "string" && rights.evidence.trim())
  .map(([id]) => id));
const blockedAssetPrefixes = Object.keys(clearance.blockedAssetPrefixes ?? {});
const additionalAssets = Object.entries(clearance.additionalAssets ?? {});
const explicitlyClearedAssets = additionalAssets.map(([name, rights]) => {
  if (!/^[a-z0-9_-]+(?:\/[a-z0-9._-]+)+$/.test(name) || name.split("/").some(part => part === "." || part === "..")) {
    throw new Error("Unsafe additional public asset path: " + name);
  }
  if (rights?.modification !== true || rights?.redistribution !== true || typeof rights?.evidence !== "string" || !rights.evidence.trim()) {
    throw new Error("Additional public asset lacks explicit modification and redistribution clearance: " + name);
  }
  if (!existsSync(join("public", name))) throw new Error("Cleared additional public asset is missing: " + name);
  return name;
});
const explicitlyClearedAssetSet = new Set(explicitlyClearedAssets);
const packagedTracked = [...new Set([...tracked, ...explicitlyClearedAssets])]
  .filter(name => (!name.startsWith("tracks/") || explicitlyClearedAssetSet.has(name) ||
      [...clearedTracks].some(id => name.startsWith(`tracks/${id}/`))) &&
    !blockedAssetPrefixes.some(prefix => name.startsWith(prefix)));
const circuits = JSON.parse(readFileSync("public/tracks/index.json", "utf8"))
  .map(t => t.id)
  .filter(id => clearedTracks.has(id) && tracked.has(`tracks/${id}/${id}.glb`) && tracked.has(`tracks/${id}/track_data.json`));
const defaultTrack = "nurburgring_gp_2016";
if (!circuits.includes(defaultTrack)) throw new Error("Missing default track");
const api = process.env.CURSORRACING_ROOM_API?.replace(/\/+$/, "") || "";
if (api && !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9_-]+)*$/i.test(api)) throw new Error("Expected HTTPS room API");
const stageSetting = process.env.CURSORRACING_NATIVE_STAGE || "artifacts/native-game";
const stage = resolve(stageSetting);
const stageRootSetting = process.env.CURSORRACING_NATIVE_STAGE_ROOT;
if (stageRootSetting) {
  const stageRoot = resolve(stageRootSetting);
  const withinRoot = relative(stageRoot, stage);
  if (!withinRoot || withinRoot === ".." || withinRoot.startsWith(`..${sep}`) || isAbsolute(withinRoot)) {
    throw new Error("CURSORRACING_NATIVE_STAGE must be a child of CURSORRACING_NATIVE_STAGE_ROOT");
  }
} else if (!/^artifacts[\\/]native-game(?:-[A-Za-z0-9_-]+)?$/.test(stageSetting)) {
  throw new Error("CURSORRACING_NATIVE_STAGE must stay under artifacts/native-game unless an explicit stage root is set");
}
// Resolve identical skin maps before decoding. A changed atlas automatically
// gets its own URL on the next export, even when its filename stays the same.
const skinSources = new Map();
const skinAliases = {};
for (const name of packagedTracked) {
  if (!/^cars\/hyper-rb22\/skins\/[^/]+\/(paint|decals)\.png$/.test(name)) continue;
  const digest = createHash("sha256").update(readFileSync(join("public", name))).digest("hex");
  const source = skinSources.get(digest);
  if (source) skinAliases["/" + name] = source;
  else skinSources.set(digest, "/" + name);
}
const env = {
  ...process.env, NEXT_PUBLIC_DEFAULT_TRACK_ID: defaultTrack,
  CURSORRACING_BUILD_MEMORY_SAFE: "1",
  NEXT_PUBLIC_RB22_SKIN_ALIASES: JSON.stringify(skinAliases),
  NEXT_PUBLIC_CURSORRACING_LOCAL: "1", NEXT_PUBLIC_ONLINE_API: api, NEXT_PUBLIC_HOSTED_CONTENT: "0",
  // Town13 is available only from the Free Roam entry point. Keep it out of the race calendar while allowing TrackGate
  // to resolve the same map through its existing simulator and renderer.
  NEXT_PUBLIC_TRACK_ALLOW: [...circuits, "carla_town13_slice"].join(","),
  NEXT_PUBLIC_ONLINE_SOCKET_BASE: "", NEXT_PUBLIC_TURN_URLS: "", NEXT_PUBLIC_TURN_USERNAME: "", NEXT_PUBLIC_TURN_CREDENTIAL: "",
  NEXT_PUBLIC_PACKED_BANKS: packagedTracked.filter(n => n.endsWith("/audio/manifest.json"))
    .map(n => "/" + n.slice(0, -"manifest.json".length)).join(","),
  NEXT_PUBLIC_GITHUB_PAGES: "0", NEXT_PUBLIC_BASE_PATH: "", NEXT_PUBLIC_DISABLE_MODEL_BUILDS: "1",
  NEXT_PUBLIC_SITE_URL: "https://notparthyt.github.io/cursorracing", NEXT_PUBLIC_HOSTED_ALLOW: "",
  LIBRECORSA_CONTENT_KEY: "", NEXT_PUBLIC_STORE_BUILD: "",
};
// Next also reads .env automatically. Empty existing variables take priority over files.
for (const key of ["BATON_PROJECT", "BATON_TURN_SECRET", "BATON_HOST"]) env[key] = "";
execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], { env, stdio: "inherit" });

const index = JSON.parse(readFileSync("out/tracks/index.json", "utf8")).filter(t => circuits.includes(t.id));
if (index.length !== circuits.length) throw new Error("Incomplete circuit index");
const files = new Set(["index.html", "play.html", "play.txt", "free-roam.html", "free-roam.txt", "404.html", "manifest.webmanifest", "favicon.ico",
  "privacy.html", "terms.html", "about.html", "download.html", "build.json"]);
for (const dir of ["_next/static", "play", "free-roam"]) {
  for (const entry of readdirSync(join("out", dir), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = join(entry.parentPath, entry.name).replaceAll("\\", "/").slice(4);
    if (!/\.(?:map|tsx?|pem|key|pfx|jks|keystore)$/i.test(name) && !name.includes("/.")) files.add(name);
  }
}
for (const name of packagedTracked) {
  if (name.startsWith("tracks/") && !explicitlyClearedAssetSet.has(name) && !circuits.some(id => name.startsWith(`tracks/${id}/`))) continue;
  if (/^(ai|audio|basis|cars|free-roam|home|sky|surface|vendor|tracks)\//.test(name) ||
      /^branding\/(cursor-racing-|favicon-|icon-)/.test(name)) files.add(name);
}
for (const id of circuits) {
  if (!tracked.has(`tracks/${id}/${id}.glb`)) throw new Error("Missing GLB for " + id);
}
for (const name of files) {
  if (!existsSync(join("out", name))) throw new Error("Missing " + name);
  if (/\.(js|html|json|txt)$/i.test(name) && /librecorsa\.org/i.test(readFileSync(join("out", name), "utf8"))) {
    throw new Error("Unexpected upstream domain in " + name);
  }
}
// Keep any previous build intact and never mix hashed chunks from different versions.
if (existsSync(stage)) renameSync(stage, stage + "-" + Date.now());
for (const name of files) {
  const dest = join(stage, name);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join("out", name), dest);
}
writeFileSync(join(stage, "tracks/index.json"), JSON.stringify(index));
writeFileSync(join(stage, "network.json"), JSON.stringify({ api }));
for (const notice of ["CREDITS.md", "LICENSE", "LICENSE-F1-MIT", "THIRD_PARTY_NOTICES.md"]) {
  copyFileSync(notice, join(stage, notice));
}
copyFileSync("scripts/site/asset-clearance.json", join(stage, "ASSET_CLEARANCE.json"));
console.log("Staged CursorRacing in", stage, circuits.length, "tracks", files.size, "files");
