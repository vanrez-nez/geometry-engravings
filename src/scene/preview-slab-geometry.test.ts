import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createPreviewSlabGeometry } from "./preview-slab-geometry";

describe("preview slab geometry", () => {
  it("keeps an exact rectangular slab and assigns only the front to the engraving material", () => {
    const geometry = createPreviewSlabGeometry(48, 32, 2);
    const bounds = new THREE.Box3().setFromBufferAttribute(
      geometry.getAttribute("position") as THREE.BufferAttribute,
    );

    expect(bounds.min.toArray()).toEqual([-24, -16, -1]);
    expect(bounds.max.toArray()).toEqual([24, 16, 1]);
    expect(geometry.groups.filter((group) => group.materialIndex === 0)).toHaveLength(1);
    expect(geometry.groups.filter((group) => group.materialIndex === 1)).toHaveLength(5);
    expect(geometry.groups.find((group) => group.materialIndex === 0)?.start).toBe(24);
  });
});
