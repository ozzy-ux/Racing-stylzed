import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSeededRandom, fbm2D, pick, range } from './seededRandom';
import { VOLCANIC_MOODS, VolcanicMood } from './volcanicSky';
import {
  applySolidVertexColor,
  applyVertexGradient,
  buildStylizedCrystalSpireGeom,
  createSmoothOutlineGeometry,
  createStylizedMaterial,
  createToonGradientMap,
  prepForVertexBatch,
  warpWonkyGeometry,
} from './stylizedGeo';

export interface VolcanicAnchors {
  overviewPos: THREE.Vector3;
  overviewTarget: THREE.Vector3;
  foundryPos: THREE.Vector3;
  foundryTarget: THREE.Vector3;
  lavaFallsPos: THREE.Vector3;
  lavaFallsTarget: THREE.Vector3;
  archPos: THREE.Vector3;
  archTarget: THREE.Vector3;
  craterPos: THREE.Vector3;
  craterTarget: THREE.Vector3;
}

export interface VolcanicWorldResult {
  group: THREE.Group;
  anchors: VolcanicAnchors;
  applyMood: (mood: VolcanicMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

interface GeoCollectors {
  solid: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
  outline: THREE.BufferGeometry[];
  disposables: THREE.BufferGeometry[];
}

function pushGeom(
  list: THREE.BufferGeometry[],
  geom: THREE.BufferGeometry,
  matrix?: THREE.Matrix4,
  outlineList?: THREE.BufferGeometry[],
  outlineThickness = 0
): void {
  const g = prepForVertexBatch(geom);
  if (matrix) g.applyMatrix4(matrix);
  list.push(g);
  if (outlineList && outlineThickness > 0) {
    outlineList.push(createSmoothOutlineGeometry(g, outlineThickness));
  }
  geom.dispose();
}

// --- Shared Stylized Volcanic Palettes (luminous plum-slate shadows, zero dead black!) ---
const BASALT_PALETTES = [
  { bot: 0x261f33, mid: 0x453548, top: 0x735654 },
  { bot: 0x212336, mid: 0x3b3850, top: 0x6b5d66 },
  { bot: 0x2d1e2b, mid: 0x54363d, top: 0x8f5b4a },
] as const;

const MAGMA_CRYSTAL_PALETTES = [
  { base: 0x8f1a0b, mid: 0xff5a1f, tip: 0xffe48f }, // molten amber-orange
  { base: 0x6e0f2d, mid: 0xff3b5c, tip: 0xffc7d4 }, // crimson magma ruby
  { base: 0x8a4208, mid: 0xffaa1f, tip: 0xfff5ad }, // solar gold
  { base: 0x4a196e, mid: 0xaa4dff, tip: 0xf2d4ff }, // obsidian amethyst
  { base: 0x0b5e57, mid: 0x24d6b8, tip: 0xb8fff0 }, // sulfur teal contrast accent!
] as const;

const COPPER_ROOF_PALETTES = [
  { bot: 0x3d2226, mid: 0x8f3a2e, top: 0xd96b45 }, // forged rust copper
  { bot: 0x24333d, mid: 0x3c6970, top: 0x6fb3ad }, // oxidized verdigris bronze
  { bot: 0x4a291a, mid: 0x9e5d28, top: 0xe8a445 }, // molten brass
] as const;

const EMBER_LEAF_PALETTES = [
  { bot: 0x661a24, mid: 0xd9482e, top: 0xffa64d },
  { bot: 0x592912, mid: 0xc96c24, top: 0xffcc59 },
  { bot: 0x421c3b, mid: 0x9e324a, top: 0xf07865 },
] as const;

const VOLCANO_CENTER = { x: -30, z: -65 };
const LAVA_LEVEL = 0;

/**
 * Analytical grounded heightfield for the entire Ignis Caldera basin.
 * Extends naturally out to r = 1650m so there are ZERO floating slab edges!
 * Every cliff, basalt column, tower, tree, crystal, and bridge queries this exact surface.
 */
export function getVolcanicHeight(x: number, z: number): number {
  const dx = x - VOLCANO_CENTER.x;
  const dz = z - VOLCANO_CENTER.z;
  const rC = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx);

  // Subtle organic angular warping so the caldera basin feels sculpted, not a perfect circle
  const angWarp =
    (fbm2D(Math.cos(ang) * 1.4 + 3.1, Math.sin(ang) * 1.4 - 2.3, 2, 701) - 0.5) * 68;
  const rW = rC + angWarp * THREE.MathUtils.smoothstep(rC, 90, 620);

  // --- 1. Central Great Volcano Twin-Peak Island rising out of the magma lake ---
  const volcanoBase = 168;
  let volcanoH = -38;
  if (rC < volcanoBase + 30) {
    const t = Math.max(0, 1 - rC / volcanoBase);
    const body = Math.pow(t, 1.32) * 238;
    // Dramatic crater bowl at summit (radius ~42m)
    const craterRim = Math.exp(-Math.pow((rC - 42) / 16, 2)) * 28;
    const craterDip = rC < 44 ? Math.pow(1 - rC / 44, 1.7) * 66 : 0;
    // Jagged radial ridge fins down volcano flanks
    const ridges =
      (Math.sin(ang * 7 + 0.4) * 0.5 + 0.5) *
      THREE.MathUtils.smoothstep(rC, 36, 95) *
      (1 - THREE.MathUtils.smoothstep(rC, 110, 165)) *
      24;
    // Carve 3 subtle magma gullies carrying lava rivers straight into the lake
    const gully1 = Math.exp(-Math.pow(Math.sin((ang - 0.65) * 0.5), 2) * 42);
    const gully2 = Math.exp(-Math.pow(Math.sin((ang - 2.45) * 0.5), 2) * 42);
    const gully3 = Math.exp(-Math.pow(Math.sin((ang + 1.35) * 0.5), 2) * 42);
    const gullyMask = Math.max(gully1, gully2, gully3) * THREE.MathUtils.smoothstep(rC, 34, 65) * (1 - THREE.MathUtils.smoothstep(rC, 130, 175));
    // Secondary crooked twin shoulder peak on west flank
    const p2Dist = Math.hypot(dx + 68, dz + 28);
    const twinPeak = Math.max(0, 1 - p2Dist / 88);
    const peak2H = Math.pow(twinPeak, 1.45) * 148;

    volcanoH = Math.max(body + craterRim - craterDip + ridges - gullyMask * 22, peak2H) - 18;
  }

  // --- 2. Grounded Basin Bench & Canyon Ring (future track corridor around the lava lake!) ---
  // Smooth continuous terrain shelf hovering comfortably above y=0 lava lake
  const benchCenter = 315;
  const benchHalfW = 78;
  const benchProfile = Math.exp(-Math.pow((rW - benchCenter) / benchHalfW, 2));
  const benchRise = THREE.MathUtils.smoothstep(rW, 210, 260) * 32;
  // Gentle banking undulations along the grounded ring road shelf
  const benchUndulate =
    (Math.sin(ang * 2 + 0.5) * 12 + Math.cos(ang * 3 - 0.8) * 7) *
    THREE.MathUtils.smoothstep(rW, 220, 275) *
    (1 - THREE.MathUtils.smoothstep(rW, 380, 480));

  // Cut two dramatic narrow lava channels slicing across the bench (bridged by colossal stone arches!)
  const chanA = Math.exp(-Math.pow(Math.sin((ang - 0.25) * 0.5), 2) * 120); // East-SE lava channel
  const chanB = Math.exp(-Math.pow(Math.sin((ang + 2.05) * 0.5), 2) * 110); // NW lava channel
  const channelCut = Math.max(chanA, chanB) * THREE.MathUtils.smoothstep(rW, 200, 250) * (1 - THREE.MathUtils.smoothstep(rW, 390, 460)) * 38;

  // --- 3. Towering Jagged Outer Caldera Amphitheater Walls & Horizon Mountains ---
  const wallStart = THREE.MathUtils.smoothstep(rW, 395, 580);
  const wallMid = THREE.MathUtils.smoothstep(rW, 560, 880);
  const wallFar = THREE.MathUtils.smoothstep(rW, 850, 1450);

  const cragNoise = fbm2D(x * 0.0038 + 4.1, z * 0.0038 - 2.2, 3, 912);
  const terraceNoise = fbm2D(x * 0.009 - 1.7, z * 0.009 + 5.3, 2, 1309);
  const fineNoise = fbm2D(x * 0.022, z * 0.022, 2, 2041) - 0.5;

  // Stepped geological strata terrace feel on the big cliffs
  const strataStep = Math.floor(cragNoise * 6) / 6;
  const blendedCrag = THREE.MathUtils.lerp(cragNoise, strataStep, 0.38);

  const outerRim =
    wallStart * (68 + blendedCrag * 125) +
    wallMid * (92 + terraceNoise * 85) +
    wallFar * (45 + cragNoise * 130 - 38 * Math.sin(ang * 5));

  // Small scattered volcanic rocky islets rising out of the lava lake between center & bench
  const islet1 = Math.max(0, 1 - Math.hypot(x - 135, z - 85) / 52);
  const islet2 = Math.max(0, 1 - Math.hypot(x - 162, z + 112) / 48);
  const islet3 = Math.max(0, 1 - Math.hypot(x + 178, z - 125) / 58);
  const islet4 = Math.max(0, 1 - Math.hypot(x + 55, z - 155) / 44);
  const isletsH = Math.max(
    Math.pow(islet1, 1.35) * 44,
    Math.pow(islet2, 1.35) * 52,
    Math.pow(islet3, 1.35) * 46,
    Math.pow(islet4, 1.35) * 34
  );

  let basinH =
    -26 +
    benchRise +
    benchProfile * 14 +
    benchUndulate -
    channelCut +
    outerRim +
    isletsH +
    fineNoise * (rW < 235 ? 3.5 : 8.5);

  // Smooth the inner lava lake shore slightly so shoreline glows cleanly
  if (rC > 155 && rW < 230 && isletsH < 4) {
    basinH = Math.min(basinH, -5 + fineNoise * 3);
  }

  return Math.max(volcanoH, basinH);
}

// --- Custom GLSL Shaders ---

const LAVA_LAKE_VERT = `
  uniform float uTime;
  varying vec2 vWorldXZ;
  varying float vWave;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float w1 = sin(wp.x * 0.028 + uTime * 0.85) * cos(wp.z * 0.024 - uTime * 0.65);
    float w2 = sin((wp.x + wp.z) * 0.048 - uTime * 1.15) * 0.45;
    float wave = (w1 + w2) * 0.72;
    wp.y += wave;
    vWorldXZ = wp.xz;
    vWave = wave;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const LAVA_LAKE_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uCrustColor;
  uniform vec3 uHotOrange;
  uniform vec3 uHotGold;
  uniform vec3 uCoreWhite;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vWorldXZ;
  varying float vWave;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = vWorldXZ * 0.011;
    // Domain-warped swirling magma currents
    vec2 q = vec2(
      fbm(p + vec2(uTime * 0.055, -uTime * 0.032)),
      fbm(p + vec2(5.2 - uTime * 0.04, 1.3 + uTime * 0.05))
    );
    float n = fbm(p + q * 1.45 - vec2(uTime * 0.02, uTime * 0.035));

    // Stylized tectonic obsidian crust plates with bright glowing crack ribbons!
    float crackRaw = abs(n - 0.50);
    float lavaChannel = 1.0 - smoothstep(0.04, 0.16, crackRaw);
    float hotCore = 1.0 - smoothstep(0.0, 0.065, crackRaw);
    float moltenPools = smoothstep(0.60, 0.80, fbm(p * 0.85 + vec2(-uTime * 0.03, uTime * 0.045)));
    float heat = clamp(max(lavaChannel, moltenPools * 0.88) + hotCore * 0.35, 0.0, 1.0);

    // Subtle secondary fine ember veins drifting on cooling crust
    float fineVein = 1.0 - smoothstep(0.0, 0.045, abs(noise(p * 4.2 + q * 1.8) - 0.5));
    heat = clamp(heat + fineVein * 0.42, 0.0, 1.0);

    // Subtle breathing glow near central volcano base
    float dCenter = length(vWorldXZ - vec2(-30.0, -65.0));
    float centerBoost = (1.0 - smoothstep(105.0, 220.0, dCenter)) * 0.25;
    heat = clamp(heat + centerBoost, 0.0, 1.0);

    float pulse = 0.90 + 0.10 * sin(uTime * 2.1 + vWorldXZ.x * 0.025 + vWorldXZ.y * 0.02);

    vec3 col = mix(uCrustColor, uHotOrange, smoothstep(0.10, 0.48, heat));
    col = mix(col, uHotGold, smoothstep(0.45, 0.78, heat));
    col = mix(col, uCoreWhite, smoothstep(0.80, 0.99, heat));
    // Slight warm crest highlight from vertex waves
    col += vec3(0.28, 0.09, 0.02) * max(0.0, vWave) * 0.35;
    col *= pulse * uGlow;

    // Match scene FogExp2 manually so horizon fades seamlessly
    float dist = length(cameraPosition - vec3(vWorldXZ.x, 0.0, vWorldXZ.y));
    float fogFactor = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LAVA_FALL_VERT = `
  varying vec2 vUv;
  varying float vYNorm;
  void main() {
    vUv = uv;
    vYNorm = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LAVA_FALL_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uDeepColor;
  uniform vec3 uBrightColor;
  uniform vec3 uCoreColor;
  varying vec2 vUv;
  varying float vYNorm;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    // Flowing silky stylized molten streaks (anime magma cascade matching Aether's waterfall shader!)
    float wob = sin(vYNorm * 12.0 + uTime * 2.0) * 0.032;
    float s1 = noise(vec2((vUv.x + wob) * 8.0, vUv.y * 4.5 + uTime * 1.05));
    float s2 = noise(vec2((vUv.x - wob * 0.7) * 14.0 + 3.1, vUv.y * 8.5 + uTime * 1.48));
    float streak = smoothstep(0.28, 0.78, s1 * 0.62 + s2 * 0.38);

    float hotRibbon = smoothstep(0.64, 0.84, s1 * 0.55 + s2 * 0.55);
    float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    float topCrest = smoothstep(0.84, 0.99, vYNorm);
    float botSplash = (1.0 - smoothstep(0.0, 0.25, vYNorm)) * 0.82;
    float pulse = 0.88 + 0.12 * sin(vYNorm * 7.0 + uTime * 2.6 + vUv.x * 3.5);

    vec3 col = mix(uDeepColor, uBrightColor, 0.30 + streak * 0.70);
    col = mix(col, uCoreColor, clamp(topCrest * 0.85 + hotRibbon * 0.72 + botSplash * 0.65, 0.0, 1.0));
    col *= pulse * uGlow;

    float alpha = (0.86 + streak * 0.14) * edgeFade;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createCurvedLavaFallGeometry(width: number, drop: number, bulge: number): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(width, drop, 7, 14);
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const v = (y + drop * 0.5) / drop;
    const topDrop = Math.max(0, 1 - v);
    const outZ = Math.pow(topDrop, 0.52) * bulge;
    const xFlare = x * (0.94 + topDrop * 0.26 + Math.sin(v * Math.PI * 2) * 0.045);
    pos.setXYZ(i, xFlare, y - drop * 0.5, outZ);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Stamps a cluster of towering, stepped hexagonal basalt columns (Giant's Causeway style),
 * subtly leaning and faceted with warm sunlit tops and glowing magma fissure roots.
 */
function stampBasaltCluster(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  baseScale: number,
  columnCount: number,
  seed: number,
  addOutline: boolean,
  withMagmaSeam = true
): void {
  const rng = createSeededRandom(seed);
  const pal = pick(rng, BASALT_PALETTES);
  const mLocal = new THREE.Matrix4();
  const mWorld = new THREE.Matrix4();
  const outThick = addOutline ? 0.42 * baseScale : 0;

  for (let i = 0; i < columnCount; i++) {
    const isCore = i === 0;
    const r = (isCore ? range(rng, 4.8, 6.4) : range(rng, 2.8, 5.2)) * baseScale;
    const h = (isCore ? range(rng, 28, 46) : range(rng, 10, 34)) * baseScale;
    const ang = (i / Math.max(1, columnCount)) * Math.PI * 2 + range(rng, -0.35, 0.35);
    const dist = isCore ? 0 : range(rng, 3.6, 12.2) * baseScale;

    const hexRaw = new THREE.CylinderGeometry(r * range(rng, 0.88, 1.06), r * 1.12, h, 6, 2);
    hexRaw.translate(0, h * 0.5 - 3.5 * baseScale, 0);
    const hex = warpWonkyGeometry(hexRaw, {
      seed: seed + i * 19,
      leanX: isCore ? range(rng, -0.06, 0.06) : Math.cos(ang) * range(rng, 0.05, 0.16),
      leanZ: isCore ? range(rng, -0.06, 0.06) : Math.sin(ang) * range(rng, 0.05, 0.16),
      slantY: range(rng, 0.18, 0.42),
      slantAngle: rng() * Math.PI * 2,
      jitter: r * 0.08,
      pinBottom: true,
    });
    hexRaw.dispose();
    applyVertexGradient(hex, pal.bot, pal.mid, pal.top, {
      seed: seed + i * 19 + 1,
      directionalWarmth: 0.16,
      jitter: 0.05,
    });

    mLocal.makeTranslation(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
    mLocal.multiply(new THREE.Matrix4().makeRotationY(rng() * Math.PI));
    mWorld.multiplyMatrices(worldMat, mLocal);
    pushGeom(col.solid, hex, mWorld, addOutline && i < 4 ? col.outline : undefined, outThick);
  }

  // Subtle glowing magma seam collar around the base roots
  if (withMagmaSeam) {
    const seamRaw = new THREE.CylinderGeometry(8.5 * baseScale, 11.2 * baseScale, 2.8 * baseScale, 7, 1);
    const seam = warpWonkyGeometry(seamRaw, { seed: seed + 99, jitter: 0.8 * baseScale, pinBottom: false });
    seamRaw.dispose();
    applyVertexGradient(seam, 0x9c2008, 0xff621a, 0xffe066, { seed: seed + 100 });
    pushGeom(col.glow, seam, worldMat);
  }
}

/**
 * Stamps a crooked Obsidian / Ember crystal formation with a dark rocky cradle collar.
 */
function stampEmberCrystals(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  paletteIdx: number,
  height: number,
  spireCount: number,
  seed: number,
  inverted: boolean,
  addOutline: boolean
): void {
  const rng = createSeededRandom(seed);
  const pal = MAGMA_CRYSTAL_PALETTES[paletteIdx % MAGMA_CRYSTAL_PALETTES.length];
  const mLocal = new THREE.Matrix4();
  const mWorld = new THREE.Matrix4();
  const flipMat = inverted ? new THREE.Matrix4().makeRotationX(Math.PI) : new THREE.Matrix4().identity();
  const rootMat = new THREE.Matrix4().multiplyMatrices(worldMat, flipMat);

  const collarR = height * 0.28;
  const collarRaw = new THREE.DodecahedronGeometry(collarR, 0);
  collarRaw.scale(1.25, 0.55, 1.15);
  const collar = warpWonkyGeometry(collarRaw, { seed: seed + 3, jitter: collarR * 0.22, pinBottom: false });
  collarRaw.dispose();
  applyVertexGradient(collar, 0x261d2e, 0x453548, 0x6b504e, { seed: seed + 4 });
  pushGeom(col.solid, collar, rootMat);

  for (let s = 0; s < spireCount; s++) {
    const isMain = s === 0;
    const h = height * (isMain ? 1.0 : range(rng, 0.45, 0.8));
    const r = h * (isMain ? 0.17 : range(rng, 0.13, 0.175));
    const ang = (s / spireCount) * Math.PI * 2 + range(rng, -0.35, 0.35);
    const leanX = isMain ? range(rng, -0.14, 0.14) : Math.cos(ang) * range(rng, 0.26, 0.54);
    const leanZ = isMain ? range(rng, -0.14, 0.14) : Math.sin(ang) * range(rng, 0.26, 0.54);
    const spire = buildStylizedCrystalSpireGeom(r, h, isMain ? 6 : 5, pal, seed + s * 17, leanX, leanZ);
    const offR = isMain ? 0 : collarR * range(rng, 0.28, 0.65);
    mLocal.makeTranslation(Math.cos(ang) * offR, -0.5, Math.sin(ang) * offR);
    mWorld.multiplyMatrices(rootMat, mLocal);
    pushGeom(
      col.glow,
      spire,
      mWorld,
      addOutline && s < 2 ? col.outline : undefined,
      addOutline ? Math.max(0.28, r * 0.12) : 0
    );
  }
}

/**
 * Stamps a gnarled, twisted charred ash-tree crowned with warm glowing ember/autumn canopy puffs
 * so the grounded volcanic plateau feels vibrant and storybook-stylized!
 */
function stampAshTree(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number
): void {
  const rng = createSeededRandom(seed);
  const trunkH = range(rng, 7.5, 12.5) * scale;
  const leanX = range(rng, -0.26, 0.26);
  const leanZ = range(rng, -0.26, 0.26);
  const bowX = range(rng, -1.3, 1.3) * scale;

  const tRaw = new THREE.CylinderGeometry(0.55 * scale, 1.45 * scale, trunkH, 5, 3);
  tRaw.translate(0, trunkH * 0.5 - 1.2 * scale, 0);
  const trunk = warpWonkyGeometry(tRaw, {
    seed: seed + 1,
    leanX,
    leanZ,
    bowX,
    twistY: range(rng, -0.06, 0.06),
    jitter: 0.28 * scale,
    pinBottom: true,
  });
  tRaw.dispose();
  applyVertexGradient(trunk, 0x1e1826, 0x3b2c36, 0x5c413e, { seed: seed + 2 });
  pushGeom(col.solid, trunk, worldMat);

  // Two gnarled side branches reaching outward
  const mTmp = new THREE.Matrix4();
  const pal = pick(rng, EMBER_LEAF_PALETTES);
  const puffCount = 3 + Math.floor(rng() * 2);
  for (let p = 0; p < puffCount; p++) {
    const r = range(rng, 2.8, 4.4) * scale * (p === 0 ? 1.18 : 0.84);
    const pRaw = new THREE.IcosahedronGeometry(r, 1);
    const puff = warpWonkyGeometry(pRaw, {
      seed: seed + 10 + p * 7,
      jitter: r * 0.22,
      jitterFreq: 0.42,
      pinBottom: false,
    });
    pRaw.dispose();
    puff.scale(1.22, 0.72, 1.1);
    applyVertexGradient(puff, pal.bot, pal.mid, pal.top, { seed: seed + 11 + p, directionalWarmth: 0.16 });
    const ang = (p / puffCount) * Math.PI * 2 + seed * 0.6;
    const ox = p === 0 ? 0 : Math.cos(ang) * r * 0.95;
    const oz = p === 0 ? 0 : Math.sin(ang) * r * 0.95;
    const oy = p === 0 ? trunkH + r * 0.25 - 1.0 * scale : trunkH - 0.8 * scale + (rng() - 0.35) * r * 0.5;
    mTmp.makeTranslation(leanX * trunkH + bowX * 0.35 + ox, oy, leanZ * trunkH + oz);
    pushGeom(col.solid, puff, new THREE.Matrix4().multiplyMatrices(worldMat, mTmp));
  }
}

/**
 * Stamps a crooked asymmetric Obsidian Foundry Watchtower / Smelter Citadel:
 * flared basalt plinth, inverse-tapered shaft, iron belt ribs, sloped oxidized copper/rust
 * roof, leaning twin smokestacks, and blazing molten furnace windows!
 */
function stampFoundryTower(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number,
  addOutline: boolean
): void {
  const rng = createSeededRandom(seed);
  const h = range(rng, 24, 34) * scale;
  const rBase = range(rng, 5.2, 6.8) * scale;
  const leanX = range(rng, -0.11, 0.11);
  const leanZ = range(rng, -0.11, 0.11);
  const wallPal = pick(rng, BASALT_PALETTES);
  const roofPal = pick(rng, COPPER_ROOF_PALETTES);
  const outThick = addOutline ? 0.48 * scale : 0;

  const mTmp = new THREE.Matrix4();
  const compose = (lm: THREE.Matrix4) => mTmp.multiplyMatrices(worldMat, lm);

  // 1. Chunky flared foundation plinth sunk deep so it ALWAYS grounds flush on cliffs!
  const plRaw = new THREE.CylinderGeometry(rBase * 1.18, rBase * 1.55, 11 * scale, 6, 1);
  plRaw.translate(0, -1.5 * scale, 0);
  const plinth = warpWonkyGeometry(plRaw, { seed: seed + 1, jitter: 0.65 * scale, pinBottom: false });
  plRaw.dispose();
  applyVertexGradient(plinth, 0x20192c, 0x3b2d3e, 0x634b4a, { seed: seed + 2 });
  pushGeom(col.solid, plinth, compose(new THREE.Matrix4().identity()), addOutline ? col.outline : undefined, outThick);

  // 2. Inverse-tapered crooked tower shaft
  const shRaw = new THREE.CylinderGeometry(rBase * 1.24, rBase * 0.94, h, 6, 4);
  shRaw.translate(0, h * 0.5 + 2.5 * scale, 0);
  const shaft = warpWonkyGeometry(shRaw, {
    seed: seed + 5,
    leanX,
    leanZ,
    bowX: range(rng, -1.8, 1.8) * scale,
    bowZ: range(rng, -1.5, 1.5) * scale,
    twistY: range(rng, -0.04, 0.04),
    slantY: 0.22,
    slantAngle: rng() * Math.PI * 2,
    jitter: 0.52 * scale,
    pinBottom: true,
  });
  shRaw.dispose();
  applyVertexGradient(shaft, wallPal.bot, wallPal.mid, wallPal.top, { seed: seed + 6, directionalWarmth: 0.14 });
  pushGeom(col.solid, shaft, compose(new THREE.Matrix4().identity()), addOutline ? col.outline : undefined, outThick);

  // 3. Heavy forged bronze belt bands wrapping the shaft
  for (const frac of [0.35, 0.72]) {
    const bandRaw = new THREE.CylinderGeometry(rBase * (1.02 + frac * 0.34), rBase * (1.06 + frac * 0.34), 1.65 * scale, 6, 1);
    const band = warpWonkyGeometry(bandRaw, { seed: seed + 9 + frac * 10, jitter: 0.25 * scale, pinBottom: false });
    bandRaw.dispose();
    applyVertexGradient(band, 0x45281c, 0x8f562b, 0xd48e48, { seed: seed + 12 });
    const bm = new THREE.Matrix4().makeTranslation(leanX * h * frac, h * frac + 2.5 * scale, leanZ * h * frac);
    pushGeom(col.solid, band, compose(bm));
  }

  // 4. Stepped overhanging forged copper spire roof
  const roofH = range(rng, 13, 18) * scale;
  const rfRaw = new THREE.ConeGeometry(rBase * 1.78, roofH, 6, 3);
  rfRaw.translate(0, roofH * 0.5, 0);
  const roof = warpWonkyGeometry(rfRaw, {
    seed: seed + 15,
    leanX: leanX * 2.0 + range(rng, -0.2, 0.2),
    leanZ: leanZ * 2.0 + range(rng, -0.2, 0.2),
    bowX: range(rng, -2.0, 2.0) * scale,
    jitter: 0.45 * scale,
    pinBottom: false,
  });
  rfRaw.dispose();
  applyVertexGradient(roof, roofPal.bot, roofPal.mid, roofPal.top, { seed: seed + 16, directionalWarmth: 0.16 });
  const rm = new THREE.Matrix4().makeTranslation(leanX * h, h + 1.8 * scale, leanZ * h);
  pushGeom(col.solid, roof, compose(rm), addOutline ? col.outline : undefined, outThick * 1.15);

  // 5. Tilted industrial furnace smokestack jutting asymmetrically from upper flank
  const stSide = rng() > 0.5 ? 1 : -1;
  const stH = range(rng, 12, 18) * scale;
  const stRaw = new THREE.CylinderGeometry(1.45 * scale, 2.0 * scale, stH, 5, 2);
  stRaw.translate(0, stH * 0.5, 0);
  const stack = warpWonkyGeometry(stRaw, {
    seed: seed + 22,
    leanX: stSide * 0.22,
    taperTop: 1.25,
    jitter: 0.24 * scale,
    pinBottom: true,
  });
  stRaw.dispose();
  applyVertexGradient(stack, 0x241d2e, 0x453548, 0x73524d, { seed: seed + 23 });
  const sm = new THREE.Matrix4().makeTranslation(
    leanX * h * 0.78 + stSide * rBase * 1.05,
    h * 0.78 + 2.0 * scale,
    leanZ * h * 0.78
  );
  pushGeom(col.solid, stack, compose(sm), addOutline ? col.outline : undefined, outThick * 0.75);

  // Glowing coal cap inside smokestack mouth
  const coalRaw = new THREE.CylinderGeometry(1.4 * scale, 1.0 * scale, 1.1 * scale, 5, 1);
  applyVertexGradient(coalRaw, 0xff4500, 0xffa624, 0xfff5a8, { seed: seed + 25 });
  const cm = new THREE.Matrix4().makeTranslation(
    leanX * h * 0.78 + stSide * (rBase * 1.05 + stH * 0.22),
    h * 0.78 + stH + 1.5 * scale,
    leanZ * h * 0.78
  );
  pushGeom(col.glow, coalRaw, compose(cm));

  // 6. Blazing molten furnace slit windows around the belfry + crowning ember beacon orb
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + seed * 0.35;
    const winRaw = new THREE.BoxGeometry(1.75 * scale, 3.8 * scale, 1.1 * scale);
    applyVertexGradient(winRaw, 0xff3b00, 0xff9e1f, 0xfff7ba, { seed: seed + 30 + i });
    const wm = new THREE.Matrix4().makeTranslation(
      leanX * h * 0.76 + Math.cos(a) * rBase * 1.14,
      h * 0.72 + 2.5 * scale,
      leanZ * h * 0.76 + Math.sin(a) * rBase * 1.14
    );
    wm.multiply(new THREE.Matrix4().makeRotationY(-a + Math.PI * 0.5));
    pushGeom(col.glow, winRaw, compose(wm));
  }
  const orbRaw = new THREE.OctahedronGeometry(2.3 * scale, 0);
  applyVertexGradient(orbRaw, 0xff5a1f, 0xffbe3b, 0xfffbe0, { seed: seed + 40 });
  const om = new THREE.Matrix4().makeTranslation(
    leanX * (h + roofH * 0.32),
    h + roofH + 2.2 * scale,
    leanZ * (h + roofH * 0.32)
  );
  pushGeom(col.glow, orbRaw, compose(om));
}

/**
 * Builds a billowing multi-lobe stylized ash/smoke cloud cluster matching Aether's clouds.
 */
function buildAshCloud(
  radius: number,
  seed: number,
  cloudMat: THREE.Material,
  disposables: THREE.BufferGeometry[]
): THREE.Mesh {
  const rng = createSeededRandom(seed);
  const lobes: THREE.BufferGeometry[] = [];
  const lobeCount = 5 + Math.floor(rng() * 3);
  for (let i = 0; i < lobeCount; i++) {
    const isCore = i === 0;
    const lr = radius * (isCore ? 1.0 : range(rng, 0.54, 0.86));
    const lRaw = new THREE.IcosahedronGeometry(lr, 1);
    lRaw.scale(range(rng, 1.15, 1.48), range(rng, 0.62, 0.88), range(rng, 0.95, 1.28));
    const g = warpWonkyGeometry(lRaw, { seed: seed + i * 11, jitter: lr * 0.16, pinBottom: false });
    lRaw.dispose();
    const ox = isCore ? 0 : range(rng, -radius * 1.42, radius * 1.42);
    const oz = isCore ? 0 : range(rng, -radius * 0.72, radius * 0.72);
    const oy = isCore ? radius * 0.22 : range(rng, -radius * 0.12, radius * 0.26);
    g.translate(ox, oy, oz);
    // Warm coral-lit underside transitioning to smoky lavender-grey crown!
    applyVertexGradient(g, 0xd47d6a, 0x8f7785, 0xd9ced6, { seed: seed + i * 13, directionalWarmth: 0.1 });
    lobes.push(prepForVertexBatch(g));
    g.dispose();
  }
  const merged = mergeGeometries(lobes, false)!;
  lobes.forEach((l) => l.dispose());
  merged.computeBoundingSphere();
  disposables.push(merged);
  return new THREE.Mesh(merged, cloudMat);
}

/**
 * Builds the complete grounded **Ignis Caldera** volcanic environment matching
 * Aether Circuit's cel-shaded, whimsical/wonky stylized quality bar!
 */
export function buildVolcanicWorld(options?: { isMobile?: boolean }): VolcanicWorldResult {
  const isMobile = Boolean(options?.isMobile);
  const group = new THREE.Group();
  group.name = 'IgnisCalderaWorld';
  const rng = createSeededRandom(4409);
  const disposables: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // Shared 3-band toon gradient ramp + moody rim highlights matching Aether Circuit
  const toonGrad = createToonGradientMap([110, 186, 255]);
  const crystalGlowUniform = { value: 1.05 };
  const rimColorUniform = { value: new THREE.Color(0xff8e5c) };
  const rimStrengthUniform = { value: 0.28 };

  const solidMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    rimColor: rimColorUniform,
    rimStrength: rimStrengthUniform,
  });

  const glowMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: crystalGlowUniform,
  });

  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x1f1426,
    side: THREE.BackSide,
  });

  const cloudMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    color: 0x996166,
  });

  const lavaLakeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.18 },
      uCrustColor: { value: new THREE.Color(0x281b2e) },
      uHotOrange: { value: new THREE.Color(0xf04816) },
      uHotGold: { value: new THREE.Color(0xffa624) },
      uCoreWhite: { value: new THREE.Color(0xfff0a3) },
      uFogColor: { value: new THREE.Color(VOLCANIC_MOODS.ember_dusk.fogColor) },
      uFogDensity: { value: VOLCANIC_MOODS.ember_dusk.fogDensity },
    },
    vertexShader: LAVA_LAKE_VERT,
    fragmentShader: LAVA_LAKE_FRAG,
    fog: false,
  });

  const lavaFallMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.18 },
      uDeepColor: { value: new THREE.Color(0xb82012) },
      uBrightColor: { value: new THREE.Color(0xff6b1a) },
      uCoreColor: { value: new THREE.Color(0xfff09e) },
    },
    vertexShader: LAVA_FALL_VERT,
    fragmentShader: LAVA_FALL_FRAG,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const heatVeilMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xff6a1f) },
      uOpacity: { value: 0.28 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float xFade = pow(sin(vUv.x * 3.14159265), 2.2);
        float yTop = smoothstep(1.0, 0.85, vUv.y);
        float yBot = smoothstep(0.0, 0.28, vUv.y);
        gl_FragColor = vec4(uColor, xFade * yTop * yBot * uOpacity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const beamMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(VOLCANIC_MOODS.ember_dusk.beamColor) },
      uOpacity: { value: VOLCANIC_MOODS.ember_dusk.beamOpacity },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float xFade = pow(sin(vUv.x * 3.14159265), 2.0);
        float yFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        gl_FragColor = vec4(uColor, xFade * yFade * uOpacity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  materials.push(solidMat, glowMat, outlineMat, cloudMat, lavaLakeMat, lavaFallMat, heatVeilMat, beamMat);

  const collectors: GeoCollectors = { solid: [], glow: [], outline: [], disposables };

  // --- 1. Continuous Grounded Caldera Terrain Mesh (radial amphitheater extending to r = 1650m) ---
  {
    const segs = isMobile ? 110 : 148;
    const size = 2850;
    const planeRaw = new THREE.PlaneGeometry(size, size, segs, segs);
    planeRaw.rotateX(-Math.PI * 0.5);
    const terrain = planeRaw.toNonIndexed();
    planeRaw.dispose();

    const pos = terrain.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, getVolcanicHeight(vx, vz));
    }
    pos.needsUpdate = true;
    terrain.computeVertexNormals();

    // Rich height + slope painted vertex colors (warm ochre/rust cliffs, glowing scorched shores, indigo-plum basalt shadows!)
    const nrm = terrain.getAttribute('normal') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const cShore = new THREE.Color(0x9e3418); // heat-scorched glowing rim
    const cLow = new THREE.Color(0x32253a);   // rich plum-charcoal basalt flats
    const cMid = new THREE.Color(0x52394a);   // dusty violet-slate mid slope
    const cStrata = new THREE.Color(0x8f4e3d);// warm terracotta-rust geological strata
    const cHigh = new THREE.Color(0x69596e);  // ash-lavender upper ridges
    const cTop = new THREE.Color(0x9c8691);   // sunlit pale ash peaks
    const cFlat = new THREE.Color(0x4a3b47);  // readable grounded track-bench floor!
    const cTmp = new THREE.Color();

    let faceJit = 0;
    for (let i = 0; i < pos.count; i++) {
      if (i % 3 === 0) {
        faceJit = (rng() - 0.5) * 0.08;
      }
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = nrm.getY(i);
      const slope = 1 - Math.max(0, ny);
      const strataBand = Math.sin(y * 0.14 + fbm2D(x * 0.008, z * 0.008, 2, 333) * 3.0) * 0.5 + 0.5;

      if (y < 6.5) {
        const t = THREE.MathUtils.clamp((y + 6) / 12.5, 0, 1);
        cTmp.copy(cShore).lerp(cLow, t);
      } else if (y < 46) {
        const t = (y - 6.5) / 39.5;
        cTmp.copy(cLow).lerp(cMid, t);
        if (ny > 0.86) cTmp.lerp(cFlat, 0.55);
      } else if (y < 120) {
        const t = (y - 46) / 74;
        cTmp.copy(cMid).lerp(cStrata, THREE.MathUtils.clamp(strataBand * 0.72 + slope * 0.35, 0, 1));
        cTmp.lerp(cHigh, t * 0.45);
      } else {
        const t = THREE.MathUtils.clamp((y - 120) / 140, 0, 1);
        cTmp.copy(cHigh).lerp(cTop, t);
        if (strataBand > 0.68 && slope > 0.28) cTmp.lerp(cStrata, 0.38);
      }

      // Warm scorched tint right near the central volcano crater rim
      const rC = Math.hypot(x - VOLCANO_CENTER.x, z - VOLCANO_CENTER.z);
      if (rC < 56 && y > 145) {
        cTmp.lerp(new THREE.Color(0xff5a1f), THREE.MathUtils.smoothstep(rC, 56, 26) * 0.72);
      }

      // Slight facet lift for crisp hand-painted toon look
      cTmp.multiplyScalar(Math.max(0.32, 1 + faceJit + ny * 0.14));
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }

    terrain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrain.computeBoundingSphere();
    disposables.push(terrain);
    const terrainMesh = new THREE.Mesh(terrain, solidMat);
    terrainMesh.name = 'CalderaTerrain';
    group.add(terrainMesh);
  }

  // --- 2. Expansive Animated Molten Lava Lake (y = 0) ---
  {
    const lakeGeom = new THREE.CircleGeometry(980, 96);
    lakeGeom.rotateX(-Math.PI * 0.5);
    // Subdivide gently via Ring-like grid plane so waves undulate smoothly across the whole basin
    lakeGeom.dispose();
    const lakePlane = new THREE.PlaneGeometry(1760, 1760, 72, 72);
    lakePlane.rotateX(-Math.PI * 0.5);
    disposables.push(lakePlane);
    const lavaLake = new THREE.Mesh(lakePlane, lavaLakeMat);
    lavaLake.position.y = LAVA_LEVEL;
    lavaLake.name = 'MoltenLavaLake';
    group.add(lavaLake);

    // Glowing boiling crater magma pool tucked cleanly inside the central volcano summit bowl (floor ~154m, rim ~173m)!
    const craterPoolGeom = new THREE.CircleGeometry(36, 32);
    craterPoolGeom.rotateX(-Math.PI * 0.5);
    disposables.push(craterPoolGeom);
    const craterPool = new THREE.Mesh(craterPoolGeom, lavaLakeMat);
    craterPool.position.set(VOLCANO_CENTER.x, 165, VOLCANO_CENTER.z);
    craterPool.name = 'SummitCraterPool';
    group.add(craterPool);
  }

  // --- 3. Hero Central Obsidian Forge Citadel & Counter-Rotating Molten Bronze Rings ---
  const forgeRingsGroup = new THREE.Group();
  {
    const fx = VOLCANO_CENTER.x;
    const fz = VOLCANO_CENTER.z;
    const rimY = getVolcanicHeight(fx + 38, fz + 24);

    // Soaring giant crooked solar-amber obsidian spire hovering above the volcano crater
    const spireMat = new THREE.Matrix4().makeTranslation(fx + 2, 198, fz - 4);
    const obTop = buildStylizedCrystalSpireGeom(10.5, 58, 6, MAGMA_CRYSTAL_PALETTES[0], 7701, 0.08, -0.05);
    pushGeom(collectors.glow, obTop, spireMat, collectors.outline, 0.72);
    const obBot = buildStylizedCrystalSpireGeom(8.5, 28, 6, MAGMA_CRYSTAL_PALETTES[2], 7702, -0.06, 0.04);
    obBot.rotateX(Math.PI);
    pushGeom(collectors.glow, obBot, spireMat, collectors.outline, 0.58);

    // Counter-rotating ancient forged bronze & molten-gold furnace halo rings circling the crater!
    forgeRingsGroup.position.set(fx, 206, fz);

    const ringAGeom = new THREE.TorusGeometry(46, 2.8, 6, 30);
    const ringAW = warpWonkyGeometry(ringAGeom, { seed: 7710, jitter: 0.9, pinBottom: false });
    ringAGeom.dispose();
    applyVertexGradient(ringAW, 0x5c2f18, 0xd47d2a, 0xffd97d, { seed: 7711 });
    disposables.push(ringAW);
    const ringA = new THREE.Mesh(ringAW, glowMat);
    ringA.scale.set(1.12, 0.92, 1.0);
    ringA.rotation.x = 0.48;

    const ringBGeom = new THREE.TorusGeometry(62, 1.9, 6, 34);
    const ringBW = warpWonkyGeometry(ringBGeom, { seed: 7712, jitter: 0.75, pinBottom: false });
    ringBGeom.dispose();
    applyVertexGradient(ringBW, 0x8f1a0b, 0xff5a1f, 0xffc86b, { seed: 7713 });
    disposables.push(ringBW);
    const ringB = new THREE.Mesh(ringBW, glowMat);
    ringB.scale.set(0.95, 1.08, 1.0);
    ringB.rotation.z = -0.36;

    forgeRingsGroup.add(ringA, ringB);
    group.add(forgeRingsGroup);

    // Crown Observatory / Forge Keep perched asymmetrically right on the crater shoulder!
    const keepMat = new THREE.Matrix4()
      .makeTranslation(fx + 38, rimY - 12, fz + 24)
      .multiply(new THREE.Matrix4().makeRotationY(0.55));
    stampFoundryTower(collectors, keepMat, 1.65, 7720, true);

    const keepMat2 = new THREE.Matrix4()
      .makeTranslation(fx - 46, getVolcanicHeight(fx - 46, fz - 18) - 10, fz - 18)
      .multiply(new THREE.Matrix4().makeRotationY(-1.2));
    stampFoundryTower(collectors, keepMat2, 1.32, 7740, true);
  }

  // --- 4. Six Dramatic Curved Lava Waterfalls Plunging Into the Molten Lake ---
  const lavaFallSpecs: Array<{
    x: number;
    y: number;
    z: number;
    dirX: number;
    dirZ: number;
    width: number;
    drop: number;
    bulge: number;
  }> = [
    // Twin Hero Outer Cliff Lava Cascades (East-Northeast framing!)
    { x: 382, y: 112, z: -138, dirX: -0.92, dirZ: 0.39, width: 26, drop: 118, bulge: 22 },
    { x: 368, y: 98, z: -182, dirX: -0.88, dirZ: 0.47, width: 19, drop: 104, bulge: 18 },
    // South-West High Crater Cascade
    { x: -348, y: 118, z: 220, dirX: 0.80, dirZ: -0.60, width: 24, drop: 124, bulge: 20 },
    // North Rim Twin Magma Falls
    { x: -95, y: 126, z: -435, dirX: 0.16, dirZ: 0.98, width: 28, drop: 132, bulge: 24 },
    // Central Volcano Flank Magma Spills (flowing straight out of summit gullies!)
    { x: VOLCANO_CENTER.x + 88, y: 114, z: VOLCANO_CENTER.z + 68, dirX: 0.78, dirZ: 0.62, width: 20, drop: 120, bulge: 19 },
    { x: VOLCANO_CENTER.x - 86, y: 108, z: VOLCANO_CENTER.z + 74, dirX: -0.76, dirZ: 0.65, width: 18, drop: 114, bulge: 17 },
  ];

  const splashRings: Array<{ mesh: THREE.Mesh; phase: number; baseScale: number }> = [];
  const splashRingGeom = new THREE.TorusGeometry(1, 0.24, 5, 16);
  splashRingGeom.rotateX(Math.PI * 0.5);
  disposables.push(splashRingGeom);

  lavaFallSpecs.forEach((wf, idx) => {
    const rotY = Math.atan2(wf.dirX, wf.dirZ);
    const fallGeom = createCurvedLavaFallGeometry(wf.width, wf.drop, wf.bulge);
    disposables.push(fallGeom);
    const fallMesh = new THREE.Mesh(fallGeom, lavaFallMat);
    fallMesh.position.set(wf.x, wf.y, wf.z);
    fallMesh.rotation.y = rotY;
    fallMesh.renderOrder = 3;
    group.add(fallMesh);

    const veilGeom = createCurvedLavaFallGeometry(wf.width * 1.48, wf.drop * 0.96, wf.bulge * 0.95);
    disposables.push(veilGeom);
    const veilMesh = new THREE.Mesh(veilGeom, heatVeilMat);
    veilMesh.position.set(wf.x + wf.dirX * 1.0, wf.y, wf.z + wf.dirZ * 1.0);
    veilMesh.rotation.y = rotY;
    veilMesh.renderOrder = 2;
    group.add(veilMesh);

    // Jagged dark rock spout collar hugging the top lip so the lava never floats!
    const lipM = new THREE.Matrix4()
      .makeTranslation(wf.x - wf.dirX * 5, wf.y - 4, wf.z - wf.dirZ * 5)
      .multiply(new THREE.Matrix4().makeRotationY(rotY));
    const spoutRaw = new THREE.BoxGeometry(wf.width * 1.55, 16, 20, 2, 1, 2);
    const spout = warpWonkyGeometry(spoutRaw, { seed: 6100 + idx * 17, jitter: 2.8, pinBottom: false });
    spoutRaw.dispose();
    applyVertexGradient(spout, 0x261f33, 0x453548, 0x735654, { seed: 6101 + idx });
    pushGeom(collectors.solid, spout, lipM, collectors.outline, 0.55);

    // Glowing molten crest puff & bottom splash ring where fall strikes the lava lake
    const crestRaw = new THREE.IcosahedronGeometry(wf.width * 0.28, 1);
    crestRaw.scale(2.1, 0.55, 0.9);
    applyVertexGradient(crestRaw, 0xff4d00, 0xffa624, 0xfff5a8, { seed: 6120 + idx });
    const crestM = new THREE.Matrix4()
      .makeTranslation(wf.x + wf.dirX * 1.5, wf.y - 1, wf.z + wf.dirZ * 1.5)
      .multiply(new THREE.Matrix4().makeRotationY(rotY));
    pushGeom(collectors.glow, crestRaw, crestM);

    const splashX = wf.x + wf.dirX * wf.bulge * 0.92;
    const splashZ = wf.z + wf.dirZ * wf.bulge * 0.92;
    const ring = new THREE.Mesh(splashRingGeom, glowMat);
    ring.position.set(splashX, LAVA_LEVEL + 1.2, splashZ);
    const bScale = wf.width * 0.65;
    ring.scale.set(bScale, 1.0, bScale);
    group.add(ring);
    splashRings.push({ mesh: ring, phase: idx * 1.1, baseScale: bScale });
  });

  // --- 5. Hero Iron Maw Foundry Gate (South-East Grounded Canyon Entry Landmark!) ---
  const gateCenter = { x: 185, z: 225 };
  const gateGroundY = getVolcanicHeight(gateCenter.x, gateCenter.z);
  const gateDirAngle = Math.atan2(-gateCenter.z, -gateCenter.x) + Math.PI * 0.5;
  const gateM = new THREE.Matrix4()
    .makeTranslation(gateCenter.x, Math.max(16, gateGroundY) - 2, gateCenter.z)
    .multiply(new THREE.Matrix4().makeRotationY(gateDirAngle));
  {
    const halfGate = 27;
    // Left tall crooked obsidian fortress tower + copper spire
    const lTowerM = new THREE.Matrix4().copy(gateM).multiply(new THREE.Matrix4().makeTranslation(-halfGate, -8, 0));
    stampFoundryTower(collectors, lTowerM, 1.48, 8101, true);

    // Right stouter crooked smelter tower
    const rTowerM = new THREE.Matrix4().copy(gateM).multiply(new THREE.Matrix4().makeTranslation(halfGate + 2, -8, 1.5));
    stampFoundryTower(collectors, rTowerM, 1.24, 8121, true);

    // Bowed massive iron-and-basalt gate arch linking both towers
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-halfGate + 2, 24, 0),
      new THREE.Vector3(-halfGate * 0.38, 32, 0),
      new THREE.Vector3(halfGate * 0.32, 31.2, 0),
      new THREE.Vector3(halfGate + 1, 22.8, 0),
    ]);
    const beamGeom = new THREE.TubeGeometry(archCurve, 20, 3.6, 6, false);
    const bPos = beamGeom.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < bPos.count; i++) {
      bPos.setZ(i, bPos.getZ(i) * 1.65);
    }
    bPos.needsUpdate = true;
    beamGeom.computeVertexNormals();
    applyVertexGradient(beamGeom, 0x3b2626, 0x8f4e32, 0xd48a48, { seed: 8140, directionalWarmth: 0.14 });
    pushGeom(collectors.solid, beamGeom, gateM, collectors.outline, 0.45);

    // Giant glowing molten keystone crystal crowning the Foundry Gate!
    const keySpire = buildStylizedCrystalSpireGeom(4.2, 18.5, 6, MAGMA_CRYSTAL_PALETTES[0], 8145, 0.08, -0.06);
    pushGeom(collectors.glow, keySpire, new THREE.Matrix4().copy(gateM).multiply(new THREE.Matrix4().makeTranslation(-1.0, 32.2, 0)), collectors.outline, 0.45);

    // Hanging glowing molten forge lanterns under the gate beam
    for (let i = 0; i < 5; i++) {
      const u = 0.18 + (i / 4) * 0.64;
      const p = archCurve.getPoint(u);
      const chainRaw = new THREE.CylinderGeometry(0.32, 0.32, 5.2, 4, 1);
      applySolidVertexColor(chainRaw, 0x2a1f28, 0.05, 8150 + i);
      pushGeom(collectors.solid, chainRaw, new THREE.Matrix4().copy(gateM).multiply(new THREE.Matrix4().makeTranslation(p.x, p.y - 3.6, 3.8)));

      const orbRaw = new THREE.OctahedronGeometry(2.1, 0);
      applyVertexGradient(orbRaw, 0xff3b00, 0xffa624, 0xfff8bf, { seed: 8160 + i });
      pushGeom(collectors.glow, orbRaw, new THREE.Matrix4().copy(gateM).multiply(new THREE.Matrix4().makeTranslation(p.x, p.y - 6.8, 3.8)));
    }
  }

  // --- 6. Jagged Magma Cavern Rib Arches (North-West Canyon Corridor — volcanic Crystal Arch!) ---
  const archAnchorPos = new THREE.Vector3(-278, 0, -148);
  archAnchorPos.y = Math.max(20, getVolcanicHeight(archAnchorPos.x, archAnchorPos.z));
  {
    const ribCount = 9;
    const baseAngle = Math.atan2(archAnchorPos.z - VOLCANO_CENTER.z, archAnchorPos.x - VOLCANO_CENTER.x);
    for (let i = 0; i < ribCount; i++) {
      const frac = i / (ribCount - 1) - 0.5;
      const a = baseAngle + frac * 0.62;
      const r = 305 + Math.sin(frac * Math.PI) * 14;
      const rx = VOLCANO_CENTER.x + Math.cos(a) * r;
      const rz = VOLCANO_CENTER.z + Math.sin(a) * r;
      const ry = Math.max(16, getVolcanicHeight(rx, rz));
      const fm = new THREE.Matrix4()
        .makeTranslation(rx, ry - 4, rz)
        .multiply(new THREE.Matrix4().makeRotationY(-a));
      const alt = i % 2 === 0 ? 1 : -1;
      const span = 30;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-span, -12, 0),
        new THREE.Vector3(-span * 1.04, 18 + alt * 3, alt * 1.5),
        new THREE.Vector3(-span * 0.42 + alt * 3.5, 36, 0),
        new THREE.Vector3(alt * 2.5, 42 + (i % 3) * 2.2, -alt * 1.2),
        new THREE.Vector3(span * 0.44 + alt * 2.2, 34 - alt * 2, 0),
        new THREE.Vector3(span * 1.05, 16 - alt * 3, -alt * 1.5),
        new THREE.Vector3(span, -12, 0),
      ]);
      const ribGeom = new THREE.TubeGeometry(curve, 18, 3.6, 5, false);
      const warpedRib = warpWonkyGeometry(ribGeom, { seed: 8400 + i * 17, jitter: 1.4, jitterFreq: 0.12, pinBottom: false });
      ribGeom.dispose();
      applyVertexGradient(warpedRib, 0x261f33, 0x4b3545, 0x855246, { seed: 8401 + i, directionalWarmth: 0.14 });
      pushGeom(collectors.solid, warpedRib, fm, collectors.outline, 0.52);

      // Hanging glowing obsidian/magma crystal spikes lining the inner vault!
      const pal = MAGMA_CRYSTAL_PALETTES[i % MAGMA_CRYSTAL_PALETTES.length];
      for (const u of [0.26, 0.5, 0.74]) {
        const pt = curve.getPoint(u);
        const shard = buildStylizedCrystalSpireGeom(1.9, u === 0.5 ? 10.5 : 7.8, 5, pal, 8450 + i * 13 + Math.round(u * 10), (u - 0.5) * 0.45, 0.08);
        shard.rotateX(Math.PI);
        const sm = new THREE.Matrix4()
          .copy(fm)
          .multiply(new THREE.Matrix4().makeTranslation(pt.x, pt.y - 2.0, pt.z))
          .multiply(new THREE.Matrix4().makeRotationZ((0.5 - u) * 0.75));
        pushGeom(collectors.glow, shard, sm);
      }
    }
  }

  // --- 7. Broken Colossal Stone Arch Bridges Spanning the Molten Lake ---
  const bridgePairs: Array<[THREE.Vector3, THREE.Vector3, boolean]> = [
    [new THREE.Vector3(165, 36, 185), new THREE.Vector3(78, 52, 42), false],
    [new THREE.Vector3(-255, 34, 155), new THREE.Vector3(-118, 48, 45), true], // dramatic broken bridge gap!
    [new THREE.Vector3(215, 32, -165), new THREE.Vector3(85, 52, -98), true],
  ];
  bridgePairs.forEach(([pA, pB, isBroken], idx) => {
    const dir = pB.clone().sub(pA);
    const dist = dir.length();
    const rotY = Math.atan2(-dir.z, dir.x);
    const segs = 9;
    for (let i = 0; i < segs; i++) {
      const f = (i + 0.5) / segs;
      if (isBroken && f > 0.44 && f < 0.62) continue;
      const px = THREE.MathUtils.lerp(pA.x, pB.x, f);
      const pz = THREE.MathUtils.lerp(pA.z, pB.z, f);
      const archLift = Math.sin(f * Math.PI) * 20;
      const py = THREE.MathUtils.lerp(pA.y, pB.y, f) + archLift;

      const blkRaw = new THREE.BoxGeometry((dist / segs) * 0.94, 5.5, 16.5, 1, 1, 1);
      const blk = warpWonkyGeometry(blkRaw, {
        seed: 8700 + idx * 50 + i * 7,
        slantY: isBroken ? range(rng, -0.14, 0.14) : 0,
        jitter: 0.9,
        pinBottom: false,
      });
      blkRaw.dispose();
      applyVertexGradient(blk, 0x2a2033, 0x523b47, 0x946452, { seed: 8701 + i });
      const bm = new THREE.Matrix4()
        .makeTranslation(px, py, pz)
        .multiply(new THREE.Matrix4().makeRotationY(rotY));
      pushGeom(collectors.solid, blk, bm, collectors.outline, 0.42);

      // Thick stone piers plunging straight down into the glowing lava lake!
      if (i % 2 === 1) {
        const pierH = py + 12;
        const pRaw = new THREE.CylinderGeometry(4.2, 6.2, pierH, 6, 2);
        const pier = warpWonkyGeometry(pRaw, { seed: 8750 + i, jitter: 0.75, pinBottom: false });
        pRaw.dispose();
        applyVertexGradient(pier, 0x8f2814, 0x3b2c3d, 0x6b4e4c, { seed: 8751 + i });
        const pm = new THREE.Matrix4().makeTranslation(px, py - pierH * 0.5 - 1.5, pz);
        pushGeom(collectors.solid, pier, pm);
      }
    }
  });

  // --- 8. Grounded Foundry Watchtowers Perched on Canyon Cliffs ---
  const towerSpots = [
    { x: 265, z: 45, s: 1.05 },
    { x: 255, z: -215, s: 1.15 },
    { x: -12, z: -385, s: 1.25 },
    { x: -335, z: 120, s: 1.18 },
    { x: -155, z: 270, s: 1.08 },
    { x: 135, z: 85, s: 0.95 }, // perched right on a lava lake rocky islet!
  ];
  towerSpots.forEach((ts, idx) => {
    const ty = getVolcanicHeight(ts.x, ts.z);
    if (ty < 8) return;
    const tm = new THREE.Matrix4()
      .makeTranslation(ts.x, ty - 2, ts.z)
      .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-ts.z, -ts.x)));
    stampFoundryTower(collectors, tm, ts.s, 8800 + idx * 31, idx < 4);
  });

  // --- 9. Giant's Causeway Hexagonal Basalt Column Clusters (Hero + Mid-ground!) ---
  const heroBasaltSpots = [
    { x: 162, z: -112, s: 1.55 },
    { x: -178, z: 125, s: 1.48 },
    { x: 315, z: -85, s: 1.65 },
    { x: 325, z: 155, s: 1.38 },
    { x: -315, z: -280, s: 1.72 },
    { x: -385, z: -18, s: 1.52 },
    { x: -85, z: 295, s: 1.45 },
    { x: -55, z: 155, s: 1.32 },
  ];
  heroBasaltSpots.forEach((bs, idx) => {
    const by = Math.max(-4, getVolcanicHeight(bs.x, bs.z));
    const bm = new THREE.Matrix4().makeTranslation(bs.x, by, bs.z);
    stampBasaltCluster(collectors, bm, bs.s, 7, 9100 + idx * 43, true, by < 24);
  });

  // Scattered mid-ground basalt clusters ringing the shores and cliff benches
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + range(rng, -0.1, 0.1);
    const r = i % 3 === 0 ? range(rng, 185, 240) : range(rng, 370, 500);
    const bx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const bz = VOLCANO_CENTER.z + Math.sin(a) * r;
    const by = getVolcanicHeight(bx, bz);
    if (by < -6) continue;
    const bm = new THREE.Matrix4().makeTranslation(bx, by, bz);
    stampBasaltCluster(collectors, bm, range(rng, 0.85, 1.45), 5, 9300 + i * 29, false, by < 16);
  }

  // --- 10. Vibrant Ember & Obsidian Crystal Clusters (Crimson, Amber, Gold, Amethyst & Sulfur Teal!) ---
  for (let i = 0; i < 38; i++) {
    const a = rng() * Math.PI * 2;
    const r = i < 12 ? range(rng, 175, 245) : range(rng, 280, 480);
    const cx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const cz = VOLCANO_CENTER.z + Math.sin(a) * r;
    const cy = getVolcanicHeight(cx, cz);
    if (cy < 4) continue;
    const cm = new THREE.Matrix4().makeTranslation(cx, cy - 1, cz);
    const palIdx = i % 5; // includes sulfur-teal contrast spikes!
    stampEmberCrystals(collectors, cm, palIdx, range(rng, 12, 26), 4, 9500 + i * 19, false, i < 10);
  }

  // --- 11. Gnarled Charred Ash-Trees with Warm Ember Foliage Puffs ---
  for (let i = 0; i < 42; i++) {
    const a = rng() * Math.PI * 2;
    const r = range(rng, 245, 430);
    const tx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const tz = VOLCANO_CENTER.z + Math.sin(a) * r;
    const ty = getVolcanicHeight(tx, tz);
    if (ty < 14 || ty > 88) continue;
    // Keep clear of the Foundry Gate pass
    if (Math.hypot(tx - gateCenter.x, tz - gateCenter.z) < 48) continue;
    const tm = new THREE.Matrix4()
      .makeTranslation(tx, ty, tz)
      .multiply(new THREE.Matrix4().makeRotationY(rng() * Math.PI * 2));
    stampAshTree(collectors, tm, range(rng, 1.0, 1.85), 9700 + i * 17);
  }

  // --- 12. Collapse Static Geometry Into Ultra-Fast Merged Batches ---
  if (collectors.solid.length > 0) {
    const mergedSolid = mergeGeometries(collectors.solid, false)!;
    collectors.solid.forEach((g) => g.dispose());
    mergedSolid.computeBoundingSphere();
    disposables.push(mergedSolid);
    const m = new THREE.Mesh(mergedSolid, solidMat);
    m.name = 'VolcanicSolidBatch';
    group.add(m);
  }
  if (collectors.glow.length > 0) {
    const mergedGlow = mergeGeometries(collectors.glow, false)!;
    collectors.glow.forEach((g) => g.dispose());
    mergedGlow.computeBoundingSphere();
    disposables.push(mergedGlow);
    const m = new THREE.Mesh(mergedGlow, glowMat);
    m.name = 'VolcanicGlowBatch';
    group.add(m);
  }
  if (collectors.outline.length > 0) {
    const mergedOut = mergeGeometries(collectors.outline, false)!;
    collectors.outline.forEach((g) => g.dispose());
    mergedOut.computeBoundingSphere();
    disposables.push(mergedOut);
    const m = new THREE.Mesh(mergedOut, outlineMat);
    m.name = 'VolcanicOutlineBatch';
    group.add(m);
  }

  // --- 13. Localized Warm Magma Point Lights (desktop only) ---
  const pointLights: THREE.PointLight[] = [];
  if (!isMobile) {
    const ptDefs = [
      { x: VOLCANO_CENTER.x, y: 235, z: VOLCANO_CENTER.z, color: 0xff9e2c, intensity: 4200, dist: 380 },
      { x: gateCenter.x, y: gateGroundY + 34, z: gateCenter.z, color: 0xff7b29, intensity: 2800, dist: 260 },
      { x: 325, y: 55, z: -125, color: 0xff5a1f, intensity: 2600, dist: 260 },
      { x: archAnchorPos.x, y: archAnchorPos.y + 32, z: archAnchorPos.z, color: 0xffaa33, intensity: 2400, dist: 240 },
    ];
    for (const pd of ptDefs) {
      const pl = new THREE.PointLight(pd.color, pd.intensity, pd.dist, 2);
      pl.position.set(pd.x, pd.y, pd.z);
      group.add(pl);
      pointLights.push(pl);
    }
  }

  // --- 14. Billowing Stylized Ash/Sulfur Cloud Ring + Animated Volcano Smoke Plume ---
  const cloudEntries: Array<{ mesh: THREE.Mesh; baseX: number; speed: number }> = [];
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + range(rng, -0.1, 0.1);
    const dist = range(rng, 420, 820);
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist - 30;
    const cy = range(rng, 165, 295);
    const cloud = buildAshCloud(range(rng, 38, 66), 5200 + i * 29, cloudMat, disposables);
    cloud.position.set(cx, cy, cz);
    cloud.rotation.y = rng() * Math.PI * 2;
    group.add(cloud);
    cloudEntries.push({ mesh: cloud, baseX: cx, speed: range(rng, 1.0, 2.6) });
  }

  // Animated rising stylized smoke puffs soaring out of the central volcano crater!
  const plumePuffs: Array<{ mesh: THREE.Mesh; phase: number; speed: number; driftX: number; driftZ: number; maxScale: number }> = [];
  for (let i = 0; i < 12; i++) {
    const puff = buildAshCloud(20, 5900 + i * 17, cloudMat, disposables);
    puff.position.set(VOLCANO_CENTER.x, 172, VOLCANO_CENTER.z);
    group.add(puff);
    plumePuffs.push({
      mesh: puff,
      phase: i / 12,
      speed: 0.065 + (i % 3) * 0.012,
      driftX: 28 + (i % 4) * 14,
      driftZ: -18 + (i % 3) * 12,
      maxScale: 2.3 + (i % 3) * 0.45,
    });
  }

  // --- 15. Feathered Warm Volcanic Heat/Ember Sunbeams ---
  const beamDefs = [
    { x: -10, y: 185, z: -85, w: 92, h: 360 },
    { x: 245, y: 120, z: -90, w: 72, h: 310 },
    { x: -200, y: 115, z: -135, w: 68, h: 290 },
  ];
  for (const bd of beamDefs) {
    const bGeo = new THREE.PlaneGeometry(bd.w, bd.h);
    disposables.push(bGeo);
    const beam = new THREE.Mesh(bGeo, beamMat);
    beam.position.set(bd.x, bd.y, bd.z);
    beam.rotation.z = -0.26;
    beam.rotation.y = 0.45;
    beam.renderOrder = 4;
    group.add(beam);
  }

  // --- 16. Instanced Rising Glowing Ember Sparks ---
  const emberCount = isMobile ? 160 : 320;
  const emberGeom = new THREE.OctahedronGeometry(0.95, 0);
  disposables.push(emberGeom);
  const emberMat = new THREE.MeshBasicMaterial({
    color: VOLCANIC_MOODS.ember_dusk.emberColor,
  });
  materials.push(emberMat);
  const emberMesh = new THREE.InstancedMesh(emberGeom, emberMat, emberCount);
  emberMesh.frustumCulled = false;

  const emberData: Array<{ x: number; z: number; baseY: number; rise: number; speed: number; phase: number; s: number }> = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < emberCount; i++) {
    const a = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * 470;
    emberData.push({
      x: VOLCANO_CENTER.x + Math.cos(a) * rad,
      z: VOLCANO_CENTER.z + Math.sin(a) * rad,
      baseY: range(rng, 4, 85),
      rise: range(rng, 95, 225),
      speed: range(rng, 0.08, 0.22),
      phase: rng(),
      s: range(rng, 0.55, 1.55),
    });
  }
  group.add(emberMesh);

  // --- Scenic Camera Anchors ---
  const anchors: VolcanicAnchors = {
    overviewPos: new THREE.Vector3(355, 255, 435),
    overviewTarget: new THREE.Vector3(-18, 52, -32),
    foundryPos: new THREE.Vector3(248, gateGroundY + 34, 308),
    foundryTarget: new THREE.Vector3(gateCenter.x, gateGroundY + 18, gateCenter.z),
    lavaFallsPos: new THREE.Vector3(175, 78, -68),
    lavaFallsTarget: new THREE.Vector3(368, 56, -152),
    archPos: new THREE.Vector3(-195, archAnchorPos.y + 18, -225),
    archTarget: new THREE.Vector3(archAnchorPos.x - 10, archAnchorPos.y + 20, archAnchorPos.z + 18),
    craterPos: new THREE.Vector3(128, 224, 118),
    craterTarget: new THREE.Vector3(VOLCANO_CENTER.x, 172, VOLCANO_CENTER.z),
  };

  const applyMood = (mood: VolcanicMood) => {
    const cfg = VOLCANIC_MOODS[mood];
    outlineMat.color.setHex(cfg.outlineColor);
    cloudMat.color.setHex(cfg.cloudTint);
    rimColorUniform.value.setHex(cfg.rimTint);
    crystalGlowUniform.value = cfg.crystalEmissive;
    lavaLakeMat.uniforms.uGlow.value = cfg.lavaGlow;
    lavaLakeMat.uniforms.uFogColor.value.setHex(cfg.fogColor);
    lavaLakeMat.uniforms.uFogDensity.value = cfg.fogDensity;
    lavaFallMat.uniforms.uGlow.value = cfg.lavaGlow;
    beamMat.uniforms.uColor.value.setHex(cfg.beamColor);
    beamMat.uniforms.uOpacity.value = cfg.beamOpacity;
    emberMat.color.setHex(cfg.emberColor);
  };

  applyMood('ember_dusk');

  return {
    group,
    anchors,
    applyMood,
    update: (time: number) => {
      lavaLakeMat.uniforms.uTime.value = time;
      lavaFallMat.uniforms.uTime.value = time;

      // Rotate ancient molten bronze furnace halo rings smoothly
      const [rA, rB] = forgeRingsGroup.children;
      if (rA) rA.rotation.z = time * 0.14;
      if (rB) rB.rotation.y = -time * 0.10;

      // Pulse boiling lava splash rings
      for (let i = 0; i < splashRings.length; i++) {
        const sr = splashRings[i];
        const pulse = (time * 0.45 + sr.phase) % 1;
        const sc = sr.baseScale * (0.72 + pulse * 0.85);
        sr.mesh.scale.set(sc, Math.max(0.35, 1.0 - pulse * 0.6), sc);
      }

      // Gently drift rim ash clouds
      for (let i = 0; i < cloudEntries.length; i++) {
        const ce = cloudEntries[i];
        ce.mesh.position.x = ce.baseX + Math.sin(time * 0.04 * ce.speed + i) * 28;
      }

      // Animate billowing volcanic smoke plume soaring out of crater
      for (let i = 0; i < plumePuffs.length; i++) {
        const pp = plumePuffs[i];
        const u = (time * pp.speed + pp.phase) % 1;
        pp.mesh.position.set(
          VOLCANO_CENTER.x + Math.sin(u * Math.PI * 2 + i) * 14 + u * pp.driftX * 3.8,
          172 + u * 235,
          VOLCANO_CENTER.z + Math.cos(u * Math.PI * 1.5 + i) * 10 + u * pp.driftZ * 3.2
        );
        const sc = (0.55 + u * pp.maxScale) * Math.sin(Math.min(1, u * 1.05) * Math.PI);
        pp.mesh.scale.setScalar(Math.max(0.05, sc));
        pp.mesh.rotation.y = time * 0.12 + i;
      }

      // Rise glowing ember sparks gracefully with zero GC
      for (let i = 0; i < emberCount; i++) {
        const ed = emberData[i];
        const u = (time * ed.speed + ed.phase) % 1;
        const sway = Math.sin(time * 1.4 + i * 1.9) * 8;
        dummy.position.set(ed.x + sway, ed.baseY + u * ed.rise, ed.z + Math.cos(time * 1.1 + i) * 6);
        const sc = ed.s * (1.0 - u * 0.72);
        dummy.scale.setScalar(Math.max(0.05, sc));
        dummy.rotation.set(time + i, time * 0.8 + i, 0);
        dummy.updateMatrix();
        emberMesh.setMatrixAt(i, dummy.matrix);
      }
      emberMesh.instanceMatrix.needsUpdate = true;
    },
    dispose: () => {
      disposables.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      toonGrad.dispose();
    },
  };
}
