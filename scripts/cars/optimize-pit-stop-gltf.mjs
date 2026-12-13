import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { NodeIO, PropertyType } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, prune, reorder, simplify, textureCompress, unpartition, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const [sourceArg, outputArg] = process.argv.slice(2);
const source = resolve(
  sourceArg ??
    "D:/Downloads/adambatham/01- F1.Pit.Stop/3de40c9f13a1438bb29382c378c49635_Textured.gltf"
);
const output = resolve(outputArg ?? "public/cars/pit-stop/pit-stop.glb");

const KEEP_ROOTS = new Set([
  "Pits_FWA_R_Tool:pitstopkit_fwadjuster_a",
  "Pits_FWA_L_Tool:pitstopkit_fwadjuster_a",
  "pitstopkit_rearjack_a_mover",
  "Pits_FJ:Bip01_Master",
  "Pits_FWA_L:Bip01_Master",
  "Pits_FWA_R:Bip01_Master",
  "Pits_FL_TF:Bip01_Master",
  "Pits_FL_TG:Bip01_Master",
  "Pits_FL_TR:Bip01_Master",
  "Pits_FR_TF:Bip01_Master",
  "Pits_FR_TG:Bip01_Master",
  "Pits_FR_TR:Bip01_Master",
  "Pits_RL_TF:Bip01_Master",
  "Pits_RL_TG:Bip01_Master",
  "Pits_RL_TR:Bip01_Master",
  "Pits_RR_TR:Bip01_Master",
  "Pits_RR_TG:Bip01_Master",
  "Pits_RR_TF:Bip01_Master",
  "Pits_RJ:Bip01_Master",
  "pitstopkit_swiveljack_control_a",
  "Pits_FrontGuns:pitstopkit_gantry_a_frame",
  "Pits_FrontGuns:pitstopkit_gantry_a_root",
  "Pits_RearGuns:pitstopkit_gantry_a_frame",
  "Pits_RearGuns:pitstopkit_gantry_a_root",
  "Pits_TyreNew_FL:FrontTyre_AnimBone01",
  "Pits_TyreNew_FR:FrontTyre_AnimBone01",
  "Pits_TyreOld_FR:FrontTyre_AnimBone01",
  "Pits_TyreOld_FL:FrontTyre_AnimBone01",
  "Pits_TyreOld_RL:BackTyre_AnimBone",
  "Pits_TyreOld_RR:BackTyre_AnimBone",
  "Pits_TyreNew_RR:BackTyre_AnimBone",
  "Pits_TyreNew_RL:BackTyre_AnimBone",
]);

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const doc = await io.read(source);
const scene = doc.getRoot().listScenes()[0];
const root = scene?.listChildren().find((node) => node.getName() === "9ec0057808694e42aa1b2a1b19db462f.fbx");
if (!root) throw new Error("Pit-stop root node not found");
const rootNode = root.listChildren().find((node) => node.getName() === "RootNode");
if (!rootNode) throw new Error("Pit-stop RootNode not found");

for (const child of [...rootNode.listChildren()]) {
  if (!KEEP_ROOTS.has(child.getName())) rootNode.removeChild(child);
}

const sceneNodes = new Set();
const collectSceneNodes = (parent) => {
  for (const child of parent.listChildren()) {
    if (sceneNodes.has(child)) continue;
    sceneNodes.add(child);
    collectSceneNodes(child);
  }
};
collectSceneNodes(scene);
const removeOrphanedSkinnedMeshes = (parent) => {
  for (const child of [...parent.listChildren()]) {
    const skin = child.getSkin();
    if (skin && skin.listJoints().some((joint) => !sceneNodes.has(joint))) {
      console.warn(`Removing skinned mesh "${child.getName()}" with joints outside the active scene`);
      parent.removeChild(child);
      continue;
    }
    removeOrphanedSkinnedMeshes(child);
  }
};
removeOrphanedSkinnedMeshes(scene);

const keptNodes = new Set();
const keepDescendants = (node) => {
  keptNodes.add(node);
  for (const child of node.listChildren()) keepDescendants(child);
};
keepDescendants(rootNode);
for (const animation of doc.getRoot().listAnimations()) {
  for (const channel of [...animation.listChannels()]) {
    const target = channel.getTargetNode();
    if (target && !keptNodes.has(target)) {
      animation.removeChannel(channel);
      channel.dispose();
    }
  }
}

await doc.transform(dedup());
await doc.transform(prune({ keepExtras: true }));
await doc.transform(weld());
await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: 0.1, error: 0.05 }));
await doc.transform(
  textureCompress({
    encoder: sharp,
    targetFormat: "webp",
    resize: [128, 128],
    quality: 50,
    effort: 6,
  })
);
await doc.transform(reorder({ encoder: MeshoptEncoder, target: "size" }));
await doc.transform(prune({ propertyTypes: [PropertyType.ACCESSOR], keepAttributes: true, keepIndices: true }));
await doc.transform(unpartition());

doc
  .createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

const glb = await io.writeBinary(doc);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, glb);

const checked = await io.readBinary(glb);
const animations = checked.getRoot().listAnimations();
if (animations.length !== 1 || animations[0].getName() !== "Take 001") {
  throw new Error("Pit-stop animation was lost during optimization");
}

console.log(
  `Pit-stop GLB: ${glb.length.toLocaleString()} bytes, ${checked.getRoot().listMeshes().length} meshes, ${animations.length} animation`
);
