import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import type { MaterialGraphRuntime } from "material-designer-runtime";

import {
  applyHeightMapMaterial,
  type HeightMaterialTextures,
} from "./height-map-material";
import { createMoistureNoiseTexture } from "./moisture-noise";

describe("height-map material moisture compositor", () => {
  it("constructs a diffuse moisture graph without replacing other PBR channels", () => {
    const material = new MeshStandardNodeMaterial();
    const channels = {
      baseColor: dataTexture(new Uint8Array([180, 150, 120, 255]), THREE.RGBAFormat),
      roughness: dataTexture(new Uint8Array([200]), THREE.RedFormat),
    };
    const runtime = {
      getNodeMaterial: () => material,
      surface: {
        getChannelTexture: (name: string) => channels[name as keyof typeof channels] ?? null,
      },
    } as unknown as MaterialGraphRuntime;
    const textures: HeightMaterialTextures = {
      ambientOcclusion: dataTexture(new Uint8Array([255]), THREE.RedFormat),
      moistureAccumulation: dataTexture(new Uint8Array([220]), THREE.RedFormat),
      normal: dataTexture(new Uint8Array([128, 128, 255, 255]), THREE.RGBAFormat),
    };
    const noise = createMoistureNoiseTexture();

    const result = applyHeightMapMaterial(runtime, textures, {
      aoIntensity: 1,
      engravingAspect: 2,
      moistureLevel: 0.75,
      normalStrength: 1,
      repeatX: 3,
      repeatY: 2,
      textureScale: 1,
    }, noise);

    expect(result).toBe(material);
    expect(material.colorNode).not.toBeNull();
    expect(material.roughnessNode).not.toBeNull();
    expect(material.normalNode).not.toBeNull();
    channels.baseColor.dispose();
    channels.roughness.dispose();
    textures.ambientOcclusion.dispose();
    textures.moistureAccumulation.dispose();
    textures.normal.dispose();
    noise.dispose();
  });
});

function dataTexture(data: Uint8Array, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, 1, 1, format, THREE.UnsignedByteType);
  texture.needsUpdate = true;
  return texture;
}
