import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialDriveState, DRIVE_CONSTANTS, stepDrivePhysics } from './drivePhysics';
import { BOOST_PADS, getTrackMetadata } from './trackMath';

const TOTAL_LEN = getTrackMetadata().totalLengthMeters;

test('throttle accelerates kart forward along track', () => {
  let s = createInitialDriveState(0.015);
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.speed > 20, `expected speed > 20 m/s, got ${s.speed}`);
  assert.ok(s.t > 0.015, 'expected kart to advance forward along track');
  assert.ok(s.distanceDriven > 10, 'expected positive distance driven');
});

test('steering hard right past the road edge triggers fall-off state', () => {
  let s = createInitialDriveState(0.015);
  // Build up speed
  for (let i = 0; i < 90; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  // Hard right steer off the open edge
  for (let i = 0; i < 180; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 1, drift: false }, 1 / 60, TOTAL_LEN);
    if (s.fellOff) break;
  }
  assert.equal(s.fellOff, true, 'expected kart to fall off past the open road edge');
  assert.ok(
    s.lateral > DRIVE_CONSTANTS.FALL_OFF_LATERAL,
    `expected lateral > ${DRIVE_CONSTANTS.FALL_OFF_LATERAL}, got ${s.lateral}`
  );
});

test('braking slows down and eventually reverses smoothly', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 35;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 0, brake: 1, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.speed < 0, `expected reverse speed after sustained braking, got ${s.speed}`);
  assert.ok(s.speed >= DRIVE_CONSTANTS.MAX_REVERSE_SPEED - 1e-5, 'reverse speed must stay capped');
});

test('holding drift charges meter and releasing triggers mini-turbo boost', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 45;
  s.lateral = -6;
  for (let i = 0; i < 75; i++) {
    const steer = i === 0 ? 1 : s.lateral > -1 ? -0.7 : 0.25;
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer, drift: true }, 1 / 60, TOTAL_LEN);
  }
  assert.equal(s.fellOff, false, 'expected controlled drift to stay on track');
  assert.ok(s.driftCharge >= 0.45, `expected charged drift meter, got ${s.driftCharge}`);

  // Release drift
  s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  assert.ok(s.boostTimer > 0.5, `expected boostTimer > 0.5s after drift release, got ${s.boostTimer}`);
});

test('track parameter t wraps cleanly around 0/1 and increments lap at FINISH_T', () => {
  let s = createInitialDriveState(0.999);
  s.speed = 55;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.t >= 0 && s.t < 1, `t must stay in [0,1), got ${s.t}`);
  assert.equal(s.lap, 1, 'should not increment lap before reaching Start/Finish gate at FINISH_T');

  // Crossing FINISH_T on Lap 1 roll-through right after spawn must not count as a completed lap
  let spawn = createInitialDriveState(DRIVE_CONSTANTS.START_T);
  spawn.speed = 55;
  for (let i = 0; i < 120; i++) {
    spawn = stepDrivePhysics(spawn, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(spawn.t > DRIVE_CONSTANTS.FINISH_T, 'expected kart to pass gate after spawn');
  assert.equal(spawn.lap, 1, 'initial pass under Start/Finish gate must stay on lap 1');

  // Crossing FINISH_T after completing a lap increments lap to 2
  let fin = createInitialDriveState(DRIVE_CONSTANTS.FINISH_T - 0.002);
  fin.lapProgress = 0.998;
  fin.speed = 55;
  for (let i = 0; i < 20; i++) {
    fin = stepDrivePhysics(fin, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.equal(fin.lap, 2, 'crossing FINISH_T forward after completing a lap should increment lap');
});

test('smart brakeOrDrift button drifts when steering at speed and brakes when straight', () => {
  // Fast + turning -> drifts and charges mini-turbo (feathering steering to stay on the open road)
  let s = createInitialDriveState(0.015);
  s.speed = 45;
  s.lateral = -6;
  for (let i = 0; i < 75; i++) {
    const steer = i === 0 ? 1 : s.lateral > -1 ? -0.7 : 0.25;
    s = stepDrivePhysics(
      s,
      { throttle: 1, brake: 0, steer, drift: false, brakeOrDrift: true },
      1 / 60,
      TOTAL_LEN
    );
  }
  assert.equal(s.fellOff, false, 'expected controlled dual-pedal drift to stay on track');
  assert.ok(s.driftCharge >= 0.45, `expected dual pedal to charge drift, got ${s.driftCharge}`);

  // Slow/straight -> brakes cleanly
  let b = createInitialDriveState(0.015);
  b.speed = 30;
  for (let i = 0; i < 40; i++) {
    b = stepDrivePhysics(
      b,
      { throttle: 0, brake: 0, steer: 0, drift: false, brakeOrDrift: true },
      1 / 60,
      TOTAL_LEN
    );
  }
  assert.ok(b.speed < 5, `expected dual pedal to brake when straight, got ${b.speed}`);
});

test('driving across a boost pad triggers turbo boost and increments hit counter', () => {
  const pad = BOOST_PADS[0];
  let s = createInitialDriveState(pad.t - 0.004);
  s.lateral = pad.lateralCenter;
  s.speed = 32;
  for (let i = 0; i < 60; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok((s.padHitCounter ?? 0) >= 1, 'expected padHitCounter to increment after crossing boost pad');
  assert.ok(s.boostTimer > 0.5, `expected boostTimer > 0.5s after boost pad, got ${s.boostTimer}`);
  assert.ok(s.speed > DRIVE_CONSTANTS.MAX_SPEED * 0.9, `expected turbo speed surge, got ${s.speed}`);
});

test('100% manual steering does not auto-align headingOffset when hands are off the wheel', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 35;
  s.headingOffset = 0.25;
  // Advance on start straight with zero steering — headingOffset must not auto-decay toward 0
  for (let i = 0; i < 10; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  }
  assert.ok(s.headingOffset > 0.2, `expected headingOffset to stay manual (no auto-center), got ${s.headingOffset}`);
});

test('drift initiates smooth hop and ramps slip angle without snapping', () => {
  let s = createInitialDriveState(0.015);
  s.speed = 48;
  // First drift frame starts entry hop and ramps slip gradually (not instant ±0.24)
  s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 1, drift: true }, 1 / 60, TOTAL_LEN);
  assert.equal(s.driftDir, 1, 'expected right drift to engage');
  assert.ok((s.driftHopTimer ?? 0) > 0.15, `expected entry hop timer on drift start, got ${s.driftHopTimer}`);
  assert.ok(
    (s.driftSlip ?? 0) > 0 && (s.driftSlip ?? 0) < 0.15,
    `expected smooth initial slip ramp, got ${s.driftSlip}`
  );

  // Sustained drift settles slip further out
  for (let i = 0; i < 20; i++) {
    s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0.5, drift: true }, 1 / 60, TOTAL_LEN);
  }
  assert.ok((s.driftSlip ?? 0) > 0.2, `expected settled drift slip > 0.2, got ${s.driftSlip}`);

  // Release decays slip smoothly toward 0 instead of snapping
  const beforeRelease = s.driftSlip ?? 0;
  s = stepDrivePhysics(s, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  assert.ok(
    (s.driftSlip ?? 0) > 0 && (s.driftSlip ?? 0) < beforeRelease,
    `expected smooth slip decay on exit, got ${s.driftSlip} (was ${beforeRelease})`
  );
});

test('Tier 2 drift release triggers longer and stronger super-turbo than Tier 1', () => {
  let tier1 = createInitialDriveState(0.015);
  tier1.speed = 45;
  tier1.driftDir = 1;
  tier1.driftCharge = DRIVE_CONSTANTS.DRIFT_TIER1_CHARGE + 0.05;
  tier1 = stepDrivePhysics(tier1, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);

  let tier2 = createInitialDriveState(0.015);
  tier2.speed = 45;
  tier2.driftDir = 1;
  tier2.driftCharge = DRIVE_CONSTANTS.DRIFT_TIER2_CHARGE + 0.05;
  tier2 = stepDrivePhysics(tier2, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);

  assert.equal(tier1.lastBoostTier, 1);
  assert.equal(tier2.lastBoostTier, 2);
  assert.ok(tier2.boostTimer > tier1.boostTimer + 0.5, 'expected Tier 2 boost to last significantly longer');
  assert.ok(tier2.speed > tier1.speed, 'expected Tier 2 release to punch to a higher speed floor');
  assert.equal(tier1.turboReleaseCounter, 1);
  assert.equal(tier2.turboReleaseCounter, 1);
});

test('skybridge gap jump launches fast kart across chasm and drops slow kart short', () => {
  // Fast boosted run clears the gap cleanly and triggers launch + landing counters
  let fast = createInitialDriveState(0.742);
  fast.speed = DRIVE_CONSTANTS.BOOST_MAX_SPEED;
  fast.boostTimer = 1.0;
  let maxAir = 0;
  let everAirborne = false;
  for (let i = 0; i < 60; i++) {
    fast = stepDrivePhysics(fast, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
    if (fast.airborne) everAirborne = true;
    maxAir = Math.max(maxAir, fast.airHeight ?? 0);
  }
  assert.equal(everAirborne, true, 'expected kart to launch into airtime off the skybridge ramp');
  assert.equal(fast.fellOff, false, 'expected boosted kart to clear the skybridge gap cleanly');
  assert.ok(maxAir > 3.5, `expected dramatic airtime height > 3.5m, got ${maxAir.toFixed(2)}m`);
  assert.ok((fast.jumpLaunchCounter ?? 0) >= 1, 'expected jumpLaunchCounter to increment');
  assert.ok((fast.jumpLandCounter ?? 0) >= 1, 'expected jumpLandCounter to increment on touchdown');

  // Slow crawl drops into the open chasm
  let slow = createInitialDriveState(0.744);
  slow.speed = 24;
  for (let i = 0; i < 90; i++) {
    slow = stepDrivePhysics(slow, { throttle: 0, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
    if (slow.fellOff) break;
  }
  assert.equal(slow.fellOff, true, 'expected slow kart to fall short in the skybridge gap');
});

test('narrow tunnel section triggers fall-off closer to centerline than wide start straight', () => {
  // In the 15m narrow Crystal Tunnel (t = 0.62), lateral = 8.6m is past the 8.35m fall-off edge
  let tunnel = createInitialDriveState(0.62);
  tunnel.lateral = 8.6;
  tunnel.speed = 30;
  tunnel = stepDrivePhysics(tunnel, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  assert.equal(tunnel.fellOff, true, 'expected lateral 8.6m to fall off the narrow 15m crystal tunnel');

  // On the 25m wide Start Straight (t = 0.04), lateral = 8.6m is safely inside the road!
  let start = createInitialDriveState(0.04);
  start.lateral = 8.6;
  start.speed = 30;
  start = stepDrivePhysics(start, { throttle: 1, brake: 0, steer: 0, drift: false }, 1 / 60, TOTAL_LEN);
  assert.equal(start.fellOff, false, 'expected lateral 8.6m to stay safely on the wide 25m start straight');
});

