import * as THREE from "three";

/**
 * Car paint finishes. Race liveries are mostly satin: a matte base under a thin, low-gloss coat that only shows a
 * soft sheen at grazing angles, not the mirror clearcoat of a road car. Explicit metallic finishes can use a stronger
 * metal-flake effect.
 */
export interface PaintFinish {
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  /** Metal flake glint strength (car-surface.ts; scaled up where the paint is metallic) */
  flake?: number;
  /** Orange peel in the coat, 0-1+ */
  peel?: number;
}

export const SATIN_PAINT: PaintFinish = { metalness: 0, roughness: 0.55, clearcoat: 0.15, clearcoatRoughness: 0.3, flake: 0.8, peel: 0.6 };

/** Satin carbon: the weave reads through a light coat */
export const SATIN_CARBON: PaintFinish = { metalness: 0, roughness: 0.45, clearcoat: 0.2, clearcoatRoughness: 0.3, flake: 0, peel: 0.4 };

export const METALLIC_PAINT: PaintFinish = { metalness: 0.5, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.2, flake: 1.2, peel: 1 };

/** Sets a finish on a physical material, keeping any channel the material has its own map for */
export function applyPaintFinish(p: THREE.MeshPhysicalMaterial, finish: PaintFinish): void {
  if (!p.metalnessMap) p.metalness = finish.metalness;
  if (!p.roughnessMap) p.roughness = finish.roughness;
  p.clearcoat = finish.clearcoat;
  p.clearcoatRoughness = finish.clearcoatRoughness;
  p.clearcoatMap = null;
  p.clearcoatRoughnessMap = null;
  tagPaintDetail(p, finish);
}

/** A new physical material in `color` with `finish` (and its flake and peel tag) */
export function paintMaterial(color: THREE.ColorRepresentation, finish: PaintFinish): THREE.MeshPhysicalMaterial {
  const p = new THREE.MeshPhysicalMaterial({ color });
  applyPaintFinish(p, finish);
  return p;
}

/** Marks a paint for car-surface.ts' flake and orange peel (userData: a livery's copy keeps it) */
export function tagPaintDetail(p: THREE.Material, finish: PaintFinish): void {
  if (!finish.flake && !finish.peel) return;
  p.userData.lcPaint = { flake: finish.flake ?? 0, peel: finish.peel ?? 0 };
}
