import { readFileSync, writeFileSync } from "node:fs";

const modelPath = "public/tracks/nurburgring_nordschleife/nurburgring_nordschleife.glb";
const dataPath = "public/tracks/nurburgring_nordschleife/track_data.json";
const indexPath = "public/tracks/index.json";

function readGlb(path) {
  const bytes = readFileSync(path);
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2) throw new Error(`${path} is not a GLB 2 file`);
  const chunks = [];
  let json;
  for (let offset = 12; offset < bytes.length;) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8"));
    else chunks.push({ type, data: chunk });
    offset += 8 + length;
  }
  if (!json) throw new Error(`${path} has no JSON chunk`);
  return { json, chunks };
}

function writeGlb(path, json, chunks) {
  let jsonChunk = Buffer.from(JSON.stringify(json), "utf8");
  const padding = (4 - (jsonChunk.length % 4)) % 4;
  if (padding) jsonChunk = Buffer.concat([jsonChunk, Buffer.alloc(padding, 0x20)]);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const encodedChunks = [jsonHeader, jsonChunk];
  for (const { type, data } of chunks) {
    const header = Buffer.alloc(8);
    header.writeUInt32LE(data.length, 0);
    header.writeUInt32LE(type, 4);
    encodedChunks.push(header, data);
  }
  const totalLength = 12 + encodedChunks.reduce((n, chunk) => n + chunk.length, 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  writeFileSync(path, Buffer.concat([header, ...encodedChunks]));
}

const colorCorrections = new Map([
  ["WALL_PH.001", [0.025, 0.19, 0.035, 1]],
  ["ROAD_CR.001", [0.47, 0.32, 0.045, 1]],
  ["ROAD_PIT_PHYSICS1.001", [0.26, 0.26, 0.25, 1]],
  ["ROAD_OFF.001", [0.08, 0.16, 0.04, 1]],
  ["GRASS.001", [0.08, 0.22, 0.06, 1]],
  ["CARPET.001", [0.03, 0.19, 0.1, 1]],
  ["SAND_PHYSICS.001", [0.33, 0.16, 0.02, 1]],
]);

const model = readGlb(modelPath);
for (const material of model.json.materials ?? []) {
  const correction = colorCorrections.get(material.name);
  if (correction) material.pbrMetallicRoughness.baseColorFactor = correction;
}
writeGlb(modelPath, model.json, model.chunks);

const trackData = JSON.parse(readFileSync(dataPath, "utf8"));
trackData.metadata.mesh.noShadowMaterials = [...new Set([
  ...(trackData.metadata.mesh.noShadowMaterials ?? []),
  "WALL_PH.001",
])];
writeFileSync(dataPath, JSON.stringify(trackData));

const tracks = JSON.parse(readFileSync(indexPath, "utf8"));
const nordschleife = tracks.find((track) => track.id === "nurburgring_nordschleife");
if (!nordschleife) throw new Error("Nordschleife is missing from public/tracks/index.json");
nordschleife.name = "Nürburgring Nordschleife";
nordschleife.city = "Nürburg, Rhineland-Palatinate";
nordschleife.defaultTimeOfDay = "night";
writeFileSync(indexPath, `${JSON.stringify(tracks, null, 2)}\n`);

console.log(`Retuned ${colorCorrections.size} Nordschleife materials, disabled shadows for WALL_PH.001, and set night as the default.`);
