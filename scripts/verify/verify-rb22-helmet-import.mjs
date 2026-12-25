import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRB22Template } from '../../src/f1/rb22.mjs';

const names = ['F1_1_M_Eyes_0', 'F1_2_M_Head_0', 'F1_4_M_Plate_Carrier_0', 'F1_6_M_Helmet_0', 'Glass_M_Glass_0'];
for (const file of ['redbull22.glb', 'redbull22-LOD1.glb', 'redbull22-LOD1-textured-optimized.glb']) {
  const bytes = readFileSync(`public/cars/hyper-rb22/model/${file}`);
  const template = await loadRB22Template(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const driver = template.getObjectByName('driver-rig');
  assert.ok(driver, `${file}: missing driver rig`);
  for (const name of names) {
    const copies = [];
    template.traverse(object => { if (object.name === name && object.isMesh) copies.push(object); });
    assert.equal(copies.length, 1, `${file}: ${name} has ${copies.length} copies`);
    assert.equal(driver.getObjectByName(name), copies[0], `${file}: ${name} escaped the driver rig`);
    copies[0].visible = false;
    assert.equal(copies.some(mesh => mesh.visible), false);
    copies[0].visible = true;
  }
  console.log(`${file} has one replaceable copy of each head part`);
}
