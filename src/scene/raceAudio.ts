import { DRIVE_CONSTANTS } from './drivePhysics';
import type { PowerUpType } from './raceSystem';

/**
 * Procedural Web Audio arcade racing sound synthesizer (zero external files).
 * Combines a tanh-saturated 3-oscillator gear-shifting engine with turbo blow-off valve,
 * high-Q resonant tire skid with drift charge riser & tier chimes, nitro highpass jet hiss,
 * weighty crash sub-drop, and warm airflow through a master limiter.
 */

export interface RaceAudioFrame {
  active: boolean; // true only in Drive mode
  speedRatio: number; // 0..1.4 (speed / MAX_SPEED)
  drifting: boolean;
  driftCharge: number; // 0..1
  boosting: boolean;
  throttle?: number; // 0..1 (optional, drives engine filter & throttle-lift blow-off)
}

export interface RaceAudioEngine {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
  update: (frame: RaceAudioFrame) => void;
  playBoostPad: () => void;
  playMiniTurbo: (tier?: 1 | 2) => void;
  playWallScrape: () => void;
  playLapComplete: (isNewBest: boolean) => void;
  playPickup: (kind: PowerUpType) => void;
  playFire: (kind: PowerUpType) => void;
  playHit: (shielded: boolean) => void;
  playCountdownTick: (step: 3 | 2 | 1 | 0) => void;
  playSpinOut: () => void;
  playOvertake: () => void;
  playNearMiss: () => void;
  playLockOn: () => void;
  playSlingshot: () => void;
  playFall: () => void;
  playRespawn: () => void;
  dispose: () => void;
}

/**
 * Generates warm pink-ish noise (Paul Kellet's approximation) so wind & drift air sound silky,
 * never harsh TV-static white noise.
 */
function createPinkNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.12));
    b6 = white * 0.115926;
  }
  return buffer;
}

export function createRaceAudio(initialMuted = false): RaceAudioEngine {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let pinkBuffer: AudioBuffer | null = null;
  let whiteBuffer: AudioBuffer | null = null;

  // Tanh-saturated 3-oscillator gear-shifting engine (Sports / Formula hybrid)
  const ENGINE_RATIOS = [1, 0.5, 2.01] as const;
  const ENGINE_BASE = 58;
  const ENGINE_RANGE = 210;
  const ENGINE_CUT = 2800;
  let engineOscs: OscillatorNode[] = [];
  let engineFilter: BiquadFilterNode | null = null;
  let engineGain: GainNode | null = null;
  let turbineOsc: OscillatorNode | null = null;
  let turbineGain: GainNode | null = null;

  // High-Q resonant tire skid + rising charge hum
  let skidFilter: BiquadFilterNode | null = null;
  let skidGain: GainNode | null = null;
  let driftChargeOsc: OscillatorNode | null = null;
  let driftChargeGain: GainNode | null = null;

  // Nitro highpass jet hiss & speed wind
  let nitroGain: GainNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;

  let muted = initialMuted;
  let unlocked = false;
  let lastWallPlay = 0;
  let prevDriftCharge = 0;
  let prevDrifting = false;
  let prevGear = 1;
  let prevThrottle = 0;
  let prevRpm = 0.1;
  let lastBlowoffMs = 0;

  const ensureContext = () => {
    if (ctx || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    // Gentle limiter so stacked boost + chime + motor never clips
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.14;
    compressor.connect(ctx.destination);

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.48;
    masterGain.connect(compressor);

    // --- Noise Buffers (warm pink for UI/chords, full-range white for skid/nitro/crash) ---
    pinkBuffer = createPinkNoiseBuffer(ctx, 2.0);
    whiteBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const wd = whiteBuffer.getChannelData(0);
    for (let i = 0; i < wd.length; i++) {
      wd[i] = Math.random() * 2 - 1;
    }

    const makeNoiseLoop = (type: BiquadFilterType, freq: number, q: number, dest: AudioNode) => {
      if (!ctx || !whiteBuffer) return { src: null, filter: null };
      const src = ctx.createBufferSource();
      src.buffer = whiteBuffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      src.connect(filter);
      filter.connect(dest);
      src.start();
      return { src, filter };
    };

    // --- 1. Tanh-Saturated 3-Oscillator Racing Engine (ratios [1, 0.5, 2.01]) ---
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineGain.connect(masterGain);

    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 2.8;
    engineFilter.connect(engineGain);

    const shaper = ctx.createWaveShaper();
    shaper.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 2.8));
    shaper.connect(engineFilter);

    const pre = ctx.createGain();
    pre.gain.value = 0.45;
    pre.connect(shaper);

    const engineTypes: OscillatorType[] = ['sawtooth', 'square', 'sawtooth'];
    engineOscs = ENGINE_RATIOS.map((ratio, idx) => {
      const g = ctx!.createGain();
      g.gain.value = idx === 2 ? 0.24 : 0.56;
      g.connect(pre);
      const o = ctx!.createOscillator();
      o.type = engineTypes[idx];
      o.frequency.value = ENGINE_BASE * ratio;
      o.connect(g);
      o.start();
      return o;
    });

    // --- 2. Subtle High-Speed Aether Turbine Shimmer (blends engine into sky-track world) ---
    turbineOsc = ctx.createOscillator();
    turbineOsc.type = 'sine';
    turbineOsc.frequency.value = 420;
    turbineGain = ctx.createGain();
    turbineGain.gain.value = 0;
    turbineOsc.connect(turbineGain);
    turbineGain.connect(masterGain);
    turbineOsc.start();

    // --- 3. Classic High-Q Resonant Tire Skid (1800 Hz bandpass on full white noise) ---
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidGain.connect(masterGain);
    skidFilter = makeNoiseLoop('bandpass', 1800, 7.2, skidGain).filter;

    // Rising clean charge hum behind the tire screech so Tier 1 / Tier 2 build is crystal clear
    driftChargeOsc = ctx.createOscillator();
    driftChargeOsc.type = 'triangle';
    driftChargeOsc.frequency.value = 260;
    driftChargeGain = ctx.createGain();
    driftChargeGain.gain.value = 0;
    driftChargeOsc.connect(driftChargeGain);
    driftChargeGain.connect(masterGain);
    driftChargeOsc.start();

    // --- 4. Nitro Highpass Jet Hiss (2500 Hz) ---
    nitroGain = ctx.createGain();
    nitroGain.gain.value = 0;
    nitroGain.connect(masterGain);
    makeNoiseLoop('highpass', 2500, 1.0, nitroGain);

    // --- 5. Smooth High-Speed Wind (600 Hz lowpass) ---
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    windGain.connect(masterGain);
    windFilter = makeNoiseLoop('lowpass', 600, 0.5, windGain).filter;

    unlocked = true;
  };

  const unlock = () => {
    ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Ignore autoplay rejection until next gesture
      });
    }
  };

  const setMuted = (next: boolean) => {
    muted = next;
    if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.48, ctx.currentTime, 0.045);
    }
  };

  const playTone = (
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    delay = 0
  ) => {
    if (!ctx || !masterGain || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  };

  const playAirBurst = (
    duration: number,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    useWhite = false
  ) => {
    const buf = useWhite ? whiteBuffer : pinkBuffer;
    if (!ctx || !masterGain || !buf || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freqStart, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), now + duration);
    filter.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    src.start(now);
    src.stop(now + duration + 0.03);
  };

  // Crisp turbo blow-off valve ("psssht!") on upshift or lifting throttle at high RPM
  const playBlowoff = () => {
    if (!ctx || !masterGain || !whiteBuffer || muted || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - lastBlowoffMs < 240) return;
    lastBlowoffMs = nowMs;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = whiteBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3500, now);
    filter.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    src.start(now);
    src.stop(now + 0.34);
  };

  // Weighty arcade crash burst (900 Hz lowpass white noise + 120->30 Hz sine sub drop)
  const playCrashBurst = (intensity = 1) => {
    if (!ctx || !masterGain || !whiteBuffer || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const dur = 0.72;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.65 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    g.connect(masterGain);

    const src = ctx.createBufferSource();
    src.buffer = whiteBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, now);
    filter.Q.value = 1.0;
    src.connect(filter);
    filter.connect(g);
    src.start(now);
    src.stop(now + dur);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.45);
    sub.connect(g);
    sub.start(now);
    sub.stop(now + dur);
  };

  const playChargeChime = (tier: 1 | 2) => {
    if (tier === 1) {
      playTone(784, 784, 0.18, 0.15, 'sine', 0);
      playTone(1174.6, 1174.6, 0.24, 0.12, 'triangle', 0.03);
    } else {
      playTone(1046.5, 1046.5, 0.2, 0.17, 'sine', 0);
      playTone(1567.9, 1567.9, 0.3, 0.14, 'triangle', 0.035);
    }
  };

  const update = (frame: RaceAudioFrame) => {
    if (!unlocked || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const s = Math.max(0, Math.min(1.45, Math.abs(frame.speedRatio)));
    const throttle = frame.throttle ?? (frame.boosting ? 1 : s > 0.05 ? 0.8 : 0);

    if (!frame.active) {
      engineGain?.gain.setTargetAtTime(0, now, 0.08);
      turbineGain?.gain.setTargetAtTime(0, now, 0.08);
      skidGain?.gain.setTargetAtTime(0, now, 0.04);
      driftChargeGain?.gain.setTargetAtTime(0, now, 0.04);
      nitroGain?.gain.setTargetAtTime(0, now, 0.06);
      windGain?.gain.setTargetAtTime(0, now, 0.09);
      prevDrifting = false;
      prevDriftCharge = 0;
      prevGear = 1;
      prevThrottle = 0;
      prevRpm = 0.1;
      return;
    }

    // Derive 6 virtual gears & RPM cleanly from normalized speed (continuous, deterministic)
    const speedNorm = Math.min(1.0, s / 1.38);
    const gearFloat = speedNorm * 6;
    const gear = Math.max(1, Math.min(6, Math.floor(gearFloat) + 1));
    const gearFrac = gear === 6 ? Math.min(1, (speedNorm - 5 / 6) * 6) : gearFloat - Math.floor(gearFloat);
    const rpm = Math.max(0.12, Math.min(1.0, 0.2 + gearFrac * 0.78 + (frame.boosting ? 0.1 : 0)));

    // Trigger blow-off valve on gear upshift or lifting throttle off high RPM
    if (gear > prevGear && (throttle > 0.2 || frame.boosting) && s > 0.25) {
      playBlowoff();
    } else if (prevThrottle > 0.5 && throttle < 0.1 && prevRpm > 0.55) {
      playBlowoff();
    }
    prevGear = gear;
    prevThrottle = throttle;
    prevRpm = rpm;

    // Update 3-oscillator tanh engine
    const engFreq = ENGINE_BASE + ENGINE_RANGE * rpm + (frame.boosting ? 26 : 0);
    for (let i = 0; i < engineOscs.length; i++) {
      engineOscs[i].frequency.setTargetAtTime(engFreq * ENGINE_RATIOS[i], now, 0.03);
    }
    const openFilter = throttle > 0.1 || frame.boosting ? 1.0 : 0.52;
    engineFilter?.frequency.setTargetAtTime(300 + ENGINE_CUT * rpm * openFilter, now, 0.035);
    const targetEngGain = frame.boosting ? 0.24 : throttle > 0.1 ? 0.2 : 0.11;
    engineGain?.gain.setTargetAtTime(targetEngGain, now, 0.045);

    // Subtle crystalline sky-turbine shimmer at cruising & boost speeds
    const turbVol = Math.max(0, (s - 0.25) * 0.022) + (frame.boosting ? 0.032 : 0);
    turbineOsc?.frequency.setTargetAtTime(380 + s * 620 + (frame.boosting ? 260 : 0), now, 0.055);
    turbineGain?.gain.setTargetAtTime(turbVol, now, 0.06);

    // High-Q resonant 1800 Hz arcade tire skid + rising charge hum + tier chimes
    const driftActive = frame.drifting && s > 0.22;
    if (driftActive) {
      if (!prevDrifting) {
        // Crisp entry hop + rubber-bite chirp when kicking the tail out
        playTone(210, 390, 0.1, 0.14, 'triangle', 0);
        playAirBurst(0.12, 1850, 1200, 0.22, true);
      }
      if (
        prevDriftCharge < DRIVE_CONSTANTS.DRIFT_TIER1_CHARGE &&
        frame.driftCharge >= DRIVE_CONSTANTS.DRIFT_TIER1_CHARGE
      ) {
        playChargeChime(1);
      } else if (
        prevDriftCharge < DRIVE_CONSTANTS.DRIFT_TIER2_CHARGE &&
        frame.driftCharge >= DRIVE_CONSTANTS.DRIFT_TIER2_CHARGE
      ) {
        playChargeChime(2);
      }
    }
    prevDrifting = driftActive;
    prevDriftCharge = driftActive ? frame.driftCharge : 0;

    const charge = frame.driftCharge;
    skidFilter?.frequency.setTargetAtTime(1680 + charge * 420 + Math.min(180, s * 140), now, 0.03);
    skidGain?.gain.setTargetAtTime(driftActive ? 0.34 + charge * 0.2 : 0, now, 0.028);

    driftChargeOsc?.frequency.setTargetAtTime(250 + charge * 320, now, 0.035);
    driftChargeGain?.gain.setTargetAtTime(driftActive ? 0.042 + charge * 0.05 : 0, now, 0.035);

    // Nitro highpass jet hiss
    nitroGain?.gain.setTargetAtTime(frame.boosting ? 0.16 : 0, now, 0.04);

    // Smooth lowpass airflow wind scaling cleanly with speed
    windFilter?.frequency.setTargetAtTime(480 + s * 320 + (frame.boosting ? 220 : 0), now, 0.09);
    windGain?.gain.setTargetAtTime(Math.min(0.24, s * 0.16 + (frame.boosting ? 0.06 : 0)), now, 0.09);
  };

  const playBoostPad = () => {
    unlock();
    // Silky rising Aether surge + warm sub kick + bright shimmer chord
    playAirBurst(0.48, 360, 1450, 0.24);
    playTone(120, 62, 0.22, 0.22, 'sine', 0);
    playTone(261.63, 523.25, 0.26, 0.11, 'triangle', 0);
    playTone(392.0, 783.99, 0.3, 0.09, 'sine', 0.03);
    playTone(523.25, 1046.5, 0.38, 0.085, 'sine', 0.07);
  };

  const playMiniTurbo = (tier: 1 | 2 = 1) => {
    unlock();
    if (tier === 2) {
      playAirBurst(0.46, 460, 1950, 0.24);
      playTone(135, 68, 0.2, 0.18, 'sine', 0);
      playTone(392.0, 783.99, 0.28, 0.115, 'triangle', 0);
      playTone(587.33, 1174.66, 0.34, 0.095, 'sine', 0.035);
      playTone(783.99, 1567.98, 0.42, 0.08, 'sine', 0.065);
    } else {
      playAirBurst(0.36, 480, 1650, 0.18);
      playTone(329.63, 659.25, 0.22, 0.1, 'triangle', 0);
      playTone(493.88, 987.77, 0.26, 0.085, 'sine', 0.035);
    }
  };

  const playWallScrape = () => {
    if (!ctx || muted || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - lastWallPlay < 190) return;
    lastWallPlay = nowMs;
    // Soft energy-shield thump instead of harsh square-wave buzz
    playTone(150, 64, 0.16, 0.24, 'triangle', 0);
    playAirBurst(0.14, 920, 320, 0.16);
  };

  const playLapComplete = (isNewBest: boolean) => {
    unlock();
    const notes = isNewBest ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      playTone(freq, freq, 0.26, 0.12, 'sine', i * 0.085);
      playTone(freq * 2, freq * 2, 0.2, 0.035, 'triangle', i * 0.085);
    });
    if (isNewBest) {
      playTone(1318.5, 1567.98, 0.42, 0.09, 'sine', 0.32);
    }
  };

  const playPickup = (kind: PowerUpType) => {
    unlock();
    const rootByKind: Record<PowerUpType, number> = {
      nitro: 587.33,
      shunt: 440.0,
      bolt: 659.25,
      barge: 493.88,
      mine: 392.0,
      shield: 523.25,
      repair: 554.37,
      shock: 622.25,
    };
    const f = rootByKind[kind];
    playTone(f, f * 1.25, 0.12, 0.095, 'sine', 0);
    playTone(f * 1.5, f * 2.0, 0.18, 0.08, 'triangle', 0.055);
  };

  const playFire = (kind: PowerUpType) => {
    unlock();
    switch (kind) {
      case 'nitro':
        playBoostPad();
        break;
      case 'shunt':
        playAirBurst(0.28, 700, 1800, 0.16);
        playTone(300, 740, 0.22, 0.14, 'triangle', 0);
        playTone(150, 82, 0.2, 0.18, 'sine', 0);
        break;
      case 'bolt':
        for (let i = 0; i < 3; i++) {
          playTone(880 + i * 85, 340, 0.11, 0.095, 'triangle', i * 0.075);
        }
        break;
      case 'barge':
        playAirBurst(0.45, 280, 110, 0.24);
        playTone(220, 56, 0.38, 0.26, 'sine', 0);
        playTone(440, 110, 0.3, 0.12, 'triangle', 0.02);
        break;
      case 'mine':
        playTone(320, 190, 0.14, 0.14, 'sine', 0);
        playTone(640, 640, 0.08, 0.07, 'triangle', 0.09);
        break;
      case 'shield':
        playTone(440, 659.25, 0.22, 0.1, 'sine', 0);
        playTone(659.25, 987.77, 0.3, 0.085, 'sine', 0.06);
        break;
      case 'repair':
        playTone(523.25, 523.25, 0.16, 0.1, 'sine', 0);
        playTone(659.25, 659.25, 0.18, 0.1, 'sine', 0.07);
        playTone(783.99, 1046.5, 0.26, 0.09, 'sine', 0.14);
        break;
      case 'shock':
        playAirBurst(0.42, 1600, 420, 0.18);
        playTone(780, 195, 0.34, 0.14, 'triangle', 0);
        playTone(1174, 293, 0.28, 0.08, 'sine', 0.05);
        break;
    }
  };

  const playHit = (shielded: boolean) => {
    unlock();
    if (shielded) {
      playTone(987.77, 523.25, 0.2, 0.13, 'sine', 0);
      playTone(1480, 740, 0.16, 0.07, 'triangle', 0.02);
    } else {
      playCrashBurst(0.9);
    }
  };

  const playCountdownTick = (step: 3 | 2 | 1 | 0) => {
    unlock();
    if (step === 0) {
      // Bright soaring GO! chord + subtle air whoosh
      playAirBurst(0.38, 520, 1800, 0.2);
      playTone(523.25, 523.25, 0.42, 0.14, 'triangle', 0);
      playTone(659.25, 659.25, 0.42, 0.12, 'sine', 0.02);
      playTone(783.99, 783.99, 0.48, 0.12, 'sine', 0.04);
      playTone(1046.5, 1046.5, 0.55, 0.11, 'sine', 0.06);
    } else {
      const pitch = step === 3 ? 392.0 : step === 2 ? 440.0 : 493.88;
      playTone(pitch, pitch, 0.22, 0.14, 'triangle', 0);
      playTone(pitch * 2, pitch * 2, 0.18, 0.06, 'sine', 0.01);
    }
  };

  const playSpinOut = () => {
    unlock();
    // Weighty crash sub-drop + dramatic descending hover-turbine spin wobble
    playCrashBurst(1.0);
    playTone(540, 180, 0.55, 0.14, 'sine', 0.04);
    playTone(720, 220, 0.48, 0.08, 'triangle', 0.12);
  };

  const playOvertake = () => {
    unlock();
    playTone(587.33, 587.33, 0.11, 0.09, 'sine', 0);
    playTone(880.0, 1046.5, 0.18, 0.095, 'triangle', 0.055);
  };

  const playNearMiss = () => {
    unlock();
    playAirBurst(0.18, 1800, 620, 0.16);
    playTone(1046.5, 1318.5, 0.12, 0.075, 'sine', 0);
  };

  const playLockOn = () => {
    unlock();
    playTone(1244.5, 1244.5, 0.06, 0.07, 'sine', 0);
    playTone(1567.98, 1567.98, 0.07, 0.06, 'sine', 0.05);
  };

  const playSlingshot = () => {
    unlock();
    playAirBurst(0.42, 420, 1750, 0.22);
    playTone(329.63, 783.99, 0.28, 0.12, 'triangle', 0);
    playTone(493.88, 1174.66, 0.32, 0.09, 'sine', 0.04);
  };

  const playFall = () => {
    unlock();
    playAirBurst(0.65, 1100, 180, 0.24);
    playTone(620, 130, 0.72, 0.14, 'triangle', 0);
    playTone(310, 68, 0.78, 0.12, 'sine', 0.04);
  };

  const playRespawn = () => {
    unlock();
    playAirBurst(0.28, 320, 1400, 0.15);
    playTone(392.0, 587.33, 0.18, 0.11, 'sine', 0);
    playTone(587.33, 880.0, 0.24, 0.1, 'triangle', 0.06);
  };

  const dispose = () => {
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  };

  return {
    unlock,
    setMuted,
    isMuted: () => muted,
    update,
    playBoostPad,
    playMiniTurbo,
    playWallScrape,
    playLapComplete,
    playPickup,
    playFire,
    playHit,
    playCountdownTick,
    playSpinOut,
    playOvertake,
    playNearMiss,
    playLockOn,
    playSlingshot,
    playFall,
    playRespawn,
    dispose,
  };
}
