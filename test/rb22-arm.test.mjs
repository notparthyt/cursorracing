import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";
import { buildRB22Car, handTransferForAngle, loadRB22Template, STEERING_RATIO, HAND_TRANSFER_ANGLE } from "../src/f1/rb22.mjs";

const bytes = await fs.readFile(new URL("../public/cars/hyper-rb22/model/redbull22.glb", import.meta.url));
const template = await loadRB22Template(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

test("RB22 original livery preserves its authored textures and driver suit", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const sourceMaterials = [];
  template.traverse((object) => {
    if (object.isMesh && /redbull_paint|redbull_decals|M_Clothes/i.test(object.material?.name ?? "")) {
      sourceMaterials.push(object.material);
    }
  });
  let authoredMeshes = 0;
  car.group.traverse((object) => {
    if (!object.isMesh || !/redbull_paint|redbull_decals|M_Clothes/i.test(object.material?.name ?? "")) return;
    assert.ok(sourceMaterials.includes(object.material), `${object.material.name} stays imported`);
    authoredMeshes++;
  });
  assert.ok(authoredMeshes > 0);
});

test("RB22 original paint uses the imported material unchanged", () => {
  const source = [];
  template.traverse((object) => {
    if (object.isMesh && object.material?.name.startsWith("redbull_paint")) source.push(object.material);
  });
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const paint = [];
  car.group.traverse((object) => {
    if (object.isMesh && object.material?.name.startsWith("redbull_paint")) paint.push(object.material);
  });

  assert.ok(paint.length > 0);
  assert.ok(paint.every((material) => {
    const original = source.find((candidate) => candidate.name === material.name && candidate.map === material.map);
    return original && material === original;
  }));
});

test("RB22 loads the separated front flap and segmented steering-wheel shift lights", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });

  assert.ok(car.frontWingFlap);
  assert.ok(car.frontWingFlap2);
  assert.equal(car.frontWingFlap2.userData.closedRotation, car.frontWingFlap2.rotation.x);
  assert.equal(car.shiftLedMaterials.length, 15);
  assert.ok(car.shiftLedMaterials.every((material) =>
    material instanceof THREE.MeshBasicMaterial &&
    material.color.getHex() === 0x11151c &&
    material.toneMapped === false &&
    material.depthTest === false
  ));
  const ledMeshes = [];
  car.group.traverse((object) => {
    if (object.isMesh && object.name.startsWith("RB22_ShiftLED_")) ledMeshes.push(object);
  });
  assert.equal(ledMeshes.length, 15);
  assert.ok(ledMeshes.every((mesh) => car.steeringWheel.getObjectByName(mesh.name) === mesh));
  assert.ok(ledMeshes.every((mesh) => mesh.position.z === 0.006 && mesh.renderOrder === 1000));
  assert.ok(ledMeshes.every((mesh, i) =>
    mesh.material === car.shiftLedMaterials[i] &&
    mesh.parent?.material?.name.startsWith("clearled") &&
    mesh.geometry.index === null &&
    mesh.geometry.attributes.position.count > 30
  ));
  let clearLedSource = null;
  car.group.traverse((object) => {
    if (object.isMesh && object.material?.name.startsWith("clearled")) clearLedSource = object;
  });
  assert.ok(clearLedSource);
  assert.ok(clearLedSource.geometry.groups[0].count > 0);
});

test("RB22 shift and button gestures animate the intended fingers and restore the rest pose", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  let skeleton;
  car.driver[0].traverse((object) => {
    if (!skeleton && object.isSkinnedMesh) skeleton = object.skeleton;
  });
  assert.ok(skeleton);
  const rest = skeleton.bones.map((bone) => bone.quaternion.clone());
  const changed = (indices) => indices.some((index) => !skeleton.bones[index].quaternion.equals(rest[index]));

  car.triggerDriverGesture("shiftUp");
  car.updateDriverGesture(0.08);
  assert.ok(changed([40, 41, 42, 43]));
  assert.ok(!changed([12, 13, 14, 15, 36, 37, 38, 39]));
  car.updateDriverGesture(0.3);
  assert.ok(skeleton.bones.every((bone, index) => bone.quaternion.equals(rest[index])));

  car.triggerDriverGesture("x");
  car.updateDriverGesture(0.08);
  assert.ok(changed([12, 13, 14, 15]));
  assert.ok(!changed([16, 17, 18, 19, 36, 37, 38, 39, 40, 41, 42, 43]));
  car.updateDriverGesture(0.4);
  assert.ok(skeleton.bones.every((bone, index) => bone.quaternion.equals(rest[index])));
});

test("RB22 tire materials age per wheel from metallic to rough with simulated wear", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const sidewalls = car.wheels.map((wheel) => {
    const materials = [];
    wheel.spin.traverse((object) => {
      if (!object.isMesh) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.name.startsWith("sidewall")) materials.push(material);
      }
    });
    return materials;
  });
  assert.ok(sidewalls.every((materials) => materials.length > 0));
  assert.notEqual(sidewalls[0][0], sidewalls[1][0]);
  const fresh = sidewalls.map((materials) => ({
    metalness: materials[0].metalness,
    roughness: materials[0].roughness,
  }));

  car.updateTireWear([50, 0, 100, 25]);
  assert.ok(sidewalls[0][0].metalness < fresh[0].metalness);
  assert.ok(sidewalls[0][0].roughness > fresh[0].roughness);
  assert.equal(sidewalls[1][0].metalness, fresh[1].metalness);
  assert.equal(sidewalls[1][0].roughness, fresh[1].roughness);
  assert.ok(sidewalls[2][0].metalness < sidewalls[0][0].metalness);
  assert.ok(sidewalls[2][0].roughness > sidewalls[0][0].roughness);

  car.setTireCompound("hard");
  sidewalls.forEach((materials, index) => {
    assert.equal(materials[0].metalness, fresh[index].metalness);
    assert.equal(materials[0].roughness, fresh[index].roughness);
  });
});

test("RB22 custom team livery replaces both atlas maps and restores the factory materials", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const allMaterials = () => {
    const materials = [];
    car.group.traverse((object) => {
      if (object.isMesh) materials.push(...(Array.isArray(object.material) ? object.material : [object.material]));
    });
    return materials;
  };
  const paintBefore = allMaterials().find((material) => material.name.startsWith("redbull_paint"));
  const decalsBefore = allMaterials().find((material) => material.name.startsWith("redbull_decals"));
  assert.ok(paintBefore);
  assert.ok(decalsBefore);

  const maps = { paint: new THREE.Texture(), decals: new THREE.Texture(), accent: 0x00d2be };
  car.setCustomLivery(maps);
  car.setOriginalLivery(false);
  const customMaterials = allMaterials();
  const customPaint = customMaterials.filter((material) => material.name.startsWith("redbull_paint"));
  assert.ok(customPaint.length > 0 && customPaint.every((material) => material.map === maps.paint));
  const customDecals = customMaterials.filter((material) => material.name.startsWith("redbull_decals"));
  assert.ok(customDecals.length > 0 && customDecals.every((material) => material.map === maps.decals));

  car.setOriginalLivery(true);
  const restoredMaterials = allMaterials();
  assert.ok(restoredMaterials.includes(paintBefore));
  assert.ok(restoredMaterials.includes(decalsBefore));
});

test("RB22 mirrors retain their glass material when team skins are applied", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  assert.equal(car.mirrors.length, 2);
  let sourceMaterial;
  template.traverse((object) => {
    if (object.isMesh && object.userData.mirror) sourceMaterial ??= object.material;
  });
  const mirrorMaterials = car.mirrors.map((mirror) => mirror.material);
  assert.ok(car.mirrors.every((mirror) => mirror.userData.mirror === true));
  assert.ok(car.mirrors.every((mirror) =>
    mirror.material !== sourceMaterial && mirror.material.roughness < sourceMaterial.roughness &&
    mirror.material.color.r >= 0.78
  ));

  car.setCustomLivery({ paint: new THREE.Texture(), decals: new THREE.Texture(), accent: 0x00d2be });
  car.setOriginalLivery(false);
  car.mirrors.forEach((mirror, index) => assert.equal(mirror.material, mirrorMaterials[index]));
});

test("RB22 rear and yellow lights signal ERS, braking, rain, crash and DNF", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const emissiveMaterials = (group) => {
    const materials = [];
    group.traverse((object) => {
      if (!object.isMesh) return;
      const current = Array.isArray(object.material) ? object.material : [object.material];
      materials.push(...current.filter((material) => "emissive" in material));
    });
    return materials;
  };
  const center = emissiveMaterials(car.rearStatusLights);
  const leds = emissiveMaterials(car.rearLedLights);
  const yellow = emissiveMaterials(car.yellowLights);
  assert.ok(center.length > 0);
  assert.ok(leds.length > 0);
  assert.ok(yellow.length > 0);

  car.updateSignalLights({ throttle: 0.7, brake: 0, mgukPowerKw: 10, rainIntensity: 0, time: 0 });
  assert.ok(center.every((material) => material.emissive.getHex() === 0xb000ff && material.emissiveIntensity === 12));
  assert.ok(center.every((material) => material.color.getHex() === 0xb000ff));
  assert.ok(leds.every((material) => material.emissiveIntensity === 0));
  assert.ok(leds.every((material) => material.color.getHex() === 0x501015));

  car.updateSignalLights({ throttle: 0, brake: 0, mgukPowerKw: 10, rainIntensity: 0, time: 0 });
  assert.ok(center.every((material) => material.emissiveIntensity === 0));
  assert.ok(center.every((material) => material.color.getHex() === 0x501015));

  car.updateSignalLights({ throttle: 0, brake: 1, mgukPowerKw: 0, rainIntensity: 0, time: 0 });
  assert.ok(center.every((material) => material.emissive.getHex() === 0xff1414 && material.emissiveIntensity === 12));
  assert.ok(center.every((material) => material.color.getHex() === 0xff1414));
  assert.ok(leds.every((material) => material.emissive.getHex() === 0xff1414 && material.emissiveIntensity === 12));

  car.updateSignalLights({ brake: 0, mgukPowerKw: 0, rainIntensity: 0.6, yellowWarning: true, time: 0 });
  assert.ok(center.every((material) => material.emissive.getHex() === 0xff1414 && material.emissiveIntensity === 12));
  assert.ok(leds.every((material) => material.emissive.getHex() === 0xff1414 && material.emissiveIntensity === 12));
  assert.equal(car.yellowLights.visible, true);
  car.updateSignalLights({ brake: 1, mgukPowerKw: 0, rainIntensity: 0.6, yellowWarning: true, time: 0.3 });
  assert.ok(center.every((material) => material.emissiveIntensity === 0));
  assert.ok(leds.every((material) => material.emissiveIntensity === 0));
  assert.equal(car.yellowLights.visible, false);

  car.updateSignalLights({ throttle: 0.7, mgukPowerKw: 10, rainIntensity: 0, skyLight: 1, time: 0 });
  assert.ok(center.every((material) => material.emissiveIntensity === 3.2));
  assert.ok(leds.every((material) => material.emissiveIntensity === 0));
});

test("RB22 arms stay within their authored length during steering and chassis pitch", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const handPosition = (hand) => hand.getWorldPosition(new THREE.Vector3());

  car.group.updateMatrixWorld(true);
  car.updateArms();
  car.group.updateMatrixWorld(true);

  const forearmLengths = car.driverElbows.map((forearm, index) =>
    forearm.getWorldPosition(new THREE.Vector3()).distanceTo(handPosition(car.driverHands[index]))
  );
  const maxRoadWheelRad = THREE.MathUtils.degToRad(26);

  for (const pitch of [-0.02, 0.02]) {
    for (const steering of [-0.12, 0.12]) {
      car.body.rotation.x = pitch;
      const roadWheelRad = -steering * maxRoadWheelRad;
      car.steeringWheel.rotation.x = -roadWheelRad * STEERING_RATIO;
      car.updateArms();
      car.group.updateMatrixWorld(true);

      car.driverHands.forEach((hand, index) => {
        const forearm = car.driverElbows[index];
        const forearmLength = forearm
          .getWorldPosition(new THREE.Vector3())
          .distanceTo(handPosition(hand));
        assert.ok(forearmLength <= forearmLengths[index] + 1e-4, `forearm ${index} stays within its rest length`);
      });
    }
  }
});

test("RB22 hands follow the wheel at normal steering angles", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const gripPosition = (hand) =>
    car.steeringWheel.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));

  car.group.updateMatrixWorld(true);
  car.updateArms();
  car.group.updateMatrixWorld(true);
  const grips = car.driverHands.map((hand) => gripPosition(hand).clone());

  for (const angle of [-0.2, 0.2]) {
    car.steeringWheel.rotation.x = angle;
    car.updateArms();
    car.group.updateMatrixWorld(true);
    car.driverHands.forEach((hand, index) => {
      assert.ok(gripPosition(hand).distanceTo(grips[index]) < 0.01, `hand ${index} stays near the wheel grip`);
    });
  }
});

test("RB22 hands stay on their grips at 90-degree steering", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const lockAngle = THREE.MathUtils.degToRad(270 / 14) * STEERING_RATIO;
  const gripPosition = (hand) =>
    car.steeringWheel.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));

  car.group.updateMatrixWorld(true);
  car.updateArms(lockAngle);
  car.group.updateMatrixWorld(true);
  const grips = car.driverHands.map((hand) => gripPosition(hand).clone());

  for (const side of [-1, 1]) {
    car.steeringWheel.rotation.x = side * Math.PI / 2;
    car.updateArms(lockAngle);
    car.group.updateMatrixWorld(true);
    car.driverHands.forEach((hand, index) => {
      assert.ok(gripPosition(hand).distanceTo(grips[index]) < 0.005, `hand ${index} stays at its grip`);
    });
  }
});

test("RB22 hands stay at their wheel grips through repeated chassis movement", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const gripPosition = (hand) =>
    car.steeringWheel.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));

  car.group.updateMatrixWorld(true);
  car.steeringWheel.rotation.x = 0.2;
  car.updateArms();
  car.group.updateMatrixWorld(true);
  const grips = car.driverHands.map((hand) => gripPosition(hand).clone());

  for (let frame = 0; frame < 40; frame++) {
    car.body.rotation.x = Math.sin(frame * 0.17) * 0.04;
    car.body.rotation.z = Math.cos(frame * 0.11) * 0.025;
    car.updateArms();
    car.group.updateMatrixWorld(true);
    car.driverHands.forEach((hand, index) => {
      const offset = gripPosition(hand).distanceTo(grips[index]);
      assert.ok(offset < 1e-4, `hand ${index} stays at its wheel grip (offset ${offset})`);
    });
  }
});

test("RB22 front steering links and wishbones follow wheel steering and bumps, then return to neutral", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const links = [
    { name: "Object_42045", wheel: car.wheels[0] },
    { name: "Object_41985", wheel: car.wheels[1] },
    { name: "Suspension_Lower_Left", wheel: car.wheels[0] },
    { name: "Suspension_Lower_Right", wheel: car.wheels[1] },
    { name: "Object_42358", wheel: car.wheels[1] },
    { name: "Object_42540", wheel: car.wheels[0] },
    { name: "Object_42470", wheel: car.wheels[1] },
    { name: "Object_42670", wheel: car.wheels[0] },
  ];
  const meshes = links.map(({ name }) => car.group.getObjectByName(name));
  assert.ok(meshes.every((mesh) => mesh?.isMesh));
  car.updateSuspension();
  const rest = meshes.map((mesh) => mesh.geometry.attributes.position.array.slice());

  car.wheels[0].pivot.rotation.y = 0.3;
  car.wheels[1].pivot.rotation.y = -0.3;
  car.wheels[0].pivot.position.y += 0.04;
  car.wheels[1].pivot.position.y -= 0.025;
  car.updateSuspension();
  meshes.forEach((mesh, index) => {
    const position = mesh.geometry.attributes.position.array;
    assert.ok(position.some((value, i) => Math.abs(value - rest[index][i]) > 1e-5), `link ${links[index].name} follows its wheel`);
  });

  for (const { wheel } of links) {
    wheel.pivot.rotation.y = 0;
  }
  car.wheels[0].pivot.position.y -= 0.04;
  car.wheels[1].pivot.position.y += 0.025;
  car.updateSuspension();
  meshes.forEach((mesh, index) => {
    const position = mesh.geometry.attributes.position.array;
    position.forEach((value, i) => assert.ok(Math.abs(value - rest[index][i]) < 1e-6, `${links[index].name} restores vertex ${i}`));
  });
});

test("RB22 instanced suspension matches the deformed vertices without rewriting geometry", () => {
  const config = { wheelbase: 3.6, frontWeight: 0.45 };
  const reference = buildRB22Car(template, config);
  const opponent = buildRB22Car(template, config, { matrixLinks: true });
  const actual = new THREE.Vector3(), expected = new THREE.Vector3();
  for (const turn of [0.3, -0.21, 0]) {
    for (const rig of [reference, opponent]) {
      rig.wheels[0].pivot.rotation.y = turn;
      rig.wheels[1].pivot.position.y += turn * 0.1;
      rig.updateSuspension();
      rig.group.updateMatrixWorld(true);
    }
    for (const name of ["Object_42045", "Object_41985_1", "Suspension_Lower_Right", "Object_42540_1"]) {
      const source = reference.group.getObjectByName(name);
      const link = opponent.group.getObjectByName(name);
      assert.equal(link.geometry, template.getObjectByName(name).geometry);
      for (let i = 0; i < link.geometry.attributes.position.count; i++) {
        actual.fromBufferAttribute(link.geometry.attributes.position, i).applyMatrix4(link.matrixWorld);
        expected.fromBufferAttribute(source.geometry.attributes.position, i).applyMatrix4(source.matrixWorld);
        assert.ok(actual.distanceTo(expected) < 1e-5, name);
      }
    }
  }
});

test("RB22 intermediate and wet tires show shallow tread grooves on every wheel", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 });
  const treads = car.wheels.map((_, index) => car.group.getObjectByName(`tire-tread-${index}`));
  const sidewalls = car.wheels.map((_, index) => [
    ...car.group.getObjectsByProperty("name", `tire-outline-${index}`),
  ]);
  assert.ok(treads.every((tread) => tread?.isMesh));
  assert.ok(sidewalls.every((pair) => pair.length === 2));

  for (const compound of ["intermediate", "wet"]) {
    car.setTireCompound(compound);
    treads.forEach((tread) => {
      assert.equal(tread.visible, true);
      assert.ok(tread.geometry.drawRange.count > 0, `${compound} groove pattern is drawn`);
    });
  }

  car.setTireCompound("medium");
  treads.forEach((tread) => assert.equal(tread.visible, false));
});

test("RB22 hands do not react to chassis physics between steering updates", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const rigRoot = new THREE.Group();
  const modelOrientation = new THREE.Group();
  const chassisGroup = new THREE.Group();
  const helmetGroup = new THREE.Group();
  modelOrientation.rotation.y = -Math.PI / 2;
  rigRoot.add(modelOrientation, chassisGroup);
  chassisGroup.add(helmetGroup);
  modelOrientation.add(car.group);
  rigRoot.updateMatrixWorld(true);
  chassisGroup.attach(car.body);
  car.driver.forEach((driver) => helmetGroup.attach(driver));

  const gripPosition = (hand) =>
    car.steeringWheel.worldToLocal(hand.getWorldPosition(new THREE.Vector3()));
  rigRoot.updateMatrixWorld(true);
  car.steeringWheel.rotation.x = 0.2;
  rigRoot.updateMatrixWorld(true);
  car.updateArms();
  rigRoot.updateMatrixWorld(true);
  const grips = car.driverHands.map((hand) => gripPosition(hand).clone());

  for (let frame = 0; frame < 40; frame++) {
    rigRoot.position.set(Math.sin(frame * 0.04) * 2, 0.3, Math.cos(frame * 0.04) * 2);
    rigRoot.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), frame * 0.003);
    chassisGroup.rotation.x = Math.sin(frame * 0.17) * 0.04;
    chassisGroup.rotation.z = Math.cos(frame * 0.11) * 0.025;
    rigRoot.updateMatrixWorld(true);
    car.driverHands.forEach((hand, index) => {
      assert.ok(
        gripPosition(hand).distanceTo(grips[index]) < 1e-4,
        `hand ${index} stays fixed while chassis physics moves`
      );
    });
  }
});

test("RB22 head animation responds to driving forces and returns to rest", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const { driverHead, driverNeck, driverRest } = car;
  assert.ok(driverHead && driverNeck && driverRest.head && driverRest.neck && driverRest.headPosition);
  const initialPosition = driverHead.position.clone();

  car.updateHead({ ax: 8, ay: -6, steer: 0.7, speed: 70, time: 1.2 });
  assert.ok(driverHead.position.distanceTo(initialPosition) > 1e-4);
  assert.ok(1 - Math.abs(driverHead.quaternion.dot(driverRest.head)) > 1e-4);
  assert.ok(1 - Math.abs(driverNeck.quaternion.dot(driverRest.neck)) > 1e-5);

  car.updateHead();
  assert.ok(driverHead.position.distanceTo(driverRest.headPosition) < 1e-8);
  assert.ok(1 - Math.abs(driverHead.quaternion.dot(driverRest.head)) < 1e-8);
  assert.ok(1 - Math.abs(driverNeck.quaternion.dot(driverRest.neck)) < 1e-8);
});

test("RB22 transfers only the opposite-side hand after 150 degrees", () => {
  const threshold = HAND_TRANSFER_ANGLE;
  for (const side of [-1, 1]) {
    const crossingGripZ = -side;
    assert.equal(handTransferForAngle(side * threshold, crossingGripZ), 0);
    assert.ok(handTransferForAngle(side * (threshold + THREE.MathUtils.degToRad(4)), crossingGripZ) > 0);
    assert.equal(handTransferForAngle(side * (threshold + THREE.MathUtils.degToRad(9)), crossingGripZ), 1);
    assert.equal(handTransferForAngle(side * (threshold + THREE.MathUtils.degToRad(9)), side), 0);
  }
});
