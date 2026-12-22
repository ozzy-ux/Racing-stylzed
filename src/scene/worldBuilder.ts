import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSeededRandom, fbm2D, pick, range } from './seededRandom';
import { sampleTrackArray, sampleTrackAt, minClearanceFromTrack, TrackFrame, WORLD_SCALE } from './trackMath';
import { LIGHTING_MOODS, LightingMood } from './skyAndLighting';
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

export interface ScenicAnchors {
  sanctumPos: THREE.Vector3;
  waterfallCamPos: THREE.Vector3;
  waterfallTarget: THREE.Vector3;
  overpassCamPos: THREE.Vector3;
  overpassTarget: THREE.Vector3;
  archCamPos: THREE.Vector3;
  archTarget: THREE.Vector3;
}

export interface WorldBuildResult {
  group: THREE.Group;
  anchors: ScenicAnchors;
  applyMood: (mood: LightingMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const CRYSTAL_PALETTES = [
  { name: 'cyan', base: 0x067494, mid: 0x22e0f5, tip: 0xc2fbff },
  { name: 'amethyst', base: 0x5c1d96, mid: 0xb660ff, tip: 0xf4dcff },
  { name: 'coral', base: 0xad1241, mid: 0xff4c75, tip: 0xffc2d1 },
  { name: 'amber', base: 0x9e4b08, mid: 0xffaa1f, tip: 0xfff1a6 },
  { name: 'emerald', base: 0x056b4c, mid: 0x1ad694, tip: 0x9effd6 },
] as const;

const ROOF_PALETTES = [
  { bot: 0x7c2d3e, mid: 0xc84e4c, top: 0xf07a60 }, // warm terracotta coral
  { bot: 0x1e4d5e, mid: 0x2c8c96, top: 0x59c4bd }, // whimsical teal
  { bot: 0x3b275c, mid: 0x6c4296, top: 0xa46dd1 }, // storybook plum
  { bot: 0x8a521b, mid: 0xd48c2e, top: 0xf7c35c }, // honey gold
] as const;

const WALL_PALETTES = [
  { bot: 0xd6bfa2, mid: 0xf0dfc4, top: 0xfff5e4 }, // warm cream plaster
  { bot: 0xcfa9a2, mid: 0xecd0c8, top: 0xffebe6 }, // blush stucco
  { bot: 0xb5c9c2, mid: 0xd8ebe4, top: 0xf0faf6 }, // sage mint plaster
  { bot: 0xd9c298, mid: 0xf2dfB8, top: 0xfff3d4 }, // sunlit butter
] as const;

const GRASS_TOPS = [
  { bot: 0x3f7836, mid: 0x68a846, top: 0x97cf5d },
  { bot: 0x346b3e, mid: 0x559e4c, top: 0x88cc64 },
  { bot: 0x457d32, mid: 0x75b34b, top: 0xa6d964 },
] as const;

const PINE_PALETTES = [
  { bot: 0x1f4f38, mid: 0x358052, top: 0x5cb86b },
  { bot: 0x245735, mid: 0x408c4e, top: 0x6ec96b },
  { bot: 0x1c4a42, mid: 0x2d7a64, top: 0x56b38b },
] as const;

const BLOSSOM_PALETTES = [
  { bot: 0xc4585c, mid: 0xf78c85, top: 0xffc7bf },
  { bot: 0xba6348, mid: 0xf59e72, top: 0xffd5b0 },
  { bot: 0x9e5088, mid: 0xe384ba, top: 0xffc7e6 },
] as const;

interface IslandSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  depth: number;
  seed: number;
  hasWaterfall?: boolean;
  waterfallAngle?: number;
  waterfallDrop?: number;
  waterfallWidth?: number;
  hasVillage?: boolean;
  cottageCount?: number;
  hasWatchtower?: boolean;
  hasGiantCrystal?: boolean;
  crystalPaletteIdx?: number;
  treeCount?: number;
  tier: 'hero' | 'mid' | 'horizon';
}

const WATERFALL_VERT = `
  varying vec2 vUv;
  varying float vYNorm;
  void main() {
    vUv = uv;
    vYNorm = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WATERFALL_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uDeepColor;
  uniform vec3 uBrightColor;
  uniform vec3 uFoamColor;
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
    // Flowing silky stylized ribbon streaks (no blocky pixels!)
    float wob = sin(vYNorm * 14.0 + uTime * 2.2) * 0.03;
    float s1 = noise(vec2((vUv.x + wob) * 9.0, vUv.y * 5.0 + uTime * 1.15));
    float s2 = noise(vec2((vUv.x - wob * 0.7) * 16.0 + 3.1, vUv.y * 10.0 + uTime * 1.65));
    float streak = smoothstep(0.32, 0.80, s1 * 0.62 + s2 * 0.38);

    // Bold painted anime foam ribbons traveling downward
    float foamLine = smoothstep(0.68, 0.82, s1 * 0.55 + s2 * 0.55);
    float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    float topFoam = smoothstep(0.84, 0.99, vYNorm);
    float bottomFade = smoothstep(0.0, 0.28, vYNorm);
    float bottomMist = (1.0 - smoothstep(0.0, 0.32, vYNorm)) * 0.55;

    float pulse = 0.86 + 0.14 * sin(vYNorm * 8.0 + uTime * 2.4 + vUv.x * 4.0);

    vec3 col = mix(uDeepColor, uBrightColor, 0.35 + streak * 0.65);
    col = mix(col, uFoamColor, clamp(topFoam * 0.92 + foamLine * 0.68 + bottomMist * 0.5, 0.0, 1.0));
    col *= pulse * uGlow;

    float alpha = (0.76 + streak * 0.20 + foamLine * 0.14) * edgeFade * bottomFade;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface GeoCollectors {
  solid: THREE.BufferGeometry[];
  crystal: THREE.BufferGeometry[];
  water: THREE.BufferGeometry[];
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
    const out = createSmoothOutlineGeometry(g, outlineThickness);
    outlineList.push(out);
  }
  geom.dispose();
}

/**
 * Computes approximate height offset on a sculpted island plateau so trees,
 * houses, and crystals always sit flush with zero floating gaps.
 */
function sampleIslandSurfaceY(x: number, z: number, radius: number, slantAngle: number, slantSlope: number, seed: number): number {
  const distNorm = Math.min(1, Math.hypot(x, z) / Math.max(1, radius));
  const bump = (fbm2D(x * 0.045 + seed * 0.1, z * 0.045 + seed * 0.1, 2, seed + 17) - 0.5) * radius * 0.11;
  const slant = (x * Math.cos(slantAngle) + z * Math.sin(slantAngle)) * slantSlope;
  const dome = Math.cos(distNorm * Math.PI * 0.48) * radius * 0.06;
  return bump + slant + dome;
}

/**
 * Builds an unmistakably whimsical, crooked, asymmetric fantasy cottage:
 * wider-at-the-top plaster walls, one side taller than the other, overhanging
 * swoopy pitched roof, tilted stone chimney, glowing crooked windows, and door!
 */
function stampWonkyCottage(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number,
  addOutline: boolean
): void {
  const rng = createSeededRandom(seed);
  const w = range(rng, 6.2, 8.8) * scale;
  const d = range(rng, 5.8, 8.2) * scale;
  const h = range(rng, 6.0, 9.0) * scale;
  const leanX = range(rng, -0.18, 0.18);
  const leanZ = range(rng, -0.14, 0.14);
  const slantY = range(rng, 0.22, 0.42); // one side dramatically taller than the other!
  const slantAngle = rng() * Math.PI * 2;
  const roofPal = pick(rng, ROOF_PALETTES);
  const wallPal = pick(rng, WALL_PALETTES);
  const outThick = addOutline ? 0.34 * scale : 0;

  const mTmp = new THREE.Matrix4();
  const composeLocal = (localMat: THREE.Matrix4) => mTmp.multiplyMatrices(worldMat, localMat);

  // 1. Chunky flared stone foundation plinth sinking slightly into the ground so nothing floats
  const plinthRaw = new THREE.CylinderGeometry(Math.max(w, d) * 0.66, Math.max(w, d) * 0.78, 2.8 * scale, 7, 1);
  plinthRaw.translate(0, 0.4 * scale, 0);
  const plinth = warpWonkyGeometry(plinthRaw, { seed: seed + 1, jitter: 0.42 * scale, pinBottom: false });
  plinthRaw.dispose();
  applyVertexGradient(plinth, 0x6b5c52, 0x998878, 0xbfb09f, { seed: seed + 2 });
  pushGeom(col.solid, plinth, composeLocal(new THREE.Matrix4().identity()), addOutline ? col.outline : undefined, outThick * 0.8);

  // 2. Crooked inverse-tapered plaster body (narrower at bottom, wider & taller on one side!)
  const bodyRaw = new THREE.BoxGeometry(w, h, d, 2, 3, 2);
  bodyRaw.translate(0, h * 0.5 + 1.2 * scale, 0);
  const body = warpWonkyGeometry(bodyRaw, {
    seed: seed + 5,
    leanX,
    leanZ,
    taperTop: range(rng, 1.18, 1.38),
    twistY: range(rng, -0.05, 0.05),
    slantY,
    slantAngle,
    jitter: 0.32 * scale,
    jitterFreq: 0.25,
    pinBottom: true,
    asymScaleX: range(rng, 0.92, 1.28),
  });
  bodyRaw.dispose();
  applyVertexGradient(body, wallPal.bot, wallPal.mid, wallPal.top, { seed: seed + 6, directionalWarmth: 0.1 });
  pushGeom(col.solid, body, composeLocal(new THREE.Matrix4().identity()), addOutline ? col.outline : undefined, outThick);

  // 3. Asymmetric timber belt beam wrapping mid-wall
  const beamRaw = new THREE.BoxGeometry(w * 1.18, 0.85 * scale, d * 1.18, 1, 1, 1);
  beamRaw.translate(leanX * h * 0.45, 1.2 * scale + h * 0.48, leanZ * h * 0.45);
  const beam = warpWonkyGeometry(beamRaw, {
    seed: seed + 7,
    slantY: slantY * 0.5,
    slantAngle,
    jitter: 0.18 * scale,
    pinBottom: false,
  });
  beamRaw.dispose();
  applySolidVertexColor(beam, 0x5c3b2c, 0.05, seed + 8);
  pushGeom(col.solid, beam, composeLocal(new THREE.Matrix4().identity()));

  // 4. Overhanging swoopy asymmetric shingled roof (tall crooked gable on one side, drooping low on other!)
  const roofH = range(rng, 6.2, 9.6) * scale;
  const roofRaw = new THREE.ConeGeometry(Math.max(w, d) * 0.98, roofH, 4, 3);
  roofRaw.rotateY(Math.PI * 0.25);
  roofRaw.translate(0, roofH * 0.5, 0);
  const roof = warpWonkyGeometry(roofRaw, {
    seed: seed + 11,
    leanX: leanX * 1.45 + range(rng, -0.22, 0.22),
    leanZ: leanZ * 1.45 + range(rng, -0.22, 0.22),
    bowX: range(rng, -0.9, 0.9) * scale,
    bowZ: range(rng, -0.9, 0.9) * scale,
    twistY: range(rng, -0.07, 0.07),
    slantY: slantY * 0.75,
    slantAngle,
    jitter: 0.36 * scale,
    jitterFreq: 0.24,
    pinBottom: false,
  });
  roofRaw.dispose();
  applyVertexGradient(roof, roofPal.bot, roofPal.mid, roofPal.top, { seed: seed + 12, directionalWarmth: 0.14 });
  const roofTopY = 1.0 * scale + h;
  const roofM = new THREE.Matrix4().makeTranslation(leanX * h * 0.95, roofTopY, leanZ * h * 0.95);
  pushGeom(col.solid, roof, composeLocal(roofM), addOutline ? col.outline : undefined, outThick * 1.15);

  // 5. Skewed crooked brick chimney leaning playfully off the side of the roof!
  const chimSide = rng() > 0.5 ? 1 : -1;
  const chimH = range(rng, 4.5, 6.8) * scale;
  const chimRaw = new THREE.BoxGeometry(1.75 * scale, chimH, 1.75 * scale, 1, 2, 1);
  chimRaw.translate(0, chimH * 0.5, 0);
  const chim = warpWonkyGeometry(chimRaw, {
    seed: seed + 15,
    leanX: chimSide * 0.28,
    leanZ: range(rng, -0.18, 0.18),
    taperTop: 1.32,
    jitter: 0.18 * scale,
    pinBottom: true,
  });
  chimRaw.dispose();
  applyVertexGradient(chim, 0x6b433a, 0x9c5a46, 0xc27757, { seed: seed + 16 });
  const chimM = new THREE.Matrix4().makeTranslation(
    leanX * h * 0.9 + chimSide * w * 0.34,
    roofTopY + roofH * 0.28,
    leanZ * h * 0.9
  );
  pushGeom(col.solid, chim, composeLocal(chimM), addOutline ? col.outline : undefined, outThick * 0.7);

  // 6. Crooked arched timber door + tiny pitched porch awning on +Z face
  const doorRaw = new THREE.BoxGeometry(2.1 * scale, 3.3 * scale, 0.85 * scale);
  const door = warpWonkyGeometry(doorRaw, { seed: seed + 19, taperTop: 0.88, leanX: -leanX * 0.4, jitter: 0.08 * scale });
  doorRaw.dispose();
  applySolidVertexColor(door, 0x5c3624, 0.05, seed + 20);
  const doorM = new THREE.Matrix4().makeTranslation(0, 2.8 * scale, d * 0.56);
  pushGeom(col.solid, door, composeLocal(doorM));

  const awningRaw = new THREE.BoxGeometry(3.4 * scale, 0.45 * scale, 1.8 * scale);
  const awning = warpWonkyGeometry(awningRaw, { seed: seed + 21, slantY: 0.18, slantAngle: Math.PI * 0.5 });
  awningRaw.dispose();
  applyVertexGradient(awning, roofPal.bot, roofPal.mid, roofPal.top, { seed: seed + 22 });
  const awningM = new THREE.Matrix4().makeTranslation(0, 4.7 * scale, d * 0.64);
  awningM.multiply(new THREE.Matrix4().makeRotationX(0.32));
  pushGeom(col.solid, awning, composeLocal(awningM));

  // 7. Warm glowing crooked diamond & round storybook windows (emit cozy golden light!)
  for (const side of [-1, 1]) {
    const winRaw = new THREE.BoxGeometry(1.45 * scale, 1.8 * scale, 0.55 * scale);
    const win = warpWonkyGeometry(winRaw, { seed: seed + 25 + side, leanX: side * 0.18, taperTop: 1.25 });
    winRaw.dispose();
    applyVertexGradient(win, 0xffa62b, 0xffe066, 0xfff8cc, { seed: seed + 26 });
    const winM = new THREE.Matrix4().makeTranslation(
      side * w * 0.58 + leanX * h * 0.55,
      (side > 0 ? 5.2 : 4.2) * scale,
      leanZ * h * 0.45
    );
    winM.multiply(new THREE.Matrix4().makeRotationY(Math.PI * 0.5));
    pushGeom(col.crystal, win, composeLocal(winM));
  }
  const frontWinRaw = new THREE.OctahedronGeometry(1.15 * scale, 0);
  applyVertexGradient(frontWinRaw, 0xff9b21, 0xffdf59, 0xfff7bf, { seed: seed + 29 });
  const fwM = new THREE.Matrix4().makeTranslation(
    leanX * h * 0.72 + w * 0.08,
    h * 0.8 + 1.0 * scale,
    d * 0.62 + leanZ * h * 0.72
  );
  pushGeom(col.crystal, frontWinRaw, composeLocal(fwM));

  // 8. Cute little side annex bay (makes the house silhouette unmistakably asymmetric!)
  const annexSide = -chimSide;
  const axW = w * 0.56;
  const axH = h * 0.58;
  const annexRaw = new THREE.BoxGeometry(axW, axH, d * 0.64, 1, 2, 1);
  annexRaw.translate(0, axH * 0.5, 0);
  const annex = warpWonkyGeometry(annexRaw, {
    seed: seed + 31,
    leanX: annexSide * 0.16,
    taperTop: 1.26,
    slantY: 0.25,
    slantAngle: annexSide > 0 ? 0 : Math.PI,
    jitter: 0.22 * scale,
    pinBottom: true,
  });
  annexRaw.dispose();
  applyVertexGradient(annex, wallPal.bot, wallPal.mid, wallPal.top, { seed: seed + 32 });
  const annexM = new THREE.Matrix4().makeTranslation(annexSide * w * 0.68, 0.8 * scale, range(rng, -0.6, 0.6) * scale);
  pushGeom(col.solid, annex, composeLocal(annexM), addOutline ? col.outline : undefined, outThick * 0.85);

  const annexRoofRaw = new THREE.ConeGeometry(Math.max(axW, d * 0.64) * 0.88, roofH * 0.56, 4, 2);
  annexRoofRaw.rotateY(Math.PI * 0.25);
  annexRoofRaw.translate(0, roofH * 0.28, 0);
  const annexRoof = warpWonkyGeometry(annexRoofRaw, {
    seed: seed + 33,
    leanX: annexSide * 0.24,
    jitter: 0.24 * scale,
    pinBottom: false,
  });
  annexRoofRaw.dispose();
  applyVertexGradient(annexRoof, roofPal.bot, roofPal.mid, roofPal.top, { seed: seed + 34 });
  const arM = new THREE.Matrix4().makeTranslation(annexSide * (w * 0.68 + axH * 0.16), axH + 0.7 * scale, 0);
  pushGeom(col.solid, annexRoof, composeLocal(arM), addOutline ? col.outline : undefined, outThick * 0.9);
}

/**
 * Builds a soaring, crooked, storybook wizard/sky-watcher tower leaning into the wind
 * with an overhanging bulging belfry room and tall curved witch-hat spire!
 */
function stampWonkyTower(
  col: GeoCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number,
  addOutline: boolean
): void {
  const rng = createSeededRandom(seed);
  const h = range(rng, 18, 25) * scale;
  const rBase = range(rng, 3.6, 4.6) * scale;
  const leanX = range(rng, -0.16, 0.16);
  const leanZ = range(rng, -0.16, 0.16);
  const roofPal = pick(rng, ROOF_PALETTES);
  const wallPal = pick(rng, WALL_PALETTES);
  const outThick = addOutline ? 0.38 * scale : 0;

  const mTmp = new THREE.Matrix4();
  const composeLocal = (localMat: THREE.Matrix4) => mTmp.multiplyMatrices(worldMat, localMat);

  // Bulging leaning tower shaft (narrower middle, wider crowning belfry!)
  const shaftRaw = new THREE.CylinderGeometry(rBase * 1.28, rBase * 0.92, h, 7, 4);
  shaftRaw.translate(0, h * 0.5 - 1.0 * scale, 0);
  const shaft = warpWonkyGeometry(shaftRaw, {
    seed: seed + 1,
    leanX,
    leanZ,
    bowX: range(rng, -1.8, 1.8) * scale,
    bowZ: range(rng, -1.4, 1.4) * scale,
    twistY: range(rng, -0.06, 0.06),
    slantY: 0.24,
    slantAngle: rng() * Math.PI * 2,
    jitter: 0.38 * scale,
    jitterFreq: 0.22,
    pinBottom: true,
  });
  shaftRaw.dispose();
  applyVertexGradient(shaft, 0x806a5d, wallPal.mid, wallPal.top, { seed: seed + 2, directionalWarmth: 0.08 });
  pushGeom(col.solid, shaft, composeLocal(new THREE.Matrix4().identity()), addOutline ? col.outline : undefined, outThick);

  // Wooden belt rings around the shaft
  for (const frac of [0.36, 0.72]) {
    const ringRaw = new THREE.CylinderGeometry(rBase * (0.98 + frac * 0.36), rBase * (1.02 + frac * 0.36), 1.05 * scale, 7, 1);
    const ring = warpWonkyGeometry(ringRaw, { seed: seed + 4 + frac * 10, jitter: 0.2 * scale, pinBottom: false });
    ringRaw.dispose();
    applySolidVertexColor(ring, 0x5c3c2a, 0.04, seed + 6);
    const rm = new THREE.Matrix4().makeTranslation(leanX * h * frac, h * frac - 0.8 * scale, leanZ * h * frac);
    pushGeom(col.solid, ring, composeLocal(rm));
  }

  // Tall crooked bent witch-hat spire roof!
  const spireH = range(rng, 12, 16) * scale;
  const spireRaw = new THREE.ConeGeometry(rBase * 1.85, spireH, 7, 4);
  spireRaw.translate(0, spireH * 0.5, 0);
  const spire = warpWonkyGeometry(spireRaw, {
    seed: seed + 9,
    leanX: leanX * 2.2 + range(rng, -0.25, 0.25),
    leanZ: leanZ * 2.2 + range(rng, -0.25, 0.25),
    bowX: range(rng, -2.6, 2.6) * scale,
    bowZ: range(rng, -2.0, 2.0) * scale,
    twistY: range(rng, -0.1, 0.1),
    jitter: 0.36 * scale,
    jitterFreq: 0.22,
    pinBottom: false,
  });
  spireRaw.dispose();
  applyVertexGradient(spire, roofPal.bot, roofPal.mid, roofPal.top, { seed: seed + 10, directionalWarmth: 0.14 });
  const sm = new THREE.Matrix4().makeTranslation(leanX * h, h - 1.5 * scale, leanZ * h);
  pushGeom(col.solid, spire, composeLocal(sm), addOutline ? col.outline : undefined, outThick * 1.15);

  // Glowing golden observatory beacon orb nestled near the spire top
  const orbRaw = new THREE.OctahedronGeometry(1.7 * scale, 1);
  applyVertexGradient(orbRaw, 0xffaa1f, 0xffe46b, 0xfffce0, { seed: seed + 13 });
  const om = new THREE.Matrix4().makeTranslation(
    leanX * (h + spireH * 0.25),
    h + spireH * 0.9,
    leanZ * (h + spireH * 0.25)
  );
  pushGeom(col.crystal, orbRaw, composeLocal(om));

  // Glowing arched upper belfry windows around the bulging room
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + seed * 0.3;
    const winRaw = new THREE.BoxGeometry(1.3 * scale, 2.8 * scale, 0.8 * scale);
    applyVertexGradient(winRaw, 0xff9f1c, 0xffe066, 0xfffbe0, { seed: seed + 20 + i });
    const wm = new THREE.Matrix4().makeTranslation(
      leanX * h * 0.82 + Math.cos(a) * rBase * 1.24,
      h * 0.82,
      leanZ * h * 0.82 + Math.sin(a) * rBase * 1.24
    );
    wm.multiply(new THREE.Matrix4().makeRotationY(-a + Math.PI * 0.5));
    pushGeom(col.crystal, winRaw, composeLocal(wm));
  }
}

/**
 * Stamps a whimsical leaning stylized pine or puffy blossom canopy tree flush at ground.
 */
function stampStylizedTree(
  col: GeoCollectors,
  x: number,
  y: number,
  z: number,
  scale: number,
  isBlossom: boolean,
  seed: number,
  islandWorldMat: THREE.Matrix4
): void {
  const rng = createSeededRandom(seed);
  const baseMat = new THREE.Matrix4().copy(islandWorldMat).multiply(new THREE.Matrix4().makeTranslation(x, y - 0.5 * scale, z));
  const trunkH = range(rng, 4.8, 8.2) * scale;
  const leanX = range(rng, -0.24, 0.24);
  const leanZ = range(rng, -0.24, 0.24);
  const bowX = range(rng, -0.8, 0.8) * scale;
  const mTmp = new THREE.Matrix4();

  // Leaning curved bark trunk
  const tRaw = new THREE.CylinderGeometry(0.45 * scale, 1.05 * scale, trunkH, 5, 3);
  tRaw.translate(0, trunkH * 0.5, 0);
  const trunk = warpWonkyGeometry(tRaw, {
    seed: seed + 1,
    leanX,
    leanZ,
    bowX,
    jitter: 0.16 * scale,
    pinBottom: true,
  });
  tRaw.dispose();
  applyVertexGradient(trunk, 0x3b261e, 0x5c3e2e, 0x7a5540, { seed: seed + 2 });
  pushGeom(col.solid, trunk, baseMat);

  if (isBlossom) {
    const pal = pick(rng, BLOSSOM_PALETTES);
    const puffCount = 3 + Math.floor(rng() * 2);
    for (let p = 0; p < puffCount; p++) {
      const r = range(rng, 2.4, 3.8) * scale * (p === 0 ? 1.15 : 0.82);
      const pRaw = new THREE.IcosahedronGeometry(r, 1);
      const puff = warpWonkyGeometry(pRaw, {
        seed: seed + 10 + p * 7,
        jitter: r * 0.24,
        jitterFreq: 0.45,
        pinBottom: false,
      });
      pRaw.dispose();
      puff.scale(1.18, 0.82, 1.08);
      applyVertexGradient(puff, pal.bot, pal.mid, pal.top, { seed: seed + 11 + p, directionalWarmth: 0.14 });
      const ang = (p / puffCount) * Math.PI * 2 + seed * 0.5;
      const ox = p === 0 ? 0 : Math.cos(ang) * r * 0.92;
      const oz = p === 0 ? 0 : Math.sin(ang) * r * 0.92;
      const oy = p === 0 ? trunkH + r * 0.42 : trunkH + r * 0.05 + (rng() - 0.3) * r * 0.5;
      mTmp.makeTranslation(leanX * trunkH + bowX * 0.35 + ox, oy, leanZ * trunkH + oz);
      pushGeom(col.solid, puff, new THREE.Matrix4().multiplyMatrices(baseMat, mTmp));
    }
  } else {
    // Stacked tilted asymmetric scalloped pine tiers!
    const pal = pick(rng, PINE_PALETTES);
    const tiers = 3;
    for (let t = 0; t < tiers; t++) {
      const frac = t / tiers;
      const tierR = (3.6 - t * 0.85) * scale;
      const tierH = (4.6 - t * 0.65) * scale;
      const cRaw = new THREE.ConeGeometry(tierR, tierH, 6, 2);
      cRaw.translate(0, tierH * 0.5, 0);
      const cone = warpWonkyGeometry(cRaw, {
        seed: seed + 20 + t * 5,
        leanX: leanX * 0.8 + range(rng, -0.18, 0.18),
        leanZ: leanZ * 0.8 + range(rng, -0.18, 0.18),
        slantY: 0.24,
        slantAngle: rng() * Math.PI * 2,
        jitter: tierR * 0.16,
        pinBottom: false,
      });
      cRaw.dispose();
      applyVertexGradient(cone, pal.bot, pal.mid, pal.top, { seed: seed + 21 + t, directionalWarmth: 0.14 });
      const ty = trunkH * (0.48 + frac * 0.68);
      mTmp.makeTranslation(leanX * ty + bowX * 0.2, ty, leanZ * ty);
      mTmp.multiply(new THREE.Matrix4().makeRotationY(t * 0.9 + seed));
      pushGeom(col.solid, cone, new THREE.Matrix4().multiplyMatrices(baseMat, mTmp));
    }
  }
}

/**
 * Stamps a dynamic cluster of crooked faceted glowing crystal spires + rock collar.
 */
function stampCrystalCluster(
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
  const pal = CRYSTAL_PALETTES[paletteIdx % CRYSTAL_PALETTES.length];
  const mLocal = new THREE.Matrix4();
  const mWorld = new THREE.Matrix4();
  const flipMat = inverted ? new THREE.Matrix4().makeRotationX(Math.PI) : new THREE.Matrix4().identity();
  const rootMat = new THREE.Matrix4().multiplyMatrices(worldMat, flipMat);

  // Jagged rocky collar cradling the crystals flush into terrain
  const collarR = height * 0.26;
  const collarRaw = new THREE.DodecahedronGeometry(collarR, 0);
  collarRaw.scale(1.25, 0.55, 1.15);
  const collar = warpWonkyGeometry(collarRaw, { seed: seed + 3, jitter: collarR * 0.25, pinBottom: false });
  collarRaw.dispose();
  applyVertexGradient(collar, 0x5c4c47, 0x7d6b62, 0x9e8c80, { seed: seed + 4 });
  pushGeom(col.solid, collar, rootMat);

  for (let s = 0; s < spireCount; s++) {
    const isMain = s === 0;
    const h = height * (isMain ? 1.0 : range(rng, 0.45, 0.78));
    const r = h * (isMain ? 0.165 : range(rng, 0.13, 0.175));
    const ang = (s / spireCount) * Math.PI * 2 + range(rng, -0.35, 0.35);
    const leanX = isMain ? range(rng, -0.14, 0.14) : Math.cos(ang) * range(rng, 0.28, 0.55);
    const leanZ = isMain ? range(rng, -0.14, 0.14) : Math.sin(ang) * range(rng, 0.28, 0.55);
    const sides = isMain ? 6 : 5;
    const spire = buildStylizedCrystalSpireGeom(r, h, sides, pal, seed + s * 17, leanX, leanZ);
    const offR = isMain ? 0 : collarR * range(rng, 0.28, 0.65);
    mLocal.makeTranslation(Math.cos(ang) * offR, -0.4, Math.sin(ang) * offR);
    mWorld.multiplyMatrices(rootMat, mLocal);
    pushGeom(
      col.crystal,
      spire,
      mWorld,
      addOutline && (isMain || s <= 1) ? col.outline : undefined,
      addOutline ? Math.max(0.28, r * 0.11) : 0
    );
  }
}

/**
 * Builds a curving arcing ribbon waterfall geometry spilling forward off an island lip.
 */
function createCurvedWaterfallGeometry(width: number, drop: number, bulge: number): THREE.BufferGeometry {
  const segX = 6;
  const segY = 14;
  const geom = new THREE.PlaneGeometry(width, drop, segX, segY);
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const v = (y + drop * 0.5) / drop; // 1 = top lip, 0 = bottom mist
    const topDrop = Math.max(0, 1 - v); // 0 at lip, 1 at bottom (clamped to prevent NaN)
    // Graceful parabolic arc spilling outward from cliff edge
    const outZ = Math.pow(topDrop, 0.48) * bulge;
    // Slight whimsical S-ripple width flare toward bottom
    const xFlare = x * (0.94 + topDrop * 0.22 + Math.sin(v * Math.PI * 2) * 0.05);
    pos.setXYZ(i, xFlare, y - drop * 0.5, outZ);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a sculpted whimsical floating island with overhanging turf cap, ochre cliff
 * skirt, crooked rocky stalactite cone, cottages/towers, trees, crystals, and waterfall.
 */
function buildFloatingIsland(
  spec: IslandSpec,
  col: GeoCollectors,
  waterfallShaderMat: THREE.ShaderMaterial,
  glowVeilMat: THREE.Material,
  wfParent: THREE.Group,
  outWaterfalls: Array<{ pos: THREE.Vector3; width: number; drop: number }>
): void {
  const rng = createSeededRandom(spec.seed);
  const r = spec.radius;
  const d = spec.depth;
  const slantAngle = rng() * Math.PI * 2;
  const slantSlope = range(rng, 0.05, 0.14); // delightfully tilted plateau!
  const islandWorldMat = new THREE.Matrix4().makeTranslation(spec.x, spec.y, spec.z);
  const addOutline = spec.tier === 'hero';
  const grassPal = pick(rng, GRASS_TOPS);

  // 1. Underside jagged leaning stalactite rock cone (tucked cleanly below overhanging grass cap!)
  const capHRef = Math.max(4.5, r * 0.22);
  const rockRaw = new THREE.ConeGeometry(r * 0.9, d * 1.12, 11, 5);
  rockRaw.rotateX(Math.PI);
  rockRaw.translate(0, -d * 0.56 - capHRef * 0.52, 0);
  const rock = warpWonkyGeometry(rockRaw, {
    seed: spec.seed + 11,
    leanX: range(rng, -0.18, 0.18),
    leanZ: range(rng, -0.18, 0.18),
    bowX: range(rng, -r * 0.14, r * 0.14),
    bowZ: range(rng, -r * 0.14, r * 0.14),
    twistY: range(rng, -0.05, 0.05),
    jitter: r * 0.12,
    jitterFreq: 0.055,
    pinBottom: false,
    asymScaleX: range(rng, 0.9, 1.2),
  });
  rockRaw.dispose();
  applyVertexGradient(rock, 0x4c4048, 0x8f715d, 0xbf9775, { seed: spec.seed + 12, directionalWarmth: 0.06 });
  pushGeom(col.solid, rock, islandWorldMat);

  // Extra jagged side rock teeth / hanging stalactites for dramatic asymmetrical silhouettes
  const spikeCount = spec.tier === 'hero' ? 5 : spec.tier === 'mid' ? 3 : 2;
  for (let s = 0; s < spikeCount; s++) {
    const a = (s / spikeCount) * Math.PI * 2 + rng() * 0.6;
    const dist = r * range(rng, 0.35, 0.72);
    const sh = d * range(rng, 0.32, 0.68);
    const sr = r * range(rng, 0.16, 0.28);
    const sRaw = new THREE.ConeGeometry(sr, sh, 5, 2);
    sRaw.rotateX(Math.PI);
    sRaw.translate(0, -sh * 0.5, 0);
    const spike = warpWonkyGeometry(sRaw, {
      seed: spec.seed + 30 + s * 9,
      leanX: Math.cos(a) * range(rng, -0.15, 0.22),
      leanZ: Math.sin(a) * range(rng, -0.15, 0.22),
      jitter: sr * 0.22,
      pinBottom: false,
    });
    sRaw.dispose();
    applyVertexGradient(spike, 0x443942, 0x7c6152, 0xa8866c, { seed: spec.seed + 31 + s });
    const sm = new THREE.Matrix4().makeTranslation(Math.cos(a) * dist, -d * 0.18, Math.sin(a) * dist);
    pushGeom(col.solid, spike, new THREE.Matrix4().multiplyMatrices(islandWorldMat, sm));
  }

  // 2. Chunky overhanging rounded turf cap (lush emerald/moss rim!)
  const capH = Math.max(4.5, r * 0.22);
  const capRaw = new THREE.CylinderGeometry(r * 1.03, r * 1.12, capH, 12, 2);
  capRaw.translate(0, -capH * 0.18, 0);
  const cap = warpWonkyGeometry(capRaw, {
    seed: spec.seed + 21,
    slantY: slantSlope,
    slantAngle,
    jitter: r * 0.12,
    jitterFreq: 0.06,
    pinBottom: false,
    asymScaleX: range(rng, 0.92, 1.18),
  });
  capRaw.dispose();
  // Match surface dome contour so props sit nicely grounded
  const capPos = cap.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < capPos.count; i++) {
    const px = capPos.getX(i);
    const py = capPos.getY(i);
    const pz = capPos.getZ(i);
    if (py > 0) {
      const targetY = sampleIslandSurfaceY(px, pz, r, slantAngle, slantSlope, spec.seed);
      capPos.setY(i, targetY + capH * 0.12);
    }
  }
  capPos.needsUpdate = true;
  cap.computeVertexNormals();
  applyVertexGradient(cap, grassPal.bot, grassPal.mid, grassPal.top, { seed: spec.seed + 22, directionalWarmth: 0.2, jitter: 0.06 });
  pushGeom(col.solid, cap, islandWorldMat);

  // 3. Curving hanging ivy vines dangling off cliff rim
  const vineCount = spec.tier === 'hero' ? 9 : spec.tier === 'mid' ? 5 : 2;
  for (let v = 0; v < vineCount; v++) {
    const a = rng() * Math.PI * 2;
    const vx = Math.cos(a) * r * range(rng, 0.9, 1.08);
    const vz = Math.sin(a) * r * range(rng, 0.9, 1.08);
    const vLen = range(rng, 6, 16) * (spec.tier === 'hero' ? 1.3 : 1.0);
    const vRaw = new THREE.ConeGeometry(range(rng, 0.7, 1.3), vLen, 4, 2);
    vRaw.rotateX(Math.PI);
    vRaw.translate(0, -vLen * 0.5, 0);
    const vine = warpWonkyGeometry(vRaw, {
      seed: spec.seed + 50 + v,
      bowX: range(rng, -1.6, 1.6),
      bowZ: range(rng, -1.6, 1.6),
      jitter: 0.35,
      pinBottom: false,
    });
    vRaw.dispose();
    applyVertexGradient(vine, 0x245e3a, 0x3b8f4d, 0x70c767, { seed: spec.seed + 51 + v });
    const vm = new THREE.Matrix4().makeTranslation(vx, -capH * 0.25, vz);
    pushGeom(col.solid, vine, new THREE.Matrix4().multiplyMatrices(islandWorldMat, vm));
  }

  // 4. Glowing spring river pool feeding the waterfall
  const wfDirX = Math.cos(spec.waterfallAngle ?? 0);
  const wfDirZ = Math.sin(spec.waterfallAngle ?? 0);
  if (spec.hasWaterfall) {
    const poolLen = r * 0.95;
    const poolW = spec.waterfallWidth ?? r * 0.42;
    const pRaw = new THREE.BoxGeometry(poolW, 1.4, poolLen, 3, 1, 4);
    pRaw.translate(0, 0, poolLen * 0.42);
    const pool = warpWonkyGeometry(pRaw, { seed: spec.seed + 60, jitter: 0.7, pinBottom: false });
    pRaw.dispose();
    applyVertexGradient(pool, 0x0691b8, 0x2ee6f7, 0xb8fcff, { seed: spec.seed + 61 });
    const pY = sampleIslandSurfaceY(wfDirX * r * 0.42, wfDirZ * r * 0.42, r, slantAngle, slantSlope, spec.seed) + 0.55;
    const pm = new THREE.Matrix4().makeTranslation(wfDirX * r * 0.08, pY, wfDirZ * r * 0.08);
    pm.multiply(new THREE.Matrix4().makeRotationY(Math.atan2(wfDirX, wfDirZ)));
    pushGeom(col.water, pool, new THREE.Matrix4().multiplyMatrices(islandWorldMat, pm));

    // Attach silky curved waterfall curtain + soft glow aura veil
    const drop = spec.waterfallDrop ?? 140;
    const lipDist = r * 0.95;
    const lx = wfDirX * lipDist;
    const lz = wfDirZ * lipDist;
    const ly = sampleIslandSurfaceY(lx, lz, r, slantAngle, slantSlope, spec.seed) + 0.6;
    const bulge = Math.min(18, poolW * 0.55);

    const wfGeom = createCurvedWaterfallGeometry(poolW, drop, bulge);
    col.disposables.push(wfGeom);
    const wfMesh = new THREE.Mesh(wfGeom, waterfallShaderMat);
    wfMesh.position.set(spec.x + lx, spec.y + ly, spec.z + lz);
    wfMesh.rotation.y = Math.atan2(wfDirX, wfDirZ);
    wfMesh.renderOrder = 3;
    wfParent.add(wfMesh);

    const veilGeom = createCurvedWaterfallGeometry(poolW * 1.48, drop * 0.96, bulge * 0.95);
    col.disposables.push(veilGeom);
    const veilMesh = new THREE.Mesh(veilGeom, glowVeilMat);
    veilMesh.position.set(spec.x + lx + wfDirX * 0.65, spec.y + ly, spec.z + lz + wfDirZ * 0.65);
    veilMesh.rotation.y = Math.atan2(wfDirX, wfDirZ);
    veilMesh.renderOrder = 2;
    wfParent.add(veilMesh);

    // Puffy white crest foam puffs crowning the waterfall lip!
    for (let f = -2; f <= 2; f++) {
      const fR = poolW * range(rng, 0.14, 0.22);
      const fRaw = new THREE.IcosahedronGeometry(fR, 1);
      fRaw.scale(1.3, 0.72, 1.0);
      applyVertexGradient(fRaw, 0x99f6ff, 0xdffeff, 0xffffff, { seed: spec.seed + 80 + f });
      const perpX = -wfDirZ;
      const perpZ = wfDirX;
      const fm = new THREE.Matrix4().makeTranslation(
        lx + perpX * (f * poolW * 0.18) + wfDirX * 1.1,
        ly + fR * 0.1,
        lz + perpZ * (f * poolW * 0.18) + wfDirZ * 1.1
      );
      pushGeom(col.water, fRaw, new THREE.Matrix4().multiplyMatrices(islandWorldMat, fm));
    }

    outWaterfalls.push({
      pos: new THREE.Vector3(spec.x + lx + wfDirX * bulge * 0.65, spec.y + ly, spec.z + lz + wfDirZ * bulge * 0.65),
      width: poolW,
      drop,
    });
  }

  // 5. Whimsical Crooked Village Cottages & Leaning Watchtowers!
  const placedPositions: Array<{ x: number; z: number; r: number }> = [];
  const isClear = (px: number, pz: number, minR: number) => {
    if (spec.hasWaterfall) {
      const along = px * wfDirX + pz * wfDirZ;
      const perp = Math.abs(-px * wfDirZ + pz * wfDirX);
      if (along > -r * 0.15 && perp < (spec.waterfallWidth ?? r * 0.42) * 0.85) return false;
    }
    return placedPositions.every((p) => Math.hypot(p.x - px, p.z - pz) > p.r + minR);
  };

  if (spec.hasWatchtower) {
    const a = (spec.waterfallAngle ?? 0) + Math.PI * 0.68;
    const tx = Math.cos(a) * r * 0.36;
    const tz = Math.sin(a) * r * 0.36;
    const ty = sampleIslandSurfaceY(tx, tz, r, slantAngle, slantSlope, spec.seed);
    const wm = new THREE.Matrix4()
      .copy(islandWorldMat)
      .multiply(new THREE.Matrix4().makeTranslation(tx, ty, tz))
      .multiply(new THREE.Matrix4().makeRotationY(rng() * Math.PI * 2));
    stampWonkyTower(col, wm, spec.tier === 'hero' ? 1.25 : 0.92, spec.seed + 101, addOutline);
    placedPositions.push({ x: tx, z: tz, r: 9 });
  }

  const cottageCount = spec.cottageCount ?? 0;
  for (let c = 0; c < cottageCount; c++) {
    for (let tries = 0; tries < 20; tries++) {
      const a = rng() * Math.PI * 2;
      const dist = r * range(rng, 0.18, 0.6);
      const cx = Math.cos(a) * dist;
      const cz = Math.sin(a) * dist;
      if (!isClear(cx, cz, 8.5)) continue;
      const cy = sampleIslandSurfaceY(cx, cz, r, slantAngle, slantSlope, spec.seed);
      const cm = new THREE.Matrix4()
        .copy(islandWorldMat)
        .multiply(new THREE.Matrix4().makeTranslation(cx, cy, cz))
        .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-cx, -cz) + range(rng, -0.9, 0.9)));
      stampWonkyCottage(
        col,
        cm,
        spec.tier === 'hero' ? range(rng, 1.05, 1.4) : range(rng, 0.85, 1.15),
        spec.seed + 140 + c * 29,
        addOutline
      );
      placedPositions.push({ x: cx, z: cz, r: 8.5 });
      break;
    }
  }

  // 6. Heroic Giant Crystal Formation + Underside Hanging Crystal Spike
  if (spec.hasGiantCrystal) {
    const palIdx = spec.crystalPaletteIdx ?? 0;
    const gx = -wfDirX * r * 0.34;
    const gz = -wfDirZ * r * 0.34;
    const gy = sampleIslandSurfaceY(gx, gz, r, slantAngle, slantSlope, spec.seed);
    const gm = new THREE.Matrix4()
      .copy(islandWorldMat)
      .multiply(new THREE.Matrix4().makeTranslation(gx, gy - 0.5, gz));
    stampCrystalCluster(
      col,
      gm,
      palIdx,
      spec.tier === 'hero' ? 32 : spec.tier === 'mid' ? 18 : 26,
      spec.tier === 'hero' ? 5 : 3,
      spec.seed + 220,
      false,
      addOutline
    );
    placedPositions.push({ x: gx, z: gz, r: 7 });

    // Glowing underside crystal spike bursting from bottom tip!
    const botM = new THREE.Matrix4()
      .copy(islandWorldMat)
      .multiply(new THREE.Matrix4().makeTranslation(0, -d * 0.92, 0));
    stampCrystalCluster(
      col,
      botM,
      (palIdx + 1) % CRYSTAL_PALETTES.length,
      spec.tier === 'hero' ? 20 : 12,
      3,
      spec.seed + 250,
      true,
      false
    );
  }

  // Smaller accent crystal outcrops along cliff shoulders
  const smallClusters = spec.tier === 'hero' ? 4 : spec.tier === 'mid' ? 2 : 1;
  for (let s = 0; s < smallClusters; s++) {
    const a = rng() * Math.PI * 2;
    const dist = r * range(rng, 0.35, 0.78);
    const sx = Math.cos(a) * dist;
    const sz = Math.sin(a) * dist;
    if (!isClear(sx, sz, 4.5)) continue;
    const sy = sampleIslandSurfaceY(sx, sz, r, slantAngle, slantSlope, spec.seed);
    const sm = new THREE.Matrix4()
      .copy(islandWorldMat)
      .multiply(new THREE.Matrix4().makeTranslation(sx, sy - 0.4, sz));
    stampCrystalCluster(col, sm, Math.floor(rng() * CRYSTAL_PALETTES.length), range(rng, 9, 16), 3, spec.seed + 280 + s * 11, false, false);
    placedPositions.push({ x: sx, z: sz, r: 4 });
  }

  // 7. Leaning Stylized Pines & Puffy Blossom Trees
  const treeCount = spec.treeCount ?? 0;
  for (let t = 0; t < treeCount; t++) {
    for (let tries = 0; tries < 14; tries++) {
      const a = rng() * Math.PI * 2;
      const dist = r * range(rng, 0.22, 0.82);
      const tx = Math.cos(a) * dist;
      const tz = Math.sin(a) * dist;
      if (!isClear(tx, tz, 4.2)) continue;
      const ty = sampleIslandSurfaceY(tx, tz, r, slantAngle, slantSlope, spec.seed);
      const treeScale = spec.tier === 'hero' ? range(rng, 1.3, 2.0) : spec.tier === 'mid' ? range(rng, 1.0, 1.6) : range(rng, 1.8, 2.6);
      stampStylizedTree(col, tx, ty, tz, treeScale, rng() < 0.42, spec.seed + 340 + t * 17, islandWorldMat);
      placedPositions.push({ x: tx, z: tz, r: 3.6 });
      break;
    }
  }
}

/**
 * Generates a free-floating crooked crystal spire cluster with rocky hovering root.
 */
function buildFloatingCrystalSpire(
  paletteIdx: number,
  height: number,
  seed: number,
  solidMat: THREE.Material,
  crystalMat: THREE.Material,
  disposables: THREE.BufferGeometry[]
): THREE.Group {
  const rng = createSeededRandom(seed);
  const g = new THREE.Group();
  const localCol: GeoCollectors = { solid: [], crystal: [], water: [], outline: [], disposables };
  const identity = new THREE.Matrix4().identity();

  const rootR = height * 0.25;
  const rRaw = new THREE.DodecahedronGeometry(rootR, 0);
  rRaw.scale(1.15, 0.85, 1.1);
  const root = warpWonkyGeometry(rRaw, { seed, jitter: rootR * 0.28, pinBottom: false });
  rRaw.dispose();
  applyVertexGradient(root, 0x4d4048, 0x7d685c, 0xa89280, { seed: seed + 1 });
  pushGeom(localCol.solid, root, identity);

  stampCrystalCluster(localCol, identity, paletteIdx, height, 4, seed + 11, false, false);
  const botM = new THREE.Matrix4().makeTranslation(0, -rootR * 0.65, 0);
  stampCrystalCluster(localCol, botM, (paletteIdx + 2) % CRYSTAL_PALETTES.length, height * 0.56, 2, seed + 29, true, false);

  if (localCol.solid.length > 0) {
    const sm = mergeGeometries(localCol.solid, false);
    localCol.solid.forEach((x) => x.dispose());
    if (sm) {
      sm.computeBoundingSphere();
      disposables.push(sm);
      g.add(new THREE.Mesh(sm, solidMat));
    }
  }
  if (localCol.crystal.length > 0) {
    const cm = mergeGeometries(localCol.crystal, false);
    localCol.crystal.forEach((x) => x.dispose());
    if (cm) {
      cm.computeBoundingSphere();
      disposables.push(cm);
      g.add(new THREE.Mesh(cm, crystalMat));
    }
  }
  void rng;
  return g;
}

/**
 * Builds a billowy puffy stylized multi-lobe cloud cluster (zero blocky voxels!).
 */
function buildStylizedCloud(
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
    const lr = radius * (isCore ? 1.0 : range(rng, 0.52, 0.85));
    const lRaw = new THREE.IcosahedronGeometry(lr, 1);
    lRaw.scale(range(rng, 1.15, 1.45), range(rng, 0.58, 0.82), range(rng, 0.95, 1.25));
    const g = warpWonkyGeometry(lRaw, { seed: seed + i * 11, jitter: lr * 0.16, pinBottom: false });
    lRaw.dispose();
    const ox = isCore ? 0 : range(rng, -radius * 1.45, radius * 1.45);
    const oz = isCore ? 0 : range(rng, -radius * 0.72, radius * 0.72);
    const oy = isCore ? radius * 0.22 : range(rng, -radius * 0.1, radius * 0.26);
    g.translate(ox, oy, oz);
    applyVertexGradient(g, 0xd8ddee, 0xf2f4fa, 0xffffff, { seed: seed + i * 13, directionalWarmth: 0.08 });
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
 * Builds the complete Whimsical / Wonky Stylized floating archipelago around the 3.5 km sky race track.
 */
export function buildWorldEnvironment(options?: { isMobile?: boolean }): WorldBuildResult {
  const isMobile = Boolean(options?.isMobile);
  const S = WORLD_SCALE;
  const group = new THREE.Group();
  group.name = 'StylizedSkyWorld';
  const rng = createSeededRandom(2026);
  const disposables: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackSamples: TrackFrame[] = sampleTrackArray(320);

  // Shared 3-band toon gradient map for crisp whimsical cel-shading!
  const toonGrad = createToonGradientMap([112, 186, 255]);
  const crystalGlowUniform = { value: 0.88 };
  const waterGlowUniform = { value: 0.76 };
  const rimColorUniform = { value: new THREE.Color(0x8ef5c8) };
  const rimStrengthUniform = { value: 0.22 };

  const solidMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    rimColor: rimColorUniform,
    rimStrength: rimStrengthUniform,
  });

  const crystalMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: crystalGlowUniform,
  });

  const waterPoolMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: waterGlowUniform,
  });

  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x102826,
    side: THREE.BackSide,
  });

  const cloudMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    color: 0xbce3d0,
  });

  const waterfallShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.08 },
      uDeepColor: { value: new THREE.Color(0x0284c7) },
      uBrightColor: { value: new THREE.Color(0x38e8ff) },
      uFoamColor: { value: new THREE.Color(0xeefcff) },
    },
    vertexShader: WATERFALL_VERT,
    fragmentShader: WATERFALL_FRAG,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const glowVeilMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x38e8ff) },
      uOpacity: { value: 0.24 },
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
        float yBot = smoothstep(0.0, 0.34, vUv.y);
        gl_FragColor = vec4(uColor, xFade * yTop * yBot * uOpacity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  materials.push(solidMat, crystalMat, waterPoolMat, outlineMat, cloudMat, waterfallShaderMat, glowVeilMat);

  const collectors: GeoCollectors = { solid: [], crystal: [], water: [], outline: [], disposables };
  const waterfallLips: Array<{ pos: THREE.Vector3; width: number; drop: number }> = [];

  // --- 1. Hero Floating Islands with Crooked Sky-Villages, Leaning Towers & Waterfalls ---
  const heroSpecs: IslandSpec[] = [
    // Central towering Crystal Sanctum Island
    {
      x: -55 * S,
      y: 78 * S,
      z: -62 * S,
      radius: 48 * S,
      depth: 62 * S,
      seed: 101,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.25,
      waterfallDrop: 175 * S,
      waterfallWidth: 22 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 1,
      cottageCount: 2,
      treeCount: 10,
      tier: 'hero',
    },
    // East Twin Waterfall Village Island
    {
      x: 188 * S,
      y: 68 * S,
      z: -18 * S,
      radius: 42 * S,
      depth: 54 * S,
      seed: 202,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 1.05,
      waterfallDrop: 175 * S,
      waterfallWidth: 20 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 0,
      hasWatchtower: true,
      cottageCount: 2,
      treeCount: 9,
      tier: 'hero',
    },
    // Southeast Foreground Cascade Village Island (right beside start straight!)
    {
      x: 165 * S,
      y: 62 * S,
      z: 196 * S,
      radius: 38 * S,
      depth: 48 * S,
      seed: 303,
      hasWaterfall: true,
      waterfallAngle: -Math.PI * 0.65,
      waterfallDrop: 160 * S,
      waterfallWidth: 18 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 2,
      cottageCount: 3,
      treeCount: 8,
      tier: 'hero',
    },
    // North Ridge Crystal Cliff Island (towering next to the Crystal Tunnel!)
    {
      x: -115 * S,
      y: 96 * S,
      z: -305 * S,
      radius: 52 * S,
      depth: 72 * S,
      seed: 404,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.45,
      waterfallDrop: 195 * S,
      waterfallWidth: 24 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 4,
      hasWatchtower: true,
      cottageCount: 2,
      treeCount: 11,
      tier: 'hero',
    },
    // West Sunset Island (framing the banked final slingshot!)
    {
      x: -332 * S,
      y: 66 * S,
      z: 68 * S,
      radius: 42 * S,
      depth: 56 * S,
      seed: 505,
      hasWaterfall: true,
      waterfallAngle: -Math.PI * 0.15,
      waterfallDrop: 165 * S,
      waterfallWidth: 19 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 3,
      cottageCount: 2,
      hasWatchtower: true,
      treeCount: 10,
      tier: 'hero',
    },
    // South Lower Basin Catch Island (below start straight waterfall!)
    {
      x: 92 * S,
      y: -52 * S,
      z: 158 * S,
      radius: 42 * S,
      depth: 46 * S,
      seed: 606,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.52,
      waterfallDrop: 95 * S,
      waterfallWidth: 18 * S,
      hasGiantCrystal: true,
      crystalPaletteIdx: 0,
      cottageCount: 1,
      treeCount: 7,
      tier: 'hero',
    },
  ];

  for (const spec of heroSpecs) {
    buildFloatingIsland(spec, collectors, waterfallShaderMat, glowVeilMat, group, waterfallLips);
  }

  // --- 2. Mid-Ground Trackside Floating Islands (procedural with guaranteed track clearance!) ---
  const midTargetCount = 20;
  let midPlaced = 0;
  let attempts = 0;
  while (midPlaced < midTargetCount && attempts < 280) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const rad = range(rng, 100 * S, 345 * S);
    const ix = Math.cos(angle) * rad;
    const iz = Math.sin(angle) * rad - 25 * S;
    const iy = range(rng, -55 * S, 88 * S);
    const worldRadius = range(rng, 19, 31) * S;

    const clearance = minClearanceFromTrack(ix, iy, iz, trackSamples);
    if (clearance < worldRadius + 30) continue;

    const tooCloseHero = heroSpecs.some(
      (h) => Math.hypot(h.x - ix, h.z - iz) < h.radius + worldRadius + 24 * S && Math.abs(h.y - iy) < 55 * S
    );
    if (tooCloseHero) continue;

    const wfAngle = Math.atan2(-iz, -ix) + range(rng, -0.5, 0.5);
    const lipX = ix + Math.cos(wfAngle) * worldRadius * 0.92;
    const lipZ = iz + Math.sin(wfAngle) * worldRadius * 0.92;
    let wfClear = true;
    for (let k = 0; k < trackSamples.length; k++) {
      const tp = trackSamples[k].position;
      if (tp.y < iy + 6 && Math.hypot(lipX - tp.x, lipZ - tp.z) < 30) {
        wfClear = false;
        break;
      }
    }
    const hasWf = midPlaced < 7 && wfClear;
    buildFloatingIsland(
      {
        x: ix,
        y: iy,
        z: iz,
        radius: worldRadius,
        depth: worldRadius * range(rng, 1.1, 1.65),
        seed: 700 + midPlaced * 37,
        hasWaterfall: hasWf,
        waterfallAngle: wfAngle,
        waterfallDrop: range(rng, 95, 145) * S,
        waterfallWidth: range(rng, 10, 15) * S,
        hasGiantCrystal: midPlaced % 2 === 0,
        crystalPaletteIdx: midPlaced % CRYSTAL_PALETTES.length,
        cottageCount: midPlaced % 3 === 0 ? 1 : 0,
        hasWatchtower: midPlaced % 7 === 2,
        treeCount: Math.round(range(rng, 3, 6)),
        tier: 'mid',
      },
      collectors,
      waterfallShaderMat,
      glowVeilMat,
      group,
      waterfallLips
    );
    midPlaced++;
  }

  // --- 3. Distant Horizon Archipelago ---
  const horizonCount = 20;
  for (let i = 0; i < horizonCount; i++) {
    const angle = (i / horizonCount) * Math.PI * 2 + range(rng, -0.14, 0.14);
    const dist = range(rng, 440 * S, 740 * S);
    const ix = Math.cos(angle) * dist;
    const iz = Math.sin(angle) * dist - 25 * S;
    const iy = range(rng, -70 * S, 115 * S);
    const hr = range(rng, 44, 72) * S;
    buildFloatingIsland(
      {
        x: ix,
        y: iy,
        z: iz,
        radius: hr,
        depth: hr * range(rng, 1.1, 1.5),
        seed: 1500 + i * 53,
        hasWaterfall: i % 4 === 0,
        waterfallAngle: angle + Math.PI,
        waterfallDrop: range(rng, 130, 210) * S,
        waterfallWidth: 22 * S,
        hasGiantCrystal: i % 3 === 0,
        crystalPaletteIdx: i % CRYSTAL_PALETTES.length,
        hasWatchtower: i % 5 === 0,
        treeCount: 3,
        tier: 'horizon',
      },
      collectors,
      waterfallShaderMat,
      glowVeilMat,
      group,
      []
    );
  }

  // --- 4. Free-Floating Crooked Crystal Spires ---
  const animatedSpires: Array<{ obj: THREE.Object3D; baseY: number; phase: number; speed: number; spin: number }> = [];
  let spireCount = 0;
  let spireAttempts = 0;
  while (spireCount < 38 && spireAttempts < 420) {
    spireAttempts++;
    const angle = rng() * Math.PI * 2;
    const rad = range(rng, 55 * S, 390 * S);
    const sx = Math.cos(angle) * rad;
    const sz = Math.sin(angle) * rad - 25 * S;
    const sy = range(rng, -38 * S, 112 * S);

    const clearance = minClearanceFromTrack(sx, sy, sz, trackSamples);
    if (clearance < 34) continue;

    const palIdx = spireCount % CRYSTAL_PALETTES.length;
    const h = range(rng, 18, 34) * S;
    const spire = buildFloatingCrystalSpire(palIdx, h, 3000 + spireCount * 19, solidMat, crystalMat, disposables);
    spire.position.set(sx, sy, sz);
    spire.rotation.y = rng() * Math.PI * 2;
    group.add(spire);
    animatedSpires.push({
      obj: spire,
      baseY: sy,
      phase: rng() * Math.PI * 2,
      speed: range(rng, 0.5, 1.1),
      spin: range(rng, -0.18, 0.18),
    });
    spireCount++;
  }

  // --- 4b. Iconic Wonky Central Crystal Sanctum Citadel & Rotating Tilted Halo Rings ---
  const sanctumPos = new THREE.Vector3(-55 * S, 78 * S + 4, -62 * S);
  const sanctumMatWorld = new THREE.Matrix4().makeTranslation(sanctumPos.x, sanctumPos.y, sanctumPos.z);

  // Bulging crooked ivory & terracotta citadel keep
  const keepRaw = new THREE.CylinderGeometry(14 * S, 10.5 * S, 44 * S, 8, 5);
  keepRaw.translate(0, 20 * S, 0);
  const keep = warpWonkyGeometry(keepRaw, {
    seed: 9901,
    leanX: 0.12,
    leanZ: -0.09,
    bowX: -4.5 * S,
    twistY: 0.032,
    slantY: 0.22,
    slantAngle: 0.4,
    jitter: 1.4 * S,
    pinBottom: true,
  });
  keepRaw.dispose();
  applyVertexGradient(keep, 0x876758, 0xd8c3a3, 0xf7e8d0, { seed: 9902, directionalWarmth: 0.1 });
  pushGeom(collectors.solid, keep, sanctumMatWorld, collectors.outline, 0.65 * S);

  // Asymmetric flanking crooked terracotta spire turret (left, tall!) & turquoise dome turret (right, stout!)
  const leftTurretM = new THREE.Matrix4()
    .copy(sanctumMatWorld)
    .multiply(new THREE.Matrix4().makeTranslation(-12 * S, 14 * S, 4 * S))
    .multiply(new THREE.Matrix4().makeRotationY(0.5));
  stampWonkyTower(collectors, leftTurretM, 1.45 * S, 9910, true);

  const rightDomeBaseRaw = new THREE.CylinderGeometry(7.2 * S, 5.2 * S, 16 * S, 7, 2);
  rightDomeBaseRaw.translate(0, 8 * S, 0);
  const rightDomeBase = warpWonkyGeometry(rightDomeBaseRaw, { seed: 9920, leanX: 0.22, slantY: 0.25, jitter: 0.6 * S });
  rightDomeBaseRaw.dispose();
  applyVertexGradient(rightDomeBase, 0x7d5d50, 0xcab092, 0xf0dcc0, { seed: 9921 });
  const rdm = new THREE.Matrix4()
    .copy(sanctumMatWorld)
    .multiply(new THREE.Matrix4().makeTranslation(11 * S, 18 * S, -3 * S));
  pushGeom(collectors.solid, rightDomeBase, rdm, collectors.outline, 0.5 * S);

  const domeRaw = new THREE.IcosahedronGeometry(8.8 * S, 1);
  domeRaw.scale(1.0, 1.25, 1.0);
  const dome = warpWonkyGeometry(domeRaw, { seed: 9922, leanX: 0.18, jitter: 0.7 * S, pinBottom: false });
  domeRaw.dispose();
  applyVertexGradient(dome, 0x165b6e, 0x2ca5a8, 0x76e0d4, { seed: 9923, directionalWarmth: 0.14 });
  const dm = new THREE.Matrix4()
    .copy(sanctumMatWorld)
    .multiply(new THREE.Matrix4().makeTranslation(14.5 * S, 37 * S, -3 * S));
  pushGeom(collectors.solid, dome, dm, collectors.outline, 0.5 * S);

  // Soaring giant skewed floating solar-gold & aqua crystal obelisk hovering above the keep
  const obeliskMat = new THREE.Matrix4()
    .copy(sanctumMatWorld)
    .multiply(new THREE.Matrix4().makeTranslation(4.5 * S, 48 * S, -3.5 * S));
  const obTop = buildStylizedCrystalSpireGeom(8.5 * S, 44 * S, 6, CRYSTAL_PALETTES[3], 9931, 0.08, -0.05);
  pushGeom(collectors.crystal, obTop, obeliskMat, collectors.outline, 0.55 * S);
  const obBot = buildStylizedCrystalSpireGeom(6.8 * S, 22 * S, 6, CRYSTAL_PALETTES[0], 9932, -0.06, 0.05);
  obBot.rotateX(Math.PI);
  pushGeom(collectors.crystal, obBot, obeliskMat, collectors.outline, 0.45 * S);

  // Counter-rotating stylized hand-forged elliptical bronze & gold halo rings!
  const sanctumHaloGroup = new THREE.Group();
  sanctumHaloGroup.position.copy(sanctumPos).add(new THREE.Vector3(4.5 * S, 56 * S, -3.5 * S));

  const ringAGeom = new THREE.TorusGeometry(28 * S, 1.85 * S, 6, 28);
  const ringAWarped = warpWonkyGeometry(ringAGeom, { seed: 9940, jitter: 0.65 * S, pinBottom: false });
  ringAGeom.dispose();
  applyVertexGradient(ringAWarped, 0x7a481e, 0xe8a830, 0xfff0a0, { seed: 9941 });
  disposables.push(ringAWarped);
  const haloRingA = new THREE.Mesh(ringAWarped, crystalMat);
  haloRingA.scale.set(1.12, 0.92, 1.0);
  haloRingA.rotation.x = 0.42;

  const ringBGeom = new THREE.TorusGeometry(37 * S, 1.35 * S, 6, 32);
  const ringBWarped = warpWonkyGeometry(ringBGeom, { seed: 9942, jitter: 0.55 * S, pinBottom: false });
  ringBGeom.dispose();
  applyVertexGradient(ringBWarped, 0x0b738f, 0x4ae0f5, 0xcffbff, { seed: 9943 });
  disposables.push(ringBWarped);
  const haloRingB = new THREE.Mesh(ringBWarped, crystalMat);
  haloRingB.scale.set(0.95, 1.08, 1.0);
  haloRingB.rotation.z = -0.38;

  sanctumHaloGroup.add(haloRingA, haloRingB);
  group.add(sanctumHaloGroup);

  // --- 4c. Crooked Broken Floating Stone Aqueduct Bridges ---
  const aqueductPairs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(-115 * S, 92 * S, -305 * S), new THREE.Vector3(-255 * S, 86 * S, -240 * S)],
    [new THREE.Vector3(165 * S, 58 * S, 196 * S), new THREE.Vector3(92 * S, 48 * S, 178 * S)],
  ];
  aqueductPairs.forEach(([pA, pB], idx) => {
    const dir = pB.clone().sub(pA);
    const dist = dir.length();
    const rotY = Math.atan2(-dir.z, dir.x);
    const count = 8;
    for (let i = 0; i < count; i++) {
      const f = (i + 0.5) / count;
      if (f > 0.42 && f < 0.58) continue; // dramatic broken gap!
      const px = THREE.MathUtils.lerp(pA.x, pB.x, f);
      const pz = THREE.MathUtils.lerp(pA.z, pB.z, f);
      const archLift = Math.sin(f * Math.PI) * 14 * S;
      const py = THREE.MathUtils.lerp(pA.y, pB.y, f) + archLift;

      const blkRaw = new THREE.BoxGeometry(dist / count * 0.92, 4.8 * S, 8.2 * S, 1, 1, 1);
      const blk = warpWonkyGeometry(blkRaw, {
        seed: 9600 + idx * 50 + i * 7,
        slantY: range(rng, -0.18, 0.18),
        jitter: 0.7 * S,
        pinBottom: false,
      });
      blkRaw.dispose();
      applyVertexGradient(blk, 0x876c58, 0xcab092, 0xeedbc0, { seed: 9601 + i });
      const bm = new THREE.Matrix4()
        .makeTranslation(px, py, pz)
        .multiply(new THREE.Matrix4().makeRotationY(rotY + range(rng, -0.06, 0.06)))
        .multiply(new THREE.Matrix4().makeRotationZ(range(rng, -0.08, 0.08)));
      pushGeom(collectors.solid, blk, bm);

      if (i % 2 === 0) {
        const pillarH = range(rng, 16, 26) * S;
        const pRaw = new THREE.CylinderGeometry(2.6 * S, 1.4 * S, pillarH, 5, 2);
        const pW = warpWonkyGeometry(pRaw, { seed: 9650 + i, leanX: range(rng, -0.14, 0.14), jitter: 0.45 * S, pinBottom: false });
        pRaw.dispose();
        applyVertexGradient(pW, 0x5c4840, 0x997c66, 0xc9af92, { seed: 9651 + i });
        const pm = new THREE.Matrix4().makeTranslation(px, py - pillarH * 0.5, pz);
        pushGeom(collectors.solid, pW, pm);
      }
    }
  });

  // --- 4d. Localized Colored Point Lights (desktop only) ---
  const ptDefs: Array<{ x: number; y: number; z: number; color: number; intensity: number; dist: number }> = [
    { x: -55 * S, y: 122 * S, z: -62 * S, color: 0xffc845, intensity: 1650 * S * S, dist: 240 * S },
    { x: 165 * S, y: 48 * S, z: -22 * S, color: 0x22e0f5, intensity: 1300 * S * S, dist: 205 * S },
    { x: -102 * S, y: 68 * S, z: -210 * S, color: 0xffa826, intensity: 1100 * S * S, dist: 185 * S },
  ];
  const pointLights: THREE.PointLight[] = [];
  if (!isMobile) {
    for (const pd of ptDefs) {
      const pl = new THREE.PointLight(pd.color, pd.intensity, pd.dist, 2);
      pl.position.set(pd.x, pd.y, pd.z);
      group.add(pl);
      pointLights.push(pl);
    }
  }

  // --- 5. Billowing Stylized Cloud Sea Floor + Puffy Multi-Lobe Clouds ---
  const cloudEntries: Array<{ mesh: THREE.Mesh; baseX: number; speed: number }> = [];
  const seaMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    color: 0xbce3d0,
  });
  materials.push(seaMat);

  const seaRaw = new THREE.PlaneGeometry(3200 * S, 3200 * S, 44, 44);
  seaRaw.rotateX(-Math.PI * 0.5);
  const seaNon = seaRaw.toNonIndexed();
  seaRaw.dispose();
  const sPos = seaNon.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i++) {
    const sx = sPos.getX(i);
    const sz = sPos.getZ(i);
    const n = fbm2D(sx * 0.0028, sz * 0.0028, 3, 9101);
    const billow = Math.pow(n, 1.35) * 115 * S;
    sPos.setY(i, billow);
  }
  sPos.needsUpdate = true;
  seaNon.computeVertexNormals();
  applyVertexGradient(seaNon, 0x9ab0cf, 0xd9e4f5, 0xffffff, { seed: 9102, jitter: 0.02, directionalWarmth: 0.1 });
  seaNon.computeBoundingSphere();
  disposables.push(seaNon);
  const seaMesh = new THREE.Mesh(seaNon, seaMat);
  seaMesh.position.set(0, -172 * S, -20 * S);
  seaMesh.name = 'StylizedCloudSea';
  group.add(seaMesh);

  for (let i = 0; i < 40; i++) {
    const isLowerSea = i < 22;
    const angle = rng() * Math.PI * 2;
    const dist = isLowerSea ? range(rng, 25 * S, 680 * S) : range(rng, 320 * S, 760 * S);
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist - 20 * S;
    const cy = isLowerSea ? range(rng, -118 * S, -76 * S) : range(rng, 68 * S, 165 * S);
    const cr = (isLowerSea ? range(rng, 34, 58) : range(rng, 22, 38)) * S;
    const cloud = buildStylizedCloud(cr, 5000 + i * 29, cloudMat, disposables);
    cloud.position.set(cx, cy, cz);
    cloud.rotation.y = rng() * Math.PI * 2;
    group.add(cloud);
    cloudEntries.push({ mesh: cloud, baseX: cx, speed: range(rng, 1.0, 2.8) });
  }

  // --- 5b. Subtle Feathered Volumetric Sunbeams ---
  const beamMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffe1c4) },
      uOpacity: { value: 0.085 },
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
  materials.push(beamMat);
  const beamDefs = [
    { x: -30 * S, y: 115 * S, z: -85 * S, w: 68 * S, h: 320 * S },
    { x: 145 * S, y: 95 * S, z: -45 * S, w: 56 * S, h: 290 * S },
    { x: 40 * S, y: 125 * S, z: 95 * S, w: 52 * S, h: 280 * S },
  ];
  for (const bd of beamDefs) {
    const bg = new THREE.PlaneGeometry(bd.w, bd.h);
    disposables.push(bg);
    const bm = new THREE.Mesh(bg, beamMat);
    bm.position.set(bd.x, bd.y, bd.z);
    bm.rotation.set(0.18, 0.55, -0.42);
    bm.renderOrder = 1;
    group.add(bm);
  }

  // --- 6. Stylized Round Waterfall Splash Droplets + Puffy Mist Cushions ---
  const splashPerFall = 14;
  const splashCount = waterfallLips.length * splashPerFall;
  const splashGeom = new THREE.IcosahedronGeometry(1.15, 0);
  disposables.push(splashGeom);
  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xeaffff,
    transparent: true,
    opacity: 0.85,
  });
  materials.push(splashMat);
  const splashMesh = new THREE.InstancedMesh(splashGeom, splashMat, Math.max(1, splashCount));
  splashMesh.frustumCulled = false;

  const mistPerFall = 6;
  const mistCount = waterfallLips.length * mistPerFall;
  const mistGeom = new THREE.IcosahedronGeometry(5.6, 1);
  disposables.push(mistGeom);
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0xe2fbff,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  materials.push(mistMat);
  const mistMesh = new THREE.InstancedMesh(mistGeom, mistMat, Math.max(1, mistCount));
  mistMesh.frustumCulled = false;

  interface SplashParticle {
    lip: THREE.Vector3;
    width: number;
    drop: number;
    lateral: number;
    phase: number;
    speed: number;
    outward: number;
    scale: number;
  }
  const splashParticles: SplashParticle[] = [];
  const mistData: Array<{ base: THREE.Vector3; ox: number; oz: number; phase: number; scale: number }> = [];
  for (const wf of waterfallLips) {
    for (let k = 0; k < splashPerFall; k++) {
      splashParticles.push({
        lip: wf.pos,
        width: wf.width,
        drop: wf.drop,
        lateral: range(rng, -0.46, 0.46) * wf.width,
        phase: rng(),
        speed: range(rng, 0.24, 0.46),
        outward: range(rng, -2.5, 2.5),
        scale: range(rng, 0.7, 1.5),
      });
    }
    const baseY = Math.max(-135 * S, wf.pos.y - wf.drop + 6);
    for (let m = 0; m < mistPerFall; m++) {
      const a = (m / mistPerFall) * Math.PI * 2;
      mistData.push({
        base: new THREE.Vector3(wf.pos.x, baseY, wf.pos.z),
        ox: Math.cos(a) * wf.width * 0.48,
        oz: Math.sin(a) * wf.width * 0.48,
        phase: rng() * Math.PI * 2,
        scale: range(rng, 0.9, 1.6),
      });
    }
  }
  if (splashCount > 0) {
    group.add(splashMesh, mistMesh);
  }

  // --- 6b. Swept Stylized Sky-Birds ---
  const birdCount = 24;
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, -0.35);
  wingShape.quadraticCurveTo(1.5, 0.5, 3.0, 0.12);
  wingShape.quadraticCurveTo(1.5, -0.25, 0, -0.9);
  wingShape.closePath();
  const birdWingGeom = new THREE.ShapeGeometry(wingShape);
  birdWingGeom.rotateX(-Math.PI * 0.5);
  disposables.push(birdWingGeom);
  const birdMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
  materials.push(birdMat);
  const birdMesh = new THREE.InstancedMesh(birdWingGeom, birdMat, birdCount * 2);
  birdMesh.frustumCulled = false;
  const birds = Array.from({ length: birdCount }, (_, i) => ({
    cx: (i < 12 ? -55 : 165) * S,
    cy: (i < 12 ? range(rng, 118, 168) : range(rng, 72, 128)) * S,
    cz: (i < 12 ? -62 : -22) * S,
    radius: range(rng, 42, 92) * S,
    speed: range(rng, 0.22, 0.38) * (i % 2 === 0 ? 1 : -1),
    phase: rng() * Math.PI * 2,
    flapSpeed: range(rng, 5.5, 8.2),
  }));
  group.add(birdMesh);

  // --- 7. Glowing Round Firefly Motes + Tapered Paper Sky Lanterns ---
  const moteCount = 220;
  const moteGeom = new THREE.OctahedronGeometry(0.75, 0);
  disposables.push(moteGeom);
  const moteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  materials.push(moteMat);
  const moteMesh = new THREE.InstancedMesh(moteGeom, moteMat, moteCount);
  moteMesh.frustumCulled = false;

  const lanternCount = 44;
  const lanternGeom = new THREE.CylinderGeometry(0.95, 0.58, 1.85, 6);
  disposables.push(lanternGeom);
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffdca0 });
  materials.push(lanternMat);
  const lanternMesh = new THREE.InstancedMesh(lanternGeom, lanternMat, lanternCount);
  lanternMesh.frustumCulled = false;
  const camAvoid = [
    new THREE.Vector3(148 * S, 52 * S, 54 * S),
    new THREE.Vector3(78 * S, 38 * S, 62 * S),
  ];
  const lanterns: Array<{ x: number; baseY: number; z: number; speed: number; phase: number }> = [];
  for (let tries = 0; tries < 240 && lanterns.length < lanternCount; tries++) {
    const a = rng() * Math.PI * 2;
    const rad = range(rng, 55 * S, 290 * S);
    const lx = Math.cos(a) * rad;
    const lz = Math.sin(a) * rad - 15 * S;
    const ly = range(rng, 32 * S, 140 * S);
    if (camAvoid.some((cp) => Math.hypot(lx - cp.x, ly - cp.y, lz - cp.z) < 58 * S)) continue;
    lanterns.push({
      x: lx,
      baseY: ly,
      z: lz,
      speed: range(rng, 0.4, 0.85),
      phase: rng() * Math.PI * 2,
    });
  }
  lanternMesh.count = lanterns.length;
  group.add(lanternMesh);

  interface MoteData {
    cx: number;
    cy: number;
    cz: number;
    radius: number;
    speed: number;
    phase: number;
    scale: number;
  }
  const motes: MoteData[] = [];
  const moteColor = new THREE.Color();
  for (let i = 0; i < moteCount; i++) {
    const pal = CRYSTAL_PALETTES[i % CRYSTAL_PALETTES.length];
    moteColor.setHex(pal.mid);
    moteMesh.setColorAt(i, moteColor);
    const a = rng() * Math.PI * 2;
    const rad = range(rng, 25 * S, 340 * S);
    motes.push({
      cx: Math.cos(a) * rad,
      cy: range(rng, -35 * S, 115 * S),
      cz: Math.sin(a) * rad - 25 * S,
      radius: range(rng, 4, 14) * S,
      speed: range(rng, 0.35, 0.95),
      phase: rng() * Math.PI * 2,
      scale: range(rng, 0.55, 1.45),
    });
  }
  if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;
  group.add(moteMesh);

  // --- 8. Batch Collected Stylized Geometries into 4 Spatial Quadrants for Fast Frustum Culling! ---
  const _centerTmp = new THREE.Vector3();
  const _boxTmp = new THREE.Box3();
  const batchByQuadrant = (name: string, geoms: THREE.BufferGeometry[], mat: THREE.Material) => {
    const buckets: THREE.BufferGeometry[][] = [[], [], [], []];
    for (const g of geoms) {
      g.computeBoundingBox();
      let q = 0;
      if (g.boundingBox) {
        _boxTmp.copy(g.boundingBox).getCenter(_centerTmp);
        q = (_centerTmp.x >= 0 ? 1 : 0) + (_centerTmp.z >= 0 ? 2 : 0);
      }
      buckets[q].push(g);
    }
    for (let q = 0; q < 4; q++) {
      if (buckets[q].length === 0) continue;
      const merged = buckets[q].length === 1 ? buckets[q][0] : mergeGeometries(buckets[q], false);
      if (buckets[q].length > 1) buckets[q].forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      disposables.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${name}_Q${q}`;
      group.add(mesh);
    }
  };

  batchByQuadrant('StylizedSolidBatch', collectors.solid, solidMat);
  batchByQuadrant('StylizedCrystalBatch', collectors.crystal, crystalMat);
  batchByQuadrant('StylizedWaterBatch', collectors.water, waterPoolMat);
  batchByQuadrant('StylizedOutlineBatch', collectors.outline, outlineMat);

  // Batch clouds into 3 gentle drift bands
  const cloudBands: Array<{ geoms: THREE.BufferGeometry[]; meshes: THREE.Mesh[]; speed: number }> = [
    { geoms: [], meshes: [], speed: 1.15 },
    { geoms: [], meshes: [], speed: 1.8 },
    { geoms: [], meshes: [], speed: 2.55 },
  ];
  group.updateMatrixWorld(true);
  cloudEntries.forEach((entry, idx) => {
    const band = cloudBands[idx % 3];
    const g = entry.mesh.geometry.clone();
    g.applyMatrix4(entry.mesh.matrixWorld);
    band.geoms.push(g);
    band.meshes.push(entry.mesh);
  });
  cloudEntries.length = 0;
  for (let b = 0; b < cloudBands.length; b++) {
    const band = cloudBands[b];
    if (band.geoms.length === 0) continue;
    const merged = mergeGeometries(band.geoms, false);
    band.geoms.forEach((g) => g.dispose());
    if (!merged) continue;
    merged.computeBoundingSphere();
    disposables.push(merged);
    for (const m of band.meshes) m.parent?.remove(m);
    const mesh = new THREE.Mesh(merged, cloudMat);
    mesh.name = `CloudBand_${b}`;
    group.add(mesh);
    cloudEntries.push({ mesh, baseX: 0, speed: band.speed });
  }

  // Batch floating crystal spires into 3 gentle levitation groups
  const spireBands: Array<{
    rockGeoms: THREE.BufferGeometry[];
    crysGeoms: THREE.BufferGeometry[];
    objs: THREE.Object3D[];
    phase: number;
    speed: number;
  }> = [
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 0.0, speed: 0.65 },
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 2.1, speed: 0.85 },
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 4.2, speed: 1.05 },
  ];
  animatedSpires.forEach((s, idx) => {
    const band = spireBands[idx % 3];
    band.objs.push(s.obj);
    s.obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const g = child.geometry.clone();
      g.applyMatrix4(child.matrixWorld);
      if (child.material === crystalMat) band.crysGeoms.push(g);
      else band.rockGeoms.push(g);
    });
  });
  animatedSpires.length = 0;
  for (let b = 0; b < spireBands.length; b++) {
    const band = spireBands[b];
    for (const o of band.objs) o.parent?.remove(o);
    const bGroup = new THREE.Group();
    bGroup.name = `FloatingSpiresBand_${b}`;
    if (band.rockGeoms.length > 0) {
      const m = mergeGeometries(band.rockGeoms, false);
      band.rockGeoms.forEach((g) => g.dispose());
      if (m) {
        m.computeBoundingSphere();
        disposables.push(m);
        bGroup.add(new THREE.Mesh(m, solidMat));
      }
    }
    if (band.crysGeoms.length > 0) {
      const m = mergeGeometries(band.crysGeoms, false);
      band.crysGeoms.forEach((g) => g.dispose());
      if (m) {
        m.computeBoundingSphere();
        disposables.push(m);
        bGroup.add(new THREE.Mesh(m, crystalMat));
      }
    }
    group.add(bGroup);
    animatedSpires.push({ obj: bGroup, baseY: 0, phase: band.phase, speed: band.speed, spin: 0 });
  }

  // Zero-GC animation scratch helpers
  const _mat4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _euler = new THREE.Euler();

  const update = (time: number) => {
    waterfallShaderMat.uniforms.uTime.value = time;

    // Gracefully counter-rotate the Central Sanctum's tilted halo rings
    haloRingA.rotation.y = time * 0.24;
    haloRingB.rotation.y = -time * 0.19;
    haloRingB.rotation.x = Math.sin(time * 0.22) * 0.2;

    for (let i = 0; i < animatedSpires.length; i++) {
      const s = animatedSpires[i];
      s.obj.position.y = s.baseY + Math.sin(time * s.speed + s.phase) * 2.6;
    }

    for (let i = 0; i < cloudEntries.length; i++) {
      const c = cloudEntries[i];
      c.mesh.position.x = Math.sin(time * 0.045 * c.speed + i * 2.1) * 28;
    }

    if (splashParticles.length > 0) {
      for (let i = 0; i < splashParticles.length; i++) {
        const p = splashParticles[i];
        const t = (p.phase + time * p.speed) % 1;
        _pos.set(
          p.lip.x + p.lateral + Math.sin(time * 2 + i) * 0.85,
          p.lip.y - t * p.drop,
          p.lip.z + p.outward + t * 2.8
        );
        const s = p.scale * (1 - t * 0.45);
        _scale.set(s, s * 1.35, s);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);
        splashMesh.setMatrixAt(i, _mat4);
      }
      splashMesh.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < mistData.length; i++) {
        const md = mistData[i];
        const bob = Math.sin(time * 1.15 + md.phase);
        _pos.set(md.base.x + md.ox, md.base.y + bob * 3.0, md.base.z + md.oz);
        const s = md.scale * (0.92 + 0.18 * bob);
        _scale.set(s * 1.25, s * 0.78, s * 1.15);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);
        mistMesh.setMatrixAt(i, _mat4);
      }
      mistMesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < birds.length; i++) {
      const b = birds[i];
      const angle = b.phase + time * b.speed;
      const bx = b.cx + Math.cos(angle) * b.radius;
      const bz = b.cz + Math.sin(angle) * b.radius;
      const by = b.cy + Math.sin(time * 1.2 + b.phase) * 4;
      const heading = angle + (b.speed > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      const flap = Math.sin(time * b.flapSpeed + b.phase) * 0.62;

      for (let w = 0; w < 2; w++) {
        const side = w === 0 ? -1 : 1;
        _euler.set(0, -heading, side * flap, 'YXZ');
        _quat.setFromEuler(_euler);
        _pos.set(bx, by, bz);
        _scale.set(side, 1, 1);
        _mat4.compose(_pos, _quat, _scale);
        birdMesh.setMatrixAt(i * 2 + w, _mat4);
      }
    }
    birdMesh.instanceMatrix.needsUpdate = true;

    _quat.identity();
    for (let i = 0; i < lanterns.length; i++) {
      const ln = lanterns[i];
      const swayX = Math.sin(time * 0.6 + ln.phase) * 3.2;
      const swayY = Math.sin(time * ln.speed + ln.phase) * 5.2;
      _pos.set(ln.x + swayX, ln.baseY + swayY, ln.z);
      _scale.set(1, 1, 1);
      _mat4.compose(_pos, _quat, _scale);
      lanternMesh.setMatrixAt(i, _mat4);
    }
    lanternMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      _pos.set(
        m.cx + Math.cos(time * m.speed + m.phase) * m.radius,
        m.cy + Math.sin(time * m.speed * 1.4 + m.phase) * 4.5,
        m.cz + Math.sin(time * m.speed + m.phase) * m.radius
      );
      const pulse = 0.72 + 0.34 * Math.sin(time * 2.5 + m.phase);
      const s = m.scale * pulse;
      _scale.set(s, s, s);
      _mat4.compose(_pos, _quat, _scale);
      moteMesh.setMatrixAt(i, _mat4);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  };

  const applyMood = (mood: LightingMood) => {
    const cfg = LIGHTING_MOODS[mood];
    const isRain = mood === 'rainforest';
    cloudMat.color.setHex(cfg.cloudTint);
    seaMat.color.setHex(cfg.cloudTint).multiplyScalar(mood === 'daybreak' ? 0.94 : isRain ? 0.78 : 0.88);
    crystalGlowUniform.value = cfg.crystalEmissive;
    waterfallShaderMat.uniforms.uGlow.value = cfg.waterfallGlow;
    glowVeilMat.uniforms.uOpacity.value =
      mood === 'daybreak' ? 0.14 : mood === 'starlight' ? 0.36 : isRain ? 0.3 : 0.24;
    waterGlowUniform.value = cfg.waterfallGlow * (isRain ? 0.78 : 0.68);
    outlineMat.color.setHex(cfg.outlineColor);
    rimColorUniform.value.setHex(cfg.rimTint);
    rimStrengthUniform.value = mood === 'daybreak' ? 0.16 : mood === 'starlight' ? 0.32 : 0.24;
    beamMat.uniforms.uColor.value.setHex(
      mood === 'daybreak'
        ? 0xfff0d0
        : mood === 'starlight'
          ? 0x52d1ff
          : isRain
            ? 0x8ef5c8
            : 0xffd0b5
    );
    beamMat.uniforms.uOpacity.value =
      mood === 'daybreak' ? 0.065 : mood === 'starlight' ? 0.075 : isRain ? 0.11 : 0.095;
    lanternMat.color.setHex(mood === 'daybreak' ? 0xffe0a8 : isRain ? 0xbeffa8 : 0xffca68);
    birdMat.color.setHex(mood === 'starlight' ? 0xc8ebff : isRain ? 0xdfffee : 0xffffff);
    const ptMul = mood === 'daybreak' ? 0.45 : mood === 'starlight' ? 1.35 : isRain ? 1.2 : 1.0;
    for (let i = 0; i < pointLights.length; i++) {
      pointLights[i].intensity = ptDefs[i].intensity * ptMul;
    }
  };

  update(0);

  const archEntry = sampleTrackAt(0.546);
  const archMid = sampleTrackAt(0.584);

  const anchors: ScenicAnchors = {
    sanctumPos: new THREE.Vector3(-55 * S, 78 * S, -62 * S),
    waterfallCamPos: new THREE.Vector3(78 * S, 38 * S, 62 * S),
    waterfallTarget: new THREE.Vector3(176 * S, 22 * S, -20 * S),
    overpassCamPos: new THREE.Vector3(148 * S, 52 * S, 54 * S),
    overpassTarget: new THREE.Vector3(22 * S, 20 * S, -18 * S),
    archCamPos: new THREE.Vector3(
      archEntry.position.x + archEntry.normal.x * 7.8,
      archEntry.position.y + archEntry.normal.y * 7.8,
      archEntry.position.z + archEntry.normal.z * 7.8
    ),
    archTarget: new THREE.Vector3(
      archMid.position.x + archMid.normal.x * 6.8,
      archMid.position.y + archMid.normal.y * 6.8,
      archMid.position.z + archMid.normal.z * 6.8
    ),
  };

  return {
    group,
    anchors,
    applyMood,
    update,
    dispose: () => {
      toonGrad.dispose();
      disposables.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
