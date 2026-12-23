import { memo } from 'react';
import { ChevronDown, ChevronUp, Pause, Play } from 'lucide-react';
import { VolcanicCameraMode } from '../scene/VolcanicViewport';
import { VOLCANIC_MOODS, VolcanicMood } from '../scene/volcanicSky';

interface VolcanicDockProps {
  cameraMode: VolcanicCameraMode;
  lightingMood: VolcanicMood;
  isPlaying: boolean;
  progressT: number;
  totalLengthMeters: number;
  collapsed: boolean;
  onCameraModeChange: (mode: VolcanicCameraMode) => void;
  onLightingMoodChange: (mood: VolcanicMood) => void;
  onTogglePlay: () => void;
  onScrub: (t: number) => void;
  onToggleCollapsed: () => void;
}

const CAMERA_ITEMS: Array<{ id: VolcanicCameraMode; label: string }> = [
  { id: 'drive', label: 'Drive' },
  { id: 'overview', label: 'Overview' },
  { id: 'foundry', label: 'Foundry Gate' },
  { id: 'overpass', label: 'Overpass' },
  { id: 'lava_falls', label: 'Lava Falls' },
  { id: 'arch', label: 'Magma Cavern' },
  { id: 'crater', label: 'Crater' },
  { id: 'flythrough', label: 'Track Tour' },
];

const MOOD_ITEMS: VolcanicMood[] = ['ember_dusk', 'caldera_day', 'crimson_eclipse', 'ash_storm'];

export const VolcanicDock = memo(function VolcanicDock({
  cameraMode,
  lightingMood,
  isPlaying,
  progressT,
  totalLengthMeters,
  collapsed,
  onCameraModeChange,
  onLightingMoodChange,
  onTogglePlay,
  onScrub,
  onToggleCollapsed,
}: VolcanicDockProps) {
  const showScrubber = cameraMode === 'flythrough';

  return (
    <div
      className={`pointer-events-none fixed left-1/2 z-20 flex w-full max-w-[min(980px,95vw)] -translate-x-1/2 flex-col items-center transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        collapsed ? 'bottom-0 translate-y-[calc(100%-30px)]' : 'bottom-4 translate-y-0'
      }`}
    >
      {/* Attached Cinema / Hide Controls Toggle */}
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Show controls' : 'Hide controls'}
        className="pointer-events-auto flex items-center gap-1.5 rounded-t-lg border border-b-0 border-white/14 bg-[#140d1c]/92 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#241630] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 whitespace-nowrap shrink-0"
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Show Controls</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hide Controls</span>
          </>
        )}
      </button>

      {/* Main Unified Control Dock (solid/rgba surface — no backdrop-blur over WebGL) */}
      <div
        role="toolbar"
        aria-label="Volcanic environment camera and lighting controls"
        className="pointer-events-auto flex w-full flex-col gap-2.5 rounded-xl border border-white/14 bg-[#140d1c]/92 px-3.5 py-2.5 shadow-2xl shadow-black/50"
      >
        <div className="flex flex-nowrap items-center justify-between gap-x-3 overflow-x-auto">
          {/* Camera View Switcher */}
          <div role="group" aria-label="Camera views" className="flex shrink-0 items-center gap-1">
            {CAMERA_ITEMS.map((item) => {
              const active = cameraMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onCameraModeChange(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                    active
                      ? 'bg-amber-400 text-[#180d14]'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="hidden h-5 w-px bg-white/14 md:block" aria-hidden="true" />

          {/* Lighting Mood Switcher */}
          <div role="group" aria-label="Volcanic lighting mood" className="flex items-center gap-1">
            {MOOD_ITEMS.map((m) => {
              const active = lightingMood === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onLightingMoodChange(m)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                    active
                      ? 'bg-white/18 text-white'
                      : 'text-slate-400 hover:bg-white/8 hover:text-slate-100'
                  }`}
                >
                  {VOLCANIC_MOODS[m].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Aerial Flythrough Scrubber */}
        {showScrubber && (
          <div className="flex items-center gap-3 border-t border-white/10 pt-2">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause flythrough' : 'Play flythrough'}
              aria-pressed={isPlaying}
              className="flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-slate-100 transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 shrink-0"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <input
              type="range"
              aria-label="Flythrough progress"
              min={0}
              max={1}
              step={0.001}
              value={progressT}
              onChange={(e) => onScrub(parseFloat(e.target.value))}
              className="track-scrubber flex-1"
            />

            <span className="font-mono-tabular text-[11px] text-slate-300 whitespace-nowrap shrink-0">
              {((progressT * totalLengthMeters) / 1000).toFixed(2)} / {(totalLengthMeters / 1000).toFixed(2)} km
            </span>
          </div>
        )}
      </div>
    </div>
  );
});
