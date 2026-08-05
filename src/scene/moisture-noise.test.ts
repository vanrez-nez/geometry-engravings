import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

import {
  generateMoistureNoise,
  moistureNoiseValue,
  MoistureNoiseTextureResource,
} from "./moisture-noise";

describe("shared moisture noise", () => {
  it("generates deterministic multi-scale variation", () => {
    const first = generateMoistureNoise(32);
    const second = generateMoistureNoise(32);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBeGreaterThan(100);
  });

  it("is exactly periodic in both axes", () => {
    const value = moistureNoiseValue(0.173, 0.691);
    expect(moistureNoiseValue(1.173, 0.691)).toBeCloseTo(value, 12);
    expect(moistureNoiseValue(0.173, -0.309)).toBeCloseTo(value, 12);
  });

  it("reuses one texture until its renderer-owned resource is disposed", () => {
    const resource = new MoistureNoiseTextureResource();
    const texture = resource.get();
    const dispose = vi.spyOn(texture, "dispose");
    expect(resource.get()).toBe(texture);
    expect(texture.format).toBe(THREE.RedFormat);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    resource.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(resource.get()).not.toBe(texture);
  });
});
