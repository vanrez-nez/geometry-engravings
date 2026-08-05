import * as THREE from "three";
import type { MaterialGraphRuntime } from "material-designer-runtime";
import type { NodeMaterial } from "three/webgpu";
import {
  attribute,
  float,
  normalMap,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { HeightFieldPayload } from "@/height-map/height-field";
import type { SurfaceMapMipLevel } from "@/height-map/surface-maps";

// Three's TSL node types intentionally encode vector widths in large conditional types.
// This compositor is width-polymorphic (float/vec2/vec3), so keep the local graph values loose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NodeValue = any;

const AO_COLOR_INFLUENCE = 0.35;

export interface HeightMaterialOptions {
  aoIntensity: number;
  engravingAspect: number;
  normalStrength: number;
  moistureLevel: number;
  repeatX: number;
  repeatY: number;
  textureScale: number;
}

export interface HeightMaterialTextures {
  ambientOcclusion: THREE.DataTexture;
  moistureAccumulation: THREE.DataTexture;
  normal: THREE.DataTexture;
}

export function createHeightMaterialTextures(payload: HeightFieldPayload): HeightMaterialTextures {
  const ambientOcclusion = mipmappedDataTexture(
    payload.ambientOcclusionMipmaps,
    THREE.RedFormat,
  );
  const normal = mipmappedDataTexture(payload.normalMipmaps, THREE.RGBAFormat);
  const moistureAccumulation = mipmappedDataTexture(
    payload.moistureAccumulationMipmaps,
    THREE.RedFormat,
  );
  return { ambientOcclusion, moistureAccumulation, normal };
}

export function applyHeightMapMaterial(
  runtime: MaterialGraphRuntime,
  textures: HeightMaterialTextures,
  options: HeightMaterialOptions,
  moistureNoise: THREE.Texture,
): NodeMaterial {
  const material = runtime.getNodeMaterial() as NodeMaterial & Record<string, NodeValue>;
  const repeat = vec2(options.repeatX, options.repeatY);
  const materialScale = float(options.textureScale);
  const engravingUv = uv().mul(repeat);
  const materialUv = engravingUv.mul(materialScale);
  const channel = (name: Parameters<typeof runtime.surface.getChannelTexture>[0]) => (
    runtime.surface.getChannelTexture(name)
  );
  const sample = (map: THREE.Texture) => texture(map, materialUv);
  const engravingAo = float(1).sub(
    float(1)
      .sub(texture(textures.ambientOcclusion, engravingUv).r)
      .mul(float(Math.max(0, options.aoIntensity))),
  ).saturate();
  const cavityColor = float(1).sub(
    float(1).sub(engravingAo).mul(AO_COLOR_INFLUENCE),
  );
  const moistureLevel = float(Math.max(0, Math.min(1, options.moistureLevel)));
  const moistureUv = vec2(
    engravingUv.x.mul(Math.max(0.0001, options.engravingAspect)),
    engravingUv.y,
  ).mul(0.37);
  const moistureNoiseSample = texture(moistureNoise, moistureUv).r;
  const moistureThreshold = float(0.82).sub(moistureLevel.mul(0.52));
  const moistureSpots = smoothstep(
    moistureThreshold.sub(0.12),
    moistureThreshold.add(0.12),
    moistureNoiseSample,
  );
  const moistureAccumulation = texture(textures.moistureAccumulation, engravingUv).r;
  const moistureDarkening = float(1).sub(
    moistureAccumulation.mul(moistureSpots).mul(moistureLevel).mul(0.9),
  );

  const baseColor = channel("baseColor");
  material.colorNode = baseColor
    ? sample(baseColor).rgb.mul(cavityColor).mul(moistureDarkening)
    : null;

  const roughness = channel("roughness");
  if ("roughnessNode" in material) material.roughnessNode = roughness ? sample(roughness).r : null;
  const metallic = channel("metallic");
  if ("metalnessNode" in material) material.metalnessNode = metallic ? sample(metallic).r : null;
  const emission = channel("emission");
  if ("emissiveNode" in material) material.emissiveNode = emission ? sample(emission).rgb : null;

  const engravingNormalSample = texture(textures.normal, engravingUv).xyz.mul(2).sub(1);
  const engravingNormal = vec3(
    engravingNormalSample.xy.mul(float(Math.max(0, options.normalStrength) * 2)),
    engravingNormalSample.z,
  ).normalize();
  const materialNormalMap = channel("normal");
  const combinedNormal = materialNormalMap
    ? vec3(
      engravingNormal.x.add(sample(materialNormalMap).x.mul(2).sub(1)),
      engravingNormal.y.add(sample(materialNormalMap).y.mul(2).sub(1)),
      engravingNormal.z.mul(sample(materialNormalMap).z.mul(2).sub(1)),
    ).normalize()
    : engravingNormal;
  material.normalNode = normalMap(combinedNormal.mul(0.5).add(0.5));

  const materialAo = channel("ambientOcclusion");
  if ("aoNode" in material) {
    const graphAo = materialAo ? sample(materialAo).r : float(1);
    material.aoNode = graphAo.mul(engravingAo).mul(attribute("vertexAo", "float"));
  }
  material.needsUpdate = true;
  return material;
}

export function disposeHeightMaterialTextures(textures: HeightMaterialTextures | null): void {
  textures?.ambientOcclusion.dispose();
  textures?.moistureAccumulation.dispose();
  textures?.normal.dispose();
}

function mipmappedDataTexture(
  mipmaps: SurfaceMapMipLevel[],
  format: THREE.PixelFormat,
): THREE.DataTexture {
  const base = mipmaps[0];
  if (!base) throw new Error("Surface map has no mip levels.");
  const result = new THREE.DataTexture(
    base.data,
    base.width,
    base.height,
    format,
    THREE.UnsignedByteType,
  );
  result.mipmaps = mipmaps;
  result.colorSpace = THREE.NoColorSpace;
  result.wrapS = THREE.RepeatWrapping;
  result.wrapT = THREE.RepeatWrapping;
  result.magFilter = THREE.LinearFilter;
  result.minFilter = THREE.LinearMipmapLinearFilter;
  result.generateMipmaps = false;
  // Every manual mip is already oriented for Three UVs by the surface-map worker.
  // WebGPU's DataTexture flip path only flips mip zero for custom mip chains.
  result.flipY = false;
  result.needsUpdate = true;
  return result;
}
