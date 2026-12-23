import { memo, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createVolcanicSkyAndLighting, VOLCANIC_MOODS, VolcanicMood } from './volcanicSky';
import { buildVolcanicWorld } from './volcanicWorld';

export type VolcanicCameraMode =
  | 'overview'
  | 'foundry'
  | 'lava_falls'
  | 'arch'
  | 'crater'
  | 'flythrough'
  | 'orbit';

export interface VolcanicViewportProps {
  cameraMode: VolcanicCameraMode;
  lightingMood: VolcanicMood;
  isPlaying: boolean;
  scrubTarget: number | null;
  onUserOrbit: () => void;
  onProgress: (t: number) => void;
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
  isPlaying,
  scrubTarget,
  onUserOrbit,
  onProgress,
  onScrubConsumed,
}: VolcanicViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const stateRef = useRef({
    cameraMode,
    lightingMood,
    isPlaying,
    scrubTarget,
    onUserOrbit,
    onProgress,
    onScrubConsumed,
  });
  stateRef.current.cameraMode = cameraMode;
  stateRef.current.lightingMood = lightingMood;
  stateRef.current.isPlaying = isPlaying;
  stateRef.current.scrubTarget = scrubTarget;
  stateRef.current.onUserOrbit = onUserOrbit;
  stateRef.current.onProgress = onProgress;
  stateRef.current.onScrubConsumed = onScrubConsumed;

  const appliedRef = useRef({
    cameraMode,
    transitionActive: false,
    applyMoodFn: null as null | ((m: VolcanicMood) => void),
  });

  useEffect(() => {
    appliedRef.current.cameraMode = cameraMode;
    if (cameraMode !== 'orbit' && cameraMode !== 'flythrough') {
      appliedRef.current.transitionActive = true;
    } else if (cameraMode === 'flythrough') {
      appliedRef.current.transitionActive = false;
    }
  }, [cameraMode]);

  useEffect(() => {
    appliedRef.current.applyMoodFn?.(lightingMood);
  }, [lightingMood]);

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

    camera.position.copy(world.anchors.overviewPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 28;
    controls.maxDistance = 1350;
    controls.maxPolarAngle = Math.PI * 0.49; // stay comfortably above the molten lake
    controls.target.copy(world.anchors.overviewTarget);
    controls.update();

    const onControlStart = () => {
      appliedRef.current.transitionActive = false;
      if (stateRef.current.cameraMode !== 'orbit') {
        stateRef.current.onUserOrbit();
      }
    };
    controls.addEventListener('start', onControlStart);

    // Apply initial mood to world meshes too
    world.applyMood(stateRef.current.lightingMood);
    appliedRef.current.applyMoodFn = (m: VolcanicMood) => {
      skyRig.applyMood(m, renderer);
      world.applyMood(m);
    };

    // Pre-compile shaders once on GPU devices for silky first frame
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Scenic smooth orbital flythrough spline circling the entire caldera basin
    const flyCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(310, 145, 360),
        new THREE.Vector3(385, 118, 45),
        new THREE.Vector3(245, 108, -265),
        new THREE.Vector3(-45, 165, -365),
        new THREE.Vector3(-310, 115, -215),
        new THREE.Vector3(-355, 138, 130),
        new THREE.Vector3(-85, 148, 355),
      ],
      true,
      'centripetal'
    );
    const flyLookCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(120, 48, 140),
        new THREE.Vector3(180, 62, -135),
        new THREE.Vector3(-15, 135, -80),
        new THREE.Vector3(-180, 68, -195),
        new THREE.Vector3(-250, 56, -90),
        new THREE.Vector3(-45, 125, -45),
        new THREE.Vector3(145, 58, 185),
      ],
      true,
      'centripetal'
    );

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
    let flyT = 0;
    let lastReportedMs = 0;

    function getPresetFor(mode: VolcanicCameraMode): [THREE.Vector3, THREE.Vector3] {
      const a = world.anchors;
      switch (mode) {
        case 'foundry':
          return [a.foundryPos, a.foundryTarget];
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

      if (s.cameraMode === 'flythrough') {
        if (s.isPlaying) {
          flyT = (flyT + dt * 0.022) % 1;
          if (now - lastReportedMs > 120) {
            lastReportedMs = now;
            s.onProgress(flyT);
          }
        }
        flyCurve.getPointAt(flyT, _flyPos);
        flyLookCurve.getPointAt(flyT, _flyTarget);
        const lambda = isSoftwareGl ? 18 : 4.2;
        const k = 1 - Math.exp(-lambda * dt);
        camera.position.lerp(_flyPos, k);
        controls.target.lerp(_flyTarget, k);
        controls.update();
      } else if (appliedRef.current.transitionActive && s.cameraMode !== 'orbit') {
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
      } else {
        controls.update();
      }

      skyRig.update(elapsed);
      world.update(elapsed);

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
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      world.dispose();
      skyRig.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      appliedRef.current.applyMoodFn = null;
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
