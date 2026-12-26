import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createBrotliCompress, createGzip, constants } from "node:zlib";
import { execFileSync } from "node:child_process";

const manifest = JSON.parse(readFileSync("src/lib/generated/model-streams.json", "utf8"));
const clearance = JSON.parse(readFileSync("scripts/site/asset-clearance.json", "utf8"));
const upload = process.argv.includes("--upload");
const bucket = "cursorracing-assets";
const work = mkdtempSync(join(process.env.CURSORRACING_ASSET_TMP || tmpdir(), "cr-models-"));
const seen = new Set();
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
function put(key, file, encoding) {
  execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "r2", "object", "put",
    bucket + "/" + key, "--remote", "--file", file, "--content-type", "model/gltf-binary",
    ...(encoding ? ["--content-encoding", encoding] : []),
    "--config", "cloudflare/cursorracing-assets/wrangler.jsonc"], {stdio:"inherit"});
}
try {
  for (const [path, {oid}] of Object.entries(manifest)) {
    const track = /^\/tracks\/([^/]+)\//.exec(path)?.[1];
    if (track && !(clearance.tracks?.[track]?.modification && clearance.tracks?.[track]?.redistribution &&
        clearance.tracks[track].evidence?.trim())) continue;
    if (!track && !(clearance.publicAssetRule?.modification && clearance.publicAssetRule?.redistribution &&
        clearance.publicAssetRule.evidence?.trim())) continue;
    if (Object.keys(clearance.blockedAssetPrefixes || {}).some(prefix => path.slice(1).startsWith(prefix))) continue;
    if (seen.has(oid)) continue;
    seen.add(oid);
    const file = resolve("public" + path);
    if (await digest(file) !== oid) throw new Error("Model differs from committed manifest: " + path);
    if (!upload) { console.log("Planned", path); continue; }
    const key = "models/" + oid + ".glb";
    put(key, file);
    for (const [encoding, suffix, compressor] of [
      ["br", ".br", createBrotliCompress({params:{[constants.BROTLI_PARAM_QUALITY]:5}})],
      ["gzip", ".gz", createGzip({level:6})]
    ]) {
      const variant = join(work, "model" + suffix);
      await pipeline(createReadStream(file), compressor, createWriteStream(variant));
      if (statSync(variant).size < statSync(file).size * 0.95) put(key + suffix, variant, encoding);
      rmSync(variant);
    }
  }
  console.log(upload ? "Uploaded" : "Verified", seen.size, "cleared models");
} finally { rmSync(work, {recursive:true, force:true}); }
