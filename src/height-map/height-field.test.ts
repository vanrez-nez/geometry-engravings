import { describe, expect, it } from "vitest";
import { deriveSurfaceMaps } from "./height-field";

describe("height-field derived maps", () => {
  it("keeps flat fields fully unoccluded", () => {
    const maps = deriveSurfaceMaps(new Uint8Array(64).fill(128), 8, 8);
    expect(new Set(maps.ambientOcclusionMipmaps[0]!.data)).toEqual(new Set([255]));
    expect(Array.from(maps.normalMipmaps[0]!.data.slice(0, 4))).toEqual([128, 127, 255, 255]);
    expect(maps.normalMipmaps.map(({ width, height }) => [width, height])).toEqual([
      [8, 8], [4, 4], [2, 2], [1, 1],
    ]);
  });

  it("darkens a cavity and wraps samples at tile boundaries", () => {
    const height = new Uint8Array(9).fill(255);
    height[4] = 0;
    const maps = deriveSurfaceMaps(height, 3, 3);
    const ambientOcclusion = maps.ambientOcclusionMipmaps[0]!.data;
    expect(ambientOcclusion[4]).toBeLessThan(ambientOcclusion[0]!);
    expect(ambientOcclusion[4]).toBe(46);
    expect(maps.ambientOcclusionMipmaps[1]!.data[0]).toBe(203);
    expect(deriveSurfaceMaps(height, 3, 3)).toEqual(maps);
  });

  it("derives normals from fixed neighboring texels and renormalizes mip levels", () => {
    const height = new Uint8Array([
      0, 0, 255, 255,
      0, 0, 255, 255,
      0, 0, 255, 255,
      0, 0, 255, 255,
    ]);
    const maps = deriveSurfaceMaps(height, 4, 4);
    const base = maps.normalMipmaps[0]!.data;
    expect(base[4]).toBeLessThan(128);
    expect(base[8]).toBeLessThan(128);
    const smallest = maps.normalMipmaps.at(-1)!.data;
    const decoded = Array.from(smallest.slice(0, 3), (value) => value / 255 * 2 - 1);
    expect(Math.hypot(decoded[0]!, decoded[1]!, decoded[2]!)).toBeCloseTo(1, 2);
  });

  it("uses the configured normal radius as the fixed sampling distance", () => {
    const height = new Uint8Array(32);
    for (let y = 0; y < 4; y += 1) height.fill(255, y * 8 + 4, y * 8 + 8);
    const radiusOne = deriveSurfaceMaps(height, 8, 4, 1).normalMipmaps[0]!.data;
    const radiusTwo = deriveSurfaceMaps(height, 8, 4, 2).normalMipmaps[0]!.data;
    const sampleIndex = (1 * 8 + 2) * 4;
    expect(radiusOne[sampleIndex]).toBe(128);
    expect(radiusTwo[sampleIndex]).toBeLessThan(128);
  });

  it("orients every mip for UV space and flips the tangent-space green channel", () => {
    const height = new Uint8Array([
      0, 0, 0, 0,
      85, 85, 85, 85,
      170, 170, 170, 170,
      255, 255, 255, 255,
    ]);
    const normal = deriveSurfaceMaps(height, 4, 4).normalMipmaps[0]!.data;
    const sourceRowOneAfterFlip = (2 * 4) * 4;
    expect(normal[sourceRowOneAfterFlip + 1]).toBeGreaterThan(128);
  });
});
