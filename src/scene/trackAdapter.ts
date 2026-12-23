import {
  BOOST_PADS,
  BoostPadDef,
  getLateralBounds,
  getTrackMetadata,
  getTrackRampOffsetAt,
  getTrackWidthAt,
  isInTrackGap,
  sampleTrackArray,
  sampleTrackAt,
  TRACK_GAP_JUMP,
  TrackFrame,
} from './trackMath';
import {
  getVolcanicTrackMetadata,
  sampleVolcanicTrackArray,
  sampleVolcanicTrackAt,
  VOLCANIC_BOOST_PADS,
  VOLCANIC_START_T,
  getVolcanicTrackWidthAt,
} from './volcanicTrackMath';
import {
  getGlacierRampOffsetAt,
  getGlacierTrackMetadata,
  getGlacierTrackWidthAt,
  GLACIER_BOOST_PADS,
  GLACIER_GAP_JUMP,
  GLACIER_START_T,
  GLACIER_TUNNEL_RANGE,
  isInGlacierGap,
  sampleGlacierTrackArray,
  sampleGlacierTrackAt,
} from './glacierTrackMath';

export interface TrackGapJumpDef {
  rampStartT: number;
  gapStartT: number;
  gapEndT: number;
  landEndT: number;
  rampHeightMeters: number;
}

export type TrackSurfaceKind = 'normal' | 'ice' | 'ash' | 'slag' | 'turbo';

export interface TrackSurfaceSample {
  kind: TrackSurfaceKind;
  /** Short HUD tag shown only on distinct special surfaces */
  hudTag: string | null;
  /** Lateral steering/grip multiplier (<1 slick ice, >1 gritty high-grip) */
  grip: number;
  /** Chassis tail-out slip multiplier during drift */
  driftSlip: number;
  /** Drift mini-turbo charge rate multiplier */
  driftChargeMul: number;
  /** Top-speed multiplier (risk/reward shortcut bonus) */
  speedMul: number;
  /** Edge/shoulder scrub drag multiplier when riding past curb */
  shoulderDragMul: number;
}

export interface SplitSectionDef {
  id: string;
  startT: number;
  endT: number;
  /** Normalized lead-in/out taper fraction for smooth angled divider nose cones */
  taperT: number;
  /** Signed lateral position of the center divider wall (+ = right, - = left) */
  dividerLateral: number;
  /** Full half-width of the raised divider barrier wall (m) */
  dividerHalfWidth: number;
  /** Which side is the tight high-reward shortcut */
  shortcutSide: 'left' | 'right';
  shortcutSurface: TrackSurfaceKind;
  shortcutLabel: string;
  safeLabel: string;
  accentHex: number;
  /** Bonus boost pad placed directly inside the risky shortcut lane */
  shortcutBoostPad: BoostPadDef;
}

export type TrackPowerUpType =
  | 'nitro'
  | 'shunt'
  | 'bolt'
  | 'barge'
  | 'mine'
  | 'shield'
  | 'repair'
  | 'shock';

export interface SurfaceZoneVisual {
  startT: number;
  endT: number;
  kind: TrackSurfaceKind;
  /** Optional lateral window (in meters) — omit for full road width */
  latMin?: number;
  latMax?: number;
}

export interface TrackAdapter {
  id: 'aether' | 'volcanic' | 'glacier';
  startT: number;
  finishT: number;
  bestLapStorageKey: string;
  totalLengthMeters: number;
  boostPads: readonly BoostPadDef[];
  gapJump: TrackGapJumpDef | null;
  splitSection: SplitSectionDef | null;
  surfaceZones: readonly SurfaceZoneVisual[];
  powerUpPool: readonly TrackPowerUpType[];
  getSurfaceAt: (t: number, lateral: number) => TrackSurfaceSample;
  sampleAt: (t: number) => TrackFrame;
  sampleArray: (count: number) => TrackFrame[];
  getWidthAt: (t: number) => number;
  getLateralBounds: (width: number) => {
    halfWidth: number;
    maxLateral: number;
    fallOffLateral: number;
  };
  isInGap: (t: number) => boolean;
  getRampOffsetAt: (t: number) => number;
}

function wrapT01(t: number): number {
  return ((t % 1) + 1) % 1;
}

function isInRangeT(tRaw: number, startT: number, endT: number): boolean {
  const t = wrapT01(tRaw);
  if (startT <= endT) return t >= startT && t <= endT;
  return t >= startT || t <= endT;
}

/**
 * Computes the tapered physical half-width of a split-path divider island at `t`.
 * Returns `null` when outside `[split.startT, split.endT]`.
 */
export function resolveSplitDividerAt(
  split: SplitSectionDef | null,
  tRaw: number
): { centerLateral: number; halfWidth: number; progress: number } | null {
  if (!split) return null;
  const t = wrapT01(tRaw);
  if (t < split.startT || t > split.endT) return null;
  const span = Math.max(0.0001, split.endT - split.startT);
  const taper = Math.min(split.taperT, span * 0.25);
  let factor = 1;
  if (t < split.startT + taper) {
    const u = (t - split.startT) / taper;
    factor = u * u * (3 - 2 * u);
  } else if (t > split.endT - taper) {
    const u = (split.endT - t) / taper;
    factor = u * u * (3 - 2 * u);
  }
  return {
    centerLateral: split.dividerLateral,
    halfWidth: split.dividerHalfWidth * Math.max(0.18, factor),
    progress: (t - split.startT) / span,
  };
}

/**
 * Returns the center lateral coordinate of either the `'shortcut'` or `'safe'` lane
 * inside a split section for a given local road width.
 */
export function getSplitLaneCenter(
  split: SplitSectionDef,
  roadWidth: number,
  choice: 'shortcut' | 'safe'
): number {
  const half = roadWidth * 0.5;
  const leftEdge = -half + 1.4;
  const rightEdge = half - 1.4;
  const divLeft = split.dividerLateral - split.dividerHalfWidth;
  const divRight = split.dividerLateral + split.dividerHalfWidth;
  const wantRight =
    (choice === 'shortcut' && split.shortcutSide === 'right') ||
    (choice === 'safe' && split.shortcutSide === 'left');
  return wantRight ? (divRight + rightEdge) * 0.5 : (leftEdge + divLeft) * 0.5;
}

const SURFACE_NORMAL_AETHER: TrackSurfaceSample = {
  kind: 'normal',
  hudTag: null,
  grip: 1.0,
  driftSlip: 1.0,
  driftChargeMul: 1.0,
  speedMul: 1.0,
  shoulderDragMul: 1.0,
};

const SURFACE_TURBO: TrackSurfaceSample = {
  kind: 'turbo',
  hudTag: 'TURBO LANE',
  grip: 1.06,
  driftSlip: 0.94,
  driftChargeMul: 1.15,
  speedMul: 1.07,
  shoulderDragMul: 0.95,
};

const SURFACE_VOLCANIC_BASALT: TrackSurfaceSample = {
  kind: 'ash',
  hudTag: null,
  grip: 1.07,
  driftSlip: 0.90,
  driftChargeMul: 1.08,
  speedMul: 1.0,
  shoulderDragMul: 1.42,
};

const SURFACE_SLAG_HOT: TrackSurfaceSample = {
  kind: 'slag',
  hudTag: 'HOT SLAG',
  grip: 1.12,
  driftSlip: 0.86,
  driftChargeMul: 1.18,
  speedMul: 1.085,
  shoulderDragMul: 1.5,
};

const SURFACE_SNOW_TARMAC: TrackSurfaceSample = {
  kind: 'normal',
  hudTag: null,
  grip: 0.95,
  driftSlip: 1.08,
  driftChargeMul: 1.08,
  speedMul: 1.0,
  shoulderDragMul: 1.28,
};

const SURFACE_BLACK_ICE: TrackSurfaceSample = {
  kind: 'ice',
  hudTag: 'BLACK ICE',
  grip: 0.62,
  driftSlip: 1.42,
  driftChargeMul: 1.4,
  speedMul: 1.055,
  shoulderDragMul: 1.15,
};

const AETHER_SPLIT: SplitSectionDef = {
  id: 'aether_twin_lanes',
  startT: 0.405,
  endT: 0.495,
  taperT: 0.008,
  dividerLateral: 1.8,
  dividerHalfWidth: 1.15,
  shortcutSide: 'right',
  shortcutSurface: 'turbo',
  shortcutLabel: 'TURBO',
  safeLabel: 'WIDE',
  accentHex: 0x38bdf8,
  shortcutBoostPad: {
    id: 'split_aether_pad',
    t: 0.45,
    lateralCenter: 6.1,
    widthMeters: 4.8,
    lengthMeters: 16,
  },
};

const VOLCANIC_SPLIT: SplitSectionDef = {
  id: 'ignis_slag_split',
  startT: 0.505,
  endT: 0.60,
  taperT: 0.008,
  dividerLateral: -1.9,
  dividerHalfWidth: 1.25,
  shortcutSide: 'left',
  shortcutSurface: 'slag',
  shortcutLabel: 'SLAG',
  safeLabel: 'COOL',
  accentHex: 0xf97316,
  shortcutBoostPad: {
    id: 'split_ignis_pad',
    t: 0.552,
    lateralCenter: -6.4,
    widthMeters: 5.0,
    lengthMeters: 17,
  },
};

const GLACIER_SPLIT: SplitSectionDef = {
  id: 'boreal_lagoon_split',
  startT: 0.095,
  endT: 0.195,
  taperT: 0.009,
  dividerLateral: 2.6,
  dividerHalfWidth: 1.25,
  shortcutSide: 'right',
  shortcutSurface: 'ice',
  shortcutLabel: 'ICE',
  safeLabel: 'SNOW',
  accentHex: 0x22d3ee,
  shortcutBoostPad: {
    id: 'split_boreal_pad',
    t: 0.145,
    lateralCenter: 7.4,
    widthMeters: 5.2,
    lengthMeters: 17,
  },
};

const AETHER_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [
  { startT: AETHER_SPLIT.startT, endT: AETHER_SPLIT.endT, kind: 'turbo', latMin: 2.95, latMax: 10.6 },
];

const VOLCANIC_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [
  { startT: 0.365, endT: 0.435, kind: 'slag' },
  { startT: VOLCANIC_SPLIT.startT, endT: VOLCANIC_SPLIT.endT, kind: 'slag', latMin: -11.0, latMax: -3.15 },
  { startT: 0.74, endT: 0.815, kind: 'slag' },
];

const GLACIER_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [
  { startT: GLACIER_SPLIT.startT, endT: GLACIER_SPLIT.endT, kind: 'ice', latMin: 3.85, latMax: 13.0 },
  { startT: GLACIER_TUNNEL_RANGE.startT, endT: GLACIER_TUNNEL_RANGE.endT, kind: 'ice' },
  { startT: 0.715, endT: 0.76, kind: 'ice' },
];

const AETHER_POWERUP_POOL: readonly TrackPowerUpType[] = [
  'nitro', 'shunt', 'bolt', 'barge', 'mine', 'shield', 'repair', 'shock',
];

const VOLCANIC_POWERUP_POOL: readonly TrackPowerUpType[] = [
  'shunt', 'bolt', 'shock', 'shunt', 'mine', 'barge', 'nitro', 'repair',
];

const GLACIER_POWERUP_POOL: readonly TrackPowerUpType[] = [
  'nitro', 'shield', 'barge', 'nitro', 'mine', 'repair', 'bolt', 'shock',
];

let cachedAetherAdapter: TrackAdapter | null = null;
let cachedVolcanicAdapter: TrackAdapter | null = null;
let cachedGlacierAdapter: TrackAdapter | null = null;

export function getAetherTrackAdapter(): TrackAdapter {
  if (!cachedAetherAdapter) {
    cachedAetherAdapter = {
      id: 'aether',
      startT: 0.015,
      finishT: 0.04,
      bestLapStorageKey: 'aether_circuit_best_lap_ms',
      totalLengthMeters: getTrackMetadata().totalLengthMeters,
      boostPads: BOOST_PADS,
      gapJump: TRACK_GAP_JUMP,
      splitSection: AETHER_SPLIT,
      surfaceZones: AETHER_SURFACE_ZONES,
      powerUpPool: AETHER_POWERUP_POOL,
      getSurfaceAt: (t, lateral) => {
        if (
          isInRangeT(t, AETHER_SPLIT.startT, AETHER_SPLIT.endT) &&
          lateral > AETHER_SPLIT.dividerLateral + AETHER_SPLIT.dividerHalfWidth * 0.5
        ) {
          return SURFACE_TURBO;
        }
        return SURFACE_NORMAL_AETHER;
      },
      sampleAt: sampleTrackAt,
      sampleArray: sampleTrackArray,
      getWidthAt: getTrackWidthAt,
      getLateralBounds,
      isInGap: isInTrackGap,
      getRampOffsetAt: getTrackRampOffsetAt,
    };
  }
  return cachedAetherAdapter;
}

export function getVolcanicTrackAdapter(): TrackAdapter {
  if (!cachedVolcanicAdapter) {
    // Player spawns on the painted starting grid just behind the Foundry Gate decal (0.03)
    const startT = VOLCANIC_START_T - 0.0095; // ~0.0205 (AI rivals fill 0.0230..0.0290 right up to line)
    cachedVolcanicAdapter = {
      id: 'volcanic',
      startT,
      finishT: VOLCANIC_START_T,
      bestLapStorageKey: 'ignis_caldera_best_lap_ms',
      totalLengthMeters: getVolcanicTrackMetadata().totalLengthMeters,
      boostPads: VOLCANIC_BOOST_PADS,
      gapJump: null,
      splitSection: VOLCANIC_SPLIT,
      surfaceZones: VOLCANIC_SURFACE_ZONES,
      powerUpPool: VOLCANIC_POWERUP_POOL,
      getSurfaceAt: (t, lateral) => {
        if (
          isInRangeT(t, VOLCANIC_SPLIT.startT, VOLCANIC_SPLIT.endT) &&
          lateral < VOLCANIC_SPLIT.dividerLateral - VOLCANIC_SPLIT.dividerHalfWidth * 0.5
        ) {
          return SURFACE_SLAG_HOT;
        }
        if (isInRangeT(t, 0.365, 0.435) || isInRangeT(t, 0.74, 0.815)) {
          return SURFACE_SLAG_HOT;
        }
        return SURFACE_VOLCANIC_BASALT;
      },
      sampleAt: sampleVolcanicTrackAt,
      sampleArray: sampleVolcanicTrackArray,
      getWidthAt: getVolcanicTrackWidthAt,
      getLateralBounds,
      isInGap: () => false,
      getRampOffsetAt: () => 0,
    };
  }
  return cachedVolcanicAdapter;
}

export function getGlacierTrackAdapter(): TrackAdapter {
  if (!cachedGlacierAdapter) {
    const startT = GLACIER_START_T - 0.0095;
    cachedGlacierAdapter = {
      id: 'glacier',
      startT,
      finishT: GLACIER_START_T,
      bestLapStorageKey: 'boreal_ridge_best_lap_ms',
      totalLengthMeters: getGlacierTrackMetadata().totalLengthMeters,
      boostPads: GLACIER_BOOST_PADS,
      gapJump: GLACIER_GAP_JUMP,
      splitSection: GLACIER_SPLIT,
      surfaceZones: GLACIER_SURFACE_ZONES,
      powerUpPool: GLACIER_POWERUP_POOL,
      getSurfaceAt: (t, lateral) => {
        if (
          isInRangeT(t, GLACIER_SPLIT.startT, GLACIER_SPLIT.endT) &&
          lateral > GLACIER_SPLIT.dividerLateral + GLACIER_SPLIT.dividerHalfWidth * 0.5
        ) {
          return SURFACE_BLACK_ICE;
        }
        if (
          isInRangeT(t, GLACIER_TUNNEL_RANGE.startT, GLACIER_TUNNEL_RANGE.endT) ||
          isInRangeT(t, 0.715, 0.76)
        ) {
          return SURFACE_BLACK_ICE;
        }
        return SURFACE_SNOW_TARMAC;
      },
      sampleAt: sampleGlacierTrackAt,
      sampleArray: sampleGlacierTrackArray,
      getWidthAt: getGlacierTrackWidthAt,
      getLateralBounds,
      isInGap: isInGlacierGap,
      getRampOffsetAt: getGlacierRampOffsetAt,
    };
  }
  return cachedGlacierAdapter;
}
