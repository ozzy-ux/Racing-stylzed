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

import {
  getNearestVolcanicTrackInfo,
  minVolcanicTrackHorizClearance,
  sampleVolcanicTrackAt,
  VOLCANIC_START_T,
  VOLCANIC_TUNNEL_RANGE,
  getVolcanicTrackMetadata,
} from './volcanicTrackMath';

export interface VolcanicAnchors {
  overviewPos: THREE.Vector3;
  overviewTarget: THREE.Vector3;
  foundryPos: THREE.Vector3;
  foundryTarget: THREE.Vector3;
  lavaFallsPos: THREE.Vector3;
  lavaFallsTarget: THREE.Vector3;
  overpassPos: THREE.Vector3;
  overpassTarget: THREE.Vector3;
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

  // --- 2. Grounded Basin Bench & Canyon Ring (expanded to frame the ~3.55 km circuit cleanly) ---
  const benchCenter = 365;
  const benchHalfW = 105;
  const benchProfile = Math.exp(-Math.pow((rW - benchCenter) / benchHalfW, 2));
  const benchRise = THREE.MathUtils.smoothstep(rW, 235, 295) * 32;
  const benchUndulate =
    (Math.sin(ang * 2 + 0.5) * 12 + Math.cos(ang * 3 - 0.8) * 7) *
    THREE.MathUtils.smoothstep(rW, 250, 315) *
    (1 - THREE.MathUtils.smoothstep(rW, 470, 560));

  // Cut two dramatic narrow lava channels slicing under the viaducts
  const chanA = Math.exp(-Math.pow(Math.sin((ang - 0.25) * 0.5), 2) * 110);
  const chanB = Math.exp(-Math.pow(Math.sin((ang + 2.05) * 0.5), 2) * 100);
  const channelCut =
    Math.max(chanA, chanB) *
    THREE.MathUtils.smoothstep(rW, 220, 270) *
    (1 - THREE.MathUtils.smoothstep(rW, 460, 540)) *
    42;

  // --- 3. Towering Jagged Outer Caldera Amphitheater Walls & Horizon Mountains ---
  const wallStart = THREE.MathUtils.smoothstep(rW, 495, 675);
  const wallMid = THREE.MathUtils.smoothstep(rW, 660, 980);
  const wallFar = THREE.MathUtils.smoothstep(rW, 950, 1580);

  const cragNoise = fbm2D(x * 0.0038 + 4.1, z * 0.0038 - 2.2, 3, 912);
  const terraceNoise = fbm2D(x * 0.009 - 1.7, z * 0.009 + 5.3, 2, 1309);
  const fineNoise = fbm2D(x * 0.022, z * 0.022, 2, 2041) - 0.5;

  const strataStep = Math.floor(cragNoise * 6) / 6;
  const blendedCrag = THREE.MathUtils.lerp(cragNoise, strataStep, 0.38);

  const outerRim =
    wallStart * (72 + blendedCrag * 135) +
    wallMid * (98 + terraceNoise * 92) +
    wallFar * (50 + cragNoise * 138 - 38 * Math.sin(ang * 5));

  // Small scattered volcanic rocky islets rising out of the lava lake between center & circuit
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

  // Keep inner lava lake shoreline cleanly glowing below the low causeway
  if (rC > 160 && rW < 250 && isletsH < 4) {
    basinH = Math.min(basinH, -5 + fineNoise * 3);
  }

  let h = Math.max(volcanoH, basinH);

  // --- 4. Smooth Roadbed Grading & Overpass Clearance Carving ---
  const trackInfo = getNearestVolcanicTrackInfo(x, z);
  if (trackInfo.horizDist < 62) {
    // Carve terrain cleanly below the lowest nearby road deck (5.2m thick + margin)
    const maxSafeY = trackInfo.lowestRoadY - 7.8;
    if (h > maxSafeY) {
      const blend = 1 - THREE.MathUtils.smoothstep(trackInfo.horizDist, 24, 62);
      h = THREE.MathUtils.lerp(h, maxSafeY, blend);
    }
  }

  return h;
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
    const segs = isMobile ? 120 : 164;
    const size = 3400;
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
    const lakePlane = new THREE.PlaneGeometry(2260, 2260, 76, 76);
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

  // --- 3. Hero Volcano Summit: Serrated Basalt Crown, Forged-Iron Crucible Rig & Magma Geyser ---
  const geyserMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.35 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vY;
      uniform float uTime;
      void main() {
        vUv = uv;
        vY = uv.y;
        vec3 p = position;
        float surge = sin(uTime * 5.2 - uv.y * 8.0) * 0.10 + sin(uTime * 9.0 + uv.y * 14.0) * 0.04;
        float taper = 0.72 + 0.55 * sin(uv.y * 3.14159);
        p.xz *= 1.0 + surge * taper;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vY;
      uniform float uTime;
      uniform float uGlow;
      void main() {
        float flow = fract(vUv.y * 2.2 - uTime * 1.45);
        float streaks = 0.5 + 0.5 * sin(vUv.x * 25.1327 + uTime * 1.8 - vUv.y * 10.0);
        float veins = smoothstep(0.28, 0.85, streaks) * 0.55 + 0.45;
        vec3 colBot = vec3(1.0, 0.94, 0.62);
        vec3 colMid = vec3(1.0, 0.42, 0.08);
        vec3 colTop = vec3(0.75, 0.14, 0.06);
        vec3 col = mix(colBot, colMid, smoothstep(0.0, 0.58, vY));
        col = mix(col, colTop, smoothstep(0.55, 1.0, vY));
        col *= (0.78 + 0.42 * flow) * veins * uGlow;
        float fadeEnds = smoothstep(0.0, 0.14, vY) * smoothstep(1.0, 0.76, vY);
        float alpha = clamp(fadeEnds * (0.62 + 0.34 * veins), 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  materials.push(geyserMat);
  const geyserGroup = new THREE.Group();
  {
    const fx = VOLCANO_CENTER.x;
    const fz = VOLCANO_CENTER.z;
    const rimRng = createSeededRandom(7705);

    // Helper for adding crisp forged-iron box/beam elements anchored in crater space
    const addIronBeam = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      thickness: number,
      cBot = 0x1c1724,
      cMid = 0x382c38,
      cTop = 0x6b4b3d,
      seed = 7710,
      withOutline = false
    ) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 0.01) return;
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.normalize()
      );
      const raw = new THREE.BoxGeometry(thickness, len, thickness, 1, 2, 1);
      applyVertexGradient(raw, cBot, cMid, cTop, { seed, directionalWarmth: 0.12 });
      const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
      pushGeom(collectors.solid, raw, m, withOutline ? collectors.outline : undefined, withOutline ? 0.36 : 0);
    };

    // 1. Seven jagged outward-flared basalt caldera fangs crowning the crater rim (gap on SE for hero view)
    const fangAngles = [-2.55, -1.85, -1.12, -0.36, 1.38, 2.02, 2.75];
    fangAngles.forEach((ang, idx) => {
      const dist = range(rimRng, 37, 44);
      const px = fx + Math.cos(ang) * dist;
      const pz = fz + Math.sin(ang) * dist;
      const baseH = getVolcanicHeight(px, pz);
      const fangH = idx % 2 === 0 ? range(rimRng, 52, 68) : range(rimRng, 36, 48);
      const rBase = range(rimRng, 12.5, 17.5);
      const fRaw = new THREE.CylinderGeometry(rBase * 0.22, rBase, fangH, 6, 3);
      fRaw.translate(0, fangH * 0.5, 0);
      const fang = warpWonkyGeometry(fRaw, {
        seed: 7720 + idx * 19,
        leanX: Math.cos(ang) * range(rimRng, 0.16, 0.32),
        leanZ: Math.sin(ang) * range(rimRng, 0.16, 0.32),
        bowX: range(rimRng, -2.5, 2.5),
        jitter: 1.8,
        jitterFreq: 0.09,
        pinBottom: true,
      });
      fRaw.dispose();
      // Scorched molten-amber base reflecting the boiling crater pool up into plum-charcoal rock tips
      applyVertexGradient(fang, 0x5c2618, 0x332436, 0x6b5356, {
        seed: 7725 + idx,
        directionalWarmth: 0.14,
      });
      const fm = new THREE.Matrix4()
        .makeTranslation(px, Math.min(156, baseH - 18), pz)
        .multiply(new THREE.Matrix4().makeRotationY(ang * 0.7 + idx));
      pushGeom(collectors.solid, fang, fm, collectors.outline, 0.55);

      // Glowing magma fissure strip embedded along the inner-facing slope of major fangs
      if (idx % 2 === 0) {
        const crackRaw = new THREE.BoxGeometry(1.6, fangH * 0.42, 1.6);
        applyVertexGradient(crackRaw, 0xffd166, 0xff5a1f, 0x8f1a0b, { seed: 7730 + idx });
        const cm = new THREE.Matrix4()
          .makeTranslation(
            px - Math.cos(ang) * rBase * 0.42,
            174 + fangH * 0.12,
            pz - Math.sin(ang) * rBase * 0.42
          )
          .multiply(new THREE.Matrix4().makeRotationY(-ang))
          .multiply(new THREE.Matrix4().makeRotationZ(0.24));
        pushGeom(collectors.glow, crackRaw, cm);
      }
    });

    // 2. Massive Forged-Iron Crucible Extractor Rig spanning solidly across the crater rim
    const deckY = 208;
    const deckHalf = 22;
    const legAngles = [0.68, 2.46, -2.46, -0.68];
    const footPts: THREE.Vector3[] = [];
    const topPts: THREE.Vector3[] = [];

    legAngles.forEach((ang, idx) => {
      const fR = 42;
      const fxP = fx + Math.cos(ang) * fR;
      const fzP = fz + Math.sin(ang) * fR;
      const footBase = new THREE.Vector3(fxP, Math.min(152, getVolcanicHeight(fxP, fzP) - 18), fzP);
      const tP = new THREE.Vector3(
        fx + Math.cos(ang) * (deckHalf * 1.18),
        deckY,
        fz + Math.sin(ang) * (deckHalf * 1.18)
      );
      footPts.push(footBase);
      topPts.push(tP);

      // Anchor plinth deeply embedded into crater rim rock
      const plinthRaw = new THREE.BoxGeometry(12, 18, 12);
      applyVertexGradient(plinthRaw, 0x221a28, 0x3b2c3b, 0x6b4b42, { seed: 7740 + idx });
      pushGeom(
        collectors.solid,
        plinthRaw,
        new THREE.Matrix4()
          .makeTranslation(fxP, footBase.y + 12, fzP)
          .multiply(new THREE.Matrix4().makeRotationY(-ang)),
        collectors.outline,
        0.38
      );

      // Double heavy inclined A-frame stanchions per corner
      const perpX = -Math.sin(ang) * 4.2;
      const perpZ = Math.cos(ang) * 4.2;
      addIronBeam(
        new THREE.Vector3(footBase.x + perpX, footBase.y + 16, footBase.z + perpZ),
        new THREE.Vector3(tP.x + perpX * 0.45, deckY, tP.z + perpZ * 0.45),
        2.8,
        0x1e1824,
        0x3b2d38,
        0x7a5038,
        7750 + idx,
        true
      );
      addIronBeam(
        new THREE.Vector3(footBase.x - perpX, footBase.y + 16, footBase.z - perpZ),
        new THREE.Vector3(tP.x - perpX * 0.45, deckY, tP.z - perpZ * 0.45),
        2.8,
        0x1e1824,
        0x3b2d38,
        0x7a5038,
        7755 + idx,
        true
      );
      // Mid-leg cross tie
      const mA = new THREE.Vector3(footBase.x + perpX, footBase.y + 16, footBase.z + perpZ).lerp(
        new THREE.Vector3(tP.x + perpX * 0.45, deckY, tP.z + perpZ * 0.45),
        0.5
      );
      const mB = new THREE.Vector3(footBase.x - perpX, footBase.y + 16, footBase.z - perpZ).lerp(
        new THREE.Vector3(tP.x - perpX * 0.45, deckY, tP.z - perpZ * 0.45),
        0.5
      );
      addIronBeam(mA, mB, 1.8, 0x261d2b, 0x5c3a2c, 0x996038, 7760 + idx);
    });

    // Heavy horizontal truss girder ring linking the 4 A-frame leg tops
    for (let i = 0; i < 4; i++) {
      const a = topPts[i];
      const b = topPts[(i + 1) % 4];
      addIronBeam(a, b, 3.6, 0x221928, 0x45313b, 0x8a583d, 7770 + i, true);
      addIronBeam(
        new THREE.Vector3(a.x, a.y + 6.5, a.z),
        new THREE.Vector3(b.x, b.y + 6.5, b.z),
        2.4,
        0x221928,
        0x4a343b,
        0x99603b,
        7775 + i
      );
      // Diagonal truss web bars
      const midTop = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      addIronBeam(a, new THREE.Vector3(midTop.x, midTop.y + 6.5, midTop.z), 1.4, 0x261c28, 0x613c2c, 0x995e36, 7780 + i);
      addIronBeam(b, new THREE.Vector3(midTop.x, midTop.y + 6.5, midTop.z), 1.4, 0x261c28, 0x613c2c, 0x995e36, 7785 + i);
    }

    // Thick octagonal steel manifold deck slab
    const deckRaw = new THREE.CylinderGeometry(deckHalf * 0.96, deckHalf * 1.04, 5.2, 8, 1);
    applyVertexGradient(deckRaw, 0x211926, 0x47333d, 0x80513c, { seed: 7790 });
    pushGeom(
      collectors.solid,
      deckRaw,
      new THREE.Matrix4().makeTranslation(fx, deckY + 2.5, fz),
      collectors.outline,
      0.42
    );

    // Suspended central Forged-Iron Crucible Furnace Cauldron hanging over the boiling magma pool
    const cauldronY = 188;
    const cauldRaw = new THREE.CylinderGeometry(16.5, 11.2, 18, 8, 2);
    applyVertexGradient(cauldRaw, 0x26161c, 0x4a292b, 0x8c4a2e, { seed: 7795 });
    pushGeom(
      collectors.solid,
      cauldRaw,
      new THREE.Matrix4().makeTranslation(fx, cauldronY, fz),
      collectors.outline,
      0.48
    );
    // Heavy copper containment bands around crucible
    for (const by of [cauldronY - 4.5, cauldronY + 4.5]) {
      const bandRaw = new THREE.CylinderGeometry(by > cauldronY ? 16.0 : 13.8, by > cauldronY ? 15.6 : 13.2, 2.2, 8, 1);
      applyVertexGradient(bandRaw, 0x5c2e16, 0x9c5228, 0xd98a45, { seed: 7797 + Math.round(by) });
      pushGeom(collectors.solid, bandRaw, new THREE.Matrix4().makeTranslation(fx, by, fz));
    }
    // Blazing molten slag overflow vents around crucible waist
    for (let i = 0; i < 8; i++) {
      const va = (i / 8) * Math.PI * 2;
      const ventRaw = new THREE.BoxGeometry(3.2, 5.2, 2.2);
      applyVertexGradient(ventRaw, 0xff3b00, 0xffa624, 0xfff5b0, { seed: 7800 + i });
      const vm = new THREE.Matrix4()
        .makeTranslation(fx + Math.cos(va) * 14.3, cauldronY + 0.5, fz + Math.sin(va) * 14.3)
        .multiply(new THREE.Matrix4().makeRotationY(-va + Math.PI * 0.5));
      pushGeom(collectors.glow, ventRaw, vm);
    }
    // 4 heavy vertical forged-iron hanger chains suspending cauldron from overhead girder deck
    for (let i = 0; i < 4; i++) {
      const ang = legAngles[i];
      addIronBeam(
        new THREE.Vector3(fx + Math.cos(ang) * 15, deckY, fz + Math.sin(ang) * 15),
        new THREE.Vector3(fx + Math.cos(ang) * 14.8, cauldronY + 8, fz + Math.sin(ang) * 14.8),
        2.0,
        0x1d1621,
        0x473330,
        0x8a5230,
        7810 + i
      );
    }

    // 3 tall industrial riveted foundry smokestacks rising off-center from the rig
    const stackSpecs = [
      { ox: -10.5, oz: -8.5, rTop: 3.4, rBot: 4.8, h: 52 },
      { ox: 11.2, oz: -6.5, rTop: 2.8, rBot: 4.1, h: 42 },
      { ox: 3.5, oz: 11.5, rTop: 2.6, rBot: 3.8, h: 35 },
    ];
    stackSpecs.forEach((st, idx) => {
      const sRaw = new THREE.CylinderGeometry(st.rTop, st.rBot, st.h, 8, 2);
      sRaw.translate(0, st.h * 0.5, 0);
      applyVertexGradient(sRaw, 0x211926, 0x453138, 0x734d3e, { seed: 7820 + idx });
      pushGeom(
        collectors.solid,
        sRaw,
        new THREE.Matrix4().makeTranslation(fx + st.ox, deckY + 4.0, fz + st.oz),
        collectors.outline,
        0.38
      );
      // Glowing ember crown rim atop each smokestack
      const rimGlowRaw = new THREE.CylinderGeometry(st.rTop * 1.18, st.rTop * 1.02, 2.8, 8, 1);
      applyVertexGradient(rimGlowRaw, 0x9c280e, 0xff6d1f, 0xffdb7a, { seed: 7825 + idx });
      pushGeom(
        collectors.glow,
        rimGlowRaw,
        new THREE.Matrix4().makeTranslation(fx + st.ox, deckY + 4.0 + st.h, fz + st.oz)
      );
      // Iron guy-collar rings
      for (const f of [0.35, 0.72]) {
        const cr = new THREE.CylinderGeometry(st.rBot + 0.5, st.rBot + 0.5, 1.5, 8, 1);
        applyVertexGradient(cr, 0x5c2e16, 0xa1582b, 0xd48a45, { seed: 7830 + idx });
        pushGeom(
          collectors.solid,
          cr,
          new THREE.Matrix4().makeTranslation(fx + st.ox, deckY + 4.0 + st.h * f, fz + st.oz)
        );
      }
    });

    // Pulsing animated magma geyser column erupting straight from boiling crater pool into crucible
    geyserGroup.position.set(fx, 164, fz);
    const outerGeyserGeo = new THREE.CylinderGeometry(9.8, 13.5, 36, 16, 8, true);
    outerGeyserGeo.translate(0, 17, 0);
    disposables.push(outerGeyserGeo);
    const outerGeyser = new THREE.Mesh(outerGeyserGeo, geyserMat);

    const innerGeyserGeo = new THREE.CylinderGeometry(5.2, 7.6, 38, 12, 8, true);
    innerGeyserGeo.translate(0, 17, 0);
    disposables.push(innerGeyserGeo);
    const innerGeyser = new THREE.Mesh(innerGeyserGeo, geyserMat);
    innerGeyser.rotation.y = Math.PI * 0.5;

    // Towering faint heat beacon column rising subtly out through the central smokestack gap
    const plumeBeamGeo = new THREE.CylinderGeometry(16, 9, 95, 12, 4, true);
    plumeBeamGeo.translate(0, 96, 0);
    disposables.push(plumeBeamGeo);
    const plumeBeam = new THREE.Mesh(plumeBeamGeo, geyserMat);
    geyserGroup.add(outerGeyser, innerGeyser, plumeBeam);
    group.add(geyserGroup);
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
    // Twin Hero Outer Cliff Lava Cascades (East-Northeast framing behind the loop!)
    { x: 545, y: 122, z: -265, dirX: -0.90, dirZ: 0.43, width: 28, drop: 128, bulge: 22 },
    { x: 520, y: 112, z: -330, dirX: -0.84, dirZ: 0.54, width: 22, drop: 118, bulge: 19 },
    // South-West High Crater Cascade
    { x: -495, y: 124, z: 265, dirX: 0.80, dirZ: -0.60, width: 26, drop: 130, bulge: 20 },
    // North Rim Twin Magma Falls
    { x: -95, y: 132, z: -565, dirX: 0.16, dirZ: 0.98, width: 30, drop: 138, bulge: 24 },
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

  // --- 5. Foundry Gate & Magma Cavern Rib Arches now live directly along the 3.55 km road spline! ---
  const gateFrame = sampleVolcanicTrackAt(VOLCANIC_START_T);
  const gateCenter = { x: gateFrame.position.x, z: gateFrame.position.z };
  const gateGroundY = gateFrame.position.y;
  const meta = getVolcanicTrackMetadata();
  const archLandmark = meta.landmarks.find((l) => l.id === 'arch') ?? meta.landmarks[0];
  const archFrame = sampleVolcanicTrackAt(archLandmark.t);
  const overpassLandmark = meta.landmarks.find((l) => l.id === 'overpass') ?? meta.landmarks[0];
  const overpassFrame = sampleVolcanicTrackAt(overpassLandmark.t);
  const fallsLandmark = meta.landmarks.find((l) => l.id === 'lava_falls') ?? meta.landmarks[0];
  const fallsFrame = sampleVolcanicTrackAt(fallsLandmark.t);
  const archAnchorPos = new THREE.Vector3(archFrame.position.x, archFrame.position.y, archFrame.position.z);

  // --- 6. Grounded Foundry Watchtowers Perched on Canyon Cliffs (strictly clear of the road!) ---
  const towerSpots = [
    { x: 240, z: 65, s: 1.05 },
    { x: 280, z: -260, s: 1.15 },
    { x: -12, z: -535, s: 1.28 },
    { x: -505, z: 145, s: 1.18 },
    { x: -155, z: 425, s: 1.12 },
    { x: 135, z: 85, s: 0.95 }, // perched right on a lava lake rocky islet!
  ];
  towerSpots.forEach((ts, idx) => {
    if (minVolcanicTrackHorizClearance(ts.x, ts.z) < 42) return;
    const ty = getVolcanicHeight(ts.x, ts.z);
    if (ty < 8) return;
    const tm = new THREE.Matrix4()
      .makeTranslation(ts.x, ty - 2, ts.z)
      .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-ts.z, -ts.x)));
    stampFoundryTower(collectors, tm, ts.s, 8800 + idx * 31, idx < 4);
  });

  // --- 7. Giant's Causeway Hexagonal Basalt Column Clusters (Hero + Mid-ground, clear of road!) ---
  const heroBasaltSpots = [
    { x: 162, z: -112, s: 1.55 },
    { x: -178, z: 125, s: 1.48 },
    { x: 245, z: 155, s: 1.38 },
    { x: -495, z: -280, s: 1.72 },
    { x: -535, z: -18, s: 1.52 },
    { x: -85, z: 445, s: 1.45 },
    { x: -55, z: 155, s: 1.32 },
  ];
  heroBasaltSpots.forEach((bs, idx) => {
    if (minVolcanicTrackHorizClearance(bs.x, bs.z) < 34) return;
    const by = Math.max(-4, getVolcanicHeight(bs.x, bs.z));
    const bm = new THREE.Matrix4().makeTranslation(bs.x, by, bs.z);
    stampBasaltCluster(collectors, bm, bs.s, 7, 9100 + idx * 43, true, by < 24);
  });

  // Scattered mid-ground basalt clusters ringing the shores and outer canyon walls
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2 + range(rng, -0.1, 0.1);
    const r = i % 3 === 0 ? range(rng, 185, 255) : range(rng, 495, 650);
    const bx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const bz = VOLCANO_CENTER.z + Math.sin(a) * r;
    if (minVolcanicTrackHorizClearance(bx, bz) < 30) continue;
    const by = getVolcanicHeight(bx, bz);
    if (by < -6) continue;
    const bm = new THREE.Matrix4().makeTranslation(bx, by, bz);
    stampBasaltCluster(collectors, bm, range(rng, 0.85, 1.5), 5, 9300 + i * 29, false, by < 16);
  }

  // --- 8. Vibrant Ember & Obsidian Crystal Clusters (clear of road!) ---
  for (let i = 0; i < 48; i++) {
    const a = rng() * Math.PI * 2;
    const r = i < 14 ? range(rng, 175, 260) : range(rng, 320, 610);
    const cx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const cz = VOLCANO_CENTER.z + Math.sin(a) * r;
    if (minVolcanicTrackHorizClearance(cx, cz) < 26) continue;
    const cy = getVolcanicHeight(cx, cz);
    if (cy < 4) continue;
    const cm = new THREE.Matrix4().makeTranslation(cx, cy - 1, cz);
    const palIdx = i % 5;
    stampEmberCrystals(collectors, cm, palIdx, range(rng, 12, 26), 4, 9500 + i * 19, false, i < 10);
  }

  // --- 9. Gnarled Charred Ash-Trees with Warm Ember Foliage Puffs (clear of road!) ---
  for (let i = 0; i < 54; i++) {
    const a = rng() * Math.PI * 2;
    const r = range(rng, 255, 580);
    const tx = VOLCANO_CENTER.x + Math.cos(a) * r;
    const tz = VOLCANO_CENTER.z + Math.sin(a) * r;
    if (minVolcanicTrackHorizClearance(tx, tz) < 25) continue;
    const ty = getVolcanicHeight(tx, tz);
    if (ty < 14 || ty > 105) continue;
    if (Math.hypot(tx - gateCenter.x, tz - gateCenter.z) < 52) continue;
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

  // --- Scenic Camera Anchors aligned tightly to the 3.55 km road ---
  const gateBack = new THREE.Vector3(
    gateFrame.position.x - gateFrame.tangent.x * 76 + gateFrame.binormal.x * 26,
    gateFrame.position.y + 32,
    gateFrame.position.z - gateFrame.tangent.z * 76 + gateFrame.binormal.z * 26
  );
  const archPortalFrame = sampleVolcanicTrackAt(VOLCANIC_TUNNEL_RANGE.startT);
  const archBackFrame = sampleVolcanicTrackAt(VOLCANIC_TUNNEL_RANGE.startT - 0.017);
  const archBack = new THREE.Vector3(
    archBackFrame.position.x + archBackFrame.binormal.x * 10,
    archBackFrame.position.y + 11.5,
    archBackFrame.position.z + archBackFrame.binormal.z * 10
  );
  const anchors: VolcanicAnchors = {
    overviewPos: new THREE.Vector3(445, 315, 515),
    overviewTarget: new THREE.Vector3(38, 48, -55),
    foundryPos: gateBack,
    foundryTarget: new THREE.Vector3(gateFrame.position.x, gateFrame.position.y + 11, gateFrame.position.z),
    lavaFallsPos: new THREE.Vector3(fallsFrame.position.x - 115, fallsFrame.position.y + 42, fallsFrame.position.z + 95),
    lavaFallsTarget: new THREE.Vector3(530, 56, -285),
    overpassPos: new THREE.Vector3(overpassFrame.position.x - 135, overpassFrame.position.y + 28, overpassFrame.position.z + 115),
    overpassTarget: new THREE.Vector3(overpassFrame.position.x, overpassFrame.position.y - 26, overpassFrame.position.z),
    archPos: archBack,
    archTarget: new THREE.Vector3(archPortalFrame.position.x, archPortalFrame.position.y + 7.5, archPortalFrame.position.z),
    craterPos: new THREE.Vector3(172, 236, 152),
    craterTarget: new THREE.Vector3(VOLCANO_CENTER.x, 196, VOLCANO_CENTER.z),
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
    geyserMat.uniforms.uGlow.value = Math.max(1.0, cfg.lavaGlow * 1.12);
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
      geyserMat.uniforms.uTime.value = time;

      // Subtle roaring eruption pulse on the crater magma geyser
      const gScale = 0.96 + 0.08 * Math.sin(time * 3.8);
      geyserGroup.scale.set(gScale, 1.0, gScale);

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
