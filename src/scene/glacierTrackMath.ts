/**
 * Pure 3D closed arctic glacier race track spline math for Boreal Ridge (zero DOM/WebGL dependencies).
 * Scale: 1 world unit = 1 meter. Target circuit length: ~3,550 m.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GlacierTrackFrame {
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

export interface GlacierTrackLandmark {
  id: string;
  label: string;
  t: number;
}

export interface GlacierTrackMetadata {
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
  landmarks: GlacierTrackLandmark[];
}

export interface GlacierBoostPadDef {
  id: string;
  t: number;
  lengthMeters: number;
  lateralCenter: number;
  widthMeters: number;
}

export const GLACIER_TRACK_WIDTH = 22;
export const GLACIER_DECK_THICKNESS = 4.4;
export const GLACIER_START_T = 0.03;
export const GLACIER_TUNNEL_RANGE = { startT: 0.455, endT: 0.56 } as const;

/**
 * Glacial Crevasse Gap Jump soaring over a glowing ice fissure on the upper ridge descent.
 */
export const GLACIER_GAP_JUMP = {
  rampStartT: 0.772,
  gapStartT: 0.7775,
  gapEndT: 0.7865,
  landEndT: 0.792,
  rampHeightMeters: 2.3,
} as const;

/**
 * Boost pads placed strictly on straight or gently curving exit zones (zero sharp-corner launches).
 */
export const GLACIER_BOOST_PADS: readonly GlacierBoostPadDef[] = [
  { id: 'gpad_lagoon', t: 0.135, lengthMeters: 26, lateralCenter: 0, widthMeters: 8.0 },
  { id: 'gpad_east_exit', t: 0.285, lengthMeters: 24, lateralCenter: -2.4, widthMeters: 7.6 },
  { id: 'gpad_cave_entry', t: 0.432, lengthMeters: 22, lateralCenter: 0, widthMeters: 7.4 },
  { id: 'gpad_cave_exit', t: 0.592, lengthMeters: 24, lateralCenter: 2.2, widthMeters: 7.6 },
  { id: 'gpad_jump_launch', t: 0.768, lengthMeters: 22, lateralCenter: 0, widthMeters: 8.4 },
  { id: 'gpad_final', t: 0.895, lengthMeters: 26, lateralCenter: -2.6, widthMeters: 8.2 },
];

/**
 * Silky cosine-blended variable widths:
 * Wide frozen lagoon straight for 6-car slipstreaming; dramatic narrow translucent ice cave!
 */
const WIDTH_PROFILE: readonly { t: number; width: number }[] = [
  { t: 0.0, width: 26.4 },   // Boreal Outpost Start/Finish Straight (wide 6-car launch)
  { t: 0.075, width: 25.8 }, // Outpost exit
  { t: 0.155, width: 23.6 }, // Frozen Lagoon high-speed straight
  { t: 0.235, width: 21.8 }, // Wide sweeping Glacier Bowl entry
  { t: 0.345, width: 21.0 }, // High alpine switchback exit
  { t: 0.435, width: 15.6 }, // Tightening smoothly toward the Ice Cave
  { t: 0.495, width: 14.8 }, // Translucent Ice Cave vault!
  { t: 0.555, width: 15.4 }, // Exiting Ice Cave
  { t: 0.645, width: 21.6 }, // Open sunlit snow plateau overtaking zone
  { t: 0.725, width: 17.8 }, // Ridge bridge narrowing toward crevasse jump
  { t: 0.765, width: 16.6 }, // Crevasse jump launch deck
  { t: 0.798, width: 18.8 }, // Generous jump touchdown apron
  { t: 0.875, width: 22.8 }, // Sweeping aurora return bowl
  { t: 0.945, width: 26.0 }, // Back onto Outpost Straight
];

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function getGlacierTrackWidthAt(tInput: number): number {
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
  return GLACIER_TRACK_WIDTH;
}

export function isInGlacierGap(tInput: number): boolean {
  const t = wrapMod(tInput, 1);
  return t > GLACIER_GAP_JUMP.gapStartT && t < GLACIER_GAP_JUMP.gapEndT;
}

export function getGlacierRampOffsetAt(tInput: number): number {
  const t = wrapMod(tInput, 1);
  const { rampStartT, gapStartT, rampHeightMeters } = GLACIER_GAP_JUMP;
  if (t < rampStartT || t > gapStartT) return 0;
  const u = (t - rampStartT) / Math.max(1e-6, gapStartT - rampStartT);
  return rampHeightMeters * (u * u * (1.25 - 0.25 * u));
}

/**
 * Distinct open-bowl & high-ridge arctic circuit wrapping around a wide frozen ice lagoon
 * and the wedged research icebreaker shipwreck (zero spaghetti overlaps!).
 * Passes once over the lower lagoon straight at a soaring +48m glacier skybridge.
 */
const BASE_CONTROL_POINTS: readonly Vec3[] = [
  // 1. Boreal Polar Outpost Start / Finish Straight (South shelf overlooking lagoon & shipwreck)
  { x: -160, y: 26, z: 360 },
  { x: 20, y: 24, z: 370 },
  { x: 210, y: 20, z: 335 },

  // 2. Fast Frozen Lagoon Causeway Skimming Low Above the Glossy Ice Sheet!
  { x: 380, y: 18, z: 235 },
  { x: 470, y: 18, z: 75 },
  { x: 455, y: 19, z: -110 }, // LOWER LAGOON PASS beneath the glacier ridge bridge

  // 3. Sweeping North-East Glacier Bowl Climb
  { x: 390, y: 30, z: -295 },
  { x: 245, y: 46, z: -435 },
  { x: 40, y: 58, z: -480 },

  // 4. Translucent Glacial Ice Cave Vault (West-North high cliff shelf!)
  { x: -195, y: 64, z: -445 },
  { x: -395, y: 62, z: -335 },
  { x: -495, y: 54, z: -155 },

  // 5. Open Sunlit Snow Plateau Sweeping Inward
  { x: -465, y: 44, z: 45 },
  { x: -345, y: 46, z: 185 },
  { x: -195, y: 58, z: 130 },

  // 6. High Glacier Ridge Climb & Overpass Crossing (+48m cleanly above east lagoon pass!)
  { x: 25, y: 66, z: 15 },
  { x: 255, y: 68, z: -70 },
  { x: 455, y: 68, z: -110 }, // UPPER RIDGE BRIDGE (+49m above lower lagoon pass!)
  { x: 610, y: 60, z: -15 },

  // 7. Outer East Crevasse Jump & Fast Aurora Return Bowl
  { x: 615, y: 46, z: 175 },
  { x: 505, y: 36, z: 345 },
  { x: 300, y: 30, z: 485 },
  { x: 55, y: 27, z: 530 },
  { x: -195, y: 27, z: 510 },
  { x: -345, y: 27, z: 430 },
  { x: -315, y: 26, z: 340 },
];

// Scale multiplier tuned after smoothing so total length lands squarely near ~3.59 km
export const GLACIER_TRACK_SCALE = 0.70;

const SCALED_POINTS: readonly Vec3[] = BASE_CONTROL_POINTS.map((p) => ({
  x: p.x * GLACIER_TRACK_SCALE,
  y: p.y,
  z: p.z * GLACIER_TRACK_SCALE,
}));

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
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

interface GlacierTrackCache {
  smoothedRing: Vec3[];
  arcLengths: number[];
  totalLength: number;
  bankAngles: number[];
  curvatures: number[];
  metadata: GlacierTrackMetadata;
  coarseSamples: GlacierTrackFrame[];
}

let cachedTrack: GlacierTrackCache | null = null;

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

function buildGlacierTrackCache(): GlacierTrackCache {
  let ring: Vec3[] = Array.from({ length: SMOOTH_RING_SAMPLES }, (_, i) =>
    evalControlCurve(i / SMOOTH_RING_SAMPLES)
  );
  // Generous closed Laplacian relaxation for ultra-silky flowing curves & zero kinks
  for (let pass = 0; pass < 240; pass++) {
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

  const MAX_BANK_RAD = (30 * Math.PI) / 180;
  const smoothBank = new Array<number>(N).fill(0);
  const windowA = 22;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowA; k <= windowA; k++) {
      sum += rawCurvature[wrapMod(i + k, N)];
    }
    smoothBank[i] = Math.max(-MAX_BANK_RAD, Math.min(MAX_BANK_RAD, (sum / (windowA * 2 + 1)) * 54));
  }
  const bankAngles = new Array<number>(N).fill(0);
  const windowB = 20;
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -windowB; k <= windowB; k++) {
      sum += smoothBank[wrapMod(i + k, N)];
    }
    bankAngles[i] = sum / (windowB * 2 + 1);
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let maxAbsBank = 0;
  let minW = Infinity, maxW = -Infinity;
  for (let i = 0; i < N; i++) {
    const p = evenPts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
    maxAbsBank = Math.max(maxAbsBank, Math.abs(bankAngles[i]));
    const w = getGlacierTrackWidthAt(i / N);
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }

  const metadata: GlacierTrackMetadata = {
    totalLengthMeters: totalLength,
    trackWidthMeters: GLACIER_TRACK_WIDTH,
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
      center: { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 },
    },
    landmarks: [
      { id: 'outpost', label: 'Boreal Outpost', t: GLACIER_START_T },
      { id: 'lagoon', label: 'Frozen Lagoon', t: 0.14 },
      { id: 'ice_cave', label: 'Ice Cave', t: (GLACIER_TUNNEL_RANGE.startT + GLACIER_TUNNEL_RANGE.endT) * 0.5 },
      { id: 'jump', label: 'Crevasse Jump', t: GLACIER_GAP_JUMP.gapStartT },
    ],
  };

  const cache: GlacierTrackCache = {
    smoothedRing: ring,
    arcLengths,
    totalLength,
    bankAngles,
    curvatures: rawCurvature,
    metadata,
    coarseSamples: [],
  };
  cache.coarseSamples = Array.from({ length: 360 }, (_, i) => sampleWithCache(cache, i / 360));
  return cache;
}

function interpCyclic(arr: readonly number[], t: number): number {
  const n = arr.length;
  const f = wrapMod(t, 1) * n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const frac = f - Math.floor(f);
  return arr[i0] + (arr[i1] - arr[i0]) * frac;
}

function sampleWithCache(cache: GlacierTrackCache, tInput: number): GlacierTrackFrame {
  const t = wrapMod(tInput, 1);
  const dist = t * cache.totalLength;
  const u = distToRawU(dist, cache.arcLengths);
  const eps = 1 / ARC_SAMPLES;
  const pos = evalSmoothedRing(cache.smoothedRing, u);
  const posPrev = evalSmoothedRing(cache.smoothedRing, u - eps);
  const posNext = evalSmoothedRing(cache.smoothedRing, u + eps);
  const tangent = vNorm(vSub(posNext, posPrev));
  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const flatRight = vNorm(vCross(tangent, worldUp));
  const flatUp = vNorm(vCross(flatRight, tangent));

  const bank = interpCyclic(cache.bankAngles, t);
  const cosB = Math.cos(bank);
  const sinB = Math.sin(bank);
  const binormal = vNorm({
    x: flatRight.x * cosB - flatUp.x * sinB,
    y: flatRight.y * cosB - flatUp.y * sinB,
    z: flatRight.z * cosB - flatUp.z * sinB,
  });
  const normal = vNorm(vCross(binormal, tangent));
  const curvature = interpCyclic(cache.curvatures, t);

  return {
    t,
    distance: dist,
    position: pos,
    tangent,
    normal,
    binormal,
    bankAngle: bank,
    curvature,
    width: getGlacierTrackWidthAt(t),
  };
}

export function getGlacierTrackCache(): GlacierTrackCache {
  if (!cachedTrack) {
    cachedTrack = buildGlacierTrackCache();
  }
  return cachedTrack;
}

export function getGlacierTrackMetadata(): GlacierTrackMetadata {
  return getGlacierTrackCache().metadata;
}

export function sampleGlacierTrackAt(tInput: number): GlacierTrackFrame {
  return sampleWithCache(getGlacierTrackCache(), tInput);
}

export function sampleGlacierTrackArray(count: number): GlacierTrackFrame[] {
  const cache = getGlacierTrackCache();
  const out: GlacierTrackFrame[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = sampleWithCache(cache, i / count);
  }
  return out;
}

export function getNearestGlacierTrackInfo(
  x: number,
  z: number
): { horizDist: number; edgeDist: number; roadY: number; t: number; width: number } {
  const samples = getGlacierTrackCache().coarseSamples;
  let bestHoriz = Infinity;
  let bestEdge = Infinity;
  let bestRoadY = 20;
  let bestT = 0;
  let bestW = GLACIER_TRACK_WIDTH;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const hd = Math.hypot(x - s.position.x, z - s.position.z);
    const ed = hd - s.width * 0.5;
    if (ed < bestEdge) {
      bestEdge = ed;
      bestHoriz = hd;
      bestRoadY = s.position.y;
      bestT = s.t;
      bestW = s.width;
    }
  }
  return { horizDist: bestHoriz, edgeDist: bestEdge, roadY: bestRoadY, t: bestT, width: bestW };
}

export function minGlacierTrackHorizClearance(x: number, z: number): number {
  return getNearestGlacierTrackInfo(x, z).edgeDist;
}
