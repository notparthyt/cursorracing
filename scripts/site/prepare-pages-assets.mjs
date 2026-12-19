import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "out");
const ASSET_BASE = "https://notparthyt.github.io/cursorracing-assets";
const EXTERNAL_MODELS = ["nurburgring_nordschleife", "shanghai_blckbox_2021"];

for (const id of EXTERNAL_MODELS) {
  const trackDir = path.resolve(OUT, "tracks", id);
  const dataFile = path.join(trackDir, "track_data.json");
  const modelFile = path.join(trackDir, `${id}.glb`);
  if (!trackDir.startsWith(`${path.resolve(OUT)}${path.sep}`)) throw new Error(`Refusing to edit outside the Pages output: ${trackDir}`);
  if (!existsSync(dataFile) || !existsSync(modelFile)) throw new Error(`Missing Pages model or track data for ${id}`);

  const data = JSON.parse(readFileSync(dataFile, "utf8"));
  if (!data.metadata?.mesh || typeof data.metadata.mesh.url !== "string") {
    throw new Error(`Track data has no metadata.mesh.url for ${id}`);
  }
  data.metadata.mesh.url = `${ASSET_BASE}/${id}.glb`;
  writeFileSync(dataFile, `${JSON.stringify(data)}\n`);
  unlinkSync(modelFile);
  console.log(`${id}: model URL moved to ${ASSET_BASE}/${id}.glb`);
}
