import * as THREE from "three/webgpu";
import { attribute, diffuseColor, floor, mod, reference, select, texture, vec3 } from "three/tsl";
import { registerNodePatch } from "../node-patches";
import { hookStep } from "./material-hooks";
import type { TrafficUniforms } from "../traffic-material";
import { LAMP_BRAKE, LAMP_LEFT, LAMP_LIGHTS, LAMP_RIGHT, LAMP_BROKEN, LAMP_GLOW } from "../traffic-material";
import { PART, PART_MAPPED } from "../traffic-models";

/** WebGPU counterpart for traffic-material.ts. The model's UV, vertex paint, and instance colour stay together. */
registerNodePatch("traffic-cars", (material, ...args) => {
  const uniforms = args[0] as TrafficUniforms;
  const surface = attribute("aSurface", "vec4") as unknown as { xy: THREE.Node<"vec2">; z: THREE.Node<"float">; w: THREE.Node<"float"> };
  const tint = attribute("aTint", "vec4") as unknown as { rgb: THREE.Node<"vec3">; w: THREE.Node<"float"> };
  const car = attribute("aCar", "vec4") as unknown as { rgb: THREE.Node<"vec3">; w: THREE.Node<"float"> };
  const part = mod(tint.w, PART_MAPPED) as unknown as THREE.Node<"float">;
  const mapped = tint.w.greaterThan(PART_MAPPED - 0.5);
  const isPaint = part.greaterThan(PART.Paint - 0.5).and(part.lessThan(PART.Paint + 0.5));
  const picture = texture(uniforms.uLcTrafficMap.value, surface.xy);

  hookStep(material, "setupDiffuseColor", {
    after: () => {
      const paint = select(isPaint, car.rgb, vec3(1.0));
      const artwork = select(mapped, (picture as unknown as { rgb: THREE.Node<"vec3"> }).rgb, vec3(1.0));
      diffuseColor.rgb.assign(diffuseColor.rgb.mul(tint.rgb).mul(paint).mul(artwork));
    },
  });
  hookStep(material, "setupVariants", {
    before: (self) => {
      (self as unknown as { roughnessNode: unknown }).roughnessNode = surface.z;
      (self as unknown as { metalnessNode: unknown }).metalnessNode = surface.w;
    },
  });

  const lamps = mod(car.w, LAMP_BROKEN) as unknown as THREE.Node<"float">;
  const lightsOn = lamps.greaterThanEqual(LAMP_LIGHTS);
  const brake = mod(lamps, LAMP_LEFT).greaterThanEqual(LAMP_BRAKE);
  const left = mod(floor(lamps.div(LAMP_LEFT)), 2.0).greaterThan(0.5);
  const right = mod(floor(lamps.div(LAMP_RIGHT)), 2.0).greaterThan(0.5);
  const glowPart = part.greaterThan(PART.Head - 0.5);
  const isHead = part.lessThan(PART.Tail - 0.5);
  const isTail = part.greaterThan(PART.Tail - 0.5).and(part.lessThan(PART.Brake - 0.5));
  const isBrake = part.greaterThan(PART.Brake - 0.5).and(part.lessThan(PART.Indicator_L - 0.5));
  const isLeftIndicator = part.greaterThan(PART.Indicator_L - 0.5).and(part.lessThan(PART.Indicator_R - 0.5));
  const isRightIndicator = part.greaterThan(PART.Indicator_R - 0.5);
  const head = vec3(...LAMP_GLOW.head);
  const tail = vec3(...LAMP_GLOW.tail);
  const brakeGlow = vec3(...LAMP_GLOW.brake);
  const turn = vec3(...LAMP_GLOW.turn);
  const rearGlow = select(brake, brakeGlow, tail.mul(select(lightsOn, 1.0, 0.0)));
  const lampGlow = select(isHead, head.mul(select(lightsOn, 1.0, 0.0)), select(isBrake, rearGlow, select(isTail, tail.mul(select(lightsOn, 1.0, 0.0)), select(isLeftIndicator, turn.mul(select(left, 1.0, 0.0)), turn.mul(select(right, 1.0, 0.0))))));
  const lampStrength = reference("value", "float", uniforms.uLcTrafficLamps);
  const emissive = select(glowPart, lampGlow.mul(lampStrength), vec3(0.0));
  (material as unknown as { emissiveNode: unknown }).emissiveNode = emissive;
  return "traffic-texture-lamps-v1";
});
