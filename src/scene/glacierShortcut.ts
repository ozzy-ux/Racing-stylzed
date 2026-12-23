import {
  getGlacierTrackWidthAt,
  GlacierTrackFrame,
  sampleGlacierTrackAt,
  Vec3,
} from './glacierTrackMath';

export interface GlacierShortcutDef {
  id: string;
  startT: number;
  endT: number;
  side: -1 | 1; // -1 = left inside curve across the Frozen Lagoon
  entryYawDeg: number;
  exitYawDeg: number;
  narrowWidthMeters: number;
  apronWidthMeters: number;
  lengthMeters: number;
  mainArcMeters: number;
  savedMeters: number;
  boostPadU: number;
  boostPadWidthMeters: number;
  boostPadLengthMeters: number;
}

const START_T = 0.05;
const END_T = 0.175;
const SIDE: -1 | 1 = -1;
const ENTRY_YAW_DEG = 16;
const EXIT_YAW_DEG = 20;
const HANDLE_SCALE = 1.05;
const NARROW_WIDTH = 10.2;
const APRON_WIDTH = 13.8;
const SAMPLES = 128;

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function len3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function norm3(a: Vec3): Vec3 {
  const l = len3(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function evalHermite(p0: Vec3, m0: Vec3, p1: Vec3, m1: Vec3, u: number): Vec3 {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return {
    x: h00 * p0.x + h10 * m0.x + h01 * p1.x + h11 * m1.x,
    y: h00 * p0.y + h10 * m0.y + h01 * p1.y + h11 * m1.y,
    z: h00 * p0.z + h10 * m0.z + h01 * p1.z + h11 * m1.z,
  };
}

function evalHermiteDeriv(p0: Vec3, m0: Vec3, p1: Vec3, m1: Vec3, u: number): Vec3 {
  const u2 = u * u;
  const d00 = 6 * u2 - 6 * u;
  const d10 = 3 * u2 - 4 * u + 1;
  const d01 = -6 * u2 + 6 * u;
  const d11 = 3 * u2 - 2 * u;
  return {
    x: d00 * p0.x + d10 * m0.x + d01 * p1.x + d11 * m1.x,
    y: d00 * p0.y + d10 * m0.y + d01 * p1.y + d11 * m1.y,
    z: d00 * p0.z + d10 * m0.z + d01 * p1.z + d11 * m1.z,
  };
}

interface GlacierShortcutCache {
  def: GlacierShortcutDef;
  frames: GlacierTrackFrame[];
  cumLen: number[];
}

let cachedShortcut: GlacierShortcutCache | null = null;

function buildGlacierShortcutCache(): GlacierShortcutCache {
  const f0 = sampleGlacierTrackAt(START_T);
  const f1 = sampleGlacierTrackAt(END_T);
  const w0 = getGlacierTrackWidthAt(START_T);
  const w1 = getGlacierTrackWidthAt(END_T);

  // Anchor cleanly at the LEFT edge apron of the main road so driving straight with a light steer enters smoothly!
  const p0 = add3(f0.position, scale3(f0.binormal, SIDE * (w0 * 0.5 - 2.0)));
  const p1 = add3(f1.position, scale3(f1.binormal, SIDE * (w1 * 0.5 - 2.0)));

  const chord = len3(sub3(p1, p0));
  const h = chord * HANDLE_SCALE;
  const eRad = (ENTRY_YAW_DEG * Math.PI) / 180;
  const xRad = (EXIT_YAW_DEG * Math.PI) / 180;

  const dir0 = norm3(
    add3(scale3(f0.tangent, Math.cos(eRad)), scale3(f0.binormal, SIDE * Math.sin(eRad)))
  );
  const dir1 = norm3(
    add3(scale3(f1.tangent, Math.cos(xRad)), scale3(f1.binormal, -SIDE * Math.sin(xRad)))
  );

  const m0 = scale3(dir0, h);
  const m1 = scale3(dir1, h);

  const rawPos: Vec3[] = [];
  const rawTan: Vec3[] = [];
  const cumLen: number[] = [0];
  let totalLen = 0;

  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const p = evalHermite(p0, m0, p1, m1, u);
    const t = norm3(evalHermiteDeriv(p0, m0, p1, m1, u));
    rawPos.push(p);
    rawTan.push(t);
    if (i > 0) {
      totalLen += len3(sub3(p, rawPos[i - 1]));
      cumLen.push(totalLen);
    }
  }

  // Approximate real main-arc length across [START_T, END_T]
  let mainArcMeters = 0;
  let prevMain = sampleGlacierTrackAt(START_T).position;
  for (let i = 1; i <= 48; i++) {
    const cur = sampleGlacierTrackAt(START_T + (i / 48) * (END_T - START_T)).position;
    mainArcMeters += len3(sub3(cur, prevMain));
    prevMain = cur;
  }

  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const frames: GlacierTrackFrame[] = [];

  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const tan = rawTan[i];
    const prevT = rawTan[Math.max(0, i - 1)];
    const nextT = rawTan[Math.min(SAMPLES, i + 1)];
    const ds = Math.max(0.5, cumLen[Math.min(SAMPLES, i + 1)] - cumLen[Math.max(0, i - 1)]);
    const dTan = sub3(nextT, prevT);
    const horizRight = norm3(cross3(tan, worldUp));
    const curvSign = dTan.x * horizRight.x + dTan.z * horizRight.z;
    const curvature = curvSign / ds;

    // Gentle banked ice feel along the narrow bridge
    const maxBank = 0.14;
    const bank = Math.max(-maxBank, Math.min(maxBank, curvature * 16.0));
    const up0 = norm3(cross3(horizRight, tan));
    const binormal = norm3(add3(scale3(horizRight, Math.cos(bank)), scale3(up0, Math.sin(bank))));
    const normal = norm3(cross3(binormal, tan));

    // Flare smoothly wider at entry/exit aprons, narrowing dramatically across the middle ice span!
    const edgeFlare = Math.max(
      1 - smoothstep(u / 0.16),
      1 - smoothstep((1 - u) / 0.16)
    );
    const width = NARROW_WIDTH + (APRON_WIDTH - NARROW_WIDTH) * edgeFlare;

    frames.push({
      t: u,
      distance: cumLen[i],
      position: rawPos[i],
      tangent: tan,
      normal,
      binormal,
      bankAngle: bank,
      curvature,
      width,
    });
  }

  return {
    def: {
      id: 'boreal_ice_shortcut',
      startT: START_T,
      endT: END_T,
      side: SIDE,
      entryYawDeg: ENTRY_YAW_DEG,
      exitYawDeg: EXIT_YAW_DEG,
      narrowWidthMeters: NARROW_WIDTH,
      apronWidthMeters: APRON_WIDTH,
      lengthMeters: totalLen,
      mainArcMeters,
      savedMeters: mainArcMeters - totalLen,
      boostPadU: 0.52,
      boostPadWidthMeters: 4.6,
      boostPadLengthMeters: 16,
    },
    frames,
    cumLen,
  };
}

function getCache(): GlacierShortcutCache {
  if (!cachedShortcut) cachedShortcut = buildGlacierShortcutCache();
  return cachedShortcut;
}

export function getGlacierShortcutDef(): GlacierShortcutDef {
  return getCache().def;
}

function lerpVec(a: Vec3, b: Vec3, f: number): Vec3 {
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
}

/**
 * Samples the separate narrow Boreal Ridge Ice Shortcut bridge at normalized `u` in [0, 1].
 * Guaranteed orthonormal basis with smooth apron flare at entry/exit.
 */
export function sampleGlacierShortcutAt(uRaw: number): GlacierTrackFrame {
  const { frames } = getCache();
  const u = Math.max(0, Math.min(1, uRaw));
  const scaled = u * SAMPLES;
  const i0 = Math.min(SAMPLES - 1, Math.floor(scaled));
  const frac = scaled - i0;
  const a = frames[i0];
  const b = frames[i0 + 1];
  const tangent = norm3(lerpVec(a.tangent, b.tangent, frac));
  const rawNormal = norm3(lerpVec(a.normal, b.normal, frac));
  const binormal = norm3(cross3(tangent, rawNormal));
  const normal = norm3(cross3(binormal, tangent));
  return {
    t: u,
    distance: a.distance + (b.distance - a.distance) * frac,
    position: lerpVec(a.position, b.position, frac),
    tangent,
    normal,
    binormal,
    bankAngle: a.bankAngle + (b.bankAngle - a.bankAngle) * frac,
    curvature: a.curvature + (b.curvature - a.curvature) * frac,
    width: a.width + (b.width - a.width) * frac,
  };
}

export function sampleGlacierShortcutArray(count: number): GlacierTrackFrame[] {
  const out: GlacierTrackFrame[] = [];
  for (let i = 0; i <= count; i++) {
    out.push(sampleGlacierShortcutAt(i / count));
  }
  return out;
}
