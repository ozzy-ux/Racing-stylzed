import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSeededRandom, fbm2D, range } from './seededRandom';
import { GLACIER_MOODS, GlacierMood } from './glacierSky';
import {
  applySolidVertexColor,
  applyVertexGradient,
  createSmoothOutlineGeometry,
  createStylizedMaterial,
  createToonGradientMap,
  prepForVertexBatch,
  warpWonkyGeometry,
} from './stylizedGeo';
import {
  getGlacierTrackMetadata,
  getNearestGlacierTrackInfo,
  GLACIER_GAP_JUMP,
  GLACIER_START_T,
  GLACIER_TUNNEL_RANGE,
  minGlacierTrackHorizClearance,
  sampleGlacierTrackAt,
} from './glacierTrackMath';

export interface GlacierAnchors {
  overviewPos: THREE.Vector3;
  overviewTarget: THREE.Vector3;
  outpostPos: THREE.Vector3;
  outpostTarget: THREE.Vector3;
  lagoonPos: THREE.Vector3;
  lagoonTarget: THREE.Vector3;
  jumpPos: THREE.Vector3;
  jumpTarget: THREE.Vector3;
  iceCavePos: THREE.Vector3;
  iceCaveTarget: THREE.Vector3;
  shipwreckPos: THREE.Vector3;
  shipwreckTarget: THREE.Vector3;
}

export interface GlacierWorldResult {
  group: THREE.Group;
  anchors: GlacierAnchors;
  applyMood: (mood: GlacierMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const LAGOON_CENTER = { x: 18, z: -20 };
const ICE_LEVEL = 0;

interface GlacierCollectors {
  solid: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
  outline: THREE.BufferGeometry[];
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

/**
 * Analytical grounded heightfield for the Boreal Ridge glacier basin & surrounding alpine peaks.
 * Carves a wide flat frozen ice lagoon in the center (y < 0 so y=0 ice sheet shines through!)
 * and rises into dramatic faceted snow ridges & towering distant glacial horns.
 */
export function getGlacierHeight(x: number, z: number): number {
  const dx = x - LAGOON_CENTER.x;
  const dz = z - LAGOON_CENTER.z;
  const rC = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx);

  const angWarp = (fbm2D(Math.cos(ang) * 1.6 + 2.1, Math.sin(ang) * 1.6 - 1.4, 2, 409) - 0.5) * 85;
  const rW = rC + angWarp * THREE.MathUtils.smoothstep(rC, 120, 620);

  // Broad central frozen lagoon bowl (below y=0 so glassy ice surface forms cleanly)
  const lagoonFloor = -18 + Math.exp(-Math.pow(rC / 82, 2)) * 24; // Small central pressure-ridge ice shelf cradling the shipwreck!

  // Snow-covered shoreline & broad rolling glacier bench surrounding the circuit
  const shoreLift = THREE.MathUtils.smoothstep(rW, 255, 390) * 26;
  const benchNoise = (fbm2D(x * 0.0042, z * 0.0042, 3, 513) - 0.5) * 20;

  // Towering serrated alpine mountain amphitheater rising behind the outer track perimeter
  const rimLift = THREE.MathUtils.smoothstep(rW, 430, 880) * 195;
  const peaks =
    Math.pow(Math.abs(Math.sin(ang * 4.5 + 0.4)), 1.6) * THREE.MathUtils.smoothstep(rW, 480, 980) * 115 +
    (fbm2D(x * 0.0024 + 5.1, z * 0.0024 - 3.7, 3, 617) - 0.35) * THREE.MathUtils.smoothstep(rW, 410, 850) * 145;

  // Distant polar massif fade
  const horizonMtn =
    Math.max(0, fbm2D(x * 0.0014, z * 0.0014, 3, 733) - 0.25) * THREE.MathUtils.smoothstep(rW, 820, 1450) * 220;

  let h = lagoonFloor + shoreLift + benchNoise * THREE.MathUtils.smoothstep(rW, 230, 420) + rimLift + peaks + horizonMtn;

  // Smooth roadbed grading: keep terrain safely clear underneath the road deck and carved low under the crevasse jump
  const info = getNearestGlacierTrackInfo(x, z);
  const clearZone = THREE.MathUtils.smoothstep(info.edgeDist, 6, 46);
  const targetMax = info.roadY - 7.5;
  if (clearZone < 1 && h > targetMax) {
    h = THREE.MathUtils.lerp(targetMax, h, clearZone);
  }
  return h;
}

const ICE_LAGOON_VERT = `
  varying vec3 vWorldPos;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ICE_LAGOON_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float crackLine(vec2 p) {
    float n = abs(noise(p) - 0.5);
    return 1.0 - smoothstep(0.008, 0.048, n);
  }

  void main() {
    vec2 p = vWorldPos.xz * 0.018;
    float n1 = noise(p * 1.4);
    float n2 = noise(p * 3.8 + 4.2);
    float snowPatch = smoothstep(0.56, 0.80, n1 * 0.65 + n2 * 0.35);

    // Crisp glacial ice fracture cracks catching subsurface cyan light
    float c1 = crackLine(p * 2.1 + vec2(n1 * 0.5, n2 * 0.4));
    float c2 = crackLine(p * 4.4 - vec2(n2 * 0.6, n1 * 0.5));
    float cracks = max(c1, c2 * 0.7);

    // Subtle moving aurora sheen gliding across the glossy frozen lagoon
    float sheen = 0.5 + 0.5 * sin(vWorldPos.x * 0.014 + vWorldPos.z * 0.011 + uTime * 0.35);
    vec3 deepIce = vec3(0.07, 0.28, 0.48);
    vec3 clearIce = vec3(0.28, 0.68, 0.86);
    vec3 frostSnow = vec3(0.76, 0.88, 0.96);
    vec3 auroraTint = mix(vec3(0.16, 0.92, 0.78), vec3(0.52, 0.62, 1.0), sheen);

    vec3 col = mix(deepIce, clearIce, n1 * 0.75 + 0.15);
    col = mix(col, frostSnow, snowPatch * 0.58);
    col += auroraTint * (0.14 + 0.10 * sheen) * uGlow * (1.0 - snowPatch * 0.6);
    col += vec3(0.72, 0.98, 1.0) * cracks * 0.68 * uGlow;

    // Distance radial fog matching scene FogExp2
    float dist = length(cameraPosition - vWorldPos);
    float fogF = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function stampIcebergCluster(
  col: GlacierCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number
): void {
  const rng = createSeededRandom(seed);
  const count = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < count; i++) {
    const h = (i === 0 ? range(rng, 22, 34) : range(rng, 10, 20)) * scale;
    const rTop = range(rng, 2.4, 5.2) * scale;
    const rBot = rTop * range(rng, 1.45, 2.1);
    const raw = new THREE.CylinderGeometry(rTop, rBot, h, 5, 2);
    raw.translate(0, h * 0.5 - 4 * scale, 0);
    const shard = warpWonkyGeometry(raw, {
      seed: seed + i * 17,
      leanX: range(rng, -0.22, 0.22),
      leanZ: range(rng, -0.22, 0.22),
      jitter: 0.95 * scale,
      pinBottom: false,
    });
    raw.dispose();
    applyVertexGradient(shard, 0x16557d, 0x4fb8e0, 0xd8f5ff, { seed: seed + i * 19, directionalWarmth: 0.14 });
    const ox = i === 0 ? 0 : Math.cos((i / (count - 1)) * Math.PI * 2 + seed) * rBot * 0.85;
    const oz = i === 0 ? 0 : Math.sin((i / (count - 1)) * Math.PI * 2 + seed) * rBot * 0.85;
    const m = new THREE.Matrix4()
      .copy(worldMat)
      .multiply(new THREE.Matrix4().makeTranslation(ox, 0, oz))
      .multiply(new THREE.Matrix4().makeRotationY(rng() * Math.PI * 2));
    pushGeom(col.solid, shard, m, i === 0 ? col.outline : undefined, 0.34 * scale);
  }
}

function stampSnowPine(
  col: GlacierCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number
): void {
  const rng = createSeededRandom(seed);
  const trunkH = range(rng, 4.5, 6.2) * scale;
  const tRaw = new THREE.CylinderGeometry(0.42 * scale, 0.78 * scale, trunkH, 5, 1);
  tRaw.translate(0, trunkH * 0.5 - 1.0 * scale, 0);
  applySolidVertexColor(tRaw, 0x42302c, 0.05, seed + 1);
  pushGeom(col.solid, tRaw, worldMat);

  for (let tier = 0; tier < 3; tier++) {
    const r = (4.8 - tier * 1.15) * scale;
    const h = (5.6 - tier * 0.5) * scale;
    const y = trunkH * 0.72 + tier * 3.1 * scale;
    // Deep spruce foliage skirt
    const coneRaw = new THREE.ConeGeometry(r, h, 6, 1);
    coneRaw.translate(0, h * 0.5, 0);
    const cone = warpWonkyGeometry(coneRaw, { seed: seed + 10 + tier, jitter: 0.35 * scale, pinBottom: false });
    coneRaw.dispose();
    applyVertexGradient(cone, 0x163842, 0x265c66, 0x427d82, { seed: seed + 12 + tier });
    pushGeom(col.solid, cone, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, y, 0)));

    // Crisp thick snow cap draped cleanly over upper half of each pine tier
    const capRaw = new THREE.ConeGeometry(r * 0.78, h * 0.62, 6, 1);
    capRaw.translate(0, h * 0.72, 0);
    applyVertexGradient(capRaw, 0xa8d4eb, 0xd8f0ff, 0xffffff, { seed: seed + 20 + tier });
    pushGeom(col.solid, capRaw, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, y + 0.15 * scale, 0)));
  }
}

function stampExpeditionPod(
  col: GlacierCollectors,
  worldMat: THREE.Matrix4,
  scale: number,
  seed: number
): void {
  // Grounded snow plinth
  const plinth = new THREE.BoxGeometry(10.5 * scale, 4.5 * scale, 16.5 * scale);
  applyVertexGradient(plinth, 0x2c4259, 0x567a99, 0x8fb8d6, { seed: seed + 1 });
  pushGeom(col.solid, plinth, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, -0.5 * scale, 0)), col.outline, 0.24 * scale);

  // Bright safety-orange polar expedition research container (crisp pop against snow!)
  const body = new THREE.BoxGeometry(8.2 * scale, 4.8 * scale, 13.8 * scale);
  applyVertexGradient(body, 0xa83814, 0xf26419, 0xff9f45, { seed: seed + 2 });
  pushGeom(col.solid, body, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, 3.8 * scale, 0)), col.outline, 0.22 * scale);

  // Snow-crusted rounded white roof cap
  const roof = new THREE.BoxGeometry(8.8 * scale, 1.3 * scale, 14.4 * scale);
  applyVertexGradient(roof, 0xbad9eb, 0xe8f6ff, 0xffffff, { seed: seed + 3 });
  pushGeom(col.solid, roof, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, 6.6 * scale, 0)));

  // Warm illuminated station windows
  for (const wz of [-4.0, 0, 4.0]) {
    const win = new THREE.BoxGeometry(8.5 * scale, 1.6 * scale, 2.2 * scale);
    applyVertexGradient(win, 0xff9a1f, 0xffe066, 0xfffbe6, { seed: seed + 10 + wz });
    pushGeom(col.glow, win, new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, 4.1 * scale, wz * scale)));
  }
}

function buildPolarCloud(radius: number, seed: number, mat: THREE.Material, disposables: THREE.BufferGeometry[]): THREE.Mesh {
  const rng = createSeededRandom(seed);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.DodecahedronGeometry(radius * range(rng, 0.48, 0.92), 1);
    g.scale(range(rng, 1.3, 1.9), range(rng, 0.34, 0.52), range(rng, 0.9, 1.3));
    g.translate((i - 1.5) * radius * 0.65, range(rng, -radius * 0.1, radius * 0.14), range(rng, -radius * 0.3, radius * 0.3));
    parts.push(prepForVertexBatch(g));
    g.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  applyVertexGradient(merged, 0x628fb0, 0xbedbf0, 0xffffff, { seed });
  disposables.push(merged);
  return new THREE.Mesh(merged, mat);
}

export function buildGlacierWorld(options?: { isMobile?: boolean }): GlacierWorldResult {
  const isMobile = options?.isMobile ?? false;
  const group = new THREE.Group();
  group.name = 'GlacierWorld';

  const disposables: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const toonGrad = createToonGradientMap([118, 194, 255]);
  const rimColorUniform = { value: new THREE.Color(0x66ffdf) };
  const rimStrengthUniform = { value: 0.28 };
  const glowUniform = { value: 1.2 };

  const solidMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    rimColor: rimColorUniform,
    rimStrength: rimStrengthUniform,
  });
  const glowMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: glowUniform,
  });
  const outlineMat = new THREE.MeshBasicMaterial({
    color: GLACIER_MOODS.aurora_night.outlineColor,
    side: THREE.BackSide,
  });
  const cloudMat = new THREE.MeshLambertMaterial({
    color: GLACIER_MOODS.aurora_night.cloudTint,
    vertexColors: true,
  });
  const iceLagoonMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.2 },
      uFogColor: { value: new THREE.Color(GLACIER_MOODS.aurora_night.fogColor) },
      uFogDensity: { value: GLACIER_MOODS.aurora_night.fogDensity },
    },
    vertexShader: ICE_LAGOON_VERT,
    fragmentShader: ICE_LAGOON_FRAG,
  });
  materials.push(solidMat, glowMat, outlineMat, cloudMat, iceLagoonMat);

  const collectors: GlacierCollectors = { solid: [], glow: [], outline: [] };

  // --- 1. Continuous Grounded Snow & Alpine Glacier Terrain Mesh (r = 1650m) ---
  {
    const segs = isMobile ? 96 : 132;
    const terrain = new THREE.PlaneGeometry(3300, 3300, segs, segs);
    terrain.rotateX(-Math.PI * 0.5);
    const pos = terrain.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, getGlacierHeight(x, z));
    }
    terrain.computeVertexNormals();
    const nrm = terrain.getAttribute('normal') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const cDeepIce = new THREE.Color(0x164a70);
    const cIceSlope = new THREE.Color(0x3a7da6);
    const cSlateRock = new THREE.Color(0x364d66);
    const cSnow = new THREE.Color(0xdcf0ff);
    const cPeakSnow = new THREE.Color(0xffffff);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const ny = nrm.getY(i);
      const steep = 1 - Math.max(0, Math.min(1, ny));
      if (y < 2.5) {
        tmp.copy(cDeepIce).lerp(cIceSlope, THREE.MathUtils.smoothstep(y, -14, 2.5));
      } else if (steep > 0.36) {
        tmp.copy(cSlateRock).lerp(cIceSlope, THREE.MathUtils.smoothstep(steep, 0.36, 0.65) * 0.45);
      } else {
        tmp.copy(cSnow).lerp(cPeakSnow, THREE.MathUtils.smoothstep(y, 28, 175));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    terrain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    disposables.push(terrain);
    const terrainMesh = new THREE.Mesh(terrain, solidMat);
    terrainMesh.name = 'GlacierTerrain';
    group.add(terrainMesh);
  }

  // --- 2. Shimmering Frozen Ice Lagoon Surface (y = 0) ---
  {
    const lakePlane = new THREE.PlaneGeometry(2200, 2200, 1, 1);
    lakePlane.rotateX(-Math.PI * 0.5);
    disposables.push(lakePlane);
    const lagoon = new THREE.Mesh(lakePlane, iceLagoonMat);
    lagoon.position.y = ICE_LEVEL;
    lagoon.name = 'FrozenIceLagoon';
    group.add(lagoon);
  }

  // --- 3. Hero Centerpiece: Wedged Research Icebreaker Shipwreck & Rotating Polar Radar Dish ---
  const radarDishGroup = new THREE.Group();
  {
    const sx = LAGOON_CENTER.x;
    const sz = LAGOON_CENTER.z;
    // Dramatic tilted shipwreck orientation wedged upward through fractured blue ice
    const shipMat = new THREE.Matrix4()
      .makeTranslation(sx, 14, sz)
      .multiply(new THREE.Matrix4().makeRotationY(-0.55))
      .multiply(new THREE.Matrix4().makeRotationZ(0.24))
      .multiply(new THREE.Matrix4().makeRotationX(-0.18));

    // Massive dark-navy & ice-crusted lower hull + bow wedge
    const hullRaw = new THREE.BoxGeometry(28, 22, 118, 2, 2, 4);
    applyVertexGradient(hullRaw, 0x0d2136, 0x1e405e, 0xd9561a, { seed: 3001 });
    pushGeom(collectors.solid, hullRaw, shipMat, collectors.outline, 0.52);

    const bowRaw = new THREE.ConeGeometry(20, 48, 4, 1);
    bowRaw.rotateY(Math.PI * 0.25);
    bowRaw.rotateX(-Math.PI * 0.5);
    bowRaw.scale(0.95, 0.85, 1.0);
    applyVertexGradient(bowRaw, 0x102840, 0xd9521a, 0xff8c42, { seed: 3005 });
    pushGeom(
      collectors.solid,
      bowRaw,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 2, -78)),
      collectors.outline,
      0.52
    );

    // Crisp white stepped bridge superstructure perched aft
    const bridge1 = new THREE.BoxGeometry(24, 18, 36);
    applyVertexGradient(bridge1, 0x9abed4, 0xdcf0ff, 0xffffff, { seed: 3010 });
    pushGeom(
      collectors.solid,
      bridge1,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 19, 26)),
      collectors.outline,
      0.42
    );
    const bridge2 = new THREE.BoxGeometry(27, 9, 18);
    applyVertexGradient(bridge2, 0xbad9eb, 0xe8f6ff, 0xffffff, { seed: 3012 });
    pushGeom(
      collectors.solid,
      bridge2,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 31, 22)),
      collectors.outline,
      0.34
    );
    // Warm glowing polar bridge windows (gorgeous warm contrast against icy blues!)
    for (const wx of [-8, 0, 8]) {
      const winRaw = new THREE.BoxGeometry(5.6, 3.6, 18.8);
      applyVertexGradient(winRaw, 0xff9f1c, 0xffe066, 0xfffce0, { seed: 3015 + wx });
      pushGeom(
        collectors.glow,
        winRaw,
        new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(wx, 31.2, 22))
      );
    }

    // Rescue-orange funnel smokestack behind bridge
    const funnel = new THREE.CylinderGeometry(4.2, 5.2, 18, 8, 1);
    applyVertexGradient(funnel, 0x9e3214, 0xf26419, 0xffa64d, { seed: 3020 });
    pushGeom(
      collectors.solid,
      funnel,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 32, 42)),
      collectors.outline,
      0.36
    );

    // Tall communications mast + beacon atop bridge
    const mast = new THREE.CylinderGeometry(0.9, 2.2, 34, 6, 1);
    mast.translate(0, 17, 0);
    applyVertexGradient(mast, 0x3b5873, 0xa8c8db, 0xffffff, { seed: 3025 });
    pushGeom(
      collectors.solid,
      mast,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 35, 22))
    );
    const beacon = new THREE.OctahedronGeometry(2.6, 0);
    applyVertexGradient(beacon, 0xff4500, 0xffa624, 0xfff3b0, { seed: 3028 });
    pushGeom(
      collectors.glow,
      beacon,
      new THREE.Matrix4().copy(shipMat).multiply(new THREE.Matrix4().makeTranslation(0, 70, 22))
    );

    // Giant slowly rotating parabolic polar research radar dish!
    const dishWorldPos = new THREE.Vector3(0, 56, 22).applyMatrix4(shipMat);
    radarDishGroup.position.copy(dishWorldPos);
    const dishRaw = new THREE.SphereGeometry(12, 14, 8, 0, Math.PI * 2, 0, 1.15);
    dishRaw.rotateX(Math.PI * 0.5);
    applyVertexGradient(dishRaw, 0x8fb8d6, 0xdcf0ff, 0xffffff, { seed: 3030 });
    disposables.push(dishRaw);
    const dishMesh = new THREE.Mesh(dishRaw, solidMat);
    dishMesh.material = solidMat.clone();
    (dishMesh.material as THREE.MeshToonMaterial).side = THREE.DoubleSide;
    materials.push(dishMesh.material as THREE.Material);
    const feedRaw = new THREE.CylinderGeometry(0.6, 0.9, 10, 6, 1);
    feedRaw.rotateX(Math.PI * 0.5);
    feedRaw.translate(0, 0, 6);
    applyVertexGradient(feedRaw, 0xff5a1f, 0xff9f1c, 0xfff5b0, { seed: 3032 });
    disposables.push(feedRaw);
    const feedMesh = new THREE.Mesh(feedRaw, glowMat);
    radarDishGroup.add(dishMesh, feedMesh);
    radarDishGroup.rotation.x = -0.35;
    group.add(radarDishGroup);

    // Massive jagged cyan glacial ice shards locking the shipwreck bow & flanks!
    const shardAngles = [0.2, 1.1, 2.3, 3.1, 4.1, 5.2];
    shardAngles.forEach((a, idx) => {
      const m = new THREE.Matrix4()
        .makeTranslation(sx + Math.cos(a) * 44, -2, sz + Math.sin(a) * 52)
        .multiply(new THREE.Matrix4().makeRotationY(a));
      stampIcebergCluster(collectors, m, 1.45 + (idx % 2) * 0.45, 3100 + idx * 31);
    });
  }

  // --- 4. Spinning White & Safety-Orange Polar Wind Turbines on High Ridges ---
  const turbineRotors: Array<{ group: THREE.Group; speed: number; phase: number }> = [];
  const turbineSpots = [
    { x: -240, z: -310, s: 1.25 },
    { x: -95, z: -395, s: 1.38 },
    { x: 185, z: -375, s: 1.2 },
    { x: 430, z: -215, s: 1.3 },
    { x: -395, z: 195, s: 1.18 },
    { x: 435, z: 285, s: 1.12 },
  ];
  const bladeRaw = new THREE.BoxGeometry(2.1, 26, 0.75);
  bladeRaw.translate(0, 12.5, 0);
  applyVertexGradient(bladeRaw, 0xd8f0ff, 0xffffff, 0xf26419, { seed: 3400 });
  disposables.push(bladeRaw);
  turbineSpots.forEach((ts, idx) => {
    if (minGlacierTrackHorizClearance(ts.x, ts.z) < 22) return;
    const baseY = getGlacierHeight(ts.x, ts.z);
    const poleH = 44 * ts.s;
    const poleRaw = new THREE.CylinderGeometry(1.1 * ts.s, 2.5 * ts.s, poleH + 10, 7, 1);
    poleRaw.translate(0, (poleH - 10) * 0.5, 0);
    applyVertexGradient(poleRaw, 0xbad9eb, 0xebf7ff, 0xffffff, { seed: 3410 + idx });
    pushGeom(collectors.solid, poleRaw, new THREE.Matrix4().makeTranslation(ts.x, baseY, ts.z), collectors.outline, 0.28);

    const nacelle = new THREE.BoxGeometry(3.8 * ts.s, 3.8 * ts.s, 7.6 * ts.s);
    applyVertexGradient(nacelle, 0xc2dceb, 0xf26419, 0xffffff, { seed: 3420 + idx });
    pushGeom(collectors.solid, nacelle, new THREE.Matrix4().makeTranslation(ts.x, baseY + poleH, ts.z));

    const rotor = new THREE.Group();
    rotor.position.set(ts.x, baseY + poleH, ts.z + 4.0 * ts.s);
    rotor.scale.setScalar(ts.s);
    for (let b = 0; b < 3; b++) {
      const bm = new THREE.Mesh(bladeRaw, solidMat);
      bm.rotation.z = (b / 3) * Math.PI * 2;
      rotor.add(bm);
    }
    group.add(rotor);
    turbineRotors.push({ group: rotor, speed: 1.05 + (idx % 3) * 0.22, phase: idx * 1.4 });
  });

  // --- 5. Scattered Polar Expedition Pods, Icebergs, & Snow-Laden Pines (strictly clear of road!) ---
  const rng = createSeededRandom(4401);
  // Orange research containers grouped near outpost & ice lagoon shore
  const podSpots = [
    { x: -120, z: 220, r: 0.4 },
    { x: 115, z: 215, r: -0.35 },
    { x: -245, z: -205, r: 1.1 },
    { x: 245, z: -215, r: -0.9 },
  ];
  podSpots.forEach((ps, idx) => {
    if (minGlacierTrackHorizClearance(ps.x, ps.z) < 20) return;
    const py = Math.max(ICE_LEVEL + 0.5, getGlacierHeight(ps.x, ps.z));
    const m = new THREE.Matrix4().makeTranslation(ps.x, py, ps.z).multiply(new THREE.Matrix4().makeRotationY(ps.r));
    stampExpeditionPod(collectors, m, 1.15, 4500 + idx * 17);
  });

  // Iceberg serac clusters scattered across frozen lagoon & shoreline
  const bergCount = isMobile ? 26 : 46;
  for (let i = 0; i < bergCount; i++) {
    const a = rng() * Math.PI * 2;
    const rad = i < 16 ? range(rng, 92, 230) : range(rng, 320, 620);
    const bx = LAGOON_CENTER.x + Math.cos(a) * rad;
    const bz = LAGOON_CENTER.z + Math.sin(a) * rad;
    if (minGlacierTrackHorizClearance(bx, bz) < 24) continue;
    const by = Math.max(ICE_LEVEL - 1, getGlacierHeight(bx, bz));
    stampIcebergCluster(collectors, new THREE.Matrix4().makeTranslation(bx, by, bz), range(rng, 0.72, 1.55), 4700 + i * 23);
  }

  // Snow-laden alpine pine groves along the grounded snow benches
  const pineCount = isMobile ? 55 : 105;
  for (let i = 0; i < pineCount; i++) {
    const a = rng() * Math.PI * 2;
    const rad = range(rng, 290, 560);
    const tx = LAGOON_CENTER.x + Math.cos(a) * rad;
    const tz = LAGOON_CENTER.z + Math.sin(a) * rad;
    if (minGlacierTrackHorizClearance(tx, tz) < 18) continue;
    const ty = getGlacierHeight(tx, tz);
    if (ty < ICE_LEVEL + 3.5) continue;
    stampSnowPine(collectors, new THREE.Matrix4().makeTranslation(tx, ty, tz), range(rng, 0.85, 1.55), 5100 + i * 19);
  }

  // --- 6. Collapse Static World Meshes Into 3 Ultra-Fast Draw Calls ---
  if (collectors.solid.length > 0) {
    const m = mergeGeometries(collectors.solid, false)!;
    collectors.solid.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    disposables.push(m);
    const mesh = new THREE.Mesh(m, solidMat);
    mesh.name = 'GlacierWorldSolidBatch';
    group.add(mesh);
  }
  if (collectors.glow.length > 0) {
    const m = mergeGeometries(collectors.glow, false)!;
    collectors.glow.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    disposables.push(m);
    const mesh = new THREE.Mesh(m, glowMat);
    mesh.name = 'GlacierWorldGlowBatch';
    group.add(mesh);
  }
  if (collectors.outline.length > 0) {
    const m = mergeGeometries(collectors.outline, false)!;
    collectors.outline.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    disposables.push(m);
    const mesh = new THREE.Mesh(m, outlineMat);
    mesh.name = 'GlacierWorldOutlineBatch';
    group.add(mesh);
  }

  // --- 7. Billowing Polar Cloud Ring ---
  const cloudEntries: Array<{ mesh: THREE.Mesh; baseX: number; speed: number }> = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + range(rng, -0.08, 0.08);
    const dist = range(rng, 440, 860);
    const cx = Math.cos(a) * dist;
    const cz = Math.sin(a) * dist;
    const cloud = buildPolarCloud(range(rng, 36, 62), 6200 + i * 29, cloudMat, disposables);
    cloud.position.set(cx, range(rng, 185, 310), cz);
    cloud.rotation.y = rng() * Math.PI * 2;
    group.add(cloud);
    cloudEntries.push({ mesh: cloud, baseX: cx, speed: range(rng, 0.8, 2.2) });
  }

  // --- 8. Instanced Gently Falling Polar Snowflakes ---
  const snowCount = isMobile ? 220 : 480;
  const snowGeom = new THREE.OctahedronGeometry(0.62, 0);
  disposables.push(snowGeom);
  const snowMat = new THREE.MeshBasicMaterial({ color: GLACIER_MOODS.aurora_night.snowColor });
  materials.push(snowMat);
  const snowMesh = new THREE.InstancedMesh(snowGeom, snowMat, snowCount);
  snowMesh.frustumCulled = false;
  const snowData = Array.from({ length: snowCount }, () => ({
    x: range(rng, -480, 520),
    z: range(rng, -460, 480),
    topY: range(rng, 145, 240),
    fall: range(rng, 160, 230),
    speed: range(rng, 0.06, 0.14),
    phase: rng(),
    s: range(rng, 0.55, 1.35),
  }));
  group.add(snowMesh);

  // --- Scenic Camera Anchors Aligned to Boreal Ridge Landmarks ---
  const meta = getGlacierTrackMetadata();
  const outpostFrame = sampleGlacierTrackAt(GLACIER_START_T);
  const outpostBack = new THREE.Vector3(
    outpostFrame.position.x - outpostFrame.tangent.x * 68 + outpostFrame.binormal.x * 24,
    outpostFrame.position.y + 24,
    outpostFrame.position.z - outpostFrame.tangent.z * 68 + outpostFrame.binormal.z * 24
  );
  const lagoonFrame = sampleGlacierTrackAt(0.14);
  const jumpFrame = sampleGlacierTrackAt(GLACIER_GAP_JUMP.gapStartT);
  const cavePortalFrame = sampleGlacierTrackAt(GLACIER_TUNNEL_RANGE.startT);
  const caveBackFrame = sampleGlacierTrackAt(GLACIER_TUNNEL_RANGE.startT - 0.017);
  const anchors: GlacierAnchors = {
    overviewPos: new THREE.Vector3(410, 285, 480),
    overviewTarget: new THREE.Vector3(meta.bounds.center.x, 38, meta.bounds.center.z),
    outpostPos: outpostBack,
    outpostTarget: new THREE.Vector3(outpostFrame.position.x, outpostFrame.position.y + 10, outpostFrame.position.z),
    lagoonPos: new THREE.Vector3(lagoonFrame.position.x - 85, lagoonFrame.position.y + 28, lagoonFrame.position.z + 75),
    lagoonTarget: new THREE.Vector3(LAGOON_CENTER.x + 18, 22, LAGOON_CENTER.z),
    jumpPos: new THREE.Vector3(jumpFrame.position.x + 88, jumpFrame.position.y + 24, jumpFrame.position.z + 64),
    jumpTarget: new THREE.Vector3(jumpFrame.position.x, jumpFrame.position.y + 2, jumpFrame.position.z),
    iceCavePos: new THREE.Vector3(
      caveBackFrame.position.x + caveBackFrame.binormal.x * 12,
      caveBackFrame.position.y + 12,
      caveBackFrame.position.z + caveBackFrame.binormal.z * 12
    ),
    iceCaveTarget: new THREE.Vector3(cavePortalFrame.position.x, cavePortalFrame.position.y + 7.5, cavePortalFrame.position.z),
    shipwreckPos: new THREE.Vector3(LAGOON_CENTER.x + 135, 88, LAGOON_CENTER.z + 125),
    shipwreckTarget: new THREE.Vector3(LAGOON_CENTER.x, 32, LAGOON_CENTER.z),
  };

  const applyMood = (mood: GlacierMood) => {
    const cfg = GLACIER_MOODS[mood];
    outlineMat.color.setHex(cfg.outlineColor);
    cloudMat.color.setHex(cfg.cloudTint);
    rimColorUniform.value.setHex(cfg.rimTint);
    glowUniform.value = cfg.iceGlow;
    iceLagoonMat.uniforms.uGlow.value = cfg.iceGlow;
    iceLagoonMat.uniforms.uFogColor.value.setHex(cfg.fogColor);
    iceLagoonMat.uniforms.uFogDensity.value = cfg.fogDensity;
    snowMat.color.setHex(cfg.snowColor);
  };

  applyMood('aurora_night');
  const dummy = new THREE.Object3D();

  return {
    group,
    anchors,
    applyMood,
    update: (time: number) => {
      iceLagoonMat.uniforms.uTime.value = time;

      // Slowly sweep the giant polar research radar dish across the aurora sky
      radarDishGroup.rotation.y = time * 0.28;

      // Spin all polar ridge wind turbines
      for (let i = 0; i < turbineRotors.length; i++) {
        const t = turbineRotors[i];
        t.group.rotation.z = time * t.speed + t.phase;
      }

      // Gently drift polar cloud ring
      for (let i = 0; i < cloudEntries.length; i++) {
        const ce = cloudEntries[i];
        ce.mesh.position.x = ce.baseX + Math.sin(time * 0.035 * ce.speed + i) * 26;
      }

      // Update gently falling snowflakes
      for (let i = 0; i < snowCount; i++) {
        const sd = snowData[i];
        const u = (time * sd.speed + sd.phase) % 1;
        dummy.position.set(
          sd.x + Math.sin(time * 0.4 + i) * 14 + u * 32,
          sd.topY - u * sd.fall,
          sd.z + Math.cos(time * 0.35 + i) * 10
        );
        dummy.rotation.set(time * 0.8 + i, time * 0.6, 0);
        dummy.scale.setScalar(sd.s);
        dummy.updateMatrix();
        snowMesh.setMatrixAt(i, dummy.matrix);
      }
      snowMesh.instanceMatrix.needsUpdate = true;
    },
    dispose: () => {
      disposables.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      toonGrad.dispose();
    },
  };
}
