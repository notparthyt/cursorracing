import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const root = process.cwd();
const sourceIndexPath = resolve(root, "public/tracks/index.json");
const clearancePath = resolve(root, "scripts/site/asset-clearance.json");
const clearance = JSON.parse(readFileSync(clearancePath, "utf8"));
const sourceIndex = JSON.parse(readFileSync(sourceIndexPath, "utf8"));
if (!Array.isArray(sourceIndex)) throw new Error("public/tracks/index.json must be a JSON array");
if (clearance.publicAssetRule?.modification !== true || clearance.publicAssetRule?.redistribution !== true || !clearance.publicAssetRule?.evidence?.trim()) {
  throw new Error("Non-track public assets lack an explicit packaging clearance record");
}

const safeId = (id) => typeof id === "string" && /^[a-z0-9_-]+$/.test(id);
const allowed = new Set(
  Object.entries(clearance.tracks ?? {})
    .filter(([, rights]) => rights?.modification === true && rights?.redistribution === true && typeof rights?.evidence === "string" && rights.evidence.trim())
    .map(([id]) => id),
);

if (allowed.size === 0) throw new Error("No circuit has both modification and redistribution clearance");
for (const id of allowed) {
  if (!safeId(id)) throw new Error(`Unsafe circuit id in the clearance file: ${id}`);
}
for (const id of Object.keys(clearance.blockedTracks ?? {})) {
  if (!safeId(id)) throw new Error(`Unsafe blocked circuit id in the clearance file: ${id}`);
}
for (const prefix of Object.keys(clearance.blockedAssetPrefixes ?? {})) {
  if (!/^(?:[a-z0-9_-]+\/)+$/.test(prefix)) throw new Error(`Unsafe blocked asset prefix: ${prefix}`);
}
for (const [name, rights] of Object.entries(clearance.additionalAssets ?? {})) {
  if (!/^[a-z0-9_-]+(?:\/[a-z0-9._-]+)+$/.test(name) || name.split("/").some((part) => part === "." || part === "..")) {
    throw new Error(`Unsafe additional public asset path: ${name}`);
  }
  if (rights?.modification !== true || rights?.redistribution !== true || typeof rights?.evidence !== "string" || !rights.evidence.trim()) {
    throw new Error(`Additional public asset lacks explicit modification and redistribution clearance: ${name}`);
  }
  if (!existsSync(resolve(root, "public", name))) throw new Error(`Cleared additional public asset is missing: ${name}`);
}

const localIds = sourceIndex.filter((track) => {
  if (!safeId(track?.id)) throw new Error("Track index contains an unsafe id");
  return existsSync(resolve(root, "public/tracks", track.id, `${track.id}.glb`)) && existsSync(resolve(root, "public/tracks", track.id, "track_data.json"));
})
  .map((track) => track.id);
const localSet = new Set(localIds);
const clearedIds = localIds.filter((id) => allowed.has(id));
const deniedIds = localIds.filter((id) => !allowed.has(id));
const indexedIds = new Set(sourceIndex.map((track) => track.id));
const staleClearances = [...allowed].filter((id) => !indexedIds.has(id));
if (staleClearances.length) throw new Error(`Clearance refers to tracks missing from the index: ${staleClearances.join(", ")}`);
const clearedButMissing = [...allowed].filter((id) => !localSet.has(id));
if (clearedButMissing.length) throw new Error(`Cleared tracks are missing model/data files: ${clearedButMissing.join(", ")}`);

if (deniedIds.length) {
  console.log(`Packaging blocked ${deniedIds.length} circuit(s) without explicit clearance: ${deniedIds.join(", ")}`);
}

const args = process.argv.slice(2);
if (args.includes("--print-track-ids")) {
  process.stdout.write(clearedIds.join(","));
  process.exit(0);
}

if (args.includes("--github-env")) {
  const envFile = process.env.GITHUB_ENV;
  if (!envFile) throw new Error("GITHUB_ENV is required for --github-env");
  appendFileSync(envFile, `NEXT_PUBLIC_TRACK_ALLOW=${clearedIds.join(",")}\n`);
  console.log(`Wrote ${clearedIds.length} cleared circuit ids to the GitHub build environment`);
  process.exit(0);
}

const pruneAt = args.indexOf("--prune");
if (pruneAt !== -1) {
  const output = resolve(root, args[pruneAt + 1] ?? "");
  if (output !== resolve(root, "out")) throw new Error("--prune only accepts the repository out directory");
  const outputIndexPath = resolve(output, "tracks/index.json");
  const outputIndex = JSON.parse(readFileSync(outputIndexPath, "utf8"));
  if (!Array.isArray(outputIndex)) throw new Error("out/tracks/index.json must be a JSON array");
  if (outputIndex.some((track) => !safeId(track?.id))) throw new Error("out/tracks/index.json contains an unsafe id");
  const kept = outputIndex.filter((track) => allowed.has(track?.id) && localSet.has(track.id));
  const keepIds = new Set(kept.map((track) => track.id));
  const trackRoot = resolve(output, "tracks");
  let removed = 0;
  for (const entry of readdirSync(trackRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || keepIds.has(entry.name)) continue;
    const path = resolve(trackRoot, entry.name);
    const rel = relative(output, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Refusing to prune outside out: ${path}`);
    rmSync(path, { recursive: true, force: true });
    removed++;
  }
  for (const prefix of Object.keys(clearance.blockedAssetPrefixes ?? {})) {
    const path = resolve(output, prefix);
    const rel = relative(output, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Refusing to prune outside out: ${path}`);
    rmSync(path, { recursive: true, force: true });
  }
  writeFileSync(outputIndexPath, `${JSON.stringify(kept)}\n`);
  console.log(`Kept ${kept.length} explicitly cleared circuits; removed ${removed} un-cleared or unlisted track directories and blocked car directories`);
  process.exit(0);
}

if (args.includes("--check")) {
  console.log(`Clearance records cover ${clearedIds.length} local circuits; ${deniedIds.length} are excluded`);
  process.exit(0);
}

throw new Error("Usage: node scripts/site/asset-clearance.mjs --check | --print-track-ids | --github-env | --prune out");
