import assert from 'node:assert/strict';
import { closeSync, openSync, readSync } from 'node:fs';
import test from 'node:test';
import { repairRB22TextureBindings } from '../src/lib/render/rb22-texture-bindings';

const directory = 'public/cars/hyper-rb22/model/';
function readJson(name: string) {
  const fd = openSync(directory + name, 'r');
  try {
    const header = Buffer.alloc(20);
    readSync(fd, header);
    assert.equal(header.toString('ascii', 0, 4), 'glTF');
    const json = Buffer.alloc(header.readUInt32LE(12));
    readSync(fd, json);
    return JSON.parse(json.toString('utf8'));
  } finally { closeSync(fd); }
}

function imageName(json: ReturnType<typeof readJson>, info: { index: number } | undefined) {
  if (!info) return undefined;
  const texture = json.textures[info.index];
  const source = texture.extensions?.EXT_texture_webp?.source ?? texture.source;
  return json.images[source]?.name;
}

test('High and Medium bind RB22 paint, decals and exterior maps to their intended images', () => {
  const reference = readJson('redbull22-LOD1-textured-optimized.glb');
  for (const name of ['redbull22.glb', 'redbull22-LOD1.glb']) {
    const json = readJson(name);
    const geometry = JSON.stringify([json.meshes, json.accessors, json.bufferViews, json.nodes]);
    repairRB22TextureBindings(json);
    assert.equal(JSON.stringify([json.meshes, json.accessors, json.bufferViews, json.nodes]), geometry);
    for (const material of json.materials) {
      const expected = reference.materials.find((m: { name: string }) => m.name === material.name);
      assert.ok(expected, material.name);
      for (const field of ['baseColorTexture', 'metallicRoughnessTexture']) {
        assert.equal(imageName(json, material.pbrMetallicRoughness?.[field]),
          imageName(reference, expected.pbrMetallicRoughness?.[field]), `${name}: ${material.name} ${field}`);
      }
      assert.equal(imageName(json, material.normalTexture), imageName(reference, expected.normalTexture),
        `${name}: ${material.name} normal`);
    }
    const paint = json.materials.find((m: { name: string }) => m.name === 'redbull_paint.007');
    const decals = json.materials.find((m: { name: string }) => m.name === 'redbull_decals.005');
    assert.equal(imageName(json, paint.pbrMetallicRoughness.baseColorTexture), 'Image_7');
    assert.equal(imageName(json, decals.pbrMetallicRoughness.baseColorTexture), 'Image_11');
  }
});

test('an unrecognized export is left unchanged', () => {
  const json = { images: [{ name: 'other' }], textures: [{ source: 0 }],
    materials: [{ name: 'redbull_paint.007', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }] };
  const before = JSON.stringify(json);
  repairRB22TextureBindings(json);
  assert.equal(JSON.stringify(json), before);
});
