import { memo, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createProceduralTextures } from './textures';
import { buildRaceTrack } from './trackBuilder';
import { buildWorldEnvironment } from './worldBuilder';
import { createSkyAndLighting, LIGHTING_MOODS, LightingMood } from './skyAndLighting';
import { getLateralBounds, getTrackMetadata, isInTrackGap, sampleTrackAt, WORLD_SCALE } from './trackMath';
import { createInitialDriveState, DRIVE_CONSTANTS, DriveInput, stepDrivePhysics } from './drivePhysics';
import { CAR_PAINTS, CarRig, createCarRig } from './carModel';
import { createKartEffects } from './kartEffects';
import { createRaceAudio } from './raceAudio';
import {
  ActiveProjectile,
  addPickupToInventory,
  AiRacerState,
  BargeWave,
  chooseAiPowerUp,
  consumeSelectedPowerUp,
  createAiRacers,
  createInitialPickups,
  cycleInventorySlot,
  getPlayerPositionOrdinal,
  MAX_RACER_HP,
  PICKUP_RESPAWN_SECONDS,
  POWER_UPS,
  PowerUpInventory,
  PowerUpType,
  RaceRacerSnapshot,
  sortRaceStandings,
  stepAiRacer,
  TOTAL_LAPS,
  trackSpaceDistance,
  wrappedDeltaT,
} from './raceSystem';
import {
  createBargeWaveMesh,
  createLockOnReticle,
  createPickupVisualSet,
  createProjectileVisual,
  createRearPowerUpRack,
  createShieldDome,
} from './pickupVisuals';

export type CameraMode = 'drive' | 'overview' | 'flythrough' | 'overpass' | 'arch' | 'waterfall' | 'orbit';

export interface RivalMinimapPoint {
  id: string;
  t: number;
  primaryColor: number;
  name: string;
}

export interface PowerUpActions {
  fire: () => void;
  cycle: (dir?: 1 | -1) => void;
}

export interface RaceStandingRow {
  id: string;
  name: string;
  primaryColor: number;
  isPlayer: boolean;
  position: number;
  lap: number;
}

export interface DriveTelemetry {
  speedKmh: number;
  lap: number;
  totalLaps: number;
  raceFinished: boolean;
  totalRaceTimeMs: number;
  driftCharge: number;
  boosting: boolean;
  drifting: boolean;
  t: number;
  distanceMeters: number;
  lapTimeMs: number;
  bestLapTimeMs: number | null;
  lastLapTimeMs: number | null;
  lapDeltaMs: number | null;
  position: number;
  totalRacers: number;
  hp: number;
  maxHp: number;
  shieldActive: boolean;
  inventory: PowerUpType[];
  selectedSlot: number;
  eventToast: string | null;
  countdownStep: 3 | 2 | 1 | 0 | null;
  screenFlash: 'damage' | 'shield' | 'boost' | 'overtake' | null;
  flashId: number;
  shuntLocked: boolean;
  surfaceKind?: 'normal' | 'ice' | 'ash' | 'slag' | 'turbo';
  surfaceTag?: string | null;
  onShortcut?: boolean;
  shortcutU?: number;
  rivals: RivalMinimapPoint[];
  standings: RaceStandingRow[];
}

export interface SkyTrackViewportProps {
  cameraMode: CameraMode;
  lightingMood: LightingMood;
  driverId: string;
  isPlaying: boolean;
  scrubTarget: number | null;
  touchInputRef: MutableRefObject<DriveInput>;
  powerUpActionRef?: MutableRefObject<PowerUpActions | null>;
  resetCounter: number;
  muted?: boolean;
  onUserOrbit: () => void;
  onProgress: (t: number, distanceMeters: number) => void;
  onDriveTelemetry: (telemetry: DriveTelemetry) => void;
  onScrubConsumed: () => void;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function detectMobileGpu(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touch = (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || touch || Math.min(window.innerWidth, window.innerHeight) < 600;
}

function triggerHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration errors
  }
}

export const SkyTrackViewport = memo(function SkyTrackViewport({
  cameraMode,
  lightingMood,
  driverId,
  isPlaying,
  scrubTarget,
  touchInputRef,
  powerUpActionRef,
  resetCounter,
  muted = false,
  onUserOrbit,
  onProgress,
  onDriveTelemetry,
  onScrubConsumed,
}: SkyTrackViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Store reactive props & callbacks in refs so the WebGL scene mounts once and never tears down
  const stateRef = useRef({
    cameraMode,
    lightingMood,
    driverId,
    isPlaying,
    scrubTarget,
    resetCounter,
    muted,
    onUserOrbit,
    onProgress,
    onDriveTelemetry,
    onScrubConsumed,
  });

  stateRef.current.cameraMode = cameraMode;
  stateRef.current.lightingMood = lightingMood;
  stateRef.current.driverId = driverId;
  stateRef.current.isPlaying = isPlaying;
  stateRef.current.scrubTarget = scrubTarget;
  stateRef.current.resetCounter = resetCounter;
  stateRef.current.muted = muted;
  stateRef.current.onUserOrbit = onUserOrbit;
  stateRef.current.onProgress = onProgress;
  stateRef.current.onDriveTelemetry = onDriveTelemetry;
  stateRef.current.onScrubConsumed = onScrubConsumed;

  // Trigger camera transition when cameraMode or lightingMood changes
  const appliedRef = useRef({
    cameraMode,
    lightingMood,
    driverId,
    resetCounter,
    needsPresetMove: true,
    transitionActive: false,
    applyMoodFn: null as null | ((m: LightingMood) => void),
    swapDriverFn: null as null | ((id: string) => void),
    resetDriveFn: null as null | (() => void),
  });

  useEffect(() => {
    appliedRef.current.cameraMode = cameraMode;
    if (cameraMode !== 'orbit') {
      appliedRef.current.needsPresetMove = true;
      appliedRef.current.transitionActive = cameraMode !== 'flythrough' && cameraMode !== 'drive';
    }
  }, [cameraMode]);

  useEffect(() => {
    appliedRef.current.lightingMood = lightingMood;
    appliedRef.current.applyMoodFn?.(lightingMood);
  }, [lightingMood]);

  useEffect(() => {
    if (appliedRef.current.driverId !== driverId) {
      appliedRef.current.driverId = driverId;
      appliedRef.current.swapDriverFn?.(driverId);
    }
  }, [driverId]);

  useEffect(() => {
    if (appliedRef.current.resetCounter !== resetCounter) {
      appliedRef.current.resetCounter = resetCounter;
      appliedRef.current.resetDriveFn?.();
    }
  }, [resetCounter]);

  const setMutedFnRef = useRef<null | ((m: boolean) => void)>(null);
  useEffect(() => {
    setMutedFnRef.current?.(muted);
  }, [muted]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const isMobile = detectMobileGpu();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const targetDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LIGHTING_MOODS[stateRef.current.lightingMood].exposure;
    renderer.setPixelRatio(targetDpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.domElement.setAttribute('data-testid', 'sky-track-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.appendChild(renderer.domElement);

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const scene = new THREE.Scene();
    // Procedural studio environment map gives clearcoat car paint, rims, and tinted glass crisp reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.8, 4200);
    // Establishing hero shot framing full figure-8 circuit, Start Gate, central Crystal Sanctum, and glowing waterfalls
    const overviewCamPos = new THREE.Vector3(245 * WORLD_SCALE, 228 * WORLD_SCALE, 388 * WORLD_SCALE);
    const overviewTarget = new THREE.Vector3(-12 * WORLD_SCALE, 18 * WORLD_SCALE, -22 * WORLD_SCALE);
    camera.position.copy(overviewCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 22;
    controls.maxDistance = 1550;
    controls.maxPolarAngle = Math.PI * 0.68;
    controls.target.copy(overviewTarget);
    controls.update();

    const onControlStart = () => {
      appliedRef.current.transitionActive = false;
      appliedRef.current.needsPresetMove = false;
      if (stateRef.current.cameraMode !== 'orbit') {
        stateRef.current.onUserOrbit();
      }
    };
    controls.addEventListener('start', onControlStart);

    // Build sky, lighting, procedural textures, 3.5 km voxel track, and archipelago world
    const skyRig = createSkyAndLighting(scene, renderer, isSoftwareGl, stateRef.current.lightingMood);
    const textures = createProceduralTextures(renderer);
    const track = buildRaceTrack(textures);
    const world = buildWorldEnvironment({ isMobile });

    scene.add(track.group);
    scene.add(world.group);

    const trackMeta = getTrackMetadata();
    const totalLen = trackMeta.totalLengthMeters;

    const disposeObject3D = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mt) => mt.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
    };

    // Mount active closed-cabin coupe car, shield dome, VFX rig, and procedural audio engine
    let kartRig: CarRig = createCarRig(stateRef.current.driverId);
    let playerShieldDome = createShieldDome();
    const playerRearRack = createRearPowerUpRack();
    kartRig.group.add(playerShieldDome);
    kartRig.group.add(playerRearRack.group);
    const kartEffects = createKartEffects();
    const audio = createRaceAudio(stateRef.current.muted);
    setMutedFnRef.current = (m: boolean) => audio.setMuted(m);
    const lockOnReticle = createLockOnReticle();
    scene.add(kartRig.group);
    scene.add(kartEffects.group);
    scene.add(lockOnReticle);

    // Mount all 8 Blur-style sculptural pickups across 14 strategic 3-lane rows (42 nodes)
    const pickups = createInitialPickups();
    const pickupSpawns = pickups.map((pk) => {
      const f = sampleTrackAt(pk.t);
      return {
        id: pk.id,
        type: pk.type,
        position: new THREE.Vector3(
          f.position.x + f.binormal.x * pk.lateral,
          f.position.y + f.binormal.y * pk.lateral,
          f.position.z + f.binormal.z * pk.lateral
        ),
        normal: new THREE.Vector3(f.normal.x, f.normal.y, f.normal.z).normalize(),
      };
    });
    const pickupVisuals = createPickupVisualSet(pickupSpawns);
    scene.add(pickupVisuals.group);

    // Mount 5 AI rival coupes (distinct paint colors, never duplicating player color)
    const aiRoster = CAR_PAINTS.map((c) => ({
      driverId: c.id,
      name: c.name,
      primaryColor: c.primaryColor,
    }));
    interface AiEntity {
      state: AiRacerState;
      rig: CarRig;
      shieldDome: THREE.Mesh;
      spinTimer: number;
      spinDuration: number;
      spinDir: number;
      rebootSpin: boolean;
    }
    let aiEntities: AiEntity[] = [];

    const clearAiEntities = () => {
      for (const ent of aiEntities) {
        scene.remove(ent.rig.group);
        disposeObject3D(ent.shieldDome);
        ent.rig.dispose();
      }
      aiEntities = [];
    };

    const buildAiEntities = (playerDriverId: string) => {
      clearAiEntities();
      const states = createAiRacers(aiRoster, playerDriverId);
      aiEntities = states.map((st) => {
        const rig = createCarRig(st.driverId);
        const shieldDome = createShieldDome();
        rig.group.add(shieldDome);
        scene.add(rig.group);
        return {
          state: st,
          rig,
          shieldDome,
          spinTimer: 0,
          spinDuration: 0.78,
          spinDir: 1,
          rebootSpin: false,
        };
      });
    };

    buildAiEntities(stateRef.current.driverId);

    // Live combat projectiles & barge shockwaves
    let nextCombatId = 1;
    interface LiveProjectile {
      data: ActiveProjectile;
      mesh: THREE.Group;
      nearMissed?: boolean;
    }
    interface LiveBargeWave {
      data: BargeWave;
      mesh: THREE.Mesh;
      hitIds: Set<string>;
    }
    let liveProjectiles: LiveProjectile[] = [];
    let liveWaves: LiveBargeWave[] = [];
    const _activeMines: ActiveProjectile[] = [];
    const _activeProjectiles: ActiveProjectile[] = [];
    const combatGroup = new THREE.Group();
    combatGroup.name = 'CombatFX';
    scene.add(combatGroup);

    const clearCombat = () => {
      for (const lp of liveProjectiles) {
        combatGroup.remove(lp.mesh);
        disposeObject3D(lp.mesh);
      }
      liveProjectiles = [];
      for (const lw of liveWaves) {
        combatGroup.remove(lw.mesh);
        disposeObject3D(lw.mesh);
      }
      liveWaves = [];
    };

    // Player state
    let driveState = createInitialDriveState(0.015);
    let playerHp = MAX_RACER_HP;
    let playerShieldTimer = 0;
    let playerStunTimer = 0;
    let playerBlinkTimer = 0;
    let playerSpinTimer = 0;
    let playerSpinDuration = 0.78;
    let playerSpinDir = 1;
    let playerRebootSpin = false;
    const FALL_DURATION = 1.55;
    const RESPAWN_DROP_DURATION = 0.58;
    let fallTimer = 0;
    let fallRollSign = 1;
    let fallTrailAccum = 0;
    let respawnDropTimer = 0;
    let respawnTouchdownDone = false;
    let playerSpinTrailAccum = 0;
    let playerBlinkDelay = 0;
    const fallPos = new THREE.Vector3();
    const fallVel = new THREE.Vector3();
    const fallCamPos = new THREE.Vector3();
    let hitstopTimer = 0;
    let hitShakeTimer = 0;
    let hitFovKick = 0;
    let hitRollKick = 0;
    let camPunchDip = 0;
    let camDriftSway = 0;
    let prevPlayerPos = 6;
    let screenFlash: DriveTelemetry['screenFlash'] = null;
    let flashTimer = 0;
    let flashId = 0;
    let lastLockedId: string | null = null;
    let shuntLocked = false;
    let victoryAngle = 0.5;
    let confettiTimer = 0;
    let confettiWavesLeft = 0;
    let playerInventory: PowerUpInventory = { slots: [], selectedIndex: 0 };
    let eventToast: string | null = null;
    let eventToastTimer = 0;
    let toastVersion = 0;
    let countdownTimer = stateRef.current.cameraMode === 'drive' ? 3.0 : 0;
    let goFlashTimer = 0;
    let lastAnnouncedStep: 3 | 2 | 1 | 0 | null = null;
    let prevMode: CameraMode = stateRef.current.cameraMode;
    const startCountdown = () => {
      countdownTimer = 3.0;
      goFlashTimer = 0;
      lastAnnouncedStep = null;
    };
    const triggerFlash = (kind: NonNullable<DriveTelemetry['screenFlash']>, duration = 0.5) => {
      screenFlash = kind;
      flashTimer = duration;
      flashId += 1;
    };
    let lastPadHitCounter = 0;
    let lastTurboReleaseCounter = 0;
    let lastJumpLaunchCounter = 0;
    let lastJumpLandCounter = 0;
    let bumpCooldown = 0;
    let prevBoosting = false;
    let lastLap = driveState.lap;
    let lapTimerActive = false;
    let lapTimeMs = 0;
    let totalRaceTimeMs = 0;
    let raceFinished = false;
    let finalStandings: RaceStandingRow[] = [];
    let lastLapTimeMs: number | null = null;
    let lapDeltaMs: number | null = null;
    let bestLapTimeMs: number | null = null;
    try {
      const saved = window.localStorage.getItem('aether_circuit_best_lap_ms');
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 1000) bestLapTimeMs = parsed;
      }
    } catch {
      // Ignore storage errors
    }

    const pushToast = (msg: string, duration = 2.0) => {
      eventToast = msg;
      eventToastTimer = duration;
      toastVersion += 1;
    };

    const getSnapshots = (): RaceRacerSnapshot[] => {
      const playerMeta = CAR_PAINTS.find((c) => c.id === stateRef.current.driverId) ?? CAR_PAINTS[0];
      const snaps: RaceRacerSnapshot[] = [
        {
          id: 'player',
          isPlayer: true,
          t: driveState.t,
          lateral: driveState.lateral,
          lapProgress: driveState.lapProgress,
          speed: driveState.speed,
          hp: playerHp,
          shieldTimer: playerShieldTimer,
          primaryColor: playerMeta.primaryColor,
          name: playerMeta.name,
        },
      ];
      for (const ent of aiEntities) {
        snaps.push({
          id: ent.state.id,
          isPlayer: false,
          t: ent.state.t,
          lateral: ent.state.lateral,
          lapProgress: ent.state.lapProgress,
          speed: ent.state.speed,
          hp: ent.state.hp,
          shieldTimer: ent.state.shieldTimer,
          primaryColor: ent.state.primaryColor,
          name: ent.state.name,
        });
      }
      return snaps;
    };

    const spawnProjectile = (data: Omit<ActiveProjectile, 'id'>) => {
      const full: ActiveProjectile = { ...data, id: nextCombatId++ };
      const mesh = createProjectileVisual(data.kind);
      combatGroup.add(mesh);
      liveProjectiles.push({ data: full, mesh });
    };

    const _burstPos = new THREE.Vector3();

    const applyHitToPlayer = (label: string, dmg: number, knockLat = 0) => {
      if (fallTimer > 0) return;
      if (playerShieldTimer > 0) {
        playerShieldTimer = 0;
        kartEffects.burstAt(_kartPos, 0x67e8f9, 22, 10);
        triggerFlash('shield', 0.45);
        triggerHaptic(25);
        audio.playHit(true);
        pushToast('SHIELD BLOCK', 1.7);
        return;
      }
      playerHp = Math.max(0, playerHp - dmg);
      playerStunTimer = 0.92;
      hitstopTimer = 0.085;
      hitShakeTimer = 0.78;
      const dir = knockLat !== 0 ? (knockLat > 0 ? 1 : -1) : Math.random() > 0.5 ? 1 : -1;
      const kick = knockLat !== 0 ? knockLat : dir * (3.1 + Math.random() * 1.6);
      playerSpinDir = dir;
      hitFovKick = playerHp <= 0 ? 13.5 : 9.5;
      hitRollKick = (playerHp <= 0 ? 0.28 : 0.2) * dir;
      camPunchDip = playerHp <= 0 ? 0.95 : 0.65;
      playerSpinTrailAccum = 0;
      driveState = {
        ...driveState,
        speed: driveState.speed * 0.46,
        latImpulse: (driveState.latImpulse ?? 0) + kick * 5.2,
        wallHitTimer: 0.55,
      };
      triggerFlash('damage', 0.62);
      triggerHaptic([40, 25, 80]);
      audio.playSpinOut();
      if (playerHp <= 0) {
        playerSpinDuration = 1.28;
        playerSpinTimer = 1.28;
        playerRebootSpin = true;
        playerStunTimer = 1.35;
        playerHp = MAX_RACER_HP;
        playerShieldTimer = 1.45;
        playerBlinkDelay = 0.58;
        playerBlinkTimer = 1.25;
        kartEffects.burstAt(_kartPos, 0xf97316, 56, 20);
        kartEffects.burstAt(_kartPos, 0xfef08a, 24, 15);
        pushToast('HULL REBOOTED', 2.2);
      } else {
        playerSpinDuration = 0.95;
        playerSpinTimer = 0.95;
        playerRebootSpin = false;
        kartEffects.burstAt(_kartPos, 0xff4d6d, 42, 17);
        kartEffects.burstAt(_kartPos, 0xfbbf24, 18, 12);
        pushToast(label, 1.8);
      }
    };

    const applyHitToAi = (ent: AiEntity, dmg: number, pushLat = 0): 'hit' | 'shield' | 'reboot' => {
      const ai = ent.state;
      const af = sampleTrackAt(ai.t);
      _burstPos.set(
        af.position.x + af.binormal.x * ai.lateral + af.normal.x * 0.5,
        af.position.y + af.binormal.y * ai.lateral + af.normal.y * 0.5,
        af.position.z + af.binormal.z * ai.lateral + af.normal.z * 0.5
      );
      if (ai.shieldTimer > 0) {
        ai.shieldTimer = 0;
        kartEffects.burstAt(_burstPos, 0x67e8f9, 18, 10);
        return 'shield';
      }
      ai.hp = Math.max(0, ai.hp - dmg);
      ai.stunTimer = 0.95;
      ai.speed *= 0.56;
      ai.wallHitTimer = 0.36;
      const kick = pushLat !== 0 ? pushLat : (Math.random() > 0.5 ? 1 : -1) * 2.4;
      ai.latVel = (ai.latVel ?? 0) + kick * 4.5;
      ent.spinDir = kick >= 0 ? 1 : -1;
      if (ai.hp <= 0) {
        ai.hp = MAX_RACER_HP;
        ai.stunTimer = 1.55;
        ent.spinDuration = 1.28;
        ent.spinTimer = 1.28;
        ent.rebootSpin = true;
        kartEffects.burstAt(_burstPos, 0xf97316, 48, 19);
        kartEffects.burstAt(_burstPos, 0xfef08a, 20, 14);
        return 'reboot';
      }
      ent.spinDuration = 0.95;
      ent.spinTimer = 0.95;
      ent.rebootSpin = false;
      kartEffects.burstAt(_burstPos, 0xff4d6d, 34, 16);
      return 'hit';
    };

    const activatePowerUp = (
      ownerId: string,
      kind: PowerUpType,
      originT: number,
      originLat: number,
      originSpeed: number
    ) => {
      const isPlayer = ownerId === 'player';
      const ownerEnt = isPlayer ? null : aiEntities.find((e) => e.state.id === ownerId) ?? null;

      if (isPlayer) {
        audio.playFire(kind);
        pushToast(POWER_UPS[kind].label.toUpperCase(), 1.4);
      } else if (ownerEnt && Math.abs(wrappedDeltaT(driveState.t, originT)) * totalLen < 120) {
        audio.playFire(kind);
      }

      switch (kind) {
        case 'nitro':
          if (isPlayer) {
            driveState = {
              ...driveState,
              boostTimer: Math.max(driveState.boostTimer, 1.85),
              speed: Math.max(driveState.speed, 62),
            };
          } else if (ownerEnt) {
            ownerEnt.state.boostTimer = Math.max(ownerEnt.state.boostTimer, 1.7);
            ownerEnt.state.speed = Math.max(ownerEnt.state.speed, 58);
          }
          break;
        case 'shield':
          if (isPlayer) {
            playerShieldTimer = 6.0;
          } else if (ownerEnt) {
            ownerEnt.state.shieldTimer = 5.5;
          }
          break;
        case 'repair':
          if (isPlayer) {
            playerHp = Math.min(MAX_RACER_HP, playerHp + 2);
            driveState = {
              ...driveState,
              boostTimer: Math.max(driveState.boostTimer, 0.65),
            };
            pushToast('REPAIRED +2', 1.6);
          } else if (ownerEnt) {
            ownerEnt.state.hp = Math.min(MAX_RACER_HP, ownerEnt.state.hp + 2);
            ownerEnt.state.boostTimer = Math.max(ownerEnt.state.boostTimer, 0.55);
          }
          break;
        case 'shunt': {
          // Lock onto nearest rival ahead within 240 m
          const snaps = getSnapshots();
          let bestTarget: string | null = null;
          let bestAhead = 240;
          for (const s of snaps) {
            if (s.id === ownerId) continue;
            const dAhead = wrappedDeltaT(originT, s.t) * totalLen;
            if (dAhead > 2 && dAhead < bestAhead) {
              bestAhead = dAhead;
              bestTarget = s.id;
            }
          }
          spawnProjectile({
            kind: 'shunt',
            ownerId,
            t: ((originT + 3.4 / totalLen) % 1 + 1) % 1,
            lateral: originLat,
            speed: Math.max(90, originSpeed + 36),
            latSpeed: 0,
            targetId: bestTarget,
            life: 4.5,
            maxLife: 4.5,
            radiusMeters: 2.8,
          });
          break;
        }
        case 'bolt': {
          for (let i = 0; i < 3; i++) {
            spawnProjectile({
              kind: 'bolt',
              ownerId,
              t: ((originT + (3.2 + i * 4.2) / totalLen) % 1 + 1) % 1,
              lateral: originLat + (i - 1) * 0.55,
              speed: Math.max(106, originSpeed + 50),
              latSpeed: 0,
              targetId: null,
              life: 2.4,
              maxLife: 2.4,
              radiusMeters: 2.2,
            });
          }
          break;
        }
        case 'mine': {
          spawnProjectile({
            kind: 'mine',
            ownerId,
            t: ((originT - 3.8 / totalLen) % 1 + 1) % 1,
            lateral: originLat,
            speed: 0,
            latSpeed: 0,
            targetId: null,
            life: 22.0,
            maxLife: 22.0,
            radiusMeters: 2.6,
          });
          break;
        }
        case 'barge': {
          const waveMesh = createBargeWaveMesh();
          combatGroup.add(waveMesh);
          liveWaves.push({
            data: {
              id: nextCombatId++,
              ownerId,
              t: originT,
              lateral: originLat,
              life: 0.65,
              maxLife: 0.65,
              radiusMeters: 16,
            },
            mesh: waveMesh,
            hitIds: new Set<string>(),
          });
          break;
        }
        case 'shock': {
          const sorted = sortRaceStandings(getSnapshots());
          const leader = sorted[0];
          const leaderT = leader ? leader.t : originT;
          const baseLat = leader ? leader.lateral : 0;
          const laneChoices = [baseLat, baseLat >= 0 ? -4.5 : 4.5, 0];
          for (let i = 0; i < 3; i++) {
            spawnProjectile({
              kind: 'shock',
              ownerId,
              t: ((leaderT + (24 + i * 22) / totalLen) % 1 + 1) % 1,
              lateral: laneChoices[i],
              speed: 0,
              latSpeed: 0,
              targetId: null,
              life: 9.0,
              maxLife: 9.0,
              radiusMeters: 3.6,
            });
          }
          if (!isPlayer && leader?.isPlayer) {
            pushToast('SHOCK INCOMING', 2.0);
          }
          break;
        }
      }
    };

    const firePlayerPowerUp = () => {
      if (stateRef.current.cameraMode !== 'drive' || fallTimer > 0) return;
      const used = consumeSelectedPowerUp(playerInventory);
      if (!used) return;
      activatePowerUp('player', used, driveState.t, driveState.lateral, driveState.speed);
    };

    const cyclePlayerPowerUp = (dir: 1 | -1 = 1) => {
      cycleInventorySlot(playerInventory, dir);
    };

    if (powerUpActionRef) {
      powerUpActionRef.current = {
        fire: firePlayerPowerUp,
        cycle: cyclePlayerPowerUp,
      };
    }

    const swapDriver = (nextId: string) => {
      kartRig.group.remove(playerRearRack.group);
      scene.remove(kartRig.group);
      disposeObject3D(playerShieldDome);
      kartRig.dispose();
      kartRig = createCarRig(nextId);
      playerShieldDome = createShieldDome();
      kartRig.group.add(playerShieldDome);
      kartRig.group.add(playerRearRack.group);
      scene.add(kartRig.group);
      // Avoid duplicating player's chosen paint color among AI rivals
      if (aiEntities.some((e) => e.state.driverId === nextId)) {
        buildAiEntities(nextId);
      }
    };
    appliedRef.current.swapDriverFn = swapDriver;

    const resetDrive = () => {
      driveState = createInitialDriveState(0.015);
      playerHp = MAX_RACER_HP;
      playerShieldTimer = 0;
      playerStunTimer = 0;
      playerBlinkTimer = 0;
      playerBlinkDelay = 0;
      playerSpinTimer = 0;
      playerSpinDuration = 0.95;
      playerSpinDir = 1;
      playerRebootSpin = false;
      playerSpinTrailAccum = 0;
      fallTimer = 0;
      fallTrailAccum = 0;
      respawnDropTimer = 0;
      respawnTouchdownDone = false;
      hitstopTimer = 0;
      hitShakeTimer = 0;
      hitFovKick = 0;
      hitRollKick = 0;
      camPunchDip = 0;
      camDriftSway = 0;
      prevPlayerPos = 6;
      screenFlash = null;
      flashTimer = 0;
      lastLockedId = null;
      shuntLocked = false;
      lockOnReticle.visible = false;
      victoryAngle = 0.5;
      confettiTimer = 0;
      confettiWavesLeft = 0;
      kartRig.group.visible = true;
      playerInventory = { slots: [], selectedIndex: 0 };
      eventToast = null;
      eventToastTimer = 0;
      lastPadHitCounter = 0;
      lastTurboReleaseCounter = 0;
      lastJumpLaunchCounter = 0;
      lastJumpLandCounter = 0;
      bumpCooldown = 0;
      prevBoosting = false;
      lastLap = driveState.lap;
      lapTimerActive = false;
      lapTimeMs = 0;
      totalRaceTimeMs = 0;
      raceFinished = false;
      finalStandings = [];
      lastLapTimeMs = null;
      lapDeltaMs = null;
      for (const pk of pickups) pk.respawnTimer = 0;
      clearCombat();
      buildAiEntities(stateRef.current.driverId);
      kartEffects.reset();
      startCountdown();
      appliedRef.current.needsPresetMove = true;
    };
    appliedRef.current.resetDriveFn = resetDrive;

    // Lightweight single-draw-call 3D rain streaks for the rainforest mood
    const RAIN_COUNT = 850;
    const RAIN_BOX_XZ = 110;
    const RAIN_BOX_Y = 66;
    const RAIN_HALF_XZ = RAIN_BOX_XZ * 0.5;
    const RAIN_MIN_Y = -28;
    const rainOffsets = new Float32Array(RAIN_COUNT * 3);
    const rainSpeeds = new Float32Array(RAIN_COUNT);
    const rainLengths = new Float32Array(RAIN_COUNT);
    const rainPositions = new Float32Array(RAIN_COUNT * 6);
    for (let i = 0; i < RAIN_COUNT; i++) {
      rainOffsets[i * 3] = (Math.random() - 0.5) * RAIN_BOX_XZ;
      rainOffsets[i * 3 + 1] = RAIN_MIN_Y + Math.random() * RAIN_BOX_Y;
      rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * RAIN_BOX_XZ;
      rainSpeeds[i] = 58 + Math.random() * 28;
      rainLengths[i] = 0.8 + Math.random() * 0.7;
    }
    const rainGeom = new THREE.BufferGeometry();
    const rainPosAttr = new THREE.BufferAttribute(rainPositions, 3);
    rainPosAttr.setUsage(THREE.DynamicDrawUsage);
    rainGeom.setAttribute('position', rainPosAttr);
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xbff7e8,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const rainLines = new THREE.LineSegments(rainGeom, rainMat);
    rainLines.name = 'RainforestRain';
    rainLines.frustumCulled = false;
    rainLines.visible = false;
    scene.add(rainLines);

    const applyMoodAll = (m: LightingMood) => {
      skyRig.applyMood(m, renderer);
      world.applyMood(m);
      track.applyMood(m);
      rainLines.visible = m === 'rainforest';
      const glow = LIGHTING_MOODS[m].crystalEmissive;
      for (const mat of track.emissiveMaterials) {
        if (mat.userData?.glowIntensity) {
          mat.userData.glowIntensity.value = glow;
        } else if (mat.color.getHex() === 0xffffff) {
          mat.emissiveIntensity = mat.map ? 0.35 : glow;
        } else {
          mat.emissiveIntensity = Math.min(1.5, glow * 1.4);
        }
      }
    };
    appliedRef.current.applyMoodFn = applyMoodAll;
    applyMoodAll(stateRef.current.lightingMood);

    // Pre-compile shaders once on GPU (skip on software WebGL to avoid stall)
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Camera preset targets derived from actual scene landmarks
    const presets: Record<Exclude<CameraMode, 'drive' | 'flythrough' | 'orbit'>, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
      overview: { pos: overviewCamPos, target: overviewTarget },
      overpass: { pos: world.anchors.overpassCamPos, target: world.anchors.overpassTarget },
      arch: {
        pos: world.anchors.archCamPos,
        target: world.anchors.archTarget,
      },
      waterfall: { pos: world.anchors.waterfallCamPos, target: world.anchors.waterfallTarget },
    };

    // Place camera immediately on the initial preset (drive handles its own snap on first tick)
    if (
      stateRef.current.cameraMode !== 'drive' &&
      stateRef.current.cameraMode !== 'flythrough' &&
      stateRef.current.cameraMode !== 'orbit'
    ) {
      const initPreset = presets[stateRef.current.cameraMode];
      camera.position.copy(initPreset.pos);
      controls.target.copy(initPreset.target);
      controls.update();
    }

    // Track flythrough progress
    let trackT = 0.015; // Start right approaching the Grand Start/Finish Citadel Gate!
    let lastReportTime = 0;
    let lastDriveReportTime = 0;
    let lastTelemetrySig = '';

    // Pre-allocated scratch vectors & matrix (zero GC in loop)
    const _desiredPos = new THREE.Vector3();
    const _desiredTarget = new THREE.Vector3();
    const _upVec = new THREE.Vector3(0, 1, 0);
    const _kartPos = new THREE.Vector3();
    const _kartFwd = new THREE.Vector3();
    const _kartRight = new THREE.Vector3();
    const _visualFwd = new THREE.Vector3();
    const _visualRight = new THREE.Vector3();
    const _kartLeft = new THREE.Vector3();
    const _kartUp = new THREE.Vector3();
    const _basisMat = new THREE.Matrix4();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
    };
    window.addEventListener('resize', handleResize);

    // Subtle WASD/Arrow free-camera glide support when orbiting
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (stateRef.current.cameraMode === 'drive') {
        if (key === ' ' || key.startsWith('arrow')) {
          e.preventDefault();
        }
        if (!e.repeat && (key === 'e' || key === 'f')) {
          firePlayerPowerUp();
        } else if (!e.repeat && key === 'q') {
          cyclePlayerPowerUp(1);
        }
      }
      keys.add(key);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.key.toLowerCase());
    };
    const onUnlockAudio = () => audio.unlock();
    window.addEventListener('pointerdown', onUnlockAudio, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onUnlockAudio, { passive: true });
    window.addEventListener('keyup', onKeyUp);

    let disposed = false;
    let frameId = 0;
    let lastPerf = performance.now();
    let simTime = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 90);
      }
    };

    const _fwd = new THREE.Vector3();
    const _right = new THREE.Vector3();

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastPerf) / 1000));
      lastPerf = now;
      simTime += dt;

      const mode = stateRef.current.cameraMode;
      const playing = stateRef.current.isPlaying;

      // Consume scrub slider jumps immediately
      if (stateRef.current.scrubTarget !== null) {
        trackT = ((stateRef.current.scrubTarget % 1) + 1) % 1;
        stateRef.current.onScrubConsumed();
        stateRef.current.onProgress(trackT, trackT * totalLen);
        appliedRef.current.needsPresetMove = true;
      }

      // Advance animated sky, waterfalls, floating spires, cloud drift, boost pads, rails, chevrons & pickups
      skyRig.update(simTime);
      world.update(simTime);
      track.update(simTime);

      // Update pickup respawn timers and animations across ALL camera views
      for (let i = 0; i < pickups.length; i++) {
        if (pickups[i].respawnTimer > 0) {
          pickups[i].respawnTimer = Math.max(0, pickups[i].respawnTimer - dt);
        }
      }
      pickupVisuals.update(simTime, pickups);

      // Update player combat & juice timers
      if (playerShieldTimer > 0) playerShieldTimer = Math.max(0, playerShieldTimer - dt);
      if (playerStunTimer > 0) playerStunTimer = Math.max(0, playerStunTimer - dt);
      if (playerBlinkDelay > 0) {
        playerBlinkDelay = Math.max(0, playerBlinkDelay - dt);
      } else if (playerBlinkTimer > 0) {
        playerBlinkTimer = Math.max(0, playerBlinkTimer - dt);
      }
      if (playerSpinTimer > 0) playerSpinTimer = Math.max(0, playerSpinTimer - dt);
      if (respawnDropTimer > 0) respawnDropTimer = Math.max(0, respawnDropTimer - dt);
      if (hitShakeTimer > 0) hitShakeTimer = Math.max(0, hitShakeTimer - dt);
      if (hitFovKick > 0) hitFovKick = Math.max(0, hitFovKick - dt * 18.0);
      if (Math.abs(hitRollKick) > 0.001) hitRollKick *= Math.exp(-5.2 * dt);
      else hitRollKick = 0;
      if (camPunchDip > 0) camPunchDip = Math.max(0, camPunchDip - dt * 2.1);
      if (flashTimer > 0) {
        flashTimer = Math.max(0, flashTimer - dt);
        if (flashTimer === 0) screenFlash = null;
      }
      if (eventToastTimer > 0) {
        eventToastTimer = Math.max(0, eventToastTimer - dt);
        if (eventToastTimer === 0) {
          eventToast = null;
          toastVersion += 1;
        }
      }

      // Trigger countdown cleanly whenever entering Drive mode from another view
      if (mode === 'drive' && prevMode !== 'drive') {
        startCountdown();
      } else if (mode !== 'drive') {
        goFlashTimer = 0;
      }
      prevMode = mode;

      // Compute combined keyboard + touch driving input when in drive mode
      const kThrottle = keys.has('w') || keys.has('arrowup') ? 1 : 0;
      const kBrake = keys.has('s') || keys.has('arrowdown') ? 1 : 0;
      const kLeft = keys.has('a') || keys.has('arrowleft') ? 1 : 0;
      const kRight = keys.has('d') || keys.has('arrowright') ? 1 : 0;
      const kDrift = keys.has(' ') || keys.has('shift');
      const touch = touchInputRef.current;

      const rawThrottle = Math.max(kThrottle, touch.throttle);
      let countdownStep: 3 | 2 | 1 | 0 | null = null;
      if (mode === 'drive') {
        if (countdownTimer > 0) {
          const stepNow = Math.min(3, Math.ceil(countdownTimer)) as 3 | 2 | 1;
          countdownStep = stepNow;
          if (stepNow !== lastAnnouncedStep) {
            lastAnnouncedStep = stepNow;
            audio.playCountdownTick(stepNow);
            triggerHaptic(15);
          }
          countdownTimer = Math.max(0, countdownTimer - dt);
          if (countdownTimer === 0) {
            goFlashTimer = 0.72;
            lastAnnouncedStep = 0;
            countdownStep = 0;
            audio.playCountdownTick(0);
            triggerHaptic([30, 20, 55]);
          }
        } else if (goFlashTimer > 0) {
          goFlashTimer = Math.max(0, goFlashTimer - dt);
          countdownStep = goFlashTimer > 0 ? 0 : null;
        }
      }
      const countdownHold = mode === 'drive' && countdownTimer > 0;

      const driveInput: DriveInput =
        mode === 'drive' && !countdownHold && !raceFinished
          ? {
              throttle: rawThrottle,
              brake: Math.max(kBrake, touch.brake),
              steer: Math.max(-1, Math.min(1, kRight - kLeft + touch.steer)),
              drift: kDrift || touch.drift,
              brakeOrDrift: touch.brakeOrDrift,
            }
          : { throttle: 0, brake: 0, steer: 0, drift: false, brakeOrDrift: false };

      // Brief micro hitstop freeze on heavy impact for extra crunch
      const frozenByHitstop = hitstopTimer > 0;
      if (frozenByHitstop) {
        hitstopTimer = Math.max(0, hitstopTimer - dt);
      }

      const isFallingNow = mode === 'drive' && fallTimer > 0;
      if (mode === 'drive' && !countdownHold && !frozenByHitstop && !raceFinished) {
        if (fallTimer > 0) {
          fallTimer += dt;
          // Brief cartoon hang beat at cliff edge before steep accelerating plunge
          const gravity = fallTimer < 0.18 ? 14 : 62;
          fallVel.y -= gravity * dt;
          fallPos.addScaledVector(fallVel, dt);
          fallTrailAccum += dt;
          if (fallTrailAccum >= 0.085) {
            fallTrailAccum = 0;
            kartEffects.burstAt(fallPos, fallTimer < 0.35 ? 0xfde68a : 0xe2e8f0, 7, 4);
          }
          if (fallTimer >= FALL_DURATION) {
            fallTimer = 0;
            fallTrailAccum = 0;
            const respawnFrame = sampleTrackAt(driveState.t);
            driveState = {
              ...driveState,
              lateral: 0,
              headingOffset: 0,
              speed: 18,
              steerAngle: 0,
              driftDir: 0,
              driftCharge: 0,
              boostTimer: 0,
              wallHitTimer: 0,
              fellOff: false,
              airHeight: 0,
              airVelY: 0,
              airborne: false,
            };
            respawnDropTimer = RESPAWN_DROP_DURATION;
            respawnTouchdownDone = false;
            playerBlinkDelay = 0.28;
            playerBlinkTimer = 1.45;
            playerShieldTimer = Math.max(playerShieldTimer, 1.45);
            playerSpinTimer = 0;
            playerStunTimer = 0;
            _burstPos.set(
              respawnFrame.position.x + respawnFrame.normal.x * 9.0,
              respawnFrame.position.y + respawnFrame.normal.y * 9.0,
              respawnFrame.position.z + respawnFrame.normal.z * 9.0
            );
            kartEffects.burstAt(_burstPos, 0x38e8ff, 34, 12);
            audio.playRespawn();
            triggerFlash('shield', 0.38);
            pushToast('RESPAWNED', 1.15);
            appliedRef.current.needsPresetMove = true;
          }
        } else {
          driveState = stepDrivePhysics(driveState, driveInput, dt, totalLen);
          // Apply brief EMP/hit stun speed cap cleanly without altering core physics tests
          if (playerStunTimer > 0 && driveState.speed > 35) {
            driveState = {
              ...driveState,
              speed: driveState.speed + (32 - driveState.speed) * Math.min(1, dt * 6),
            };
          }
          const curBounds = getLateralBounds(sampleTrackAt(driveState.t).width);
          if (driveState.fellOff || (!driveState.airborne && !isInTrackGap(driveState.t) && Math.abs(driveState.lateral) > curBounds.fallOffLateral)) {
            const ff = sampleTrackAt(driveState.t);
            const dropAirY = Math.max(0, driveState.airHeight ?? 0);
            fallTimer = 0.001;
            fallTrailAccum = 0;
            fallRollSign = driveState.lateral >= 0 ? 1 : -1;
            fallPos.set(
              ff.position.x + ff.binormal.x * driveState.lateral + ff.normal.x * (0.04 + dropAirY),
              ff.position.y + ff.binormal.y * driveState.lateral + ff.normal.y * (0.04 + dropAirY),
              ff.position.z + ff.binormal.z * driveState.lateral + ff.normal.z * (0.04 + dropAirY)
            );
            const fwdSpeed = Math.max(15, Math.abs(driveState.speed) * 0.65);
            const outSpeed = isInTrackGap(driveState.t) ? 0 : 13.5 * fallRollSign;
            fallVel.set(
              ff.tangent.x * fwdSpeed + ff.binormal.x * outSpeed + ff.normal.x * 5.8,
              ff.tangent.y * fwdSpeed + ff.binormal.y * outSpeed + ff.normal.y * 5.8 + (isInTrackGap(driveState.t) ? -2.0 : 4.5),
              ff.tangent.z * fwdSpeed + ff.binormal.z * outSpeed + ff.normal.z * 5.8
            );
            fallCamPos.copy(camera.position);
            hitShakeTimer = Math.max(hitShakeTimer, 0.48);
            hitFovKick = 12;
            hitRollKick = 0.24 * fallRollSign;
            kartEffects.burstAt(fallPos, 0xfbbf24, 34, 14);
            kartEffects.burstAt(fallPos, 0xfef08a, 18, 9);
            driveState = {
              ...driveState,
              driftDir: 0,
              driftCharge: 0,
              boostTimer: 0,
              fellOff: true,
              airborne: false,
              airHeight: 0,
              airVelY: 0,
            };
            audio.playFall();
            triggerFlash('damage', 0.5);
            triggerHaptic([35, 40, 80]);
            pushToast(isInTrackGap(driveState.t) ? 'FELL SHORT!' : 'OFF TRACK!', 1.45);
          }
        }
      }

      // Step AI rival racers & combat simulation (held cleanly on grid during 3-2-1 countdown)
      const racingActive = mode === 'drive' && !countdownHold && !raceFinished && !frozenByHitstop;
      _activeMines.length = 0;
      _activeProjectiles.length = 0;
      for (let i = 0; i < liveProjectiles.length; i++) {
        const proj = liveProjectiles[i].data;
        _activeProjectiles.push(proj);
        if (proj.kind === 'mine') {
          _activeMines.push(proj);
        }
      }
      const allRacers = racingActive ? getSnapshots() : [];

      for (let i = 0; i < aiEntities.length; i++) {
        const ent = aiEntities[i];
        if (!frozenByHitstop && ent.spinTimer > 0) {
          ent.spinTimer = Math.max(0, ent.spinTimer - dt);
        }
        stepAiRacer(
          ent.state,
          driveState.lapProgress,
          _activeMines,
          pickups,
          dt,
          totalLen,
          racingActive,
          allRacers
        );

        // Blur-style tactical power-up brain: waits for real openings & reacts to incoming threats
        if (racingActive && ent.state.inventory.slots.length > 0) {
          const curv = sampleTrackAt(ent.state.t).curvature;
          const decision = chooseAiPowerUp(
            ent.state,
            allRacers,
            _activeProjectiles,
            curv,
            totalLen,
            dt
          );
          if (decision) {
            ent.state.inventory.selectedIndex = decision.slotIndex;
            const used = consumeSelectedPowerUp(ent.state.inventory);
            if (used) {
              activatePowerUp(ent.state.id, used, ent.state.t, ent.state.lateral, ent.state.speed);
              if (decision.reason === 'reactive_shield') {
                ent.state.fireCooldown = Math.max(ent.state.fireCooldown, 0.45);
              } else {
                ent.state.fireCooldown = 1.05 + Math.random() * 1.1;
              }
            }
          }
        }

        const snap = allRacers[i + 1];
        if (snap) {
          snap.t = ent.state.t;
          snap.lateral = ent.state.lateral;
          snap.lapProgress = ent.state.lapProgress;
          snap.speed = ent.state.speed;
          snap.hp = ent.state.hp;
          snap.shieldTimer = ent.state.shieldTimer;
        }
      }

      // Pickup collection checks (player + AIs)
      if (racingActive) {
        for (let i = 0; i < pickups.length; i++) {
          const pk = pickups[i];
          if (pk.respawnTimer > 0) continue;

          if (fallTimer === 0) {
            const pDistS = Math.abs(wrappedDeltaT(driveState.t, pk.t)) * totalLen;
            if (pDistS <= 5.2 && Math.abs(driveState.lateral - pk.lateral) <= 2.65) {
              const added = addPickupToInventory(playerInventory, pk.type);
              if (added) {
                audio.playPickup(pk.type);
                pushToast(`+${POWER_UPS[pk.type].label.toUpperCase()}`, 1.4);
                pk.respawnTimer = PICKUP_RESPAWN_SECONDS;
              } else {
                pushToast('SLOTS FULL', 1.1);
              }
              continue;
            }
          }

          for (let j = 0; j < aiEntities.length; j++) {
            const ai = aiEntities[j].state;
            const aDistS = Math.abs(wrappedDeltaT(ai.t, pk.t)) * totalLen;
            if (aDistS <= 5.0 && Math.abs(ai.lateral - pk.lateral) <= 2.6) {
              addPickupToInventory(ai.inventory, pk.type);
              pk.respawnTimer = PICKUP_RESPAWN_SECONDS;
              break;
            }
          }
        }

        // Tactile elastic kart-to-kart bumping (player vs AIs, AI vs AI) with smooth velocity damping
        if (bumpCooldown > 0) bumpCooldown = Math.max(0, bumpCooldown - dt);
        for (let i = 0; i < aiEntities.length; i++) {
          const ai = aiEntities[i].state;
          const ds = wrappedDeltaT(driveState.t, ai.t) * totalLen;
          const dl = ai.lateral - driveState.lateral;
          const dist = Math.hypot(ds, dl);
          if (fallTimer === 0 && dist < 3.0 && dist > 0.01) {
            const overlap = 3.0 - dist;
            const nLat = Math.abs(dl) > 0.05 ? dl / dist : ai.id < 'player' ? -1 : 1;
            const push = Math.min(0.42, overlap * 0.28);
            const speedScrub = Math.abs(driveState.speed) > 15 ? 0.994 : 1;
            driveState = {
              ...driveState,
              lateral: Math.max(-13.5, Math.min(13.5, driveState.lateral - nLat * push)),
              latImpulse: (driveState.latImpulse ?? 0) - nLat * Math.min(6.0, overlap * 3.8),
              speed: driveState.speed * speedScrub,
              wallHitTimer: Math.max(driveState.wallHitTimer, 0.09),
            };
            const bumpAiMax = Math.max(2.5, sampleTrackAt(ai.t).width * 0.5 - 2.0);
            ai.lateral = Math.max(-bumpAiMax, Math.min(bumpAiMax, ai.lateral + nLat * push * 1.1));
            ai.latVel = Math.max(-9, Math.min(9, (ai.latVel ?? 0) + nLat * Math.min(6.0, overlap * 4.2)));
            ai.speed = ai.speed * 0.994;

            if (bumpCooldown <= 0 && Math.abs(driveState.speed) > 12) {
              bumpCooldown = 0.22;
              const midT = driveState.t;
              const midLat = (driveState.lateral + ai.lateral) * 0.5;
              const bf = sampleTrackAt(midT);
              _desiredTarget.set(
                bf.position.x + bf.binormal.x * midLat + bf.normal.x * 0.75,
                bf.position.y + bf.binormal.y * midLat + bf.normal.y * 0.75,
                bf.position.z + bf.binormal.z * midLat + bf.normal.z * 0.75
              );
              kartEffects.burstAt(_desiredTarget, 0xfbbf24, 9, 6.5);
              hitShakeTimer = Math.max(hitShakeTimer, 0.13);
              triggerHaptic(14);
              audio.playWallScrape();
            }
          }

          for (let j = i + 1; j < aiEntities.length; j++) {
            const b = aiEntities[j].state;
            const ds2 = wrappedDeltaT(ai.t, b.t) * totalLen;
            const dl2 = b.lateral - ai.lateral;
            const d2 = Math.hypot(ds2, dl2);
            if (d2 < 3.2 && d2 > 0.01) {
              const overlap2 = 3.2 - d2;
              const nLat2 = Math.abs(dl2) > 0.05 ? dl2 / d2 : ai.id < b.id ? -1 : 1;
              const ov2 = Math.min(0.28, overlap2 * 0.22);
              const aMax = Math.max(2.5, sampleTrackAt(ai.t).width * 0.5 - 2.0);
              const bMax = Math.max(2.5, sampleTrackAt(b.t).width * 0.5 - 2.0);
              ai.lateral = Math.max(-aMax, Math.min(aMax, ai.lateral - nLat2 * ov2));
              b.lateral = Math.max(-bMax, Math.min(bMax, b.lateral + nLat2 * ov2));
              ai.latVel = Math.max(-8.5, Math.min(8.5, (ai.latVel ?? 0) - nLat2 * overlap2 * 3.0));
              b.latVel = Math.max(-8.5, Math.min(8.5, (b.latVel ?? 0) + nLat2 * overlap2 * 3.0));
              ai.speed *= 0.997;
              b.speed *= 0.997;
            }
          }
        }

        // Step active projectiles & hazards
        for (let i = liveProjectiles.length - 1; i >= 0; i--) {
          const lp = liveProjectiles[i];
          const p = lp.data;
          p.life -= dt;

          if (p.kind === 'shunt' && p.targetId) {
            let tgtT: number | null = null;
            let tgtLat = 0;
            if (p.targetId === 'player') {
              tgtT = driveState.t;
              tgtLat = driveState.lateral;
            } else {
              const targetEnt = aiEntities.find((e) => e.state.id === p.targetId);
              if (targetEnt) {
                tgtT = targetEnt.state.t;
                tgtLat = targetEnt.state.lateral;
              }
            }
            if (tgtT !== null) {
              const latDiff = tgtLat - p.lateral;
              p.latSpeed = Math.max(-22, Math.min(22, latDiff * 6.0));
            }
          }

          p.t = ((p.t + (p.speed * dt) / totalLen) % 1 + 1) % 1;
          const projMaxLat = Math.max(2.5, sampleTrackAt(p.t).width * 0.5 - 1.6);
          p.lateral = Math.max(-projMaxLat, Math.min(projMaxLat, p.lateral + p.latSpeed * dt));

          // Check armed collisions (mines arm after 0.65s so owner never self-hits)
          let hit = false;
          const armed = p.kind !== 'mine' || p.maxLife - p.life > 0.65;
          if (armed) {
            if (p.ownerId !== 'player' && fallTimer === 0) {
              const dPlayer = trackSpaceDistance(p.t, p.lateral, driveState.t, driveState.lateral, totalLen);
              if (dPlayer <= p.radiusMeters) {
                const label =
                  p.kind === 'shunt'
                    ? 'SHUNT HIT'
                    : p.kind === 'bolt'
                      ? 'BOLT HIT'
                      : p.kind === 'mine'
                        ? 'MINE HIT'
                        : 'SHOCK HIT';
                const knockDir = driveState.lateral >= p.lateral ? 1 : -1;
                applyHitToPlayer(label, p.kind === 'bolt' ? 1 : 2, knockDir * 3.1);
                hit = true;
              } else if (
                !lp.nearMissed &&
                driveState.speed > 25 &&
                (p.kind === 'shunt' || p.kind === 'bolt' || p.kind === 'mine') &&
                dPlayer > p.radiusMeters &&
                dPlayer <= 6.5
              ) {
                lp.nearMissed = true;
                driveState = {
                  ...driveState,
                  boostTimer: Math.max(driveState.boostTimer, 0.25),
                };
                kartEffects.burstAt(_kartPos, 0xfef08a, 10, 6);
                audio.playNearMiss();
                triggerHaptic(12);
                pushToast('NEAR MISS!', 1.0);
              }
            }
            if (!hit) {
              for (let j = 0; j < aiEntities.length; j++) {
                const ent = aiEntities[j];
                if (ent.state.id === p.ownerId) continue;
                const dAi = trackSpaceDistance(p.t, p.lateral, ent.state.t, ent.state.lateral, totalLen);
                if (dAi <= p.radiusMeters) {
                  const outcome = applyHitToAi(ent, p.kind === 'bolt' ? 1 : 2);
                  if (p.ownerId === 'player') {
                    audio.playHit(outcome === 'shield');
                    pushToast(
                      outcome === 'shield'
                        ? `${ent.state.name.toUpperCase()} SHIELDED`
                        : outcome === 'reboot'
                          ? `${ent.state.name.toUpperCase()} WRECKED!`
                          : `HIT ${ent.state.name.toUpperCase()}`,
                      1.4
                    );
                  }
                  hit = true;
                  break;
                }
              }
            }
          }

          if (hit || p.life <= 0) {
            combatGroup.remove(lp.mesh);
            disposeObject3D(lp.mesh);
            liveProjectiles.splice(i, 1);
            continue;
          }

          // Place projectile mesh on spline surface
          const pf = sampleTrackAt(p.t);
          lp.mesh.position.set(
            pf.position.x + pf.binormal.x * p.lateral + pf.normal.x * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15),
            pf.position.y + pf.binormal.y * p.lateral + pf.normal.y * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15),
            pf.position.z + pf.binormal.z * p.lateral + pf.normal.z * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15)
          );
          _kartUp.set(pf.normal.x, pf.normal.y, pf.normal.z).normalize();
          _kartFwd.set(pf.tangent.x, pf.tangent.y, pf.tangent.z).normalize();
          _kartLeft.crossVectors(_kartUp, _kartFwd).normalize();
          _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
          lp.mesh.quaternion.setFromRotationMatrix(_basisMat);
          if (p.kind === 'shunt') {
            lp.mesh.rotateZ(simTime * 5.2);
          } else if (p.kind === 'mine') {
            const pulse = 1 + Math.sin(simTime * 9.0) * 0.14;
            lp.mesh.children[1]?.scale.setScalar(pulse);
            lp.mesh.children[2]?.scale.setScalar(pulse);
          } else if (p.kind === 'shock') {
            const s = 0.94 + Math.sin(simTime * 7.5 + p.id) * 0.08;
            lp.mesh.scale.set(s, 1, s);
          }
        }

        // Step expanding Barge shockwaves
        for (let i = liveWaves.length - 1; i >= 0; i--) {
          const lw = liveWaves[i];
          const w = lw.data;
          const prevFrac = 1 - w.life / w.maxLife;
          w.life -= dt;
          const frac = Math.min(1, 1 - w.life / w.maxLife);
          const curRadius = Math.max(1.2, frac * w.radiusMeters);
          const prevRadius = Math.max(0.5, prevFrac * w.radiusMeters);

          // Push & damage rivals caught by wave front (at most once per target)
          if (w.ownerId !== 'player' && !lw.hitIds.has('player')) {
            const dP = trackSpaceDistance(w.t, w.lateral, driveState.t, driveState.lateral, totalLen);
            if (dP >= prevRadius - 1.8 && dP <= curRadius + 1.8) {
              lw.hitIds.add('player');
              const knockSign = driveState.lateral >= w.lateral ? 1 : -1;
              applyHitToPlayer('BARGE HIT', 1, knockSign * 3.8);
            }
          }
          for (let j = 0; j < aiEntities.length; j++) {
            const ent = aiEntities[j];
            if (ent.state.id === w.ownerId || lw.hitIds.has(ent.state.id)) continue;
            const dA = trackSpaceDistance(w.t, w.lateral, ent.state.t, ent.state.lateral, totalLen);
            if (dA >= prevRadius - 1.8 && dA <= curRadius + 1.8) {
              lw.hitIds.add(ent.state.id);
              const pushSign = ent.state.lateral >= w.lateral ? 1 : -1;
              const outcome = applyHitToAi(ent, 1, pushSign * 3.8);
              if (w.ownerId === 'player') {
                audio.playHit(outcome === 'shield');
                pushToast(
                  outcome === 'shield'
                    ? `${ent.state.name.toUpperCase()} SHIELDED`
                    : `BARGED ${ent.state.name.toUpperCase()}`,
                  1.4
                );
              }
            }
          }

          // Clear enemy projectiles intercepted by the Barge wave
          for (let j = liveProjectiles.length - 1; j >= 0; j--) {
            const lp = liveProjectiles[j];
            if (lp.data.ownerId === w.ownerId) continue;
            const dPr = trackSpaceDistance(w.t, w.lateral, lp.data.t, lp.data.lateral, totalLen);
            if (dPr <= curRadius + 1.5) {
              combatGroup.remove(lp.mesh);
              disposeObject3D(lp.mesh);
              liveProjectiles.splice(j, 1);
            }
          }

          if (w.life <= 0) {
            combatGroup.remove(lw.mesh);
            disposeObject3D(lw.mesh);
            liveWaves.splice(i, 1);
            continue;
          }

          const wf = sampleTrackAt(w.t);
          lw.mesh.position.set(
            wf.position.x + wf.binormal.x * w.lateral + wf.normal.x * 1.15,
            wf.position.y + wf.binormal.y * w.lateral + wf.normal.y * 1.15,
            wf.position.z + wf.binormal.z * w.lateral + wf.normal.z * 1.15
          );
          _kartUp.set(wf.normal.x, wf.normal.y, wf.normal.z).normalize();
          _kartFwd.set(wf.tangent.x, wf.tangent.y, wf.tangent.z).normalize();
          _kartLeft.crossVectors(_kartUp, _kartFwd).normalize();
          _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
          lw.mesh.quaternion.setFromRotationMatrix(_basisMat);
          lw.mesh.scale.set(curRadius, 1, curRadius);
          const waveMat = lw.mesh.material as THREE.MeshBasicMaterial;
          waveMat.opacity = Math.max(0, (1 - frac) * 0.9);
        }
      }

      // Helper: dramatic launch arc + secondary bounce + squash/stretch + eased spin-out
      const computeHitPose = (progress: number, isReboot: boolean, dir: number) => {
        const clamped = Math.max(0, Math.min(1, progress));
        const easedSpin = 1 - Math.pow(1 - clamped, 3); // Fast violent whip into smooth settle
        const yaw = easedSpin * Math.PI * (isReboot ? 6 : 4) * dir; // 720° normal, 1080° wreck!
        let hopY = 0;
        let squash = 0;
        let pitch = 0;
        let roll = 0;
        if (clamped < 0.72) {
          const arc = clamped / 0.72;
          hopY = Math.sin(arc * Math.PI) * (isReboot ? 6.8 : 4.6);
          pitch = Math.sin(arc * Math.PI) * (isReboot ? -0.62 : -0.45);
          roll = isReboot
            ? easedSpin * Math.PI * 2 * dir
            : Math.sin(arc * Math.PI * 2.5) * 0.44 * dir;
          squash = arc < 0.28 ? (1 - arc / 0.28) * 0.52 : arc > 0.85 ? -((arc - 0.85) / 0.15) * 0.45 : 0.12;
        } else {
          const b = (clamped - 0.72) / 0.28;
          hopY = Math.sin(b * Math.PI) * (isReboot ? 1.55 : 0.92);
          pitch = Math.sin(b * Math.PI) * -0.18;
          roll = Math.sin(b * Math.PI) * 0.22 * dir;
          squash = b < 0.25 ? -(1 - b / 0.25) * 0.54 : Math.sin(b * Math.PI) * 0.18;
        }
        return { yaw, hopY, squash, pitch, roll, hitIntensity: 1 - Math.pow(clamped, 2.2) };
      };

      // Position & animate all 5 AI rival karts + their Fresnel shield domes
      for (let i = 0; i < aiEntities.length; i++) {
        const ent = aiEntities[i];
        const ai = ent.state;
        const af = sampleTrackAt(ai.t);
        const aiSlip = ai.driftSlip ?? 0;
        const aiSpinProgress = ent.spinTimer > 0 ? 1 - ent.spinTimer / Math.max(0.01, ent.spinDuration) : -1;
        const aiHit = aiSpinProgress >= 0 ? computeHitPose(aiSpinProgress, ent.rebootSpin, ent.spinDir) : null;
        const aiYaw = ai.headingOffset + aiSlip;
        const cA = Math.cos(aiYaw);
        const sA = Math.sin(aiYaw);
        const aiAirY = ai.airHeight ?? 0;
        const aiHopY = aiAirY + (aiHit ? aiHit.hopY : 0);

        ent.rig.group.position.set(
          af.position.x + af.binormal.x * ai.lateral + af.normal.x * (0.06 + aiHopY),
          af.position.y + af.binormal.y * ai.lateral + af.normal.y * (0.06 + aiHopY),
          af.position.z + af.binormal.z * ai.lateral + af.normal.z * (0.06 + aiHopY)
        );
        _kartFwd
          .set(
            af.tangent.x * cA + af.binormal.x * sA,
            af.tangent.y * cA + af.binormal.y * sA,
            af.tangent.z * cA + af.binormal.z * sA
          )
          .normalize();
        _kartRight
          .set(
            af.binormal.x * cA - af.tangent.x * sA,
            af.binormal.y * cA - af.tangent.y * sA,
            af.binormal.z * cA - af.tangent.z * sA
          )
          .normalize();
        _kartUp.set(af.normal.x, af.normal.y, af.normal.z).normalize();
        _kartLeft.copy(_kartRight).negate();
        _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
        ent.rig.group.quaternion.setFromRotationMatrix(_basisMat);
        if (aiHit) {
          ent.rig.group.rotateY(aiHit.yaw);
          ent.rig.group.rotateX(aiHit.pitch);
          ent.rig.group.rotateZ(aiHit.roll);
        }

        ent.rig.update({
          wheelSpin: ai.wheelSpin,
          steerAngle: ai.steerAngle,
          speedRatio: ai.speed / DRIVE_CONSTANTS.MAX_SPEED,
          drifting: ai.driftDir !== 0,
          driftSlip: aiSlip,
          boosting: ai.boostTimer > 0,
          braking: false,
          wallHit: ai.wallHitTimer > 0,
          hitIntensity: aiHit ? aiHit.hitIntensity : 0,
          airHeight: aiHopY,
          squash: aiHit ? aiHit.squash : 0,
          time: simTime + i * 0.7,
          dt,
        });

        ent.shieldDome.visible = ai.shieldTimer > 0;
        if (ent.shieldDome.visible) {
          (ent.shieldDome.material as THREE.ShaderMaterial).uniforms.uTime.value = simTime;
        }
      }

      // Place and orient the Voxel Kart strictly on the spline surface (visible in ALL views!)
      const kartFrame = sampleTrackAt(driveState.t);
      const visualSlip = driveState.driftSlip ?? 0;
      const pSpinProgress =
        playerSpinTimer > 0 ? 1 - playerSpinTimer / Math.max(0.01, playerSpinDuration) : -1;
      const pHit =
        pSpinProgress >= 0 ? computeHitPose(pSpinProgress, playerRebootSpin, playerSpinDir) : null;
      const pAirY = driveState.airHeight ?? 0;
      let pHopY = pAirY + (pHit ? pHit.hopY : 0);
      let pSquash = pHit ? pHit.squash : 0;

      // Crisp arcade hop + landing squash when initiating a drift
      const driftHopTimer = driveState.driftHopTimer ?? 0;
      if (!pHit && fallTimer === 0 && respawnDropTimer === 0 && !driveState.airborne && driftHopTimer > 0) {
        const hopFrac = 1 - driftHopTimer / DRIVE_CONSTANTS.DRIFT_HOP_DURATION;
        pHopY += Math.sin(hopFrac * Math.PI) * 0.56;
        pSquash +=
          hopFrac < 0.72
            ? Math.sin((hopFrac / 0.72) * Math.PI) * 0.16
            : -Math.sin(((hopFrac - 0.72) / 0.28) * Math.PI) * 0.24;
      }

      // Sky respawn drop-in with gravity slam & bounce
      if (respawnDropTimer > 0) {
        const dropFrac = 1 - respawnDropTimer / RESPAWN_DROP_DURATION;
        if (dropFrac < 0.56) {
          const d = dropFrac / 0.56;
          pHopY = (1 - d * d) * 11.0;
          pSquash = 0.42;
        } else {
          if (!respawnTouchdownDone) {
            respawnTouchdownDone = true;
            camPunchDip = 0.85;
            hitShakeTimer = Math.max(hitShakeTimer, 0.26);
            kartEffects.burstAt(_kartPos, 0x38e8ff, 26, 9);
            kartEffects.burstAt(_kartPos, 0xfef08a, 14, 7);
          }
          const b = (dropFrac - 0.56) / 0.44;
          pHopY = Math.sin(b * Math.PI) * 1.45;
          pSquash = b < 0.28 ? -(1 - b / 0.28) * 0.56 : Math.sin(b * Math.PI) * 0.16;
        }
      }

      // Keep _kartFwd / _kartRight on the true travel heading so the chase camera trails smoothly
      // while the kart chassis visibly kicks its tail out by visualSlip!
      const travelYaw = driveState.headingOffset;
      const cosT = Math.cos(travelYaw);
      const sinT = Math.sin(travelYaw);
      const chassisYaw = travelYaw + visualSlip;
      const cosV = Math.cos(chassisYaw);
      const sinV = Math.sin(chassisYaw);

      _kartPos.set(
        kartFrame.position.x + kartFrame.binormal.x * driveState.lateral + kartFrame.normal.x * 0.06,
        kartFrame.position.y + kartFrame.binormal.y * driveState.lateral + kartFrame.normal.y * 0.06,
        kartFrame.position.z + kartFrame.binormal.z * driveState.lateral + kartFrame.normal.z * 0.06
      );
      _kartFwd
        .set(
          kartFrame.tangent.x * cosT + kartFrame.binormal.x * sinT,
          kartFrame.tangent.y * cosT + kartFrame.binormal.y * sinT,
          kartFrame.tangent.z * cosT + kartFrame.binormal.z * sinT
        )
        .normalize();
      _kartRight
        .set(
          kartFrame.binormal.x * cosT - kartFrame.tangent.x * sinT,
          kartFrame.binormal.y * cosT - kartFrame.tangent.y * sinT,
          kartFrame.binormal.z * cosT - kartFrame.tangent.z * sinT
        )
        .normalize();
      _visualFwd
        .set(
          kartFrame.tangent.x * cosV + kartFrame.binormal.x * sinV,
          kartFrame.tangent.y * cosV + kartFrame.binormal.y * sinV,
          kartFrame.tangent.z * cosV + kartFrame.binormal.z * sinV
        )
        .normalize();
      _visualRight
        .set(
          kartFrame.binormal.x * cosV - kartFrame.tangent.x * sinV,
          kartFrame.binormal.y * cosV - kartFrame.tangent.y * sinV,
          kartFrame.binormal.z * cosV - kartFrame.tangent.z * sinV
        )
        .normalize();
      _kartUp.set(kartFrame.normal.x, kartFrame.normal.y, kartFrame.normal.z).normalize();
      // Local kart coords: +X = left (-right), +Y = up, +Z = forward
      _kartLeft.copy(_visualRight).negate();
      _basisMat.makeBasis(_kartLeft, _kartUp, _visualFwd);
      if (fallTimer > 0) {
        kartRig.group.position.copy(fallPos);
        kartRig.group.quaternion.setFromRotationMatrix(_basisMat);
        const fProgress = Math.min(1, fallTimer / FALL_DURATION);
        const fEased = fProgress * fProgress * (1.5 - 0.5 * fProgress);
        kartRig.group.rotateY(Math.sin(fallTimer * 10) * 0.45 * fallRollSign);
        kartRig.group.rotateX(fEased * Math.PI * 2.2);
        kartRig.group.rotateZ(fEased * Math.PI * 3.1 * fallRollSign);
      } else {
        kartRig.group.position.copy(_kartPos).addScaledVector(_kartUp, pHopY);
        kartRig.group.quaternion.setFromRotationMatrix(_basisMat);
        // Subtle inward banking roll proportional to chassis drift slip
        if (Math.abs(visualSlip) > 0.002) {
          kartRig.group.rotateZ(visualSlip * 0.24);
        }
        // Dynamic pitch tilt while flying off the skybridge jump ramp
        if (driveState.airborne) {
          const airPitch = THREE.MathUtils.clamp(-(driveState.airVelY ?? 0) * 0.032, -0.34, 0.24);
          kartRig.group.rotateX(airPitch);
        }
        if (pHit) {
          kartRig.group.rotateY(pHit.yaw);
          kartRig.group.rotateX(pHit.pitch);
          kartRig.group.rotateZ(pHit.roll);
          playerSpinTrailAccum += dt;
          if (playerSpinTrailAccum >= 0.08 && pHopY > 0.3) {
            playerSpinTrailAccum = 0;
            kartEffects.burstAt(
              kartRig.group.position,
              playerRebootSpin ? 0xf97316 : 0xfbbf24,
              6,
              5
            );
          }
        }
      }
      kartRig.group.visible =
        playerBlinkDelay <= 0 && playerBlinkTimer > 0 ? Math.floor(simTime * 12) % 2 === 0 : true;
      playerShieldDome.visible = playerShieldTimer > 0;
      if (playerShieldDome.visible) {
        (playerShieldDome.material as THREE.ShaderMaterial).uniforms.uTime.value = simTime;
      }

      // Shunt Lock-On Reticle targeting nearest rival ahead within 240 m
      const activeItem = playerInventory.slots[playerInventory.selectedIndex] ?? null;
      if (mode === 'drive' && !raceFinished && activeItem === 'shunt') {
        let bestTarget: AiEntity | null = null;
        let bestAhead = 240;
        for (let i = 0; i < aiEntities.length; i++) {
          const ent = aiEntities[i];
          const dAhead = wrappedDeltaT(driveState.t, ent.state.t) * totalLen;
          if (dAhead > 2 && dAhead < bestAhead) {
            bestAhead = dAhead;
            bestTarget = ent;
          }
        }
        if (bestTarget) {
          const tf = sampleTrackAt(bestTarget.state.t);
          lockOnReticle.position.set(
            tf.position.x + tf.binormal.x * bestTarget.state.lateral + tf.normal.x * 2.55,
            tf.position.y + tf.binormal.y * bestTarget.state.lateral + tf.normal.y * 2.55,
            tf.position.z + tf.binormal.z * bestTarget.state.lateral + tf.normal.z * 2.55
          );
          const pulse = 5.0 + Math.sin(simTime * 11) * 0.45;
          lockOnReticle.scale.set(pulse, pulse, 1);
          (lockOnReticle.material as THREE.SpriteMaterial).rotation = Math.sin(simTime * 4) * 0.18;
          lockOnReticle.visible = true;
          shuntLocked = true;
          if (bestTarget.state.id !== lastLockedId) {
            lastLockedId = bestTarget.state.id;
            audio.playLockOn();
          }
        } else {
          lockOnReticle.visible = false;
          shuntLocked = false;
          lastLockedId = null;
        }
      } else {
        lockOnReticle.visible = false;
        shuntLocked = false;
        lastLockedId = null;
      }

      playerRearRack.update(
        playerInventory.slots,
        playerInventory.selectedIndex,
        shuntLocked,
        fallTimer === 0 && !raceFinished,
        simTime,
        dt
      );

      const padHits = driveState.padHitCounter ?? 0;
      const padTriggered = padHits > lastPadHitCounter;
      lastPadHitCounter = padHits;
      const isBoostingNow = driveState.boostTimer > 0;
      const isDriftingNow = driveState.driftDir !== 0;

      if (mode === 'drive') {
        if (!raceFinished && !lapTimerActive && Math.abs(driveState.speed) > 1.5) {
          lapTimerActive = true;
        }
        if (lapTimerActive && !raceFinished) {
          lapTimeMs += dt * 1000;
          totalRaceTimeMs += dt * 1000;
        }
        if (!raceFinished && driveState.lap > lastLap) {
          lastLap = driveState.lap;
          if (lapTimeMs > 8000) {
            const prevBest = bestLapTimeMs;
            const isNewBest = prevBest === null || lapTimeMs < prevBest;
            lastLapTimeMs = lapTimeMs;
            lapDeltaMs = prevBest !== null ? lapTimeMs - prevBest : null;
            if (isNewBest) {
              bestLapTimeMs = lapTimeMs;
              try {
                window.localStorage.setItem('aether_circuit_best_lap_ms', String(Math.round(lapTimeMs)));
              } catch {
                // Ignore storage errors
              }
            }
            if (driveState.lap > TOTAL_LAPS) {
              raceFinished = true;
              const sortedFinal = sortRaceStandings(getSnapshots());
              finalStandings = sortedFinal.map((s, idx) => {
                const aiMatch = aiEntities.find((e) => e.state.id === s.id);
                return {
                  id: s.id,
                  name: s.name,
                  primaryColor: s.primaryColor,
                  isPlayer: s.isPlayer,
                  position: idx + 1,
                  lap: Math.min(TOTAL_LAPS, s.isPlayer ? TOTAL_LAPS : (aiMatch?.state.lap ?? 1)),
                };
              });
              const playerRank = Math.max(1, sortedFinal.findIndex((s) => s.isPlayer) + 1);
              kartEffects.celebrateAt(_kartPos, _kartUp);
              confettiWavesLeft = 3;
              confettiTimer = 1.1;
              victoryAngle = 0.5;
              triggerHaptic([40, 30, 80]);
              audio.playLapComplete(playerRank === 1 || isNewBest);
              pushToast(playerRank === 1 ? 'VICTORY!' : 'FINISH!', 2.5);
            } else {
              audio.playLapComplete(isNewBest);
              pushToast(driveState.lap === TOTAL_LAPS ? 'FINAL LAP!' : `LAP ${driveState.lap} / ${TOTAL_LAPS}`, 2.0);
            }
          }
          lapTimeMs = 0;
        }

        // Multi-wave finish-line confetti fireworks while Race Results overlay is up
        if (raceFinished && confettiWavesLeft > 0) {
          confettiTimer -= dt;
          if (confettiTimer <= 0) {
            kartEffects.celebrateAt(_kartPos, _kartUp);
            confettiWavesLeft -= 1;
            confettiTimer = 1.1;
          }
        }

        // Overtake callout when improving rank during active race
        if (racingActive) {
          const liveOrder = sortRaceStandings(getSnapshots());
          const curRank = Math.max(1, liveOrder.findIndex((s) => s.isPlayer) + 1);
          if (curRank < prevPlayerPos) {
            audio.playOvertake();
            triggerFlash('overtake', 0.42);
            triggerHaptic(18);
            pushToast(`${getPlayerPositionOrdinal(curRank)}! ↑`, 1.3);
          }
          prevPlayerPos = curRank;
        }

        const turboReleases = driveState.turboReleaseCounter ?? 0;
        const turboReleased = turboReleases > lastTurboReleaseCounter;
        lastTurboReleaseCounter = turboReleases;
        const boostTier = driveState.lastBoostTier ?? 0;

        if (padTriggered) {
          audio.playBoostPad();
          triggerFlash('boost', 0.4);
          triggerHaptic(22);
          camPunchDip = 0.72;
        } else if (turboReleased && boostTier === 2) {
          audio.playMiniTurbo(2);
          triggerFlash('boost', 0.46);
          triggerHaptic([20, 15, 35]);
          camPunchDip = 0.78;
        } else if (turboReleased && boostTier === 1) {
          audio.playMiniTurbo(1);
          triggerHaptic(18);
          camPunchDip = 0.46;
        } else if (isBoostingNow && !prevBoosting) {
          audio.playMiniTurbo(1);
          camPunchDip = 0.45;
        }
        const jumpLaunches = driveState.jumpLaunchCounter ?? 0;
        if (jumpLaunches > lastJumpLaunchCounter) {
          lastJumpLaunchCounter = jumpLaunches;
          audio.playMiniTurbo(2);
          triggerFlash('boost', 0.42);
          triggerHaptic([24, 18, 28]);
          hitFovKick = Math.max(hitFovKick, 8.5);
          kartEffects.burstAt(kartRig.group.position, 0x38e8ff, 26, 13);
          pushToast('BIG AIR!', 1.35);
        }
        const jumpLands = driveState.jumpLandCounter ?? 0;
        if (jumpLands > lastJumpLandCounter) {
          lastJumpLandCounter = jumpLands;
          camPunchDip = 0.85;
          hitShakeTimer = Math.max(hitShakeTimer, 0.22);
          triggerHaptic(22);
          kartEffects.burstAt(kartRig.group.position, 0xfbbf24, 20, 9);
          kartEffects.burstAt(kartRig.group.position, 0xe2e8f0, 12, 6);
        }
        if (driveState.wallHitTimer > 0.2) {
          audio.playWallScrape();
        }
      }
      prevBoosting = isBoostingNow;

      audio.update({
        active: mode === 'drive' && !isFallingNow,
        speedRatio: countdownHold ? rawThrottle * 0.42 : driveState.speed / DRIVE_CONSTANTS.MAX_SPEED,
        drifting: isDriftingNow && !isFallingNow,
        driftCharge: driveState.driftCharge,
        boosting: isBoostingNow && !isFallingNow,
        throttle: rawThrottle,
      });

      kartRig.update({
        wheelSpin: driveState.wheelSpin,
        steerAngle: driveState.steerAngle,
        speedRatio: isFallingNow ? 0 : driveState.speed / DRIVE_CONSTANTS.MAX_SPEED,
        drifting: isDriftingNow && !isFallingNow,
        driftCharge: driveState.driftCharge,
        driftSlip: visualSlip,
        boosting: isBoostingNow && !isFallingNow,
        braking: !isFallingNow && driveInput.brake > 0.1 && driveState.speed > 1.5,
        wallHit: !isFallingNow && driveState.wallHitTimer > 0,
        hitIntensity: pHit ? pHit.hitIntensity : 0,
        falling: isFallingNow,
        fallProgress: isFallingNow ? Math.min(1, fallTimer / FALL_DURATION) : 0,
        airHeight: isFallingNow ? 0 : pHopY,
        squash: isFallingNow ? 0.15 : pSquash,
        time: simTime,
        dt,
      });

      kartEffects.update({
        pos: _kartPos,
        fwd: _visualFwd,
        right: _visualRight,
        up: _kartUp,
        speed: isFallingNow ? 0 : driveState.speed,
        drifting: isDriftingNow && !isFallingNow,
        driftDir: driveState.driftDir,
        driftCharge: driveState.driftCharge,
        boosting: isBoostingNow && !isFallingNow,
        boostTier: driveState.lastBoostTier ?? 0,
        wallHit: !isFallingNow && driveState.wallHitTimer > 0,
        padTriggered,
        dt,
      });

      controls.enabled = mode !== 'drive';
      if (mode === 'drive') {
        if (isFallingNow) {
          // Hover dramatically above the cliff edge with vertigo FOV & Dutch tilt as the kart plunges
          fallCamPos.y += 3.8 * dt;
          const shakeAmt = hitShakeTimer * 1.1;
          const shX = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
          const shY = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
          _desiredPos.set(fallCamPos.x + shX, fallCamPos.y + shY, fallCamPos.z);
          camera.position.lerp(_desiredPos, 1 - Math.exp(-5.0 * dt));
          controls.target.lerp(fallPos, 1 - Math.exp(-10.0 * dt));
          const tiltAngle = Math.min(0.28, (fallTimer / FALL_DURATION) * 0.28) * fallRollSign;
          _upVec.set(Math.sin(tiltAngle), Math.cos(tiltAngle), 0).normalize();
          camera.up.lerp(_upVec, 1 - Math.exp(-6.0 * dt)).normalize();
          const fallTargetFov = 54 + Math.min(18, (fallTimer / FALL_DURATION) * 18 + hitFovKick * 0.5);
          if (Math.abs(camera.fov - fallTargetFov) > 0.05) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, fallTargetFov, 1 - Math.exp(-5.0 * dt));
            camera.updateProjectionMatrix();
          }
          camera.lookAt(controls.target);
        } else if (raceFinished) {
          // Soaring 360-degree victory orbit around the player's kart
          victoryAngle += dt * 0.55;
          const orbitRadius = 13.5;
          _desiredPos.set(
            _kartPos.x + Math.cos(victoryAngle) * orbitRadius,
            _kartPos.y + 5.5,
            _kartPos.z + Math.sin(victoryAngle) * orbitRadius
          );
          _desiredTarget.set(_kartPos.x, _kartPos.y + 1.5, _kartPos.z);
          const posK = 1 - Math.exp(-3.2 * dt);
          const tgtK = 1 - Math.exp(-4.0 * dt);
          camera.position.lerp(_desiredPos, posK);
          controls.target.lerp(_desiredTarget, tgtK);
          camera.up.lerp(_upVec.set(0, 1, 0), 1 - Math.exp(-4.0 * dt)).normalize();
          if (Math.abs(camera.fov - 52) > 0.05) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, 52, 1 - Math.exp(-3.0 * dt));
            camera.updateProjectionMatrix();
          }
          camera.lookAt(controls.target);
        } else {
          // Dynamic arcade chase camera positioned behind & slightly above the kart
          const shakeAmt =
            (driveState.boostTimer > 0 ? 0.18 : 0) +
            (driveState.wallHitTimer > 0 ? 0.36 : 0) +
            hitShakeTimer * 1.45;
          const shakeX = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
          const shakeY = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;

          // Smoothly swing chase cam slightly outside the drift slip so you watch the tail kick out
          const targetSway = THREE.MathUtils.clamp(visualSlip * 4.2, -1.55, 1.55);
          camDriftSway = THREE.MathUtils.lerp(camDriftSway, targetSway, 1 - Math.exp(-5.5 * dt));

          const chaseBack =
            10.2 +
            (driveState.boostTimer > 0 ? 1.55 : 0) +
            Math.max(0, driveState.speed) * 0.025 +
            camPunchDip * 0.65;
          const chaseUp = 4.6 - camPunchDip * 0.85;
          const lookAhead = 15.0;

          _desiredPos.set(
            _kartPos.x - _kartFwd.x * chaseBack + _kartUp.x * chaseUp + _kartRight.x * (shakeX + camDriftSway),
            _kartPos.y - _kartFwd.y * chaseBack + _kartUp.y * chaseUp + _kartUp.y * shakeY,
            _kartPos.z - _kartFwd.z * chaseBack + _kartUp.z * chaseUp + _kartRight.z * (shakeX + camDriftSway)
          );
          _desiredTarget.set(
            _kartPos.x + _kartFwd.x * lookAhead + _kartUp.x * 1.9,
            _kartPos.y + _kartFwd.y * lookAhead + _kartUp.y * 1.9,
            _kartPos.z + _kartFwd.z * lookAhead + _kartUp.z * 1.9
          );

          if (appliedRef.current.needsPresetMove) {
            camera.position.copy(_desiredPos);
            controls.target.copy(_desiredTarget);
            appliedRef.current.needsPresetMove = false;
          } else {
            const posK = 1 - Math.exp(-8.5 * dt);
            const tgtK = 1 - Math.exp(-12.0 * dt);
            camera.position.lerp(_desiredPos, posK);
            controls.target.lerp(_desiredTarget, tgtK);
          }

          // Smooth horizon roll following steeper track banking (~50%) + dramatic hit Dutch-tilt kick
          _upVec
            .set(
              THREE.MathUtils.lerp(0, _kartUp.x, 0.5) + _kartRight.x * hitRollKick,
              THREE.MathUtils.lerp(1, _kartUp.y, 0.5) + _kartRight.y * hitRollKick,
              THREE.MathUtils.lerp(0, _kartUp.z, 0.5) + _kartRight.z * hitRollKick
            )
            .normalize();
          camera.up.lerp(_upVec, 1 - Math.exp(-6.5 * dt)).normalize();

          // Speed-reactive FOV kick + impact shockwave recoil
          const baseFov = 54;
          const speedBonus = Math.min(9.5, Math.max(0, driveState.speed / DRIVE_CONSTANTS.MAX_SPEED) * 9.5);
          const boostBonus = driveState.boostTimer > 0 ? 6.5 : 0;
          const airFovBonus = driveState.airborne ? 5.5 : 0;
          const targetFov = baseFov + speedBonus + boostBonus + airFovBonus + camPunchDip * 3.5 + hitFovKick;
          if (Math.abs(camera.fov - targetFov) > 0.05) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6.5 * dt));
            camera.updateProjectionMatrix();
          }
          // Keep OrbitControls silent while chasing (do not fire onUserOrbit)
          camera.lookAt(controls.target);
        }

        if (now - lastDriveReportTime > 85) {
          lastDriveReportTime = now;
          const speedKmh = Math.round(Math.abs(driveState.speed) * 3.6);
          const boosting = driveState.boostTimer > 0;
          const drifting = driveState.driftDir !== 0;
          const chargeStep = Math.round(driveState.driftCharge * 20);
          const timeStep = Math.floor(lapTimeMs / 50);
          const tStep = Math.round(driveState.t * 400);
          const liveStandings = sortRaceStandings(getSnapshots());
          const standingsRows: RaceStandingRow[] = raceFinished
            ? finalStandings
            : liveStandings.map((s, idx) => {
                const aiMatch = aiEntities.find((e) => e.state.id === s.id);
                return {
                  id: s.id,
                  name: s.name,
                  primaryColor: s.primaryColor,
                  isPlayer: s.isPlayer,
                  position: idx + 1,
                  lap: Math.min(TOTAL_LAPS, s.isPlayer ? driveState.lap : (aiMatch?.state.lap ?? 1)),
                };
              });
          const position = raceFinished
            ? Math.max(1, finalStandings.find((r) => r.isPlayer)?.position ?? 1)
            : Math.max(1, liveStandings.findIndex((s) => s.isPlayer) + 1);
          const invSig = `${playerInventory.slots.join(',')}:${playerInventory.selectedIndex}`;
          const rivalSig = aiEntities.map((e) => Math.round(e.state.t * 250)).join(',');
          const shieldActive = playerShieldTimer > 0;
          const sig = `${speedKmh}|${driveState.lap}|${raceFinished ? 1 : 0}|${boosting ? 1 : 0}|${drifting ? 1 : 0}|${chargeStep}|${timeStep}|${tStep}|${position}|${playerHp}|${shieldActive ? 1 : 0}|${invSig}|${toastVersion}|${rivalSig}|${countdownStep ?? 'n'}|${screenFlash ?? 'n'}|${flashId}|${shuntLocked ? 1 : 0}`;
          if (sig !== lastTelemetrySig) {
            lastTelemetrySig = sig;
            stateRef.current.onDriveTelemetry({
              speedKmh,
              lap: Math.min(TOTAL_LAPS, driveState.lap),
              totalLaps: TOTAL_LAPS,
              raceFinished,
              totalRaceTimeMs,
              driftCharge: driveState.driftCharge,
              boosting,
              drifting,
              t: driveState.t,
              distanceMeters: driveState.distanceDriven,
              lapTimeMs,
              bestLapTimeMs,
              lastLapTimeMs,
              lapDeltaMs,
              position,
              totalRacers: standingsRows.length,
              hp: playerHp,
              maxHp: MAX_RACER_HP,
              shieldActive,
              inventory: [...playerInventory.slots],
              selectedSlot: playerInventory.selectedIndex,
              eventToast,
              countdownStep,
              screenFlash,
              flashId,
              shuntLocked,
              rivals: aiEntities.map((e) => ({
                id: e.state.id,
                t: e.state.t,
                primaryColor: e.state.primaryColor,
                name: e.state.name,
              })),
              standings: standingsRows,
            });
          }
        }
      } else if (mode === 'flythrough') {
        if (playing) {
          // Comfortable scenic glide (~58 m/s -> full 3.5 km circuit in ~60 seconds)
          const speedMetersPerSec = 58;
          trackT = (trackT + (speedMetersPerSec * dt) / totalLen) % 1;
        }
        const fCam = sampleTrackAt(trackT);
        const fLook = sampleTrackAt((trackT + 0.011) % 1);

        _desiredPos.set(
          fCam.position.x + fCam.normal.x * 8.2,
          fCam.position.y + fCam.normal.y * 8.2,
          fCam.position.z + fCam.normal.z * 8.2
        );
        _desiredTarget.set(
          fLook.position.x + fLook.normal.x * 3.8,
          fLook.position.y + fLook.normal.y * 3.8,
          fLook.position.z + fLook.normal.z * 3.8
        );

        if (appliedRef.current.needsPresetMove) {
          // Snap straight into flythrough pose when mode button or scrub jumps
          camera.position.copy(_desiredPos);
          controls.target.copy(_desiredTarget);
          appliedRef.current.needsPresetMove = false;
        } else {
          const k = 1 - Math.exp(-5.5 * dt);
          camera.position.lerp(_desiredPos, k);
          controls.target.lerp(_desiredTarget, k);
        }

        // Gentle tilted horizon matching banking (subtle, comfortable, cinematic)
        _upVec.set(
          THREE.MathUtils.lerp(0, fCam.normal.x, 0.35),
          THREE.MathUtils.lerp(1, fCam.normal.y, 0.35),
          THREE.MathUtils.lerp(0, fCam.normal.z, 0.35)
        ).normalize();
        camera.up.lerp(_upVec, 1 - Math.exp(-5.0 * dt)).normalize();
        const targetFov = playing ? 54 : 50;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-3.2 * dt));
          camera.updateProjectionMatrix();
        }
        controls.update();

        // Throttled HUD progress callback (~6Hz)
        if (now - lastReportTime > 160) {
          lastReportTime = now;
          stateRef.current.onProgress(trackT, trackT * totalLen);
        }
      } else {
        // Restore level world up vector and base FOV smoothly outside flythrough
        camera.up.lerp(_upVec.set(0, 1, 0), 1 - Math.exp(-6.0 * dt)).normalize();
        if (Math.abs(camera.fov - 50) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, 50, 1 - Math.exp(-4.0 * dt));
          camera.updateProjectionMatrix();
        }

        if (mode !== 'orbit' && appliedRef.current.transitionActive) {
          const targetPreset = presets[mode];
          const k = isSoftwareGl && appliedRef.current.needsPresetMove ? 1 : 1 - Math.exp(-4.2 * dt);
          camera.position.lerp(targetPreset.pos, k);
          controls.target.lerp(targetPreset.target, k);
          appliedRef.current.needsPresetMove = false;
          if (
            camera.position.distanceTo(targetPreset.pos) < 0.8 &&
            controls.target.distanceTo(targetPreset.target) < 0.8
          ) {
            appliedRef.current.transitionActive = false;
          }
        }

        // Subtle keyboard pan in orbit/preset views
        if (keys.size > 0) {
          const panSpeed = 120 * dt;
          camera.getWorldDirection(_fwd);
          _fwd.y = 0;
          if (_fwd.lengthSq() > 0.001) _fwd.normalize();
          _right.crossVectors(_fwd, THREE.Object3D.DEFAULT_UP).normalize();
          let moved = false;
          if (keys.has('w') || keys.has('arrowup')) {
            camera.position.addScaledVector(_fwd, panSpeed);
            controls.target.addScaledVector(_fwd, panSpeed);
            moved = true;
          }
          if (keys.has('s') || keys.has('arrowdown')) {
            camera.position.addScaledVector(_fwd, -panSpeed);
            controls.target.addScaledVector(_fwd, -panSpeed);
            moved = true;
          }
          if (keys.has('d') || keys.has('arrowright')) {
            camera.position.addScaledVector(_right, panSpeed);
            controls.target.addScaledVector(_right, panSpeed);
            moved = true;
          }
          if (keys.has('a') || keys.has('arrowleft')) {
            camera.position.addScaledVector(_right, -panSpeed);
            controls.target.addScaledVector(_right, -panSpeed);
            moved = true;
          }
          if (moved) {
            appliedRef.current.transitionActive = false;
            if (mode !== 'orbit') stateRef.current.onUserOrbit();
          }
        }

        controls.update();
      }

      if (rainLines.visible) {
        const cx = camera.position.x;
        const cy = camera.position.y;
        const cz = camera.position.z;
        const rainDt = Math.min(dt, 0.05);
        for (let i = 0; i < RAIN_COUNT; i++) {
          const i3 = i * 3;
          const sp = rainSpeeds[i];
          let rx = rainOffsets[i3] + sp * 0.14 * rainDt;
          let ry = rainOffsets[i3 + 1] - sp * rainDt;
          let rz = rainOffsets[i3 + 2] + sp * 0.08 * rainDt;
          if (rx > RAIN_HALF_XZ) rx -= RAIN_BOX_XZ;
          else if (rx < -RAIN_HALF_XZ) rx += RAIN_BOX_XZ;
          if (ry < RAIN_MIN_Y) ry += RAIN_BOX_Y;
          else if (ry > RAIN_MIN_Y + RAIN_BOX_Y) ry -= RAIN_BOX_Y;
          if (rz > RAIN_HALF_XZ) rz -= RAIN_BOX_XZ;
          else if (rz < -RAIN_HALF_XZ) rz += RAIN_BOX_XZ;
          rainOffsets[i3] = rx;
          rainOffsets[i3 + 1] = ry;
          rainOffsets[i3 + 2] = rz;
          const len = rainLengths[i];
          const x0 = cx + rx;
          const y0 = cy + ry;
          const z0 = cz + rz;
          const i6 = i * 6;
          rainPositions[i6] = x0;
          rainPositions[i6 + 1] = y0;
          rainPositions[i6 + 2] = z0;
          rainPositions[i6 + 3] = x0 + 0.38 * len;
          rainPositions[i6 + 4] = y0 - 2.55 * len;
          rainPositions[i6 + 5] = z0 + 0.22 * len;
        }
        rainPosAttr.needsUpdate = true;
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    // Kick off first frame cleanly
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointerdown', onUnlockAudio);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onUnlockAudio);
      window.removeEventListener('keyup', onKeyUp);
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      setMutedFnRef.current = null;
      if (powerUpActionRef) powerUpActionRef.current = null;
      clearCombat();
      clearAiEntities();
      pickupVisuals.dispose();
      const reticleMat = lockOnReticle.material as THREE.SpriteMaterial;
      reticleMat.map?.dispose();
      reticleMat.dispose();
      playerRearRack.dispose();
      disposeObject3D(playerShieldDome);
      scene.remove(rainLines);
      rainGeom.dispose();
      rainMat.dispose();
      audio.dispose();
      track.dispose();
      world.dispose();
      kartRig.dispose();
      kartEffects.dispose();
      skyRig.dispose();
      textures.dispose();
      envTarget.dispose();
      scene.environment = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (contextLost) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#090d1e] text-slate-200">
        <div className="text-center">
          <p className="font-display text-xl font-semibold">Graphics context paused</p>
          <p className="mt-1 text-sm text-slate-400">Reload the page to restore the 3D scene.</p>
        </div>
      </div>
    );
  }

  return <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />;
});
