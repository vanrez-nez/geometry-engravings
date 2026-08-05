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

  it("keeps open faces dry regardless of their physical depth", () => {
    const top = deriveSurfaceMaps(new Uint8Array(16).fill(255), 4, 4);
    const middle = deriveSurfaceMaps(new Uint8Array(16).fill(128), 4, 4);
    const bottom = deriveSurfaceMaps(new Uint8Array(16).fill(0), 4, 4);
    expect(new Set(top.moistureAccumulationMipmaps[0]!.data)).toEqual(new Set([0]));
    expect(new Set(middle.moistureAccumulationMipmaps[0]!.data)).toEqual(new Set([0]));
    expect(new Set(bottom.moistureAccumulationMipmaps[0]!.data)).toEqual(new Set([0]));
  });

  it("limits moisture to cavities instead of open lower floors", () => {
    const openFloor = deriveSurfaceMaps(new Uint8Array(9).fill(0), 3, 3);
    const enclosedHeight = new Uint8Array(9).fill(255);
    enclosedHeight[4] = 0;
    const enclosedFloor = deriveSurfaceMaps(enclosedHeight, 3, 3);
    const open = openFloor.moistureAccumulationMipmaps[0]!.data[4]!;
    const enclosed = enclosedFloor.moistureAccumulationMipmaps[0]!.data[4]!;
    expect(open).toBe(0);
    expect(enclosed).toBeGreaterThan(open);
  });

  it("rejects a single wall but keeps moisture in a two-axis corner", () => {
    const size = 5;
    const wall = new Uint8Array(size * size);
    wall.fill(255, 0, size);
    const corner = wall.slice();
    for (let y = 0; y < size; y += 1) corner[y * size] = 255;
    const center = 2 * size + 2;
    expect(deriveSurfaceMaps(wall, size, size).moistureAccumulationMipmaps[0]!.data[center]).toBe(0);
    expect(deriveSurfaceMaps(corner, size, size).moistureAccumulationMipmaps[0]!.data[center])
      .toBeGreaterThan(0);
  });

  it("confines moisture to nearby cavity corners instead of global enclosure", () => {
    const size = 64;
    const height = new Uint8Array(size * size);
    for (let index = 0; index < size; index += 1) {
      height[index] = 255;
      height[(size - 1) * size + index] = 255;
      height[index * size] = 255;
      height[index * size + size - 1] = 255;
    }
    const maps = deriveSurfaceMaps(height, size, size, 1, 8);
    const corner = maps.moistureAccumulationMipmaps[0]!.data[8 * size + 8]!;
    const center = maps.moistureAccumulationMipmaps[0]!.data[(size / 2) * size + size / 2]!;
    expect(corner).toBeGreaterThan(0);
    expect(center).toBe(0);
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
