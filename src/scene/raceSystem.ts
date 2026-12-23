import { DRIVE_CONSTANTS } from './drivePhysics';
import {
  getAetherTrackAdapter,
  getSplitLaneCenter,
  resolveSplitDividerAt,
  TrackAdapter,
} from './trackAdapter';

export type PowerUpType =
  | 'nitro'
  | 'shunt'
  | 'bolt'
  | 'barge'
  | 'mine'
  | 'shield'
  | 'repair'
  | 'shock';

export interface PowerUpMeta {
  type: PowerUpType;
  label: string;
  color: number;
  hex: string;
  accentHex: string;
}

export const POWER_UPS: Record<PowerUpType, PowerUpMeta> = {
  nitro: { type: 'nitro', label: 'Nitro', color: 0x38e8ff, hex: '#38e8ff', accentHex: '#e0faff' },
  shunt: { type: 'shunt', label: 'Shunt', color: 0xff4d6d, hex: '#ff4d6d', accentHex: '#fecdd3' },
  bolt: { type: 'bolt', label: 'Bolt', color: 0xfbbf24, hex: '#fbbf24', accentHex: '#fef3c7' },
  barge: { type: 'barge', label: 'Barge', color: 0xc084fc, hex: '#c084fc', accentHex: '#f3e8ff' },
  mine: { type: 'mine', label: 'Mine', color: 0xff6b1a, hex: '#ff6b1a', accentHex: '#ffedd5' },
  shield: { type: 'shield', label: 'Shield', color: 0x67e8f9, hex: '#67e8f9', accentHex: '#cffafe' },
  repair: { type: 'repair', label: 'Repair', color: 0x34d399, hex: '#34d399', accentHex: '#d1fae5' },
  shock: { type: 'shock', label: 'Shock', color: 0x60a5fa, hex: '#60a5fa', accentHex: '#dbeafe' },
};

export const POWER_UP_ORDER: readonly PowerUpType[] = [
  'nitro',
  'shunt',
  'bolt',
  'barge',
  'mine',
  'shield',
  'repair',
  'shock',
];

export const MAX_INVENTORY_SLOTS = 3;
export const MAX_RACER_HP = 5;
export const PICKUP_RESPAWN_SECONDS = 6.0;
export const TOTAL_LAPS = 3;

export interface PickupNode {
  id: string;
  t: number;
  lateral: number;
  type: PowerUpType;
  respawnTimer: number; // 0 = active & collectible
}

const LANE_FRACS = [-1, 0, 1] as const;

const ROW_LAYOUTS: Array<{ t: number; items: [PowerUpType, PowerUpType, PowerUpType] }> = [
  { t: 0.048, items: ['nitro', 'shunt', 'bolt'] },
  { t: 0.118, items: ['shield', 'nitro', 'barge'] },
  { t: 0.186, items: ['bolt', 'repair', 'mine'] },
  { t: 0.262, items: ['shunt', 'shock', 'nitro'] },
  { t: 0.312, items: ['barge', 'shield', 'bolt'] },
  { t: 0.388, items: ['nitro', 'mine', 'repair'] },
  { t: 0.468, items: ['shock', 'shunt', 'shield'] },
  { t: 0.542, items: ['bolt', 'nitro', 'barge'] },
  { t: 0.618, items: ['shield', 'shock', 'nitro'] },
  { t: 0.688, items: ['repair', 'shunt', 'mine'] },
  { t: 0.778, items: ['nitro', 'barge', 'bolt'] },
  { t: 0.832, items: ['shunt', 'shield', 'shock'] },
  { t: 0.896, items: ['mine', 'nitro', 'repair'] },
  { t: 0.942, items: ['bolt', 'shunt', 'nitro'] },
];

export function createInitialPickups(
  track: TrackAdapter = getAetherTrackAdapter()
): PickupNode[] {
  const nodes: PickupNode[] = [];
  const pool = track.powerUpPool && track.powerUpPool.length > 0 ? track.powerUpPool : null;
  let poolCursor = 0;

  ROW_LAYOUTS.forEach((row, rIdx) => {
    const roadWidth = track.getWidthAt(row.t);
    const laneOffset = Math.min(6.2, Math.max(3.4, roadWidth * 0.5 - 2.6));
    const divider = resolveSplitDividerAt(track.splitSection, row.t);
    row.items.forEach((defaultType, cIdx) => {
      let lat = LANE_FRACS[cIdx] * laneOffset;
      if (divider && track.splitSection) {
        const minClear = divider.halfWidth + 2.0;
        if (Math.abs(lat - divider.centerLateral) < minClear) {
          const choice = cIdx === 1 ? 'safe' : lat >= divider.centerLateral ? 'safe' : 'shortcut';
          lat = getSplitLaneCenter(track.splitSection, roadWidth, choice);
        }
      }
      // Track-specific pool flavors each circuit while preserving balanced coverage
      const type =
        pool && (rIdx + cIdx) % 2 === 1
          ? (pool[poolCursor++ % pool.length] as PowerUpType)
          : defaultType;
      nodes.push({
        id: `pk_${rIdx}_${cIdx}`,
        t: row.t,
        lateral: lat,
        type,
        respawnTimer: 0,
      });
    });
  });

  // Bonus high-value reward node inside the risky split-path shortcut lane!
  if (track.splitSection) {
    const split = track.splitSection;
    const bonusT = (split.startT + split.endT) * 0.5 - 0.018;
    const bonusLat = getSplitLaneCenter(split, track.getWidthAt(bonusT), 'shortcut');
    nodes.push({
      id: `pk_split_bonus`,
      t: bonusT,
      lateral: bonusLat,
      type: track.id === 'volcanic' ? 'shunt' : 'nitro',
      respawnTimer: 0,
    });
  }
  return nodes;
}

export interface PowerUpInventory {
  slots: PowerUpType[]; // max 3
  selectedIndex: number;
}

export function addPickupToInventory(inv: PowerUpInventory, type: PowerUpType): boolean {
  if (inv.slots.length >= MAX_INVENTORY_SLOTS) return false;
  inv.slots.push(type);
  if (inv.slots.length === 1) inv.selectedIndex = 0;
  return true;
}

export function cycleInventorySlot(inv: PowerUpInventory, dir: 1 | -1 = 1): void {
  if (inv.slots.length <= 1) return;
  inv.selectedIndex = (inv.selectedIndex + dir + inv.slots.length) % inv.slots.length;
}

export function consumeSelectedPowerUp(inv: PowerUpInventory): PowerUpType | null {
  if (inv.slots.length === 0) return null;
  const idx = Math.max(0, Math.min(inv.slots.length - 1, inv.selectedIndex));
  const [used] = inv.slots.splice(idx, 1);
  if (inv.slots.length === 0) {
    inv.selectedIndex = 0;
  } else {
    inv.selectedIndex = idx % inv.slots.length;
  }
  return used;
}

export type AiPersonality = 'bruiser' | 'ace' | 'tactician' | 'wildcard';

export interface AiPersonalityProfile {
  id: AiPersonality;
  /** Tendency to squeeze/block nearby rivals (0..1) */
  aggression: number;
  /** Priority boost for grabbing power-ups over pure apex line (0..1) */
  itemBias: number;
  /** Corner speed retention skill (0.85..1.0) */
  cornerSkill: number;
  /** Chance per sharp corner check of running briefly wide (0..1) */
  mistakeRate: number;
  /** Human-like delay before popping a reactive Shield (seconds) */
  shieldReactionSec: number;
}

export const AI_PERSONALITY_PROFILES: Record<AiPersonality, AiPersonalityProfile> = {
  bruiser: {
    id: 'bruiser',
    aggression: 0.9,
    itemBias: 0.55,
    cornerSkill: 0.92,
    mistakeRate: 0.14,
    shieldReactionSec: 0.3,
  },
  ace: {
    id: 'ace',
    aggression: 0.42,
    itemBias: 0.48,
    cornerSkill: 1.0,
    mistakeRate: 0.04,
    shieldReactionSec: 0.2,
  },
  tactician: {
    id: 'tactician',
    aggression: 0.5,
    itemBias: 0.92,
    cornerSkill: 0.95,
    mistakeRate: 0.08,
    shieldReactionSec: 0.16,
  },
  wildcard: {
    id: 'wildcard',
    aggression: 0.72,
    itemBias: 0.74,
    cornerSkill: 0.89,
    mistakeRate: 0.22,
    shieldReactionSec: 0.36,
  },
};

const PERSONALITY_ORDER: readonly AiPersonality[] = [
  'ace',
  'bruiser',
  'tactician',
  'wildcard',
  'bruiser',
];

export interface AiRacerState {
  id: string;
  driverId: string;
  name: string;
  primaryColor: number;
  personality: AiPersonality;
  t: number;
  lateral: number;
  targetLateral: number;
  speed: number;
  basePace: number; // fraction of player MAX_SPEED
  headingOffset: number;
  steerAngle: number;
  driftDir: -1 | 0 | 1;
  boostTimer: number;
  shieldTimer: number;
  stunTimer: number;
  wallHitTimer: number;
  wheelSpin: number;
  lap: number;
  lapProgress: number;
  hp: number;
  inventory: PowerUpInventory;
  fireCooldown: number;
  laneTimer: number;
  padCooldown: number;
  drafting?: boolean;
  mistakeTimer?: number;
  mistakeCheckCooldown?: number;
  mistakeDir?: -1 | 1;
  shieldReactionTimer?: number;
  airHeight?: number;
  airVelY?: number;
  airborne?: boolean;
  preferredLaneFrac?: number; // persistent lane bias across the 15-25m road (-0.65..+0.65)
  latVel?: number; // smoothed lateral velocity (m/s)
  driftSlip?: number; // smoothed visual chassis drift slip angle (rad)
}

export interface AiRacerDef {
  driverId: string;
  name: string;
  primaryColor: number;
}

export function createAiRacers(
  availableDrivers: readonly AiRacerDef[],
  playerDriverId: string,
  startT: number = DRIVE_CONSTANTS.START_T
): AiRacerState[] {
  const candidates = availableDrivers.filter((d) => d.driverId !== playerDriverId);
  const paces = [1.045, 1.02, 1.0, 0.985, 0.965];
  const wrapT = (v: number) => ((v % 1) + 1) % 1;
  const gridSlots: Array<{ dT: number; lateral: number }> = [
    { dT: 0.0025, lateral: 4.5 },
    { dT: 0.0035, lateral: -4.5 },
    { dT: 0.0055, lateral: 4.5 },
    { dT: 0.0065, lateral: -4.5 },
    { dT: 0.0085, lateral: 0.0 },
  ];

  // Spread each rival naturally across the ~20m road so packs fan out instead of single-filing
  const preferredLaneFracs = [0.52, -0.56, 0.2, -0.26, -0.02];

  return gridSlots.map((slot, i) => {
    const driver = candidates[i % candidates.length];
    const personality = PERSONALITY_ORDER[i % PERSONALITY_ORDER.length];
    return {
      id: `ai_${i}`,
      driverId: driver.driverId,
      name: driver.name,
      primaryColor: driver.primaryColor,
      personality,
      t: wrapT(startT + slot.dT),
      lateral: slot.lateral,
      targetLateral: slot.lateral,
      speed: 0,
      basePace: paces[i % paces.length],
      headingOffset: 0,
      steerAngle: 0,
      driftDir: 0,
      boostTimer: 0,
      shieldTimer: 0,
      stunTimer: 0,
      wallHitTimer: 0,
      wheelSpin: 0,
      lap: 1,
      lapProgress: slot.dT,
      hp: MAX_RACER_HP,
      inventory: { slots: [], selectedIndex: 0 },
      fireCooldown: 0.8 + i * 0.25,
      laneTimer: 1.0 + i * 0.25,
      padCooldown: 0,
      drafting: false,
      mistakeTimer: 0,
      mistakeCheckCooldown: 2.5 + i * 0.9,
      mistakeDir: i % 2 === 0 ? 1 : -1,
      shieldReactionTimer: 0,
      airHeight: 0,
      airVelY: 0,
      airborne: false,
      preferredLaneFrac: preferredLaneFracs[i % preferredLaneFracs.length],
      latVel: 0,
      driftSlip: 0,
    };
  });
}

export interface RaceRacerSnapshot {
  id: string;
  isPlayer: boolean;
  t: number;
  lateral: number;
  lapProgress: number;
  speed: number;
  hp: number;
  shieldTimer: number;
  primaryColor: number;
  name: string;
}

export interface ActiveProjectile {
  id: number;
  kind: 'shunt' | 'bolt' | 'mine' | 'shock';
  ownerId: string;
  t: number;
  lateral: number;
  speed: number; // m/s along track
  latSpeed: number; // m/s lateral
  targetId: string | null;
  life: number;
  maxLife: number;
  radiusMeters: number;
}

export interface BargeWave {
  id: number;
  ownerId: string;
  t: number;
  lateral: number;
  life: number;
  maxLife: number;
  radiusMeters: number;
}

/**
 * Signed shortest arc-length delta from `fromT` to `toT` in [-0.5, +0.5].
 */
export function wrappedDeltaT(fromT: number, toT: number): number {
  let d = toT - fromT;
  while (d > 0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

export interface AiPowerUpDecision {
  slotIndex: number;
  reason: 'reactive_shield' | 'repair' | 'barge' | 'trap' | 'shunt' | 'bolt' | 'nitro' | 'cycle';
}

/**
 * Checks whether an active hostile projectile (homing Shunt or aligned Bolt)
 * is actively threatening the given AI racer.
 */
export function hasIncomingThreat(
  ai: AiRacerState,
  projectiles: readonly ActiveProjectile[],
  totalLengthMeters: number
): boolean {
  for (let i = 0; i < projectiles.length; i++) {
    const p = projectiles[i];
    if (p.ownerId === ai.id) continue;
    if (p.kind === 'shunt') {
      if (p.targetId === ai.id) {
        const dist = trackSpaceDistance(p.t, p.lateral, ai.t, ai.lateral, totalLengthMeters);
        if (dist < 115) return true;
      }
    } else if (p.kind === 'bolt') {
      const ds = wrappedDeltaT(p.t, ai.t) * totalLengthMeters; // >0 means bolt is behind AI
      if (ds > 2 && ds < 68 && Math.abs(p.lateral - ai.lateral) < 3.4) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Blur-inspired tactical power-up brain: holds items until situations actually
 * justify firing (reactive shields, aligned bolts, close barges, pursuer traps,
 * straightaway nitros) rather than blindly dumping inventory on a timer.
 */
export function chooseAiPowerUp(
  ai: AiRacerState,
  otherRacers: readonly RaceRacerSnapshot[],
  projectiles: readonly ActiveProjectile[],
  trackCurvature: number,
  totalLengthMeters: number,
  dt: number
): AiPowerUpDecision | null {
  const slots = ai.inventory.slots;
  if (slots.length === 0) {
    ai.shieldReactionTimer = 0;
    return null;
  }

  const profile = AI_PERSONALITY_PROFILES[ai.personality ?? 'ace'];
  const fullInv = slots.length >= MAX_INVENTORY_SLOTS;

  // 1. Reactive Shield: detect incoming homing Shunt or aligned Bolt with human reaction delay
  const threatened = hasIncomingThreat(ai, projectiles, totalLengthMeters);
  const shieldIdx = slots.indexOf('shield');
  if (threatened && shieldIdx !== -1 && ai.shieldTimer <= 0.1) {
    ai.shieldReactionTimer = (ai.shieldReactionTimer ?? 0) + dt;
    if (ai.shieldReactionTimer >= profile.shieldReactionSec) {
      ai.shieldReactionTimer = 0;
      return { slotIndex: shieldIdx, reason: 'reactive_shield' };
    }
  } else {
    ai.shieldReactionTimer = 0;
  }

  // Respect firing cadence for non-reactive offensive/utility items
  if (ai.fireCooldown > 0) return null;

  // 2. Repair when hurt (or slightly bruised if inventory is full)
  const repairIdx = slots.indexOf('repair');
  if (repairIdx !== -1 && (ai.hp <= 2 || (fullInv && ai.hp < MAX_RACER_HP))) {
    return { slotIndex: repairIdx, reason: 'repair' };
  }

  // Scan relative rival geometry once for all tactical checks
  let closestDist = Infinity;
  let hasTargetAheadShunt = false;
  let hasUnshieldedShuntTarget = false;
  let hasAlignedBoltTarget = false;
  let hasClosePursuer = false;

  for (let i = 0; i < otherRacers.length; i++) {
    const r = otherRacers[i];
    if (r.id === ai.id) continue;
    const ds = wrappedDeltaT(ai.t, r.t) * totalLengthMeters;
    const dl = r.lateral - ai.lateral;
    const dist = Math.hypot(ds, dl);
    if (dist < closestDist) closestDist = dist;

    if (ds > 3 && ds < 165) {
      hasTargetAheadShunt = true;
      if (r.shieldTimer <= 0) hasUnshieldedShuntTarget = true;
    }
    if (ds > 4 && ds < 98 && Math.abs(dl) < 3.6 && r.shieldTimer <= 0) {
      hasAlignedBoltTarget = true;
    }
    if (ds < -2.5 && ds > -42 && Math.abs(dl) < 4.8) {
      hasClosePursuer = true;
    }
  }

  // 3. Barge: only trigger when a rival is genuinely inside shockwave range
  const bargeIdx = slots.indexOf('barge');
  if (bargeIdx !== -1 && closestDist <= 13.5) {
    return { slotIndex: bargeIdx, reason: 'barge' };
  }

  // 4. Mine / Shock traps: drop right in front of a close pursuer (or choke point when full)
  const mineIdx = slots.indexOf('mine');
  if (mineIdx !== -1 && hasClosePursuer) {
    return { slotIndex: mineIdx, reason: 'trap' };
  }
  const shockIdx = slots.indexOf('shock');
  if (shockIdx !== -1 && hasClosePursuer) {
    return { slotIndex: shockIdx, reason: 'trap' };
  }

  // 5. Aligned Bolt shot when lined up behind an unshielded rival
  const boltIdx = slots.indexOf('bolt');
  if (boltIdx !== -1 && hasAlignedBoltTarget) {
    return { slotIndex: boltIdx, reason: 'bolt' };
  }

  // 6. Shunt homing shot when an unshielded rival is within lock range
  const shuntIdx = slots.indexOf('shunt');
  if (shuntIdx !== -1 && hasUnshieldedShuntTarget) {
    return { slotIndex: shuntIdx, reason: 'shunt' };
  }

  // 7. Nitro on straights / gentle curves (avoid boosting blindly into sharp hairpins)
  const nitroIdx = slots.indexOf('nitro');
  if (
    nitroIdx !== -1 &&
    ai.boostTimer <= 0.1 &&
    ai.stunTimer <= 0 &&
    (Math.abs(trackCurvature) < 0.0085 || fullInv)
  ) {
    return { slotIndex: nitroIdx, reason: 'nitro' };
  }

  // 8. If inventory is completely full, cycle out the best usable item so pickups aren't wasted
  if (fullInv) {
    if (shuntIdx !== -1 && hasTargetAheadShunt) return { slotIndex: shuntIdx, reason: 'cycle' };
    if (boltIdx !== -1) return { slotIndex: boltIdx, reason: 'cycle' };
    if (mineIdx !== -1) return { slotIndex: mineIdx, reason: 'cycle' };
    if (shockIdx !== -1) return { slotIndex: shockIdx, reason: 'cycle' };
    if (shieldIdx !== -1 && ai.shieldTimer <= 0) return { slotIndex: shieldIdx, reason: 'cycle' };
    return { slotIndex: 0, reason: 'cycle' };
  }

  return null;
}

export function stepAiRacer(
  ai: AiRacerState,
  playerLapProgress: number,
  activeMines: readonly ActiveProjectile[],
  pickups: readonly PickupNode[],
  dt: number,
  totalLengthMeters: number,
  racingActive: boolean,
  otherRacers: readonly RaceRacerSnapshot[] = [],
  track: TrackAdapter = getAetherTrackAdapter()
): void {
  if (!racingActive) {
    ai.speed = Math.max(0, ai.speed - 25 * dt);
    ai.drafting = false;
    return;
  }

  const profile = AI_PERSONALITY_PROFILES[ai.personality ?? 'ace'];

  if (ai.boostTimer > 0) ai.boostTimer = Math.max(0, ai.boostTimer - dt);
  if (ai.shieldTimer > 0) ai.shieldTimer = Math.max(0, ai.shieldTimer - dt);
  if (ai.stunTimer > 0) ai.stunTimer = Math.max(0, ai.stunTimer - dt);
  if (ai.wallHitTimer > 0) ai.wallHitTimer = Math.max(0, ai.wallHitTimer - dt);
  if (ai.fireCooldown > 0) ai.fireCooldown = Math.max(0, ai.fireCooldown - dt);
  if (ai.padCooldown > 0) ai.padCooldown = Math.max(0, ai.padCooldown - dt);
  if ((ai.mistakeTimer ?? 0) > 0) ai.mistakeTimer = Math.max(0, (ai.mistakeTimer ?? 0) - dt);
  if ((ai.mistakeCheckCooldown ?? 0) > 0) {
    ai.mistakeCheckCooldown = Math.max(0, (ai.mistakeCheckCooldown ?? 0) - dt);
  }
  ai.laneTimer -= dt;

  const frame = track.sampleAt(ai.t);
  const absCurv = Math.abs(frame.curvature);

  // Occasional human-like corner overshoot mistake on sharp bends (varies by personality)
  if (
    !ai.airborne &&
    ai.stunTimer <= 0 &&
    (ai.mistakeTimer ?? 0) <= 0 &&
    (ai.mistakeCheckCooldown ?? 0) <= 0 &&
    absCurv > 0.011 &&
    ai.speed > 38
  ) {
    ai.mistakeCheckCooldown = 3.2 + Math.random() * 2.4;
    if (Math.random() < profile.mistakeRate) {
      ai.mistakeTimer = 0.85 + Math.random() * 0.45;
      ai.mistakeDir = frame.curvature >= 0 ? -1 : 1; // slide toward outside edge of corner
    }
  }

  // Slipstream / drafting detection & smart multi-lane traffic awareness
  let isDrafting = false;
  let closestBlockAhead: { ds: number; lateral: number } | null = null;
  let closestBlockDist = Infinity;
  let blockTargetLat: number | null = null;
  let sideRepulsion = 0;

  const maxLat = Math.max(2.5, frame.width * 0.5 - 2.0);
  const comfortSideGap = 5.4; // generous spacing so bots fan across the ~20m road instead of clumping

  // Helper: score how crowded a candidate lateral lane is among nearby rivals
  const laneCrowdCost = (candLat: number): number => {
    let cost = 0;
    for (let k = 0; k < otherRacers.length; k++) {
      const o = otherRacers[k];
      if (o.id === ai.id) continue;
      const dsO = wrappedDeltaT(ai.t, o.t) * totalLengthMeters;
      if (dsO > -8 && dsO < 30) {
        const dlO = Math.abs(o.lateral - candLat);
        if (dlO < comfortSideGap) {
          cost += (comfortSideGap - dlO) * (dsO >= -3 && dsO <= 14 ? 2.2 : 1.0);
        }
      }
    }
    return cost;
  };

  for (let i = 0; i < otherRacers.length; i++) {
    const other = otherRacers[i];
    if (other.id === ai.id) continue;
    const ds = wrappedDeltaT(ai.t, other.t) * totalLengthMeters; // >0 = other is ahead
    const dl = other.lateral - ai.lateral;
    const absDl = Math.abs(dl);

    // Slipstream tow when tucked cleanly behind a car ahead
    if (ds > 6 && ds < 40 && absDl < 2.4 && other.speed > 24) {
      isDrafting = true;
    }

    // Track ONLY the single closest blocking car directly ahead for clean, non-oscillating overtakes
    if (ds > 2.5 && ds < 34 && absDl < 4.5 && ai.speed >= other.speed - 3) {
      if (ds < closestBlockDist) {
        closestBlockDist = ds;
        closestBlockAhead = { ds, lateral: other.lateral };
      }
    }

    // Soft defensive block only when no one is side-by-side and rival is closing cleanly behind
    if (
      ds < -4.5 &&
      ds > -22 &&
      absDl < 4.6 &&
      other.speed >= ai.speed - 1.5 &&
      profile.aggression >= 0.72
    ) {
      blockTargetLat = other.lateral * 0.55 + ai.lateral * 0.45;
    }

    // Smooth symmetric side-by-side repulsion field so packs naturally fan out 2- & 3-wide
    if (Math.abs(ds) < 8.5 && absDl < comfortSideGap) {
      const longWeight = 1 - Math.abs(ds) / 8.5;
      const pushStrength = (comfortSideGap - absDl) / comfortSideGap;
      // Tie-break deterministically by id when perfectly aligned so cars never jitter
      const awaySign = absDl > 0.08 ? (dl > 0 ? -1 : 1) : ai.id < other.id ? -1 : 1;
      const aggFactor = profile.aggression >= 0.85 ? 0.85 : 1.25;
      sideRepulsion += awaySign * pushStrength * longWeight * 4.4 * aggFactor;
    }
  }
  ai.drafting = isDrafting;

  // Choose the cleaner, less-crowded side when overtaking the closest rival ahead
  let overtakeTargetLat: number | null = null;
  if (closestBlockAhead) {
    const passGap = 5.2;
    const candRight = Math.min(maxLat, closestBlockAhead.lateral + passGap);
    const candLeft = Math.max(-maxLat, closestBlockAhead.lateral - passGap);
    const roomRight = candRight - closestBlockAhead.lateral;
    const roomLeft = closestBlockAhead.lateral - candLeft;
    const rightScore =
      (roomRight >= 3.2 ? roomRight : roomRight - 10) - laneCrowdCost(candRight) * 1.6;
    const leftScore =
      (roomLeft >= 3.2 ? roomLeft : roomLeft - 10) - laneCrowdCost(candLeft) * 1.6;
    overtakeTargetLat = rightScore >= leftScore ? candRight : candLeft;
  }

  // Softer, fairer Blur-style rubber-banding (rewards clean driving & real wrecks)
  const progressGap = playerLapProgress - ai.lapProgress; // >0 means player is ahead
  const rubberBand =
    progressGap >= 0
      ? Math.min(0.085, progressGap * 0.65)
      : Math.max(-0.05, progressGap * 0.38);

  // Corner slowdown reflects genuine curve sharpness and driver cornering skill
  const cornerPenaltyBase = Math.min(0.14, absCurv * 9.5) * (1.28 - profile.cornerSkill * 0.55);
  const mistakeSlowdown = (ai.mistakeTimer ?? 0) > 0 ? 0.9 : 1.0;
  const draftBonus = isDrafting ? 1.045 : 1.0;

  const aiSurface = track.getSurfaceAt(ai.t, ai.lateral);
  const desiredMax =
    ai.stunTimer > 0
      ? DRIVE_CONSTANTS.MAX_SPEED * 0.46
      : ai.boostTimer > 0
        ? DRIVE_CONSTANTS.BOOST_MAX_SPEED * Math.max(1, aiSurface.speedMul * 0.99)
        : DRIVE_CONSTANTS.MAX_SPEED *
          aiSurface.speedMul *
          (ai.basePace + rubberBand) *
          (1 - cornerPenaltyBase) *
          draftBonus *
          mistakeSlowdown;

  const accel = ai.boostTimer > 0 ? 74 : ai.stunTimer > 0 ? 18 : isDrafting ? 56 : 50;
  ai.speed += (desiredMax - ai.speed) * Math.min(1, dt * (accel / 18));
  ai.speed = Math.max(0, Math.min(DRIVE_CONSTANTS.BOOST_MAX_SPEED * 1.08, ai.speed));

  // Steering priority: persistent multi-lane racing line -> pickups -> boost pads -> overtake/repel -> mines -> jump
  const laneFrac = ai.preferredLaneFrac ?? 0;
  if (ai.laneTimer <= 0) {
    ai.laneTimer = 1.6 + Math.random() * 1.8;
    const apexBias =
      absCurv > 0.0045
        ? Math.sign(frame.curvature) * (maxLat * (0.34 + profile.cornerSkill * 0.24))
        : laneFrac * maxLat * 0.92;
    const spread = (1.1 - profile.cornerSkill * 0.4) * maxLat * 0.28;
    ai.targetLateral = apexBias + (Math.random() - 0.5) * spread;
  }

  // Desired lane starts from committed racing line, then only overrides gently when safe
  let desiredLat = ai.targetLateral;

  // Aim toward a nearby pickup if inventory has room & the pickup lane isn't already packed
  const lookAheadT = (48 + profile.itemBias * 20) / Math.max(1, totalLengthMeters);
  if (ai.inventory.slots.length < MAX_INVENTORY_SLOTS) {
    let bestScore = Infinity;
    let bestLat: number | null = null;
    for (let i = 0; i < pickups.length; i++) {
      const pk = pickups[i];
      if (pk.respawnTimer > 0) continue;
      const dtAhead = wrappedDeltaT(ai.t, pk.t);
      if (dtAhead > 0 && dtAhead < lookAheadT) {
        const crowd = laneCrowdCost(pk.lateral);
        const score =
          dtAhead * totalLengthMeters +
          Math.abs(pk.lateral - ai.lateral) * (1.55 - profile.itemBias * 0.55) +
          crowd * 3.0;
        if (score < bestScore) {
          bestScore = score;
          bestLat = pk.lateral;
        }
      }
    }
    if (bestLat !== null) desiredLat = bestLat;
  }

  // Target upcoming boost pads using each bot's own sub-lane across the wide pad ribbon
  const padLookAheadT = 64 / Math.max(1, totalLengthMeters);
  for (let i = 0; i < track.boostPads.length; i++) {
    const pad = track.boostPads[i];
    const dtAhead = wrappedDeltaT(ai.t, pad.t);
    if (dtAhead > 0 && dtAhead < padLookAheadT) {
      const padHalf = Math.max(0.8, pad.widthMeters * 0.34);
      const subLaneTarget = pad.lateralCenter + laneFrac * padHalf;
      if (profile.cornerSkill >= 0.94 || Math.abs(subLaneTarget - ai.lateral) < 8.5) {
        desiredLat = subLaneTarget;
      }
      break;
    }
  }

  // Apply traffic awareness (clean overtake or occasional block, then smooth side-by-side cushion)
  if (overtakeTargetLat !== null) {
    desiredLat = overtakeTargetLat;
  } else if (blockTargetLat !== null && Math.abs(sideRepulsion) < 0.8) {
    desiredLat = blockTargetLat;
  }
  desiredLat += sideRepulsion;

  // Apply brief overshoot drift during a corner mistake
  if ((ai.mistakeTimer ?? 0) > 0) {
    desiredLat = (ai.mistakeDir ?? 1) * maxLat * 0.88;
  }

  // Dodge armed mines directly in path (highest hazard priority)
  for (let i = 0; i < activeMines.length; i++) {
    const m = activeMines[i];
    if (m.ownerId === ai.id) continue;
    const dtAhead = wrappedDeltaT(ai.t, m.t);
    if (dtAhead > 0 && dtAhead < 44 / Math.max(1, totalLengthMeters)) {
      if (Math.abs(ai.lateral - m.lateral) < 3.8) {
        desiredLat = m.lateral >= 0 ? -maxLat * 0.68 : maxLat * 0.68;
        break;
      }
    }
  }

  // Gently stay inside the generous jump landing deck (if this track has a gap jump)
  if (track.gapJump) {
    const dtToJump = wrappedDeltaT(ai.t, track.gapJump.rampStartT);
    if (dtToJump > 0 && dtToJump < 46 / Math.max(1, totalLengthMeters)) {
      const jumpHalf = maxLat * 0.62;
      desiredLat = Math.max(-jumpHalf, Math.min(jumpHalf, desiredLat));
    }
  }

  // Respect Blur-style Split-Path median dividers & pick safe vs risky shortcut lane cleanly
  if (track.splitSection) {
    const split = track.splitSection;
    const distToSplitStart = wrappedDeltaT(ai.t, split.startT);
    const lookAheadSplit = 95 / Math.max(1, totalLengthMeters);
    const inSplit = ai.t >= split.startT && ai.t <= split.endT;
    const approachingSplit = distToSplitStart > 0 && distToSplitStart < lookAheadSplit;

    if (inSplit || approachingSplit) {
      // Aces & bruisers favor the tight high-reward shortcut; rookies take the wider safe lane
      const prefersShortcut =
        profile.id === 'ace' ||
        profile.id === 'bruiser' ||
        (profile.id === 'wildcard' && (ai.preferredLaneFrac ?? 0) >= 0);
      const chosenLane: 'shortcut' | 'safe' = inSplit
        ? (split.shortcutSide === 'right'
            ? ai.lateral >= split.dividerLateral
            : ai.lateral <= split.dividerLateral)
          ? 'shortcut'
          : 'safe'
        : prefersShortcut
          ? 'shortcut'
          : 'safe';
      const laneCenter = getSplitLaneCenter(split, frame.width, chosenLane);
      desiredLat = laneCenter;

      // If taking shortcut, aim for the bonus boost pad inside it
      if (chosenLane === 'shortcut') {
        const pad = split.shortcutBoostPad;
        const dtPad = wrappedDeltaT(ai.t, pad.t);
        if (dtPad > 0 && dtPad < 68 / Math.max(1, totalLengthMeters)) {
          desiredLat = pad.lateralCenter;
        }
      }
    }
  }

  desiredLat = Math.max(-maxLat, Math.min(maxLat, desiredLat));
  // Smooth committed targetLateral so instant swaps don't whip the steering wheel
  ai.targetLateral = desiredLat;

  // Critically-damped lateral steering velocity so lane changes glide smoothly like real cars
  const prevLatVel = ai.latVel ?? 0;
  const latDiff = desiredLat - ai.lateral;
  const desiredLatVel = Math.max(-8.8, Math.min(8.8, latDiff * 2.15));
  const maxLatDelta = 17.5 * dt; // bounded lateral acceleration prevents snapping
  const velDelta = Math.max(-maxLatDelta, Math.min(maxLatDelta, desiredLatVel - prevLatVel));
  const latVel = prevLatVel + velDelta;
  ai.latVel = latVel;

  let nextLat = ai.lateral + latVel * dt;

  // Solid split-divider collision for AI (check both current and projected nextT for the entry nose)
  if (track.splitSection) {
    const nextTProbe = ((ai.t + (ai.speed * dt) / Math.max(1, totalLengthMeters)) % 1 + 1) % 1;
    const divider =
      resolveSplitDividerAt(track.splitSection, nextTProbe) ??
      resolveSplitDividerAt(track.splitSection, ai.t);
    if (divider) {
      const minClear = divider.halfWidth + 1.18;
      const offset = nextLat - divider.centerLateral;
      if (Math.abs(offset) < minClear) {
        const pushSign =
          Math.abs(offset) > 0.02
            ? Math.sign(offset)
            : ai.lateral >= divider.centerLateral
              ? 1
              : -1;
        nextLat = divider.centerLateral + pushSign * minClear;
        ai.latVel = pushSign * 1.6;
      }
    }
  }

  if (nextLat > maxLat) {
    ai.lateral = maxLat;
    if (ai.latVel > 0) ai.latVel *= 0.2;
  } else if (nextLat < -maxLat) {
    ai.lateral = -maxLat;
    if (ai.latVel < 0) ai.latVel *= 0.2;
  } else {
    ai.lateral = nextLat;
  }

  // Smooth wheel steer angle, chassis yaw heading, and drift slip angle (no binary snaps!)
  const targetSteer = Math.max(
    -0.44,
    Math.min(0.44, (desiredLatVel - latVel * 0.35) * 0.055 + frame.curvature * 16)
  );
  ai.steerAngle += (targetSteer - ai.steerAngle) * (1 - Math.exp(-8.5 * dt));

  const targetHeading = Math.max(
    -0.28,
    Math.min(0.28, Math.atan2(latVel, Math.max(18, ai.speed)) * 1.15)
  );
  ai.headingOffset += (targetHeading - ai.headingOffset) * (1 - Math.exp(-8.0 * dt));

  const wasDrifting = ai.driftDir !== 0;
  ai.driftDir =
    !ai.airborne && absCurv > 0.0085 && ai.speed > 42
      ? frame.curvature > 0
        ? 1
        : -1
      : 0;
  const targetSlip = ai.driftDir !== 0 ? ai.driftDir * 0.19 : 0;
  const prevSlip = ai.driftSlip ?? 0;
  ai.driftSlip = prevSlip + (targetSlip - prevSlip) * (1 - Math.exp(-7.5 * dt));
  if (Math.abs(ai.driftSlip) < 0.001 && ai.driftDir === 0) ai.driftSlip = 0;

  // Exit drift mini-turbo boost so rivals accelerate out of corners just like players
  if (wasDrifting && ai.driftDir === 0 && ai.boostTimer <= 0 && ai.stunTimer <= 0 && (ai.mistakeTimer ?? 0) <= 0) {
    ai.boostTimer = 0.52 + profile.cornerSkill * 0.16;
  }

  // Check boost pad overlap for AI too
  if (!ai.airborne && ai.padCooldown <= 0 && ai.speed > 6) {
    let aiHitPad = false;
    for (let i = 0; i < track.boostPads.length; i++) {
      const pad = track.boostPads[i];
      if (Math.abs(wrappedDeltaT(ai.t, pad.t)) <= (pad.lengthMeters * 0.5 + 1.5) / totalLengthMeters) {
        if (Math.abs(ai.lateral - pad.lateralCenter) <= pad.widthMeters * 0.5 + 1.0) {
          ai.boostTimer = Math.max(ai.boostTimer, 1.35);
          ai.padCooldown = 0.8;
          aiHitPad = true;
          break;
        }
      }
    }
    if (!aiHitPad && track.splitSection) {
      const pad = track.splitSection.shortcutBoostPad;
      if (Math.abs(wrappedDeltaT(ai.t, pad.t)) <= (pad.lengthMeters * 0.5 + 1.5) / totalLengthMeters) {
        if (Math.abs(ai.lateral - pad.lateralCenter) <= pad.widthMeters * 0.5 + 1.0) {
          ai.boostTimer = Math.max(ai.boostTimer, 1.45);
          ai.padCooldown = 0.8;
        }
      }
    }
  }

  const ds = ai.speed * dt;
  const dT = ds / Math.max(1, totalLengthMeters);
  const prevT = ai.t;
  ai.t = ((ai.t + dT) % 1 + 1) % 1;
  ai.lapProgress += dT;

  // AI skybridge ramp jump arc so rivals fly cleanly across the chasm (when track has one)
  if (
    track.gapJump &&
    !ai.airborne &&
    prevT <= track.gapJump.gapStartT &&
    ai.t > track.gapJump.gapStartT &&
    dT > 0
  ) {
    ai.airborne = true;
    ai.airHeight = track.gapJump.rampHeightMeters;
    ai.airVelY = Math.max(10.5, Math.min(16.0, ai.speed * 0.145 + 1.8));
  }
  if (ai.airborne) {
    ai.airVelY = (ai.airVelY ?? 0) - DRIVE_CONSTANTS.JUMP_GRAVITY * dt;
    ai.airHeight = (ai.airHeight ?? 0) + ai.airVelY * dt;
    if (!track.isInGap(ai.t)) {
      const groundH = track.getRampOffsetAt(ai.t);
      if (ai.airHeight <= groundH) {
        ai.airHeight = groundH;
        ai.airVelY = 0;
        ai.airborne = false;
      }
    }
  } else {
    ai.airHeight = track.getRampOffsetAt(ai.t);
  }

  const finishT = track.finishT;
  if (prevT < finishT && ai.t >= finishT && dT > 0 && ai.lapProgress >= 0.5) {
    ai.lap += 1;
  }
  ai.wheelSpin += (ai.speed * dt) / DRIVE_CONSTANTS.WHEEL_RADIUS;
}

export function sortRaceStandings(racers: readonly RaceRacerSnapshot[]): RaceRacerSnapshot[] {
  return [...racers].sort((a, b) => b.lapProgress - a.lapProgress);
}

export function getPlayerPositionOrdinal(pos: number): string {
  if (pos === 1) return '1st';
  if (pos === 2) return '2nd';
  if (pos === 3) return '3rd';
  return `${pos}th`;
}

/**
 * Pure helper computing world distance between two track-space positions.
 */
export function trackSpaceDistance(
  tA: number,
  latA: number,
  tB: number,
  latB: number,
  totalLengthMeters: number
): number {
  const ds = wrappedDeltaT(tA, tB) * totalLengthMeters;
  const dl = latB - latA;
  return Math.hypot(ds, dl);
}
