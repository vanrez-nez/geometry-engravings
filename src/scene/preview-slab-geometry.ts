import * as THREE from "three";

const FRONT_MATERIAL_INDEX = 0;
const BODY_MATERIAL_INDEX = 1;

export function createPreviewSlabGeometry(
  width: number,
  height: number,
  thickness: number,
): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(
    Math.max(0.0001, width),
    Math.max(0.0001, height),
    Math.max(0.0001, thickness),
  );
  for (const group of geometry.groups) {
    group.materialIndex = group.materialIndex === 4
      ? FRONT_MATERIAL_INDEX
      : BODY_MATERIAL_INDEX;
  }
  return geometry;
}
