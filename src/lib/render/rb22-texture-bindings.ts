/**
 * The full and LOD1 RB22 exports bind the exterior materials to texture 0.
 * In the full model that texture is a normal map. The optimized LOD1 export
 * retains the intended bindings, which are identified here by image name so
 * the full-resolution images and geometry can still be used.
 */
type Binding = { base: string; normal?: string; metallicRoughness?: string };

const BINDINGS: Record<string, Binding> = {
  'redbull_paint.007': { base: 'Image_7' },
  'redbull_decals.005': { base: 'Image_11' },
  'redbull_number_3.005': { base: 'Image_8' },
  'redbull_carbon1.007': { base: 'Image_4' },
  'redbull_carbon2.007': { base: 'Image_6' },
  'redbull_carbon3.007': { base: 'Image_0', normal: 'Image_1' },
  'redbull_detail.007': { base: 'Image_2' },
  'redbull_steeringwheel.004': { base: 'Image_19' },
  'redbull_wheel_hub.007': { base: 'Image_13' },
  'sidewall.007': { base: 'Image_14', normal: 'Image_15' },
  'discs.007': { base: 'Image_12' },
  'gp21_cinture.004': { base: 'Image_16' },
  'gp21_LCD.003': { base: 'Image_17' },
  'rear_light_2.007': { base: 'Image_9' },
  'glass.005': { base: 'Image_10' },
  'clearled.003': { base: 'Image_18' },
  'sw_decals.004': { base: 'Image_20' },
  'generics2.007': { base: 'Image_3' },
  'PaletteMaterial001': { base: 'PaletteBaseColor', metallicRoughness: 'PaletteMetallicRoughness' },
  'PaletteMaterial002': { base: 'PaletteBaseColor', metallicRoughness: 'PaletteMetallicRoughness' },
  'PaletteMaterial003': { base: 'PaletteBaseColor', metallicRoughness: 'PaletteMetallicRoughness' },
};

// glTF's texture table may use EXT_texture_webp instead of a core source.
type GlbJson = {
  images?: { name?: string }[];
  textures?: { source?: number; extensions?: { EXT_texture_webp?: { source: number } } }[];
  materials?: {
    name?: string;
    pbrMetallicRoughness?: { baseColorTexture?: { index: number }; metallicRoughnessTexture?: { index: number } };
    normalTexture?: { index: number };
  }[];
};

/** Rebind only the known RB22 export, before GLTFLoader requests any textures. */
export function repairRB22TextureBindings(json: GlbJson): void {
  if (!json.images || !json.textures || !json.materials?.some(m => m.name === 'redbull_paint.007')) return;
  const textureByName = new Map<string, number>();
  json.textures.forEach((texture, index) => {
    const source = texture.extensions?.EXT_texture_webp?.source ?? texture.source;
    const name = source === undefined ? undefined : json.images?.[source]?.name;
    if (name && !textureByName.has(name)) textureByName.set(name, index);
  });
  // A different export may use different image names. Leave it intact if any
  // required image is absent, rather than partially rewriting its materials.
  const materials = json.materials.filter(m => m.name && BINDINGS[m.name]);
  for (const material of materials) {
    for (const image of Object.values(BINDINGS[material.name!])) if (!textureByName.has(image)) return;
  }
  for (const material of materials) {
    const binding = BINDINGS[material.name!];
    const pbr = material.pbrMetallicRoughness ??= {};
    pbr.baseColorTexture = { ...pbr.baseColorTexture, index: textureByName.get(binding.base)! };
    if (binding.normal) material.normalTexture = { ...material.normalTexture, index: textureByName.get(binding.normal)! };
    if (binding.metallicRoughness) {
      pbr.metallicRoughnessTexture = { ...pbr.metallicRoughnessTexture, index: textureByName.get(binding.metallicRoughness)! };
    }
  }
}
