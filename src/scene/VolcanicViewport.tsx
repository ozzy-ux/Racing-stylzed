import { memo, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createVolcanicSkyAndLighting, VOLCANIC_MOODS, VolcanicMood } from './volcanicSky';
import { buildVolcanicWorld, getVolcanicHeight } from './volcanicWorld';
import { buildVolcanicTrack } from './volcanicTrackBuilder';
import { sampleVolcanicTrackAt, VOLCANIC_START_T } from './volcanicTrackMath';
import { getVolcanicTrackAdapter } from './trackAdapter';
import { createRaceController } from './raceController';
import type { DriveInput } from './drivePhysics';
import type { DriveTelemetry, PowerUpActions } from './SkyTrackViewport';

export type VolcanicCameraMode =
  | 'drive'
  | 'overview'
  | 'foundry'
  | 'overpass'
  | 'lava_falls'
  | 'arch'
  | 'crater'
  | 'flythrough'
  | 'orbit';

export interface VolcanicViewportProps {
  cameraMode: VolcanicCameraMode;
  lightingMood: VolcanicMood;
  driverId: string;
  isPlaying: boolean;
  scrubTarget: number | null;
  touchInputRef: MutableRefObject<DriveInput>;
  powerUpActionRef?: MutableRefObject<PowerUpActions | null>;
  resetCounter: number;
  muted?: boolean;
  onUserOrbit: () => void;
  onProgress: (t: number) => void;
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

export const VolcanicViewport = memo(function VolcanicViewport({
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
}: VolcanicViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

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

  const appliedRef = useRef({
    cameraMode,
    driverId,
    resetCounter,
    transitionActive: false,
    applyMoodFn: null as null | ((m: VolcanicMood) => void),
    swapDriverFn: null as null | ((id: string) => void),
    resetDriveFn: null as null | (() => void),
    setMutedFn: null as null | ((m: boolean) => void),
  });

  useEffect(() => {
    appliedRef.current.cameraMode = cameraMode;
    if (cameraMode !== 'orbit' && cameraMode !== 'flythrough' && cameraMode !== 'drive') {
      appliedRef.current.transitionActive = true;
    } else {
      appliedRef.current.transitionActive = false;
    }
  }, [cameraMode]);

  useEffect(() => {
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

  useEffect(() => {
    appliedRef.current.setMutedFn?.(muted);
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
    renderer.toneMappingExposure = VOLCANIC_MOODS[stateRef.current.lightingMood].exposure;
    renderer.setPixelRatio(targetDpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.domElement.setAttribute('data-testid', 'volcanic-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(50, width / height, 1.0, 4400);
    const skyRig = createVolcanicSkyAndLighting(scene, renderer, stateRef.current.lightingMood);
    const world = buildVolcanicWorld({ isMobile });
    scene.add(world.group);

    const volcanicTrack = buildVolcanicTrack({
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
      getTerrainHeight: getVolcanicHeight,
    });
    scene.add(volcanicTrack.group);

    camera.position.copy(world.anchors.overviewPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 24;
    controls.maxDistance = 1550;
    controls.maxPolarAngle = Math.PI * 0.49; // stay comfortably above the molten lake
    controls.target.copy(world.anchors.overviewTarget);
    controls.update();

    const onControlStart = () => {
      appliedRef.current.transitionActive = false;
      if (stateRef.current.cameraMode !== 'orbit' && stateRef.current.cameraMode !== 'drive') {
        stateRef.current.onUserOrbit();
      }
    };
    controls.addEventListener('start', onControlStart);

    // Mount full 6-car race controller onto the 3.55 km Ignis Caldera circuit
    const volcanicAdapter = getVolcanicTrackAdapter();
    const race = createRaceController({
      scene,
      camera,
      controls,
      track: volcanicAdapter,
      initialDriverId: stateRef.current.driverId,
      initialMuted: stateRef.current.muted,
      initialDriveActive: stateRef.current.cameraMode === 'drive',
      touchInputRef,
      powerUpActionRef,
      onTelemetry: (tel) => stateRef.current.onDriveTelemetry(tel),
    });
    appliedRef.current.swapDriverFn = (id: string) => race.swapDriver(id);
    appliedRef.current.resetDriveFn = () => race.reset();
    appliedRef.current.setMutedFn = (m: boolean) => race.setMuted(m);

    const onKeyDown = (e: KeyboardEvent) =>
      race.handleKeyDown(e, stateRef.current.cameraMode === 'drive');
    const onKeyUp = (e: KeyboardEvent) => race.handleKeyUp(e);
    const onUnlockAudio = () => race.unlockAudio();
    window.addEventListener('pointerdown', onUnlockAudio, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onUnlockAudio, { passive: true });
    window.addEventListener('keyup', onKeyUp);

    // Apply initial mood to world & road meshes
    world.applyMood(stateRef.current.lightingMood);
    volcanicTrack.applyMood(stateRef.current.lightingMood);
    appliedRef.current.applyMoodFn = (m: VolcanicMood) => {
      skyRig.applyMood(m, renderer);
      world.applyMood(m);
      volcanicTrack.applyMood(m);
    };

    // Pre-compile shaders once on GPU devices for silky first frame
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const _desiredPos = new THREE.Vector3();
    const _desiredTarget = new THREE.Vector3();
    const _flyPos = new THREE.Vector3();
    const _flyTarget = new THREE.Vector3();

    let disposed = false;
    let frameId = 0;
    let lastMs = performance.now();
    let elapsed = 0;
    let flyT = VOLCANIC_START_T;
    let lastReportedMs = 0;

    function getPresetFor(mode: VolcanicCameraMode): [THREE.Vector3, THREE.Vector3] {
      const a = world.anchors;
      switch (mode) {
        case 'foundry':
          return [a.foundryPos, a.foundryTarget];
        case 'overpass':
          return [a.overpassPos, a.overpassTarget];
        case 'lava_falls':
          return [a.lavaFallsPos, a.lavaFallsTarget];
        case 'arch':
          return [a.archPos, a.archTarget];
        case 'crater':
          return [a.craterPos, a.craterTarget];
        case 'overview':
        default:
          return [a.overviewPos, a.overviewTarget];
      }
    }

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;
      elapsed += dt;

      const s = stateRef.current;

      if (s.scrubTarget !== null) {
        flyT = s.scrubTarget;
        s.onScrubConsumed();
      }

      const driveActive = s.cameraMode === 'drive';
      if (s.cameraMode === 'flythrough') {
        if (s.isPlaying) {
          flyT = (flyT + dt * 0.024) % 1;
          if (now - lastReportedMs > 120) {
            lastReportedMs = now;
            s.onProgress(flyT);
          }
        }
        // Smooth low cinematic chase right along the 3.55 km volcanic circuit!
        const f = sampleVolcanicTrackAt(flyT);
        const fAhead = sampleVolcanicTrackAt((flyT + 0.018) % 1);
        _flyPos.set(
          f.position.x - f.tangent.x * 26 + f.normal.x * 13.5,
          f.position.y - f.tangent.y * 26 + f.normal.y * 13.5,
          f.position.z - f.tangent.z * 26 + f.normal.z * 13.5
        );
        _flyTarget.set(
          fAhead.position.x + fAhead.normal.x * 3.5,
          fAhead.position.y + fAhead.normal.y * 3.5,
          fAhead.position.z + fAhead.normal.z * 3.5
        );
        const lambda = isSoftwareGl ? 18 : 5.2;
        const k = 1 - Math.exp(-lambda * dt);
        camera.position.lerp(_flyPos, k);
        controls.target.lerp(_flyTarget, k);
        controls.update();
      } else if (!driveActive && appliedRef.current.transitionActive && s.cameraMode !== 'orbit') {
        const [p, t] = getPresetFor(s.cameraMode);
        _desiredPos.copy(p);
        _desiredTarget.copy(t);
        const lambda = isSoftwareGl ? 24 : 5.2;
        const k = 1 - Math.exp(-lambda * dt);
        camera.position.lerp(_desiredPos, k);
        controls.target.lerp(_desiredTarget, k);
        controls.update();
        if (
          camera.position.distanceToSquared(_desiredPos) < 1.2 &&
          controls.target.distanceToSquared(_desiredTarget) < 1.2
        ) {
          appliedRef.current.transitionActive = false;
        }
      } else if (!driveActive) {
        controls.update();
      }

      // Advance sky, lava world, animated track, and 6-car race simulation
      skyRig.update(elapsed);
      world.update(elapsed);
      volcanicTrack.update(elapsed);
      race.update({ dt, now, simTime: elapsed, driveActive });

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('pointerdown', onUnlockAudio);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onUnlockAudio);
      window.removeEventListener('keyup', onKeyUp);
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      race.dispose();
      volcanicTrack.dispose();
      world.dispose();
      skyRig.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      appliedRef.current.applyMoodFn = null;
      appliedRef.current.swapDriverFn = null;
      appliedRef.current.resetDriveFn = null;
      appliedRef.current.setMutedFn = null;
    };
  }, []);

  return (
    <div ref={mountRef} className="relative h-full w-full">
      {contextLost && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#140d1c]/90 text-sm text-amber-200">
          WebGL context lost — waiting to restore…
        </div>
      )}
    </div>
  );
});
