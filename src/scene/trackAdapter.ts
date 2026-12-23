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
import {
  getGlacierShortcutDef,
  sampleGlacierShortcutArray,
  sampleGlacierShortcutAt,
} from './glacierShortcut';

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
}

/**
 * A genuine, physically separate narrow shortcut road branching off the main circuit
 * at a shallow steering angle and rejoining further ahead (shorter real 3D distance!).
 */
export interface RealShortcutAdapter {
  id: string;
  startT: number;
  endT: number;
  side: -1 | 1;
  narrowWidthMeters: number;
  lengthMeters: number;
  savedMeters: number;
  boostPadU: number;
  boostPadWidthMeters: number;
  boostPadLengthMeters: number;
  surface: TrackSurfaceSample;
  sampleAt: (u: number) => TrackFrame;
  sampleArray: (count: number) => TrackFrame[];
}

export interface TrackAdapter {
  id: 'aether' | 'volcanic' | 'glacier';
  startT: number;
  finishT: number;
  bestLapStorageKey: string;
  totalLengthMeters: number;
  boostPads: readonly BoostPadDef[];
  gapJump: TrackGapJumpDef | null;
  shortcut: RealShortcutAdapter | null;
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

const SURFACE_NORMAL_AETHER: TrackSurfaceSample = {
  kind: 'normal',
  hudTag: null,
  grip: 1.0,
  driftSlip: 1.0,
  driftChargeMul: 1.0,
  speedMul: 1.0,
  shoulderDragMul: 1.0,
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
  speedMul: 1.06,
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
  speedMul: 1.04,
  shoulderDragMul: 1.15,
};

const AETHER_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [];

const VOLCANIC_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [
  { startT: 0.365, endT: 0.435, kind: 'slag' },
  { startT: 0.74, endT: 0.815, kind: 'slag' },
];

const GLACIER_SURFACE_ZONES: readonly SurfaceZoneVisual[] = [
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
      shortcut: null,
      surfaceZones: AETHER_SURFACE_ZONES,
      powerUpPool: AETHER_POWERUP_POOL,
      getSurfaceAt: () => SURFACE_NORMAL_AETHER,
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
    const startT = VOLCANIC_START_T - 0.0095;
    cachedVolcanicAdapter = {
      id: 'volcanic',
      startT,
      finishT: VOLCANIC_START_T,
      bestLapStorageKey: 'ignis_caldera_best_lap_ms',
      totalLengthMeters: getVolcanicTrackMetadata().totalLengthMeters,
      boostPads: VOLCANIC_BOOST_PADS,
      gapJump: null,
      shortcut: null,
      surfaceZones: VOLCANIC_SURFACE_ZONES,
      powerUpPool: VOLCANIC_POWERUP_POOL,
      getSurfaceAt: (t) => {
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
    const scDef = getGlacierShortcutDef();
    const shortcut: RealShortcutAdapter = {
      id: scDef.id,
      startT: scDef.startT,
      endT: scDef.endT,
      side: scDef.side,
      narrowWidthMeters: scDef.narrowWidthMeters,
      lengthMeters: scDef.lengthMeters,
      savedMeters: scDef.savedMeters,
      boostPadU: scDef.boostPadU,
      boostPadWidthMeters: scDef.boostPadWidthMeters,
      boostPadLengthMeters: scDef.boostPadLengthMeters,
      surface: SURFACE_BLACK_ICE,
      sampleAt: sampleGlacierShortcutAt,
      sampleArray: sampleGlacierShortcutArray,
    };
    cachedGlacierAdapter = {
      id: 'glacier',
      startT,
      finishT: GLACIER_START_T,
      bestLapStorageKey: 'boreal_ridge_best_lap_ms',
      totalLengthMeters: getGlacierTrackMetadata().totalLengthMeters,
      boostPads: GLACIER_BOOST_PADS,
      gapJump: GLACIER_GAP_JUMP,
      shortcut,
      surfaceZones: GLACIER_SURFACE_ZONES,
      powerUpPool: GLACIER_POWERUP_POOL,
      getSurfaceAt: (t) => {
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
