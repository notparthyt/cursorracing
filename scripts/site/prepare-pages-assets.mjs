import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "out");
const ASSET_BASE = "https://notparthyt.github.io/cursorracing-assets";
const LFS_ASSET_BASE = "https://media.githubusercontent.com/media/notparthyt/cursorracing/performance/cursorracing-publication/public/tracks";
const EXTERNAL_MODELS = [
  "algarve_portimao_2023",
  "buddh",
  "cota",
  "daytona",
  "daytona_oval",
  "lusail",
  // Keep the revised GP mesh alongside its matching grid and physics data.
  "nurburgring_nordschleife",
  "oschersleben",
  "qiddiya",
  "sachsenring",
  "sachsenring_short",
  "shanghai_blckbox_2021",
  "spielberg",
  "spielberg_inner",
  "spielberg_south",
];
const EXTERNAL_LFS_MODELS = [
  "abu_dhabi_2024",
  "bahrain_2027",
  "cota_reboot_gp",
  "hungaroring_2024",
  "interlagos_vhe",
  "istanbul_park_2021",
  "jeddah_nukedrop_2024",
  "las_vegas_f1_2024",
  "melbourne_f1_2025",
  "melbourne_gpk_2022",
  "mexico_city_2023",
  "miami_2023",
  "montreal_2022",
  "montreal_f1_alpha_037",
  "nurburgring_24h",
  "nurburgring_nordschleife_fn",
  "silverstone_o21_2024",
  "singapore_f1_2023",
  "suzuka_2026",
];
const EXTERNAL_CAR_MODELS = [
  "cars/hyper-rb22/model/redbull22.glb",
  "cars/hyper-rb22/model/redbull22-LOD1.glb",
  "cars/hyper-rb22/model/redbull22-LOD1-textured-optimized.glb",
  "cars/amg-gt3-evo/model/amg-gt3-evo.glb",
];
const publishedTracks = new Set(JSON.parse(readFileSync(path.join(OUT, "tracks/index.json"), "utf8")).map((track) => track.id));

for (const id of EXTERNAL_MODELS) {
  if (!publishedTracks.has(id)) continue;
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

for (const id of EXTERNAL_LFS_MODELS) {
  if (!publishedTracks.has(id)) continue;
  const trackDir = path.resolve(OUT, "tracks", id);
  const dataFile = path.join(trackDir, "track_data.json");
  const modelFile = path.join(trackDir, `${id}.glb`);
  if (!trackDir.startsWith(`${path.resolve(OUT)}${path.sep}`)) throw new Error(`Refusing to edit outside the Pages output: ${trackDir}`);
  if (!existsSync(dataFile) || !existsSync(modelFile)) throw new Error(`Missing Pages model or track data for ${id}`);

  const data = JSON.parse(readFileSync(dataFile, "utf8"));
  if (!data.metadata?.mesh || typeof data.metadata.mesh.url !== "string") {
    throw new Error(`Track data has no metadata.mesh.url for ${id}`);
  }
  data.metadata.mesh.url = `${LFS_ASSET_BASE}/${id}/${id}.glb`;
  writeFileSync(dataFile, `${JSON.stringify(data)}\n`);
  unlinkSync(modelFile);
  console.log(`${id}: model URL moved to GitHub LFS media`);
}

for (const relativePath of EXTERNAL_CAR_MODELS) {
  const modelFile = path.resolve(OUT, relativePath);
  if (!modelFile.startsWith(`${path.resolve(OUT)}${path.sep}`)) throw new Error(`Refusing to edit outside the Pages output: ${modelFile}`);
  if (!existsSync(modelFile)) throw new Error(`Missing Pages car model for asset hosting: ${relativePath}`);
  unlinkSync(modelFile);
  console.log(`${relativePath}: served from ${ASSET_BASE}/${path.basename(relativePath)}`);
}
