/**
 * Pure 3D closed volcanic race track spline math for Ignis Caldera (zero DOM/WebGL dependencies).
 * Scale: 1 world unit = 1 meter. Target circuit length: ~3,500 m.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface VolcanicTrackFrame {
  t: number; // normalized [0, 1) arc-length parameter
  distance: number; // meters from start line
  position: Vec3;
  tangent: Vec3; // forward unit vector
  normal: Vec3; // banked up unit vector
  binormal: Vec3; // right unit vector
  bankAngle: number; // radians, positive tilts right side down
  curvature: number; // signed horizontal curvature (rad/m)
  width: number; // local road width (meters)
}

export interface VolcanicTrackLandmark {
  id: string;
  label: string;
  t: number;
}

export interface VolcanicTrackMetadata {
  totalLengthMeters: number;
  trackWidthMeters: number;
  minTrackWidthMeters: number;
  maxTrackWidthMeters: number;
  minY: number;
  maxY: number;
  elevationSpanMeters: number;
  maxBankDegrees: number;
  cumulativeTurnDegrees: number;
  bounds: { min: Vec3; max: Vec3; center: Vec3 };
  landmarks: VolcanicTrackLandmark[];
}

export interface VolcanicBoostPadDef {
  id: string;
  t: number;
  lengthMeters: number;
  lateralCenter: number;
  widthMeters: number;
}

export const VOLCANIC_TRACK_WIDTH = 22;
export const VOLCANIC_DECK_THICKNESS = 5.2;
export const VOLCANIC_START_T = 0.03;
export const VOLCANIC_TUNNEL_RANGE = { startT: 0.725, endT: 0.83 } as const;

export const VOLCANIC_BOOST_PADS: readonly VolcanicBoostPadDef[] = [
  { id: 'vpad_causeway', t: 0.145, lengthMeters: 24, lateralCenter: 0, widthMeters: 7.4 },
  { id: 'vpad_ridge', t: 0.335, lengthMeters: 22, lateralCenter: -2.0, widthMeters: 7.4 },
  { id: 'vpad_overpass_exit', t: 0.468, lengthMeters: 24, lateralCenter: 0, widthMeters: 7.8 },
  { id: 'vpad_volcano', t: 0.618, lengthMeters: 24, lateralCenter: 2.6, widthMeters: 7.4 },
  { id: 'vpad_arch_exit', t: 0.855, lengthMeters: 24, lateralCenter: -2.2, widthMeters: 7.6 },
  { id: 'vpad_final', t: 0.945, lengthMeters: 24, lateralCenter: 2.8, widthMeters: 8.0 },
];

const WIDTH_PROFILE: readonly { t: number; width: number }[] = [
  { t: 0.0, width: 25.8 },   // Iron Maw Foundry Start/Finish Straight (wide 6-car launch)
  { t: 0.052, width: 25.2 }, // Start gate exit (begins gentle taper)
  { t: 0.145, width: 15.8 }, // Narrow East Molten Lake Causeway!
  { t: 0.185, width: 16.0 }, // Causeway exit
  { t: 0.255, width: 21.4 }, // Twin Lava Falls drift sweeper
  { t: 0.305, width: 21.2 }, // Upper rim sweep (begins gentle taper)
  { t: 0.375, width: 15.0 }, // Dramatic Narrow Skybridge Overpass!
  { t: 0.398, width: 15.2 }, // Overpass crossing crest (begins silky flare)
  { t: 0.478, width: 21.6 }, // NE hairpin exit & Great Volcano Flank Arc
  { t: 0.58, width: 22.0 },  // Wide side-by-side battle zone
  { t: 0.655, width: 15.2 }, // Narrow Sulfur Ridge Straight Pinch!
  { t: 0.705, width: 16.2 }, // Magma Cavern approach
  { t: 0.738, width: 14.8 }, // Entering narrow Magma Cavern Tunnel
  { t: 0.78, width: 14.6 },  // Narrowest Magma Cavern Vault!
  { t: 0.818, width: 15.0 }, // Exiting Magma Cavern (begins silky flare)
  { t: 0.895, width: 22.2 }, // South Caldera Banked Slingshot
  { t: 0.948, width: 25.4 }, // Return onto wide Foundry Straight
];

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function getVolcanicTrackWidthAt(tInput: number): number {
  const t = wrapMod(tInput, 1);
  const n = WIDTH_PROFILE.length;
  for (let i = 0; i < n; i++) {
    const a = WIDTH_PROFILE[i];
    const b = WIDTH_PROFILE[(i + 1) % n];
    const bT = i + 1 === n ? b.t + 1 : b.t;
    const tAdj = i + 1 === n && t < a.t ? t + 1 : t;
    if (tAdj >= a.t && tAdj <= bT) {
      const span = Math.max(1e-6, bT - a.t);
      const u = (tAdj - a.t) / span;
      const s = 0.5 - 0.5 * Math.cos(u * Math.PI);
      return a.width + (b.width - a.width) * s;
    }
  }
  return VOLCANIC_TRACK_WIDTH;
}

/**
 * Clean, highly readable closed ~3.5 km circuit wrapping around the entire Ignis Caldera basin
 * with one sweeping north-east canyon loop and one dramatic elevated bridge crossing over the
 * east molten-lake causeway (zero spaghetti overlaps!).
 */
const BASE_CONTROL_POINTS: readonly Vec3[] = [
  // 1. Iron Maw Foundry Start / Finish Straight (South-East grounded bench)
  { x: 110, y: 30, z: 360 },
  { x: 265, y: 29, z: 320 },
  { x: 390, y: 26, z: 225 },

  // 2. East Lower Molten Lake Causeway (skims close above glowing magma!)
  { x: 450, y: 20, z: 75 },
  { x: 410, y: 20, z: -80 }, // LOWER PASS under the elevated overpass!

  // 3. East-North Rim Inner Loop sweeping past Twin Lava Falls
  { x: 445, y: 30, z: -235 },
  { x: 395, y: 50, z: -365 },
  { x: 255, y: 68, z: -415 },
  { x: 145, y: 74, z: -320 },
  { x: 205, y: 78, z: -195 },

  // 4. Sweeping East Canyon Bridge -> HIGH OVERPASS (+60m directly above lower causeway!)
  { x: 305, y: 82, z: -120 },
  { x: 410, y: 82, z: -80 }, // UPPER OVERPASS (+62m above lower causeway!)
  { x: 525, y: 77, z: -28 },

  // 5. High Outer Amphitheater Wall curving cleanly outside the lower pass (wide smooth radius & vertical clearance!)
  { x: 590, y: 70, z: -98 },
  { x: 575, y: 63, z: -220 },
  { x: 485, y: 58, z: -385 },
  { x: 280, y: 54, z: -505 },
  { x: 35, y: 56, z: -465 },

  // 6. North-West Great Volcano Backdrop Arc (wide scenic view of crater & bronze rings)
  { x: -195, y: 54, z: -380 },
  { x: -375, y: 44, z: -255 },

  // 7. West Canyon Shelf -> Magma Cavern Rib Arch Tunnel
  { x: -455, y: 34, z: -80 },
  { x: -435, y: 30, z: 95 },
  { x: -345, y: 34, z: 245 },

  // 8. South Caldera Wide Banked Slingshot back onto Foundry Straight
  { x: -195, y: 38, z: 350 },
  { x: -40, y: 33, z: 380 },
];

// Clean scale multiplier tuned after smoothing so total length lands near ~3.5 km
export const VOLCANIC_TRACK_SCALE = 0.87;

const SCALED_POINTS: readonly Vec3[] = BASE_CONTROL_POINTS.map((p) => ({
  x: p.x * VOLCANIC_TRACK_SCALE,
  y: p.y,
  z: p.z * VOLCANIC_TRACK_SCALE,
}));

function vAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function vLen(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

function vNorm(a: Vec3): Vec3 {
  const len = vLen(a);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

function vDist(a: Vec3, b: Vec3): number {
  return vLen(vSub(a, b));
}

function centripetalCatmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  const tj = (ti: number, a: Vec3, b: Vec3) => ti + Math.pow(Math.max(vDist(a, b), 1e-4), 0.5);
  const t0 = 0;
  const t1 = tj(t0, p0, p1);
  const t2 = tj(t1, p1, p2);
  const t3 = tj(t2, p2, p3);
  const t = t1 + (t2 - t1) * u;

  const lerpP = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => {
    const span = tb - ta;
    const w = Math.abs(span) < 1e-6 ? 0 : (t - ta) / span;
    return {
      x: a.x + (b.x - a.x) * w,
      y: a.y + (b.y - a.y) * w,
      z: a.z + (b.z - a.z) * w,
    };
  };

  const A1 = lerpP(p0, p1, t0, t1);
  const A2 = lerpP(p1, p2, t1, t2);
  const A3 = lerpP(p2, p3, t2, t3);
  const B1 = lerpP(A1, A2, t0, t2);
  const B2 = lerpP(A2, A3, t1, t3);
  return lerpP(B1, B2, t1, t2);
}

function evalControlCurve(u: number): Vec3 {
  const pts = SCALED_POINTS;
  const n = pts.length;
  const wrapped = wrapMod(u, 1) * n;
  const seg = Math.floor(wrapped) % n;
  const localT = wrapped - Math.floor(wrapped);
  return centripetalCatmullRom(
    pts[wrapMod(seg - 1, n)],
    pts[seg],
    pts[wrapMod(seg + 1, n)],
    pts[wrapMod(seg + 2, n)],
    localT
  );
}

const SMOOTH_RING_SAMPLES = 720;
const ARC_SAMPLES = 2880;

function evalSmoothedRing(ring: readonly Vec3[], u: number): Vec3 {
  const n = ring.length;
  const wrapped = wrapMod(u, 1) * n;
  const seg = Math.floor(wrapped) % n;
  const localT = wrapped - Math.floor(wrapped);
  return centripetalCatmullRom(
    ring[wrapMod(seg - 1, n)],
    ring[seg],
    ring[wrapMod(seg + 1, n)],
    ring[wrapMod(seg + 2, n)],
    localT
  );
}

interface VolcanicTrackCache {
  smoothedRing: Vec3[];
  arcLengths: number[];
  totalLength: number;
  bankAngles: number[];
  curvatures: number[];
  metadata: VolcanicTrackMetadata;
  coarseSamples: VolcanicTrackFrame[];
}

let cachedTrack: VolcanicTrackCache | null = null;

function distToRawU(targetDist: number, arcLengths: number[]): number {
  const total = arcLengths[ARC_SAMPLES];
  const d = wrapMod(targetDist, total);
  let lo = 0;
  let hi = ARC_SAMPLES;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arcLengths[mid] < d) lo = mid + 1;
    else hi = mid;
  }
  const idx = Math.max(1, lo);
  const d0 = arcLengths[idx - 1];
  const d1 = arcLengths[idx];
  const f = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
  return (idx - 1 + f) / ARC_SAMPLES;
}

function buildVolcanicTrackCache(): VolcanicTrackCache {
  let ring: Vec3[] = Array.from({ length: SMOOTH_RING_SAMPLES }, (_, i) =>
    evalControlCurve(i / SMOOTH_RING_SAMPLES)
  );
  // Smooth closed Laplacian relaxation for flowing high-speed corner radii
  for (let pass = 0; pass < 220; pass++) {
    const next: Vec3[] = new Array(SMOOTH_RING_SAMPLES);
    for (let i = 0; i < SMOOTH_RING_SAMPLES; i++) {
      const p = ring[wrapMod(i - 1, SMOOTH_RING_SAMPLES)];
      const c = ring[i];
      const q = ring[wrapMod(i + 1, SMOOTH_RING_SAMPLES)];
      next[i] = {
        x: c.x * 0.5 + (p.x + q.x) * 0.25,
        y: c.y * 0.5 + (p.y + q.y) * 0.25,
        z: c.z * 0.5 + (p.z + q.z) * 0.25,
      };
    }
    ring = next;
  }

  const arcLengths: number[] = new Array(ARC_SAMPLES + 1);
  arcLengths[0] = 0;
  let prevPt = evalSmoothedRing(ring, 0);
  for (let i = 1; i <= ARC_SAMPLES; i++) {
    const p = evalSmoothedRing(ring, i / ARC_SAMPLES);
    arcLengths[i] = arcLengths[i - 1] + vDist(prevPt, p);
    prevPt = p;
  }

  const totalLength = arcLengths[ARC_SAMPLES];
  const N = 720;
  const evenPts: Vec3[] = [];
  for (let i = 0; i < N; i++) {
    const u = distToRawU((i / N) * totalLength, arcLengths);
    evenPts.push(evalSmoothedRing(ring, u));
  }

  const rawCurvature = new Array<number>(N).fill(0);
  let cumulativeTurnRad = 0;
  for (let i = 0; i < N; i++) {
    const prev = evenPts[wrapMod(i - 3, N)];
    const curr = evenPts[i];
    const next = evenPts[wrapMod(i + 3, N)];
    const d1x = curr.x - prev.x;
    const d1z = curr.z - prev.z;
    const d2x = next.x - curr.x;
    const d2z = next.z - curr.z;
    const l1 = Math.hypot(d1x, d1z) || 1;
    const l2 = Math.hypot(d2x, d2z) || 1;
    const n1x = d1x / l1;
    const n1z = d1z / l1;
    const n2x = d2x / l2;
    const n2z = d2z / l2;
    const crossY = n1x * n2z - n1z * n2x;
    const dot = Math.max(-1, Math.min(1, n1x * n2x + n1z * n2z));
    rawCurvature[i] = Math.atan2(crossY, dot) / Math.max((l1 + l2) * 0.5, 1e-4);

    const pA = evenPts[wrapMod(i - 1, N)];
    const pC = evenPts[wrapMod(i + 1, N)];
    let da = Math.atan2(pC.z - curr.z, pC.x - curr.x) - Math.atan2(curr.z - pA.z, curr.x - pA.x);
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    cumulativeTurnRad += Math.abs(da);
  }

  const MAX_BANK_RAD = (32 * Math.PI) / 180;
  const smoothBank = new Array<number>(N).fill(0);
  const windowA = 20;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowA; k <= windowA; k++) {
      sum += rawCurvature[wrapMod(i + k, N)];
    }
    smoothBank[i] = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, (sum / (windowA * 2 + 1)) * 50));
  }
  const bankAngles = new Array<number>(N).fill(0);
  const windowB = 18;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowB; k <= windowB; k++) {
      sum += smoothBank[wrapMod(i + k, N)];
    }
    bankAngles[i] = sum / (windowB * 2 + 1);
  }

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  let maxAbsBank = 0;
  let minW = Infinity;
  let maxW = -Infinity;
  for (let i = 0; i < N; i++) {
    const p = evenPts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
    maxAbsBank = Math.max(maxAbsBank, Math.abs(bankAngles[i]));
    const w = getVolcanicTrackWidthAt(i / N);
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }

  const findClosestT = (target: Vec3): number => {
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < N; i++) {
      const d = vDist(evenPts[i], target);
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return bestI / N;
  };

  const s = VOLCANIC_TRACK_SCALE;
  const metadata: VolcanicTrackMetadata = {
    totalLengthMeters: totalLength,
    trackWidthMeters: VOLCANIC_TRACK_WIDTH,
    minTrackWidthMeters: minW,
    maxTrackWidthMeters: maxW,
    minY,
    maxY,
    elevationSpanMeters: maxY - minY,
    maxBankDegrees: (maxAbsBank * 180) / Math.PI,
    cumulativeTurnDegrees: (cumulativeTurnRad * 180) / Math.PI,
    bounds: {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      center: {
        x: (minX + maxX) * 0.5,
        y: (minY + maxY) * 0.5,
        z: (minZ + maxZ) * 0.5,
      },
    },
    landmarks: [
      { id: 'foundry', label: 'Foundry Gate', t: VOLCANIC_START_T },
      { id: 'lava_falls', label: 'Twin Lava Falls', t: findClosestT({ x: 455 * s, y: 58, z: -395 * s }) },
      { id: 'overpass', label: 'Magma Overpass', t: findClosestT({ x: 425 * s, y: 80, z: -85 * s }) },
      { id: 'arch', label: 'Magma Cavern', t: findClosestT({ x: -455 * s, y: 34, z: -80 * s }) },
    ],
  };

  const cache: VolcanicTrackCache = {
    smoothedRing: ring,
    arcLengths,
    totalLength,
    bankAngles,
    curvatures: rawCurvature,
    metadata,
    coarseSamples: [],
  };

  const coarseCount = 360;
  cache.coarseSamples = Array.from({ length: coarseCount }, (_, i) =>
    sampleVolcanicTrackFromCache(cache, i / coarseCount)
  );
  return cache;
}

function sampleVolcanicTrackFromCache(cache: VolcanicTrackCache, tInput: number): VolcanicTrackFrame {
  const t = wrapMod(tInput, 1);
  const distance = t * cache.totalLength;
  const u = distToRawU(distance, cache.arcLengths);
  const position = evalSmoothedRing(cache.smoothedRing, u);

  const eps = 1 / 1440;
  const pPrev = evalSmoothedRing(cache.smoothedRing, u - eps);
  const pNext = evalSmoothedRing(cache.smoothedRing, u + eps);
  const tangent = vNorm(vSub(pNext, pPrev));

  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const flatRight = vNorm(vCross(tangent, worldUp));
  const flatUp = vNorm(vCross(flatRight, tangent));

  const N = cache.bankAngles.length;
  const fIdx = t * N;
  const i0 = Math.floor(fIdx) % N;
  const i1 = (i0 + 1) % N;
  const frac = fIdx - Math.floor(fIdx);
  const bankAngle = cache.bankAngles[i0] * (1 - frac) + cache.bankAngles[i1] * frac;
  const curvature = cache.curvatures[i0] * (1 - frac) + cache.curvatures[i1] * frac;

  const cosB = Math.cos(bankAngle);
  const sinB = Math.sin(bankAngle);
  const binormal = vNorm(vAdd(vScale(flatRight, cosB), vScale(flatUp, -sinB)));
  const normal = vNorm(vAdd(vScale(flatUp, cosB), vScale(flatRight, sinB)));

  return {
    t,
    distance,
    position,
    tangent,
    normal,
    binormal,
    bankAngle,
    curvature,
    width: getVolcanicTrackWidthAt(t),
  };
}

export function getVolcanicTrackCache(): VolcanicTrackCache {
  if (!cachedTrack) {
    cachedTrack = buildVolcanicTrackCache();
  }
  return cachedTrack;
}

export function getVolcanicTrackMetadata(): VolcanicTrackMetadata {
  return getVolcanicTrackCache().metadata;
}

export function sampleVolcanicTrackAt(tInput: number): VolcanicTrackFrame {
  return sampleVolcanicTrackFromCache(getVolcanicTrackCache(), tInput);
}

export function sampleVolcanicTrackArray(count: number): VolcanicTrackFrame[] {
  const cache = getVolcanicTrackCache();
  const out: VolcanicTrackFrame[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = sampleVolcanicTrackFromCache(cache, i / count);
  }
  return out;
}

/**
 * Finds nearest horizontal road distance & frame height (for terrain carving / prop exclusion).
 */
export function getNearestVolcanicTrackInfo(
  x: number,
  z: number
): { horizDist: number; frame: VolcanicTrackFrame; lowestRoadY: number } {
  const samples = getVolcanicTrackCache().coarseSamples;
  let best = samples[0];
  let bestDSq = Infinity;
  let lowestNearbyY = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].position;
    const dx = x - p.x;
    const dz = z - p.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDSq) {
      bestDSq = dSq;
      best = samples[i];
    }
    if (dSq < 60 * 60 && p.y < lowestNearbyY) {
      lowestNearbyY = p.y;
    }
  }
  return {
    horizDist: Math.sqrt(bestDSq),
    frame: best,
    lowestRoadY: lowestNearbyY < Infinity ? lowestNearbyY : best.position.y,
  };
}

/**
 * Checks minimum horizontal clearance from ANY part of the road centerline.
 * Used to keep towers, basalt clusters, trees, and crystals from ever blocking the track!
 */
export function minVolcanicTrackHorizClearance(x: number, z: number): number {
  const samples = getVolcanicTrackCache().coarseSamples;
  let minDSq = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].position;
    const dx = x - p.x;
    const dz = z - p.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDSq) minDSq = dSq;
  }
  return Math.sqrt(minDSq);
}
