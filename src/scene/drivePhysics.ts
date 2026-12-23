import { TRACK_WIDTH } from './trackMath';
import {
  getAetherTrackAdapter,
  TrackAdapter,
  TrackSurfaceKind,
} from './trackAdapter';

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  drift: boolean;
  brakeOrDrift?: boolean; // smart single pedal: drifts when steering at speed, otherwise brakes/reverses
}

export interface DriveState {
  t: number; // normalized [0, 1) around closed loop
  lateral: number; // signed offset across road deck (m), + = right (+binormal)
  headingOffset: number; // yaw relative to track tangent (rad), + = turned right
  speed: number; // forward speed (m/s), negative = reverse
  steerAngle: number; // smoothed visual front wheel steer angle (rad)
  driftDir: -1 | 0 | 1; // active drift direction
  driftCharge: number; // 0..1 charge meter (Tier 1 >= 0.45, Tier 2 >= 0.85)
  boostTimer: number; // seconds of active boost remaining
  wallHitTimer: number; // seconds of wall-scrape feedback remaining
  wheelSpin: number; // accumulated wheel rotation angle (rad)
  distanceDriven: number; // total meters traveled forward
  lap: number; // current lap (1-indexed)
  lapProgress: number; // total continuous laps since spawn
  boostPadCooldown?: number; // seconds before another pad trigger can fire
  padHitCounter?: number; // increments each time kart hits a boost pad (for VFX pulse)
  fellOff?: boolean; // true once kart drives past the open road edge
  driftSlip?: number; // smoothed chassis slip angle (rad), kicks tail out during drift
  driftHopTimer?: number; // seconds remaining on drift entry hop animation
  turboReleaseCounter?: number; // increments on drift mini/super-turbo release
  lastBoostTier?: 0 | 1 | 2; // 1 = mini-turbo, 2 = super-turbo
  airHeight?: number; // vertical height above track surface (m)
  airVelY?: number; // vertical velocity relative to track normal (m/s)
  airborne?: boolean; // true while flying off the skybridge jump
  jumpLaunchCounter?: number; // increments each time kart launches off ramp
  jumpLandCounter?: number; // increments each time kart touches down from flight
  steerInput?: number; // smoothed steering input (-1..1) so steering never step-jumps
  driftBlend?: number; // smoothed 0..1 blend into drift turn characteristics
  latImpulse?: number; // smoothly decaying lateral knock/bump velocity (m/s)
  surfaceKind?: TrackSurfaceKind; // live surface type under the kart
  surfaceTag?: string | null; // short HUD callout for special zones (BLACK ICE / HOT SLAG)
  onShortcut?: boolean; // true while driving on a separate narrow shortcut branch road
  shortcutU?: number; // normalized [0, 1] progress along the separate shortcut spline
}

export const DRIVE_CONSTANTS = {
  START_T: 0.015,
  FINISH_T: 0.04, // aligned with Start/Finish Citadel Gate & checkered line decal
  MAX_LATERAL: TRACK_WIDTH * 0.5 - 1.75, // nominal reference (~9.25 m); actual limit uses local frame.width
  FALL_OFF_LATERAL: TRACK_WIDTH * 0.5 + 0.85, // nominal reference (~11.85 m); actual limit uses local frame.width
  MAX_SPEED: 70, // ~252 km/h balanced arcade cruise
  BOOST_MAX_SPEED: 90, // ~324 km/h mini-turbo / boost pad
  SUPER_BOOST_MAX_SPEED: 97, // ~349 km/h super-turbo (Tier 2 drift release)
  MAX_REVERSE_SPEED: -19,
  ACCEL: 39,
  BRAKE_DECEL: 58,
  REVERSE_ACCEL: 23,
  COAST_DRAG: 13,
  MAX_STEER_ANGLE: 0.46,
  HEADING_LIMIT: 0.92, // keeps kart pointing down track without awkward backwards spins
  WHEEL_RADIUS: 0.3625, // KART_SCALE (0.145) * tire radius (2.5)
  DRIFT_TIER1_CHARGE: 0.45,
  DRIFT_TIER2_CHARGE: 0.85,
  DRIFT_TIER1_BOOST: 0.95,
  DRIFT_TIER2_BOOST: 1.65,
  DRIFT_HOP_DURATION: 0.22,
  JUMP_GRAVITY: 55,
} as const;

export type DriftTier = 0 | 1 | 2;

export function getDriftTier(driftCharge: number): DriftTier {
  if (driftCharge >= DRIVE_CONSTANTS.DRIFT_TIER2_CHARGE) return 2;
  if (driftCharge >= DRIVE_CONSTANTS.DRIFT_TIER1_CHARGE) return 1;
  return 0;
}

export function createInitialDriveState(startT: number = DRIVE_CONSTANTS.START_T): DriveState {
  return {
    t: ((startT % 1) + 1) % 1,
    lateral: 0,
    headingOffset: 0,
    speed: 0,
    steerAngle: 0,
    driftDir: 0,
    driftCharge: 0,
    boostTimer: 0,
    wallHitTimer: 0,
    wheelSpin: 0,
    distanceDriven: 0,
    lap: 1,
    lapProgress: 0,
    boostPadCooldown: 0,
    padHitCounter: 0,
    fellOff: false,
    driftSlip: 0,
    driftHopTimer: 0,
    turboReleaseCounter: 0,
    lastBoostTier: 0,
    airHeight: 0,
    airVelY: 0,
    airborne: false,
    jumpLaunchCounter: 0,
    jumpLandCounter: 0,
    steerInput: 0,
    driftBlend: 0,
    latImpulse: 0,
    surfaceKind: 'normal',
    surfaceTag: null,
    onShortcut: false,
    shortcutU: 0,
  };
}

export function stepDrivePhysics(
  state: DriveState,
  input: DriveInput,
  dtRaw: number,
  totalLengthMeters: number,
  track: TrackAdapter = getAetherTrackAdapter()
): DriveState {
  const dt = Math.min(0.05, Math.max(0.001, dtRaw));
  const shortcut = track.shortcut;
  let onShortcut = Boolean(shortcut && state.onShortcut);
  let shortcutU = state.shortcutU ?? 0;
  const frame =
    onShortcut && shortcut ? shortcut.sampleAt(shortcutU) : track.sampleAt(state.t);

  const throttle = Math.max(0, Math.min(1, input.throttle));
  const steer = Math.max(-1, Math.min(1, input.steer));
  const dualActive = Boolean(input.brakeOrDrift);
  const canStartDrift = state.speed > 20 && Math.abs(steer) > 0.15;
  const dualWantsDrift = dualActive && (state.driftDir !== 0 || canStartDrift);
  const wantDrift = input.drift || dualWantsDrift;
  const brake = Math.max(
    0,
    Math.min(1, Math.max(input.brake, dualActive && !dualWantsDrift ? 1 : 0))
  );

  let {
    t,
    lateral,
    headingOffset,
    speed,
    steerAngle,
    driftDir,
    driftCharge,
    boostTimer,
    wallHitTimer,
    wheelSpin,
    distanceDriven,
    lap,
    lapProgress,
  } = state;

  let boostPadCooldown = state.boostPadCooldown ?? 0;
  let padHitCounter = state.padHitCounter ?? 0;
  let driftSlip = state.driftSlip ?? 0;
  let driftHopTimer = state.driftHopTimer ?? 0;
  let turboReleaseCounter = state.turboReleaseCounter ?? 0;
  let lastBoostTier: DriftTier = state.lastBoostTier ?? 0;
  let airHeight = state.airHeight ?? 0;
  let airVelY = state.airVelY ?? 0;
  let airborne = state.airborne ?? false;
  let jumpLaunchCounter = state.jumpLaunchCounter ?? 0;
  let jumpLandCounter = state.jumpLandCounter ?? 0;
  let steerInput = state.steerInput ?? 0;
  let driftBlend = state.driftBlend ?? (driftDir !== 0 ? 1 : 0);
  let latImpulse = state.latImpulse ?? 0;

  // Timers
  if (boostTimer > 0) {
    boostTimer = Math.max(0, boostTimer - dt);
    if (boostTimer === 0) lastBoostTier = 0;
  }
  if (wallHitTimer > 0) wallHitTimer = Math.max(0, wallHitTimer - dt);
  if (boostPadCooldown > 0) boostPadCooldown = Math.max(0, boostPadCooldown - dt);
  if (driftHopTimer > 0) driftHopTimer = Math.max(0, driftHopTimer - dt);

  // Track-specific surface physics (slick Black Ice, gritty Basalt, superheated Slag)
  const surface =
    onShortcut && shortcut ? shortcut.surface : track.getSurfaceAt(state.t, state.lateral);

  // Subtle slope resistance / downhill gravity bonus
  const slopeAccel = -frame.tangent.y * 9.5;
  const surfaceMaxSpeed = DRIVE_CONSTANTS.MAX_SPEED * surface.speedMul;
  const targetMaxSpeed =
    boostTimer > 0
      ? lastBoostTier === 2
        ? DRIVE_CONSTANTS.SUPER_BOOST_MAX_SPEED * Math.max(1, surface.speedMul * 0.99)
        : DRIVE_CONSTANTS.BOOST_MAX_SPEED * Math.max(1, surface.speedMul * 0.99)
      : surfaceMaxSpeed;

  if (boostTimer > 0) {
    // Turbo boost punches toward boost speed
    const punchRate = lastBoostTier === 2 ? 5.6 : 4.5;
    speed += (targetMaxSpeed - speed) * Math.min(1, dt * punchRate);
  } else if (brake > 0.01 && !wantDrift) {
    // Braking/reversing takes priority over gas when not actively drifting
    if (speed > 1.5) {
      speed -= DRIVE_CONSTANTS.BRAKE_DECEL * brake * dt;
    } else {
      speed -= DRIVE_CONSTANTS.REVERSE_ACCEL * brake * dt;
    }
  } else if (throttle > 0.01) {
    const accelScale = 1 - Math.max(0, speed / DRIVE_CONSTANTS.MAX_SPEED) * 0.32;
    speed += (DRIVE_CONSTANTS.ACCEL * throttle * accelScale + slopeAccel) * dt;
  } else {
    // Gentle coast drag
    const drag = DRIVE_CONSTANTS.COAST_DRAG * dt;
    if (Math.abs(speed) <= drag) {
      speed = 0;
    } else {
      speed -= Math.sign(speed) * drag;
    }
    speed += slopeAccel * 0.35 * dt;
  }

  // Clamp speed smoothly
  if (speed > targetMaxSpeed) {
    speed += (targetMaxSpeed - speed) * Math.min(1, dt * 3.0);
  }
  if (speed < DRIVE_CONSTANTS.MAX_REVERSE_SPEED) {
    speed = DRIVE_CONSTANTS.MAX_REVERSE_SPEED;
  }

  // Drift engagement, entry hop, sweeping slip & tiered mini/super-turbo charge
  const canDrift = speed > 20 && Math.abs(steer) > 0.15;
  if (wantDrift && (driftDir !== 0 || canDrift) && speed > 18) {
    if (driftDir === 0) {
      driftDir = steer >= 0 ? 1 : -1;
      driftHopTimer = DRIVE_CONSTANTS.DRIFT_HOP_DURATION;
    }
    // Steering into the drift charges fastest; neutral sweeps steadily; counter-steering holds line & slowly builds
    const alignedSteer = steer * driftDir; // -1 (counter) .. +1 (tighten)
    const chargeRate =
      (alignedSteer > 0.05
        ? 0.68 + alignedSteer * 0.34
        : alignedSteer < -0.05
          ? Math.max(0.22, 0.44 + alignedSteer * 0.22)
          : 0.48) * surface.driftChargeMul;
    driftCharge = Math.min(1, driftCharge + chargeRate * dt);

    // Light cornering drag so drifting keeps high-speed arcade momentum
    if (boostTimer <= 0) {
      const floorSpeed = throttle > 0.2 ? 22 : 18;
      speed = Math.max(floorSpeed, speed - 2.4 * dt);
    }
  } else {
    if (driftDir !== 0) {
      const tier = getDriftTier(driftCharge);
      if (tier === 2) {
        // Super-Turbo release!
        boostTimer = Math.max(boostTimer, DRIVE_CONSTANTS.DRIFT_TIER2_BOOST);
        speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 1.08);
        lastBoostTier = 2;
        turboReleaseCounter += 1;
      } else if (tier === 1) {
        // Mini-Turbo release!
        boostTimer = Math.max(boostTimer, DRIVE_CONSTANTS.DRIFT_TIER1_BOOST);
        speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 1.01);
        lastBoostTier = 1;
        turboReleaseCounter += 1;
      }
    }
    driftDir = 0;
    driftCharge = Math.max(0, driftCharge - dt * 2.8);
  }

  // Spring-smooth chassis slip angle so tail kicks out smoothly & settles cleanly on exit
  const alignedForSlip = driftDir !== 0 ? steer * driftDir : 0;
  const speedSlipScale = Math.min(1, Math.abs(speed) / 36);
  const targetSlip =
    driftDir !== 0
      ? driftDir * Math.max(0.14, 0.25 + alignedForSlip * 0.1) * speedSlipScale * surface.driftSlip
      : 0;
  const slipResponse = (driftDir !== 0 ? 9.5 : 11.5) * Math.min(1.15, Math.max(0.68, surface.grip));
  driftSlip += (targetSlip - driftSlip) * (1 - Math.exp(-slipResponse * dt));
  if (Math.abs(driftSlip) < 0.001 && driftDir === 0) driftSlip = 0;

  // Smooth rack-and-pinion steering input filter so binary keys ramp progressively like a real wheel
  const steeringOutward = Math.abs(steer) > Math.abs(steerInput) && Math.sign(steer) === Math.sign(steerInput || steer);
  const steerResponse = Math.abs(steer) < 0.02 ? 12.5 : steeringOutward ? 9.5 : 11.5;
  steerInput += (steer - steerInput) * (1 - Math.exp(-steerResponse * dt));
  if (Math.abs(steerInput) < 0.001 && Math.abs(steer) < 0.001) steerInput = 0;

  // Smooth drift characteristic blend so entering/exiting drift never snaps turn rate
  const targetDriftBlend = driftDir !== 0 ? 1 : 0;
  driftBlend += (targetDriftBlend - driftBlend) * (1 - Math.exp(-(driftDir !== 0 ? 9.0 : 10.5) * dt));
  if (driftBlend < 0.002 && driftDir === 0) driftBlend = 0;

  // Smooth visual wheel steer angle directly linked to the smoothed steering rack
  const targetSteerAngle = steerInput * DRIVE_CONSTANTS.MAX_STEER_ANGLE;
  steerAngle += (targetSteerAngle - steerAngle) * (1 - Math.exp(-16 * dt));

  // Speed-sensitive steering (planted & composed at 250-349 km/h, sharper in tight bends & drifts)
  // Stays 100% manual — no auto-alignment when hands are off the wheel.
  const speedSign = speed >= -0.1 ? 1 : -1;
  const speedSteerFactor = Math.min(1, Math.abs(speed) / 14);
  const highSpeedRatio = Math.max(
    0,
    Math.min(1, (Math.abs(speed) - 20) / (DRIVE_CONSTANTS.SUPER_BOOST_MAX_SPEED - 20))
  );
  // Progressive curve gives silky micro-corrections on straights while full lock still bites
  const curvedSteer = Math.sign(steerInput) * Math.pow(Math.abs(steerInput), 1.24);
  const normalTurnInput = curvedSteer;
  const driftTurnInput = (driftDir !== 0 ? driftDir : Math.sign(driftSlip || 0)) * 0.34 + curvedSteer * 1.06;
  const turnInput = normalTurnInput * (1 - driftBlend) + driftTurnInput * driftBlend;
  const normalAuthority = 1 - highSpeedRatio * 0.37; // 1.0 low speed -> 0.63 at 349 km/h
  const driftAuthority = 1 - highSpeedRatio * 0.16;
  const speedAuthority = normalAuthority * (1 - driftBlend) + driftAuthority * driftBlend;
  const turnScale = 1.28 * (1 - driftBlend) + 1.52 * driftBlend;

  // Lateral control reduced slightly in mid-air and influenced by local surface grip (e.g. Black Ice)
  const steerAirScale = airborne ? 0.35 : 1.0;
  const gripTurnScale = airborne ? 1.0 : Math.min(1.12, Math.max(0.76, surface.grip));
  const turnRate =
    turnScale *
    turnInput *
    speedSteerFactor *
    speedAuthority *
    speedSign *
    steerAirScale *
    gripTurnScale;
  headingOffset += turnRate * dt;

  // 100% manual steering: no auto-alignment toward the track tangent.
  // Track curvature naturally rotates the road under the kart, so going hands-off
  // on a curve carries you straight toward the outside edge (softened while airborne over the jump).
  headingOffset -= frame.curvature * speed * dt * (airborne ? 0.28 : 1.0);

  headingOffset = Math.max(
    -DRIVE_CONSTANTS.HEADING_LIMIT,
    Math.min(DRIVE_CONSTANTS.HEADING_LIMIT, headingOffset)
  );

  // Project motion onto track forward (ds) and lateral right (dl)
  const ds = Math.cos(headingOffset) * speed * dt;
  let dl = Math.sin(headingOffset) * speed * dt;

  // Smooth outward slide momentum coupled to chassis slip angle (wider sweep on ice!)
  if (!airborne && Math.abs(driftSlip) > 0.001) {
    dl -= driftSlip * Math.abs(speed) * 0.30 * dt;
  }

  // Smoothly decaying lateral knock/bump impulse instead of instant teleport
  if (Math.abs(latImpulse) > 0.01) {
    dl += latImpulse * dt;
    latImpulse *= Math.exp(-7.5 * dt);
  } else {
    latImpulse = 0;
  }

  lateral += dl;

  // Advance arc-length position around closed circuit OR along the separate narrow shortcut branch!
  const dT = ds / Math.max(1, totalLengthMeters);
  const prevT = t;
  let prevShortcutU = shortcutU;

  if (onShortcut && shortcut) {
    const dU = ds / Math.max(1, shortcut.lengthMeters);
    shortcutU += dU;
    // Map shortcut progress smoothly onto equivalent main-track [startT, endT] so taking the shorter chord gains real position!
    const mainSpan = ((shortcut.endT - shortcut.startT) % 1 + 1) % 1;
    const mappedT = ((shortcut.startT + Math.max(0, Math.min(1, shortcutU)) * mainSpan) % 1 + 1) % 1;
    const eqDT = dU * mainSpan;
    t = mappedT;
    lapProgress += eqDT;

    // Seamless exit merge back onto the main road's left edge once shortcut ends!
    if (shortcutU >= 1) {
      const exitFrame = shortcut.sampleAt(1);
      const mainExit = track.sampleAt(shortcut.endT);
      const worldX = exitFrame.position.x + exitFrame.binormal.x * lateral;
      const worldZ = exitFrame.position.z + exitFrame.binormal.z * lateral;
      const relX = worldX - mainExit.position.x;
      const relZ = worldZ - mainExit.position.z;
      const projectedLat = relX * mainExit.binormal.x + relZ * mainExit.binormal.z;
      const exitBounds = track.getLateralBounds(mainExit.width);
      onShortcut = false;
      shortcutU = 0;
      t = shortcut.endT;
      lateral = Math.max(-exitBounds.maxLateral, Math.min(exitBounds.maxLateral, projectedLat));
      // Blend yaw smoothly into main road tangent
      const scDirX = exitFrame.tangent.x * Math.cos(headingOffset) + exitFrame.binormal.x * Math.sin(headingOffset);
      const scDirZ = exitFrame.tangent.z * Math.cos(headingOffset) + exitFrame.binormal.z * Math.sin(headingOffset);
      const dotFwd = scDirX * mainExit.tangent.x + scDirZ * mainExit.tangent.z;
      const dotRight = scDirX * mainExit.binormal.x + scDirZ * mainExit.binormal.z;
      headingOffset = Math.max(
        -DRIVE_CONSTANTS.HEADING_LIMIT,
        Math.min(DRIVE_CONSTANTS.HEADING_LIMIT, Math.atan2(dotRight, dotFwd))
      );
    }
  } else {
    t = ((t + dT) % 1 + 1) % 1;
    lapProgress += dT;

    // Shallow, natural entry right at the left apron seam (light steer left glides straight onto the bridge with zero jump!)
    if (shortcut && !airborne && speed > 10 && dT > 0) {
      const inEntryWindow = t >= shortcut.startT && t <= shortcut.startT + 0.005;
      const mainHalf = frame.width * 0.5;
      const onBranchSide =
        shortcut.side < 0 ? lateral <= -mainHalf + 4.8 : lateral >= mainHalf - 4.8;
      const angledTowardBranch =
        shortcut.side < 0 ? headingOffset <= 0.25 : headingOffset >= -0.25;
      if (inEntryWindow && onBranchSide && angledTowardBranch) {
        const scEntry = shortcut.sampleAt(0);
        const worldX = frame.position.x + frame.binormal.x * lateral;
        const worldZ = frame.position.z + frame.binormal.z * lateral;
        const relX = worldX - scEntry.position.x;
        const relZ = worldZ - scEntry.position.z;
        const scLat = relX * scEntry.binormal.x + relZ * scEntry.binormal.z;
        const scFwd = relX * scEntry.tangent.x + relZ * scEntry.tangent.z;
        const scHalf = scEntry.width * 0.5;
        if (Math.abs(scLat) <= scHalf * 0.9) {
          onShortcut = true;
          shortcutU = Math.max(0.0, Math.min(0.04, scFwd / Math.max(1, shortcut.lengthMeters)));
          prevShortcutU = shortcutU;
          lateral = Math.max(-scHalf + 1.0, Math.min(scHalf - 1.0, scLat));
          const mDirX = frame.tangent.x * Math.cos(headingOffset) + frame.binormal.x * Math.sin(headingOffset);
          const mDirZ = frame.tangent.z * Math.cos(headingOffset) + frame.binormal.z * Math.sin(headingOffset);
          const dotFwd = mDirX * scEntry.tangent.x + mDirZ * scEntry.tangent.z;
          const dotRight = mDirX * scEntry.binormal.x + mDirZ * scEntry.binormal.z;
          headingOffset = Math.max(
            -DRIVE_CONSTANTS.HEADING_LIMIT,
            Math.min(DRIVE_CONSTANTS.HEADING_LIMIT, Math.atan2(dotRight, dotFwd))
          );
        }
      }
    }
  }

  // --- Optional Skybridge Gap Jump Ramp Launch & Ballistic Airtime ---
  const nextFrame =
    onShortcut && shortcut ? shortcut.sampleAt(shortcutU) : track.sampleAt(t);
  const gapJump = onShortcut ? null : track.gapJump;
  const crossingGapStart =
    gapJump !== null && prevT <= gapJump.gapStartT && t > gapJump.gapStartT && dT > 0;

  if (gapJump && !airborne && crossingGapStart) {
    airborne = true;
    airHeight = gapJump.rampHeightMeters;
    airVelY = Math.max(5.5, Math.min(16.0, speed * 0.145 + 1.5));
    driftDir = 0;
    driftCharge = 0;
    driftHopTimer = 0;
    jumpLaunchCounter += 1;
  } else if (gapJump && !airborne && track.isInGap(t)) {
    // Reversing/creeping slowly onto the open chasm drops straight in
    airborne = true;
    airHeight = Math.max(0, track.getRampOffsetAt(prevT));
    airVelY = Math.max(0, speed * 0.12);
  }

  let fellOff = state.fellOff ?? false;
  if (airborne) {
    airVelY -= DRIVE_CONSTANTS.JUMP_GRAVITY * dt;
    airHeight += airVelY * dt;
    const overGap = track.isInGap(t);
    if (overGap) {
      if (airHeight < -0.55) {
        fellOff = true;
        airborne = false;
        driftDir = 0;
        driftCharge = 0;
        driftSlip = 0;
        boostTimer = 0;
        lastBoostTier = 0;
      }
    } else {
      const groundH = track.getRampOffsetAt(t);
      if (airHeight <= groundH) {
        airHeight = groundH;
        airVelY = 0;
        airborne = false;
        jumpLandCounter += 1;
      }
    }
  } else {
    airHeight = track.getRampOffsetAt(t);
  }

  // Dynamic open-edge danger zone based on local variable track width!
  const { maxLateral, fallOffLateral } = track.getLateralBounds(nextFrame.width);
  if (!fellOff && !airborne) {
    if (Math.abs(lateral) > fallOffLateral) {
      fellOff = true;
      driftDir = 0;
      driftCharge = 0;
      driftSlip = 0;
      driftHopTimer = 0;
      boostTimer = 0;
      lastBoostTier = 0;
    } else if (Math.abs(lateral) > maxLateral) {
      const edgeSpan = Math.max(0.1, fallOffLateral - maxLateral);
      const edgeDepth = Math.min(1, (Math.abs(lateral) - maxLateral) / edgeSpan);
      if (speed > 18) {
        // Progressive rumble & scrub scaled by surface shoulder drag (deeper snow / gritty ash)
        speed *= 1 - Math.min(0.28, dt * (0.28 + edgeDepth * edgeDepth * 0.95) * surface.shoulderDragMul);
        wallHitTimer = Math.max(wallHitTimer, 0.08 + edgeDepth * 0.16);
      }
    }
  } else if (!fellOff && airborne && !track.isInGap(t) && Math.abs(lateral) > fallOffLateral + 1.0) {
    fellOff = true;
    airborne = false;
    boostTimer = 0;
    lastBoostTier = 0;
  }

  // Count lap crossings when passing the Start/Finish gate forward (skip initial spawn roll-through)
  const finishT = track.finishT;
  if (prevT < finishT && t >= finishT && dT > 0 && lapProgress >= 0.5) {
    lap += 1;
  }

  if (ds > 0) {
    distanceDriven += ds;
  }

  // Check overlap with glowing track boost pads (or the bonus pad on the narrow Ice Shortcut bridge!)
  if (boostPadCooldown <= 0 && speed > 4) {
    const kartHalfW = 1.15;
    if (onShortcut && shortcut) {
      const halfLenU = (shortcut.boostPadLengthMeters * 0.5 + 1.8) / Math.max(1, shortcut.lengthMeters);
      if (
        Math.abs(shortcutU - shortcut.boostPadU) <= halfLenU &&
        Math.abs(lateral) <= shortcut.boostPadWidthMeters * 0.5 + kartHalfW
      ) {
        boostTimer = Math.max(boostTimer, 1.75);
        speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 1.02);
        boostPadCooldown = 0.65;
        padHitCounter += 1;
      } else if (prevShortcutU < shortcut.boostPadU && shortcutU >= shortcut.boostPadU && Math.abs(lateral) <= shortcut.boostPadWidthMeters * 0.5 + kartHalfW) {
        boostTimer = Math.max(boostTimer, 1.75);
        speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 1.02);
        boostPadCooldown = 0.65;
        padHitCounter += 1;
      }
    } else {
      for (let i = 0; i < track.boostPads.length; i++) {
        const pad = track.boostPads[i];
        let dtPad = Math.abs(t - pad.t);
        if (dtPad > 0.5) dtPad = 1 - dtPad;
        const halfLenT = (pad.lengthMeters * 0.5 + 1.8) / Math.max(1, totalLengthMeters);
        if (dtPad <= halfLenT && Math.abs(lateral - pad.lateralCenter) <= pad.widthMeters * 0.5 + kartHalfW) {
          boostTimer = Math.max(boostTimer, 1.55);
          speed = Math.max(speed, DRIVE_CONSTANTS.MAX_SPEED * 0.98);
          boostPadCooldown = 0.65;
          padHitCounter += 1;
          break;
        }
      }
    }
  }

  // Wheel rotation
  wheelSpin += (speed * dt) / DRIVE_CONSTANTS.WHEEL_RADIUS;

  return {
    t,
    lateral,
    headingOffset,
    speed,
    steerAngle,
    driftDir,
    driftCharge,
    boostTimer,
    wallHitTimer,
    wheelSpin,
    distanceDriven,
    lap,
    lapProgress,
    boostPadCooldown,
    padHitCounter,
    fellOff,
    driftSlip,
    driftHopTimer,
    turboReleaseCounter,
    lastBoostTier,
    airHeight,
    airVelY,
    airborne,
    jumpLaunchCounter,
    jumpLandCounter,
    steerInput,
    driftBlend,
    latImpulse,
    surfaceKind: surface.kind,
    surfaceTag: surface.hudTag,
    onShortcut,
    shortcutU,
  };
}
