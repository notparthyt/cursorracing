import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const file = "src/lib/generated/model-streams.json";
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
const revision = git("rev-parse", "HEAD");
const previous = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const clearance = JSON.parse(readFileSync("scripts/site/asset-clearance.json", "utf8"));
const cleared = rights => rights?.modification === true && rights?.redistribution === true &&
  typeof rights.evidence === "string" && Boolean(rights.evidence.trim());
if (!cleared(clearance.publicAssetRule)) throw new Error("Public asset clearance is required");
const result = {};
for (const path of git("ls-files", "-z", "--", "public").split("\0").filter(p => p.endsWith(".glb"))) {
  const relative = path.slice("public/".length);
  const track = /^tracks\/([^/]+)\//.exec(relative)?.[1];
  if ((track && !cleared(clearance.tracks?.[track])) ||
      Object.keys(clearance.blockedAssetPrefixes || {}).some(prefix => relative.startsWith(prefix))) continue;
  const object = "HEAD:" + path;
  const size = Number(git("cat-file", "-s", object));
  if (size > 200 && size < 1024 * 1024) continue;
  const pointer = size <= 200 ? git("show", object) : "";
  const oid = size > 200
    ? createHash("sha256").update(execFileSync("git", ["show", object], { maxBuffer: size + 1024 })).digest("hex")
    : /^oid sha256:([a-f0-9]{64})$/m.exec(pointer)?.[1];
  if (!oid) continue;
  const key = "/" + path.slice("public/".length);
  result[key] = previous[key]?.oid === oid ? previous[key] : {
    oid,
    url: (size > 200 ? "https://raw.githubusercontent.com/notparthyt/cursorracing/" :
      "https://media.githubusercontent.com/media/notparthyt/cursorracing/") + revision + "/" + path
  };
}
if (!Object.keys(result).length) throw new Error("No Git LFS model pointers found");
mkdirSync(dirname(file), { recursive: true });
const json = JSON.stringify(result, null, 2) + "\n";
if (!existsSync(file) || readFileSync(file, "utf8") !== json) writeFileSync(file, json);
console.log("Model streaming manifest:", Object.keys(result).length, "models");
