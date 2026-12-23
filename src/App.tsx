import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SkyTrackViewport, DriveTelemetry, PowerUpActions, CameraMode } from './scene/SkyTrackViewport';
import { VolcanicViewport, VolcanicCameraMode } from './scene/VolcanicViewport';
import { GlacierViewport, GlacierCameraMode } from './scene/GlacierViewport';
import { LightingMood } from './scene/skyAndLighting';
import { VolcanicMood } from './scene/volcanicSky';
import { GlacierMood } from './scene/glacierSky';
import { getTrackMetadata } from './scene/trackMath';
import { getVolcanicTrackMetadata } from './scene/volcanicTrackMath';
import { getGlacierTrackMetadata } from './scene/glacierTrackMath';
import {
  getAetherTrackAdapter,
  getGlacierTrackAdapter,
  getVolcanicTrackAdapter,
} from './scene/trackAdapter';
import { DriveInput } from './scene/drivePhysics';
import { ControlDock } from './components/ControlDock';
import { VolcanicDock } from './components/VolcanicDock';
import { GlacierDock } from './components/GlacierDock';
import { DriveHud } from './components/DriveHud';
import { LandscapeGuard } from './components/LandscapeGuard';

type WorldId = 'glacier' | 'volcanic' | 'aether';

function readInitialWorld(): WorldId {
  if (typeof window === 'undefined') return 'glacier';
  const param = new URLSearchParams(window.location.search).get('world');
  if (param === 'aether' || param === 'volcanic' || param === 'glacier') return param;
  return 'glacier';
}

function readInitialGlacierCamera(): GlacierCameraMode {
  if (typeof window === 'undefined') return 'drive';
  const param = new URLSearchParams(window.location.search).get('camera');
  if (
    param === 'drive' ||
    param === 'overview' ||
    param === 'outpost' ||
    param === 'lagoon' ||
    param === 'jump' ||
    param === 'ice_cave' ||
    param === 'shipwreck' ||
    param === 'flythrough'
  ) {
    return param;
  }
  return 'drive';
}

function readInitialGlacierMood(): GlacierMood {
  if (typeof window === 'undefined') return 'aurora_night';
  const param = new URLSearchParams(window.location.search).get('mood');
  if (
    param === 'aurora_night' ||
    param === 'polar_dawn' ||
    param === 'arctic_day' ||
    param === 'whiteout_dusk'
  ) {
    return param;
  }
  return 'aurora_night';
}

function readInitialVolcanicCamera(): VolcanicCameraMode {
  if (typeof window === 'undefined') return 'drive';
  const param = new URLSearchParams(window.location.search).get('camera');
  if (
    param === 'drive' ||
    param === 'overview' ||
    param === 'foundry' ||
    param === 'overpass' ||
    param === 'lava_falls' ||
    param === 'arch' ||
    param === 'crater' ||
    param === 'flythrough'
  ) {
    return param;
  }
  return 'drive';
}

function readInitialVolcanicMood(): VolcanicMood {
  if (typeof window === 'undefined') return 'ember_dusk';
  const param = new URLSearchParams(window.location.search).get('mood');
  if (
    param === 'ember_dusk' ||
    param === 'caldera_day' ||
    param === 'crimson_eclipse' ||
    param === 'ash_storm'
  ) {
    return param;
  }
  return 'ember_dusk';
}

function readInitialCamera(): CameraMode {
  if (typeof window === 'undefined') return 'drive';
  const param = new URLSearchParams(window.location.search).get('camera');
  if (
    param === 'drive' ||
    param === 'overview' ||
    param === 'flythrough' ||
    param === 'overpass' ||
    param === 'arch' ||
    param === 'waterfall'
  ) {
    return param;
  }
  return 'drive';
}

function readInitialMood(): LightingMood {
  if (typeof window === 'undefined') return 'rainforest';
  const param = new URLSearchParams(window.location.search).get('mood');
  if (param === 'twilight' || param === 'daybreak' || param === 'starlight' || param === 'rainforest') {
    return param;
  }
  return 'rainforest';
}

function readInitialDriver(): string {
  if (typeof window === 'undefined') return 'crimson';
  const param = new URLSearchParams(window.location.search).get('driver');
  return param || 'crimson';
}

const TOUR_ORDER: CameraMode[] = ['overview', 'overpass', 'arch', 'waterfall', 'flythrough'];

const INITIAL_TELEMETRY: DriveTelemetry = {
  speedKmh: 0,
  lap: 1,
  totalLaps: 3,
  raceFinished: false,
  totalRaceTimeMs: 0,
  driftCharge: 0,
  boosting: false,
  drifting: false,
  t: 0.015,
  distanceMeters: 0,
  lapTimeMs: 0,
  bestLapTimeMs: null,
  lastLapTimeMs: null,
  lapDeltaMs: null,
  position: 6,
  totalRacers: 6,
  hp: 5,
  maxHp: 5,
  shieldActive: false,
  inventory: [],
  selectedSlot: 0,
  eventToast: null,
  countdownStep: null,
  screenFlash: null,
  flashId: 0,
  shuntLocked: false,
  rivals: [],
  standings: [],
};

export default function App() {
  const trackMeta = useMemo(() => getTrackMetadata(), []);
  const volcanicMeta = useMemo(() => getVolcanicTrackMetadata(), []);
  const glacierMeta = useMemo(() => getGlacierTrackMetadata(), []);
  const aetherAdapter = useMemo(() => getAetherTrackAdapter(), []);
  const volcanicAdapter = useMemo(() => getVolcanicTrackAdapter(), []);
  const glacierAdapter = useMemo(() => getGlacierTrackAdapter(), []);
  const [worldId, setWorldId] = useState<WorldId>(readInitialWorld);
  const [glacierCam, setGlacierCam] = useState<GlacierCameraMode>(readInitialGlacierCamera);
  const [glacierMood, setGlacierMood] = useState<GlacierMood>(readInitialGlacierMood);
  const [glacierPlaying, setGlacierPlaying] = useState(true);
  const [glacierProgress, setGlacierProgress] = useState(0);
  const [glacierScrub, setGlacierScrub] = useState<number | null>(null);
  const [volcanicCam, setVolcanicCam] = useState<VolcanicCameraMode>(readInitialVolcanicCamera);
  const [volcanicMood, setVolcanicMood] = useState<VolcanicMood>(readInitialVolcanicMood);
  const [volcanicPlaying, setVolcanicPlaying] = useState(true);
  const [volcanicProgress, setVolcanicProgress] = useState(0);
  const [volcanicScrub, setVolcanicScrub] = useState<number | null>(null);

  const [cameraMode, setCameraMode] = useState<CameraMode>(readInitialCamera);
  const [lightingMood, setLightingMood] = useState<LightingMood>(readInitialMood);
  const [driverId, setDriverId] = useState<string>(readInitialDriver);
  const [isPlaying, setIsPlaying] = useState(true);
  const [autoTour, setAutoTour] = useState(false);
  const [progressT, setProgressT] = useState(0.015);
  const [distanceMeters, setDistanceMeters] = useState(0.015 * trackMeta.totalLengthMeters);
  const [scrubTarget, setScrubTarget] = useState<number | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerHeight < 520
  );
  const [resetCounter, setResetCounter] = useState(0);
  const [muted, setMuted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('aether_circuit_muted') === '1';
    } catch {
      return false;
    }
  });
  const [telemetry, setTelemetry] = useState<DriveTelemetry>(INITIAL_TELEMETRY);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('aether_circuit_muted', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Keep short mobile landscape viewports clear by auto-collapsing the dock on resize
  useEffect(() => {
    const onResize = () => {
      if (window.innerHeight < 520) {
        setDockCollapsed(true);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const touchInputRef = useRef<DriveInput>({
    throttle: 0,
    brake: 0,
    steer: 0,
    drift: false,
  });
  const powerUpActionRef = useRef<PowerUpActions | null>(null);

  // Sync key state attributes to body for accessible/automated state checks
  useEffect(() => {
    document.body.dataset.world = worldId;
    document.body.dataset.cameraMode =
      worldId === 'glacier' ? glacierCam : worldId === 'volcanic' ? volcanicCam : cameraMode;
    document.body.dataset.lighting =
      worldId === 'glacier' ? glacierMood : worldId === 'volcanic' ? volcanicMood : lightingMood;
    document.body.dataset.driver = driverId;
    document.body.dataset.trackLength = String(
      Math.round(
        worldId === 'glacier'
          ? glacierMeta.totalLengthMeters
          : worldId === 'volcanic'
            ? volcanicMeta.totalLengthMeters
            : trackMeta.totalLengthMeters
      )
    );
  }, [
    worldId,
    glacierCam,
    glacierMood,
    volcanicCam,
    volcanicMood,
    cameraMode,
    lightingMood,
    driverId,
    trackMeta.totalLengthMeters,
    volcanicMeta.totalLengthMeters,
    glacierMeta.totalLengthMeters,
  ]);

  const handleReset = useCallback(() => {
    setResetCounter((c) => c + 1);
  }, []);

  // Keyboard shortcuts: 'H' hide HUD, 'R' reset kart in Drive mode, 'Space' pause in flythrough
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'h') {
        setDockCollapsed((prev) => !prev);
      } else if (
        key === 'r' &&
        ((worldId === 'aether' && cameraMode === 'drive') ||
          (worldId === 'volcanic' && volcanicCam === 'drive') ||
          (worldId === 'glacier' && glacierCam === 'drive'))
      ) {
        handleReset();
      } else if (key === ' ' && worldId === 'aether' && cameraMode === 'flythrough') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (key === ' ' && worldId === 'volcanic' && volcanicCam === 'flythrough') {
        e.preventDefault();
        setVolcanicPlaying((prev) => !prev);
      } else if (key === ' ' && worldId === 'glacier' && glacierCam === 'flythrough') {
        e.preventDefault();
        setGlacierPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [worldId, cameraMode, volcanicCam, glacierCam, handleReset]);

  // Auto Tour scenic cycling (~7.5s per vista, 11s for flythrough)
  useEffect(() => {
    if (!autoTour) return;
    const delayMs = cameraMode === 'flythrough' ? 11000 : 7500;
    const timer = window.setTimeout(() => {
      setCameraMode((current) => {
        const idx = TOUR_ORDER.indexOf(current);
        const next = TOUR_ORDER[(idx + 1) % TOUR_ORDER.length];
        if (next === 'flythrough') {
          setIsPlaying(true);
        }
        return next;
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [autoTour, cameraMode]);

  const handleUserOrbit = useCallback(() => {
    setAutoTour(false);
    setCameraMode('orbit');
  }, []);

  const handleProgress = useCallback((t: number, meters: number) => {
    setProgressT(t);
    setDistanceMeters(meters);
  }, []);

  const handleScrub = useCallback(
    (t: number) => {
      setProgressT(t);
      setDistanceMeters(t * trackMeta.totalLengthMeters);
      setScrubTarget(t);
    },
    [trackMeta.totalLengthMeters]
  );

  const handleScrubConsumed = useCallback(() => {
    setScrubTarget(null);
  }, []);

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    setAutoTour(false);
    setCameraMode(mode);
    if (mode === 'flythrough') {
      setIsPlaying(true);
    }
  }, []);

  const handleToggleAutoTour = useCallback(() => {
    setAutoTour((prev) => {
      const next = !prev;
      if (next) {
        setIsPlaying(true);
      }
      return next;
    });
  }, []);

  const handleTogglePlay = useCallback(() => setIsPlaying((p) => !p), []);
  const handleToggleCollapsed = useCallback(() => setDockCollapsed((c) => !c), []);

  const handleVolcanicUserOrbit = useCallback(() => {
    setVolcanicCam('orbit');
  }, []);

  const handleVolcanicCamChange = useCallback((mode: VolcanicCameraMode) => {
    setVolcanicCam(mode);
    if (mode === 'flythrough') {
      setVolcanicPlaying(true);
    }
  }, []);

  const handleVolcanicScrub = useCallback((t: number) => {
    setVolcanicProgress(t);
    setVolcanicScrub(t);
  }, []);

  const handleVolcanicScrubConsumed = useCallback(() => {
    setVolcanicScrub(null);
  }, []);

  const handleToggleVolcanicPlay = useCallback(() => setVolcanicPlaying((p) => !p), []);

  const handleGlacierUserOrbit = useCallback(() => {
    setGlacierCam('orbit');
  }, []);

  const handleGlacierCamChange = useCallback((mode: GlacierCameraMode) => {
    setGlacierCam(mode);
    if (mode === 'flythrough') {
      setGlacierPlaying(true);
    }
  }, []);

  const handleGlacierScrub = useCallback((t: number) => {
    setGlacierProgress(t);
    setGlacierScrub(t);
  }, []);

  const handleGlacierScrubConsumed = useCallback(() => {
    setGlacierScrub(null);
  }, []);

  const handleToggleGlacierPlay = useCallback(() => setGlacierPlaying((p) => !p), []);

  const kmLabel = (trackMeta.totalLengthMeters / 1000).toFixed(2);
  const elevLabel = Math.round(trackMeta.elevationSpanMeters);
  const volcanicKmLabel = (volcanicMeta.totalLengthMeters / 1000).toFixed(2);
  const volcanicElevLabel = Math.round(volcanicMeta.elevationSpanMeters);
  const glacierKmLabel = (glacierMeta.totalLengthMeters / 1000).toFixed(2);
  const glacierElevLabel = Math.round(glacierMeta.elevationSpanMeters);

  const isDriveMode =
    (worldId === 'glacier' && glacierCam === 'drive') ||
    (worldId === 'volcanic' && volcanicCam === 'drive') ||
    (worldId === 'aether' && cameraMode === 'drive');

  const activeAdapter =
    worldId === 'glacier'
      ? glacierAdapter
      : worldId === 'volcanic'
        ? volcanicAdapter
        : aetherAdapter;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#090d1e]">
      {/* Isolated Full-Viewport 3D WebGL Canvas */}
      {worldId === 'glacier' ? (
        <GlacierViewport
          cameraMode={glacierCam}
          lightingMood={glacierMood}
          driverId={driverId}
          isPlaying={glacierPlaying}
          scrubTarget={glacierScrub}
          touchInputRef={touchInputRef}
          powerUpActionRef={powerUpActionRef}
          resetCounter={resetCounter}
          muted={muted}
          onUserOrbit={handleGlacierUserOrbit}
          onProgress={setGlacierProgress}
          onDriveTelemetry={setTelemetry}
          onScrubConsumed={handleGlacierScrubConsumed}
        />
      ) : worldId === 'volcanic' ? (
        <VolcanicViewport
          cameraMode={volcanicCam}
          lightingMood={volcanicMood}
          driverId={driverId}
          isPlaying={volcanicPlaying}
          scrubTarget={volcanicScrub}
          touchInputRef={touchInputRef}
          powerUpActionRef={powerUpActionRef}
          resetCounter={resetCounter}
          muted={muted}
          onUserOrbit={handleVolcanicUserOrbit}
          onProgress={setVolcanicProgress}
          onDriveTelemetry={setTelemetry}
          onScrubConsumed={handleVolcanicScrubConsumed}
        />
      ) : (
        <SkyTrackViewport
          cameraMode={cameraMode}
          lightingMood={lightingMood}
          driverId={driverId}
          isPlaying={isPlaying}
          scrubTarget={scrubTarget}
          touchInputRef={touchInputRef}
          powerUpActionRef={powerUpActionRef}
          resetCounter={resetCounter}
          muted={muted}
          onUserOrbit={handleUserOrbit}
          onProgress={handleProgress}
          onDriveTelemetry={setTelemetry}
          onScrubConsumed={handleScrubConsumed}
        />
      )}

      {/* Minimal Top-Left Display Title, Track Specs & World Switcher */}
      <header className="pointer-events-none fixed left-4 top-4 z-10 max-w-md pl-[env(safe-area-inset-left,0px)] sm:left-6 sm:top-5">
        <h1 className="hud-text-shadow font-display text-xl font-bold tracking-wide text-white sm:text-3xl">
          {worldId === 'glacier'
            ? 'Boreal Ridge'
            : worldId === 'volcanic'
              ? 'Ignis Caldera'
              : 'Aether Circuit'}
        </h1>
        <p className="hud-text-shadow mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-100/95 sm:gap-2 sm:text-xs">
          {worldId === 'glacier' ? (
            <>
              <span className="font-mono-tabular">{glacierKmLabel} km</span>
              <span aria-hidden="true">·</span>
              <span>Glacier Circuit</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{glacierElevLabel}m elevation</span>
            </>
          ) : worldId === 'volcanic' ? (
            <>
              <span className="font-mono-tabular">{volcanicKmLabel} km</span>
              <span aria-hidden="true">·</span>
              <span>Caldera Circuit</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{volcanicElevLabel}m elevation</span>
            </>
          ) : (
            <>
              <span className="font-mono-tabular">{kmLabel} km</span>
              <span aria-hidden="true">·</span>
              <span>Sky Circuit</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{elevLabel}m elevation</span>
            </>
          )}
        </p>

        {/* Compact 3-World Switcher */}
        <div
          role="group"
          aria-label="Select track environment"
          className="pointer-events-auto mt-2.5 inline-flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg border border-white/14 bg-[#07101f]/88 p-1 shadow-lg shadow-black/40"
        >
          <button
            type="button"
            aria-pressed={worldId === 'glacier'}
            onClick={() => {
              if (worldId !== 'glacier') {
                setTelemetry(INITIAL_TELEMETRY);
                setWorldId('glacier');
              }
            }}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
              worldId === 'glacier'
                ? 'bg-sky-300 text-[#061524]'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            Boreal Ridge
          </button>
          <button
            type="button"
            aria-pressed={worldId === 'volcanic'}
            onClick={() => {
              if (worldId !== 'volcanic') {
                setTelemetry(INITIAL_TELEMETRY);
                setWorldId('volcanic');
              }
            }}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
              worldId === 'volcanic'
                ? 'bg-amber-400 text-[#180d14]'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            Ignis Caldera
          </button>
          <button
            type="button"
            aria-pressed={worldId === 'aether'}
            onClick={() => {
              if (worldId !== 'aether') {
                setTelemetry(INITIAL_TELEMETRY);
                setWorldId('aether');
              }
            }}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 ${
              worldId === 'aether'
                ? 'bg-cyan-400 text-[#071022]'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            Aether Circuit
          </button>
        </div>
      </header>

      {/* Subtle top-right orbit hint when in scenic views */}
      {!isDriveMode && (
        <p className="hud-text-shadow pointer-events-none fixed right-6 top-6 z-10 hidden text-[11px] font-medium text-slate-100/85 sm:block">
          Drag to orbit · Scroll to zoom · H to hide HUD
        </p>
      )}

      {/* Driving HUD (active on whichever world is in Drive mode) */}
      {isDriveMode && (
        <DriveHud
          telemetry={telemetry}
          driverId={driverId}
          muted={muted}
          trackAdapter={activeAdapter}
          touchInputRef={touchInputRef}
          powerUpActionRef={powerUpActionRef}
          onSelectDriver={setDriverId}
          onToggleMute={handleToggleMute}
          onReset={handleReset}
        />
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      {worldId === 'glacier' ? (
        <GlacierDock
          cameraMode={glacierCam}
          lightingMood={glacierMood}
          isPlaying={glacierPlaying}
          progressT={glacierProgress}
          totalLengthMeters={glacierMeta.totalLengthMeters}
          collapsed={dockCollapsed}
          onCameraModeChange={handleGlacierCamChange}
          onLightingMoodChange={setGlacierMood}
          onTogglePlay={handleToggleGlacierPlay}
          onScrub={handleGlacierScrub}
          onToggleCollapsed={handleToggleCollapsed}
        />
      ) : worldId === 'volcanic' ? (
        <VolcanicDock
          cameraMode={volcanicCam}
          lightingMood={volcanicMood}
          isPlaying={volcanicPlaying}
          progressT={volcanicProgress}
          totalLengthMeters={volcanicMeta.totalLengthMeters}
          collapsed={dockCollapsed}
          onCameraModeChange={handleVolcanicCamChange}
          onLightingMoodChange={setVolcanicMood}
          onTogglePlay={handleToggleVolcanicPlay}
          onScrub={handleVolcanicScrub}
          onToggleCollapsed={handleToggleCollapsed}
        />
      ) : (
        <ControlDock
          cameraMode={cameraMode}
          lightingMood={lightingMood}
          isPlaying={isPlaying}
          autoTour={autoTour}
          progressT={progressT}
          distanceMeters={distanceMeters}
          totalLengthMeters={trackMeta.totalLengthMeters}
          collapsed={dockCollapsed}
          onCameraModeChange={handleCameraModeChange}
          onLightingMoodChange={setLightingMood}
          onTogglePlay={handleTogglePlay}
          onToggleAutoTour={handleToggleAutoTour}
          onScrub={handleScrub}
          onToggleCollapsed={handleToggleCollapsed}
        />
      )}

      {/* Landscape orientation auto-lock + rotate-phone fallback */}
      <LandscapeGuard />
    </main>
  );
}
