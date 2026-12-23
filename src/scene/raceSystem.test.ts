import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ActiveProjectile,
  addPickupToInventory,
  AI_PERSONALITY_PROFILES,
  AiRacerState,
  chooseAiPowerUp,
  consumeSelectedPowerUp,
  createAiRacers,
  createInitialPickups,
  cycleInventorySlot,
  hasIncomingThreat,
  MAX_INVENTORY_SLOTS,
  POWER_UP_ORDER,
  POWER_UPS,
  RaceRacerSnapshot,
  sortRaceStandings,
  stepAiRacer,
} from './raceSystem';
import { getTrackMetadata, TRACK_WIDTH } from './trackMath';

const TOTAL_LEN = getTrackMetadata().totalLengthMeters;

const SAMPLE_ROSTER = [
  { driverId: 'crimson', name: 'Crimson', primaryColor: 0xd9383a },
  { driverId: 'cobalt', name: 'Cobalt', primaryColor: 0x2563eb },
  { driverId: 'sunburst', name: 'Sunburst', primaryColor: 0xe09600 },
  { driverId: 'emerald', name: 'Emerald', primaryColor: 0x16a34a },
  { driverId: 'violet', name: 'Violet', primaryColor: 0x7c3aed },
  { driverId: 'orange', name: 'Orange', primaryColor: 0xea580c },
];

function makeRacerSnap(overrides: Partial<RaceRacerSnapshot> = {}): RaceRacerSnapshot {
  return {
    id: 'player',
    isPlayer: true,
    t: 0.1,
    lateral: 0,
    lapProgress: 0.1,
    speed: 45,
    hp: 5,
    shieldTimer: 0,
    primaryColor: 0xd9383a,
    name: 'Player',
    ...overrides,
  };
}

function makeAi(overrides: Partial<AiRacerState> = {}): AiRacerState {
  const ai = createAiRacers(SAMPLE_ROSTER, 'crimson')[0];
  return {
    ...ai,
    t: 0.1,
    lateral: 0,
    targetLateral: 0,
    lapProgress: 0.1,
    speed: 45,
    fireCooldown: 0,
    shieldReactionTimer: 0,
    inventory: { slots: [], selectedIndex: 0 },
    ...overrides,
  };
}

test('all 8 Blur-style power-ups exist and spawn cleanly across the 3.5 km circuit', () => {
  assert.equal(POWER_UP_ORDER.length, 8);
  const pickups = createInitialPickups();
  assert.ok(pickups.length >= 36, `expected rich pickup coverage, got ${pickups.length}`);
  const seen = new Set(pickups.map((p) => p.type));
  for (const type of POWER_UP_ORDER) {
    assert.ok(POWER_UPS[type], `missing metadata for ${type}`);
    assert.ok(seen.has(type), `power-up ${type} should spawn on track`);
  }
  for (const pk of pickups) {
    assert.ok(pk.t >= 0 && pk.t < 1, `pickup t out of range: ${pk.t}`);
    assert.ok(Math.abs(pk.lateral) < TRACK_WIDTH * 0.5 - 1.0, `pickup too close to wall: ${pk.lateral}`);
  }
});

test('3-slot Blur power-up inventory adds, cycles, caps at 3, and consumes cleanly', () => {
  const inv = { slots: [], selectedIndex: 0 };
  assert.equal(addPickupToInventory(inv, 'nitro'), true);
  assert.equal(addPickupToInventory(inv, 'shunt'), true);
  assert.equal(addPickupToInventory(inv, 'shield'), true);
  assert.equal(addPickupToInventory(inv, 'bolt'), false, 'inventory must cap at 3 slots');
  assert.equal(inv.slots.length, MAX_INVENTORY_SLOTS);

  cycleInventorySlot(inv, 1);
  assert.equal(inv.selectedIndex, 1);
  assert.equal(consumeSelectedPowerUp(inv), 'shunt');
  assert.equal(inv.slots.length, 2);
  assert.deepEqual(inv.slots, ['nitro', 'shield']);
});

test('AI racers never duplicate player driver, get distinct personalities, stay inside road bounds, and rank accurately', () => {
  const ais = createAiRacers(SAMPLE_ROSTER, 'crimson');
  assert.equal(ais.length, 5);
  assert.ok(ais.every((a) => a.driverId !== 'crimson'));

  const personalities = new Set(ais.map((a) => a.personality));
  assert.ok(personalities.has('ace'));
  assert.ok(personalities.has('bruiser'));
  assert.ok(personalities.has('tactician'));
  assert.ok(personalities.has('wildcard'));
  for (const ai of ais) {
    assert.ok(AI_PERSONALITY_PROFILES[ai.personality]);
  }

  const pickups = createInitialPickups();
  for (let i = 0; i < 120; i++) {
    for (const ai of ais) {
      stepAiRacer(ai, 0.05, [], pickups, 1 / 60, TOTAL_LEN, true);
      assert.ok(Math.abs(ai.lateral) <= TRACK_WIDTH * 0.5, `AI escaped road: ${ai.lateral}`);
    }
  }
  assert.ok(ais[0].speed > 20, 'AI should accelerate smoothly onto circuit');

  const sorted = sortRaceStandings(
    ais.map((a) => ({
      id: a.id,
      isPlayer: false,
      t: a.t,
      lateral: a.lateral,
      lapProgress: a.lapProgress,
      speed: a.speed,
      hp: a.hp,
      shieldTimer: a.shieldTimer,
      primaryColor: a.primaryColor,
      name: a.name,
    }))
  );
  assert.ok(sorted[0].lapProgress >= sorted[sorted.length - 1].lapProgress);
});

test('reactive shield detects incoming shunt/bolt and waits for human reaction delay', () => {
  const ai = makeAi({
    personality: 'ace',
    inventory: { slots: ['shield'], selectedIndex: 0 },
  });
  const shunt: ActiveProjectile = {
    id: 1,
    kind: 'shunt',
    ownerId: 'player',
    t: ai.t - 40 / TOTAL_LEN,
    lateral: 0,
    speed: 95,
    latSpeed: 0,
    targetId: ai.id,
    life: 2.0,
    maxLife: 3.0,
    radiusMeters: 2.4,
  };

  // Safe with no threat: AI holds shield
  assert.equal(hasIncomingThreat(ai, [], TOTAL_LEN), false);
  assert.equal(chooseAiPowerUp(ai, [], [], 0, TOTAL_LEN, 0.1), null);

  // Threatened by homing Shunt: waits for reaction delay then triggers reactive_shield
  assert.equal(hasIncomingThreat(ai, [shunt], TOTAL_LEN), true);
  assert.equal(chooseAiPowerUp(ai, [], [shunt], 0, TOTAL_LEN, 0.08), null);
  const decision = chooseAiPowerUp(ai, [], [shunt], 0, TOTAL_LEN, 0.16);
  assert.deepEqual(decision, { slotIndex: 0, reason: 'reactive_shield' });
});

test('tactical power-up brain holds situational items until openings exist', () => {
  // Barge: hold when far, trigger when <= 13.5 m
  const bargeAi = makeAi({ inventory: { slots: ['barge'], selectedIndex: 0 } });
  const farRival = makeRacerSnap({ t: bargeAi.t + 40 / TOTAL_LEN });
  const closeRival = makeRacerSnap({ t: bargeAi.t + 9 / TOTAL_LEN, lateral: 2 });
  assert.equal(chooseAiPowerUp(bargeAi, [farRival], [], 0, TOTAL_LEN, 0.05), null);
  assert.deepEqual(chooseAiPowerUp(bargeAi, [closeRival], [], 0, TOTAL_LEN, 0.05), {
    slotIndex: 0,
    reason: 'barge',
  });

  // Mine: hold when alone, drop when pursued closely
  const mineAi = makeAi({ inventory: { slots: ['mine'], selectedIndex: 0 } });
  const pursuer = makeRacerSnap({ t: mineAi.t - 18 / TOTAL_LEN, lateral: 1.5 });
  assert.equal(chooseAiPowerUp(mineAi, [farRival], [], 0, TOTAL_LEN, 0.05), null);
  assert.deepEqual(chooseAiPowerUp(mineAi, [pursuer], [], 0, TOTAL_LEN, 0.05), {
    slotIndex: 0,
    reason: 'trap',
  });

  // Bolt: hold when misaligned or rival shielded, fire when aligned & unshielded
  const boltAi = makeAi({ inventory: { slots: ['bolt'], selectedIndex: 0 } });
  const misaligned = makeRacerSnap({ t: boltAi.t + 35 / TOTAL_LEN, lateral: 8.5 });
  const shielded = makeRacerSnap({ t: boltAi.t + 35 / TOTAL_LEN, lateral: 0.5, shieldTimer: 2.0 });
  const linedUp = makeRacerSnap({ t: boltAi.t + 35 / TOTAL_LEN, lateral: 0.8 });
  assert.equal(chooseAiPowerUp(boltAi, [misaligned], [], 0, TOTAL_LEN, 0.05), null);
  assert.equal(chooseAiPowerUp(boltAi, [shielded], [], 0, TOTAL_LEN, 0.05), null);
  assert.deepEqual(chooseAiPowerUp(boltAi, [linedUp], [], 0, TOTAL_LEN, 0.05), {
    slotIndex: 0,
    reason: 'bolt',
  });

  // Nitro: hold on sharp curve when inventory is not full, fire on straight
  const nitroAi = makeAi({ inventory: { slots: ['nitro'], selectedIndex: 0 } });
  assert.equal(chooseAiPowerUp(nitroAi, [], [], 0.015, TOTAL_LEN, 0.05), null);
  assert.deepEqual(chooseAiPowerUp(nitroAi, [], [], 0.002, TOTAL_LEN, 0.05), {
    slotIndex: 0,
    reason: 'nitro',
  });

  // Full inventory forces cycle so pickups aren't wasted
  const fullAi = makeAi({ inventory: { slots: ['mine', 'shock', 'barge'], selectedIndex: 0 } });
  const cycleDecision = chooseAiPowerUp(fullAi, [farRival], [], 0.012, TOTAL_LEN, 0.05);
  assert.equal(cycleDecision?.reason, 'cycle');
});

test('AI drafts behind a rival ahead and steers laterally to overtake slower traffic', () => {
  const ai = makeAi({ t: 0.1, lateral: 0, speed: 48, laneTimer: 10 });
  const slowerAhead = makeRacerSnap({
    id: 'player',
    t: ai.t + 16 / TOTAL_LEN,
    lateral: 0.2,
    speed: 34,
  });

  stepAiRacer(ai, ai.lapProgress, [], [], 0.12, TOTAL_LEN, true, [slowerAhead]);
  assert.equal(ai.drafting, true, 'AI tucked behind rival ahead should draft');
  assert.ok(Math.abs(ai.targetLateral - slowerAhead.lateral) > 2.5, 'AI should pull out laterally to overtake');
});

test('rubber-banding stays softer and bounded when far behind or far ahead', () => {
  const behindAi = makeAi({ basePace: 1.0, lapProgress: 0.1, speed: 45, mistakeCheckCooldown: 99 });
  const farAheadAi = makeAi({ basePace: 1.0, lapProgress: 0.9, speed: 45, mistakeCheckCooldown: 99 });

  for (let i = 0; i < 180; i++) {
    stepAiRacer(behindAi, 0.9, [], [], 1 / 60, TOTAL_LEN, true);
    stepAiRacer(farAheadAi, 0.1, [], [], 1 / 60, TOTAL_LEN, true);
  }
  assert.ok(behindAi.speed > farAheadAi.speed, 'trailing bot should gently catch up');
  assert.ok(
    behindAi.speed / Math.max(1, farAheadAi.speed) < 1.3,
    `rubber-band gap should remain fair, got ${(behindAi.speed / Math.max(1, farAheadAi.speed)).toFixed(2)}`
  );
});
