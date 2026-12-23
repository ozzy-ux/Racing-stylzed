import * as THREE from 'three';

export type VolcanicMood = 'ember_dusk' | 'caldera_day' | 'crimson_eclipse' | 'ash_storm';

export interface VolcanicMoodConfig {
  label: string;
  zenithColor: number;
  midSkyColor: number;
  horizonColor: number;
  nadirColor: number;
  sunColor: number;
  sunDir: [number, number, number];
  sunSize: number;
  starIntensity: number;
  fogColor: number;
  fogDensity: number;
  keyColor: number;
  keyIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  lavaBounceColor: number;
  lavaBounceIntensity: number;
  exposure: number;
  cloudTint: number;
  lavaGlow: number;
  crystalEmissive: number;
  outlineColor: number;
  rimTint: number;
  beamColor: number;
  beamOpacity: number;
  emberColor: number;
}

export const VOLCANIC_MOODS: Record<VolcanicMood, VolcanicMoodConfig> = {
  ember_dusk: {
    label: 'Ember Dusk',
    zenithColor: 0x1a153a,
    midSkyColor: 0x4b2957,
    horizonColor: 0xe6724c,
    nadirColor: 0x3b1818,
    sunColor: 0xffc878,
    sunDir: [-0.52, 0.24, -0.82],
    sunSize: 0.082,
    starIntensity: 0.58,
    fogColor: 0x5c3648,
    fogDensity: 0.00072,
    keyColor: 0xffc288,
    keyIntensity: 2.75,
    hemiSky: 0xb09ee8,
    hemiGround: 0x7a3426,
    hemiIntensity: 1.95,
    rimColor: 0x8cb8ff,
    rimIntensity: 1.4,
    lavaBounceColor: 0xff6b24,
    lavaBounceIntensity: 1.1,
    exposure: 1.16,
    cloudTint: 0x996166,
    lavaGlow: 1.18,
    crystalEmissive: 1.05,
    outlineColor: 0x1f1426,
    rimTint: 0xff8e5c,
    beamColor: 0xffa65e,
    beamOpacity: 0.075,
    emberColor: 0xffb347,
  },
  caldera_day: {
    label: 'Ash Noon',
    zenithColor: 0x2f4d6b,
    midSkyColor: 0x6f7f8f,
    horizonColor: 0xe3b184,
    nadirColor: 0x5c3e32,
    sunColor: 0xffe9bd,
    sunDir: [0.46, 0.42, -0.78],
    sunSize: 0.068,
    starIntensity: 0.0,
    fogColor: 0xa68978,
    fogDensity: 0.00066,
    keyColor: 0xffead0,
    keyIntensity: 3.1,
    hemiSky: 0xd0e2f0,
    hemiGround: 0x874e38,
    hemiIntensity: 2.15,
    rimColor: 0x9ce2ff,
    rimIntensity: 1.15,
    lavaBounceColor: 0xff7f36,
    lavaBounceIntensity: 0.85,
    exposure: 1.06,
    cloudTint: 0xd4b6a3,
    lavaGlow: 1.05,
    crystalEmissive: 0.88,
    outlineColor: 0x2b2024,
    rimTint: 0xffc78c,
    beamColor: 0xffcfa0,
    beamOpacity: 0.06,
    emberColor: 0xff9a3c,
  },
  crimson_eclipse: {
    label: 'Eclipse',
    zenithColor: 0x12091f,
    midSkyColor: 0x3b1230,
    horizonColor: 0xb82e3b,
    nadirColor: 0x290b0f,
    sunColor: 0xff6247,
    sunDir: [-0.34, 0.34, -0.88],
    sunSize: 0.095,
    starIntensity: 1.0,
    fogColor: 0x3b1829,
    fogDensity: 0.00078,
    keyColor: 0xff9073,
    keyIntensity: 2.25,
    hemiSky: 0x8260a8,
    hemiGround: 0x6e1f1b,
    hemiIntensity: 1.75,
    rimColor: 0x66c4ff,
    rimIntensity: 1.55,
    lavaBounceColor: 0xff4229,
    lavaBounceIntensity: 1.45,
    exposure: 1.24,
    cloudTint: 0x662c3c,
    lavaGlow: 1.38,
    crystalEmissive: 1.25,
    outlineColor: 0x140917,
    rimTint: 0xff5e4d,
    beamColor: 0xff5d47,
    beamOpacity: 0.095,
    emberColor: 0xff5f3d,
  },
  ash_storm: {
    label: 'Ash Storm',
    zenithColor: 0x17242e,
    midSkyColor: 0x2c424d,
    horizonColor: 0x7d6d5f,
    nadirColor: 0x291a16,
    sunColor: 0xffd08a,
    sunDir: [0.58, 0.28, -0.76],
    sunSize: 0.06,
    starIntensity: 0.22,
    fogColor: 0x454e52,
    fogDensity: 0.00105,
    keyColor: 0xffcfa0,
    keyIntensity: 2.3,
    hemiSky: 0x90b5c4,
    hemiGround: 0x5c3626,
    hemiIntensity: 1.95,
    rimColor: 0x6be0d8,
    rimIntensity: 1.55,
    lavaBounceColor: 0xff7728,
    lavaBounceIntensity: 1.2,
    exposure: 1.18,
    cloudTint: 0x5d6669,
    lavaGlow: 1.25,
    crystalEmissive: 1.18,
    outlineColor: 0x182124,
    rimTint: 0x72f0d4,
    beamColor: 0xffb36b,
    beamOpacity: 0.065,
    emberColor: 0xffaa44,
  },
};

export interface VolcanicSkyRig {
  skyMesh: THREE.Mesh;
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  lavaFillLight: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  applyMood: (mood: VolcanicMood, renderer: THREE.WebGLRenderer) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const VOLCANIC_SKY_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VOLCANIC_SKY_FRAG = `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uSunSize;
  uniform float uStars;
  uniform float uEclipse;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 d = normalize(vWorldDir);
    float y = d.y;

    vec3 col;
    if (y >= 0.0) {
      float tMid = smoothstep(0.0, 0.28, y);
      float tZen = smoothstep(0.22, 0.9, y);
      col = mix(uHorizon, uMid, tMid);
      col = mix(col, uZenith, tZen);
    } else {
      float tNad = smoothstep(0.0, -0.45, y);
      col = mix(uHorizon, uNadir, tNad);
    }

    // Subtle fiery underglow bouncing up from the molten caldera floor
    float glowBand = exp(-abs(y - 0.02) * 9.5);
    col += mix(uHorizon, vec3(1.0, 0.36, 0.08), 0.55) * glowBand * 0.28;

    // Painterly sweeping ash & sulfur cloud swirls across the upper dome
    if (y > 0.0) {
      float ang = atan(d.z, d.x);
      vec2 swirlUv = vec2(ang * 2.4 + sin(y * 7.0 + uTime * 0.02) * 0.55 + uTime * 0.012, y * 4.8);
      float w1 = vnoise(swirlUv * vec2(2.6, 1.7));
      float w2 = vnoise(swirlUv * vec2(5.4, 3.2) + 4.3);
      float ribbon = smoothstep(0.50, 0.78, w1 * 0.64 + w2 * 0.36);
      float bandMask = smoothstep(0.02, 0.14, y) * (1.0 - smoothstep(0.52, 0.86, y));
      vec3 swirlCol = mix(uHorizon, uSunColor, 0.38);
      col = mix(col, swirlCol, ribbon * bandMask * 0.26);
    }

    // Stylized concentric sun/eclipse disc matching Aether Circuit's storybook sky language
    vec3 sd = normalize(uSunDir);
    float sunDot = max(0.0, dot(d, sd));
    float halo = pow(sunDot, 6.0) * 0.40 + pow(sunDot, 32.0) * 0.32;
    col += uSunColor * halo;

    float discDist = length(d - sd);
    float ringA = (1.0 - smoothstep(0.008, 0.024, abs(discDist - uSunSize * 1.55))) * 0.25;
    float ringB = (1.0 - smoothstep(0.006, 0.018, abs(discDist - uSunSize * 2.28))) * 0.12;
    col += uSunColor * (ringA + ringB);

    float outerDisc = 1.0 - smoothstep(uSunSize * 0.90, uSunSize * 1.05, discDist);
    float innerDisc = 1.0 - smoothstep(uSunSize * 0.46, uSunSize * 0.68, discDist);
    col = mix(col, uSunColor * 1.28, outerDisc);
    col = mix(col, vec3(1.0, 0.95, 0.84) * 1.4, innerDisc * (1.0 - uEclipse * 0.85));

    // Eclipse dark core rimmed by fiery corona
    if (uEclipse > 0.1) {
      float coreMask = 1.0 - smoothstep(uSunSize * 0.72, uSunSize * 0.82, discDist);
      col = mix(col, vec3(0.07, 0.02, 0.06), coreMask * uEclipse);
      float corona = (1.0 - smoothstep(uSunSize * 0.74, uSunSize * 1.18, discDist)) *
                     smoothstep(uSunSize * 0.68, uSunSize * 0.82, discDist);
      col += vec3(1.0, 0.42, 0.16) * corona * 1.45 * uEclipse;
    }

    // Crisp twinkling high-altitude stars
    if (uStars > 0.01 && y > 0.06) {
      vec3 cell = floor(d * 110.0);
      vec3 frac = fract(d * 110.0) - 0.5;
      float rnd = hash31(cell);
      if (rnd > 0.985) {
        float dist = length(frac);
        float starSize = 0.14 + fract(rnd * 37.3) * 0.15;
        float core = 1.0 - smoothstep(starSize * 0.25, starSize, dist);
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.8 + fract(rnd * 13.0) * 2.2) + rnd * 120.0);
        float horizonFade = smoothstep(0.06, 0.34, y);
        col += vec3(1.0, 0.94, 0.88) * uStars * horizonFade * twinkle * core * 0.92;
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createVolcanicSkyAndLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  initialMood: VolcanicMood
): VolcanicSkyRig {
  const m = VOLCANIC_MOODS[initialMood];

  const skyGeo = new THREE.SphereGeometry(2800, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(m.zenithColor) },
      uMid: { value: new THREE.Color(m.midSkyColor) },
      uHorizon: { value: new THREE.Color(m.horizonColor) },
      uNadir: { value: new THREE.Color(m.nadirColor) },
      uSunColor: { value: new THREE.Color(m.sunColor) },
      uSunDir: { value: new THREE.Vector3(...m.sunDir).normalize() },
      uSunSize: { value: m.sunSize },
      uStars: { value: m.starIntensity },
      uEclipse: { value: initialMood === 'crimson_eclipse' ? 1.0 : 0.0 },
      uTime: { value: 0 },
    },
    vertexShader: VOLCANIC_SKY_VERT,
    fragmentShader: VOLCANIC_SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'VolcanicSkyDome';
  scene.add(skyMesh);

  const fog = new THREE.FogExp2(m.fogColor, m.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(m.fogColor);

  const hemiLight = new THREE.HemisphereLight(m.hemiSky, m.hemiGround, m.hemiIntensity);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(m.keyColor, m.keyIntensity);
  keyLight.position.set(m.sunDir[0] * 500, m.sunDir[1] * 500 + 180, m.sunDir[2] * 500);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(m.rimColor, m.rimIntensity);
  rimLight.position.set(-m.sunDir[0] * 420, 160, -m.sunDir[2] * 420);
  scene.add(rimLight);

  // Subtle upward bounce from the molten lava lake so cliff undersides glow warm amber instead of going dead black
  const lavaFillLight = new THREE.DirectionalLight(m.lavaBounceColor, m.lavaBounceIntensity);
  lavaFillLight.position.set(0, -180, 60);
  scene.add(lavaFillLight);

  const applyMood = (mood: VolcanicMood, r: THREE.WebGLRenderer) => {
    const cfg = VOLCANIC_MOODS[mood];
    skyMat.uniforms.uZenith.value.setHex(cfg.zenithColor);
    skyMat.uniforms.uMid.value.setHex(cfg.midSkyColor);
    skyMat.uniforms.uHorizon.value.setHex(cfg.horizonColor);
    skyMat.uniforms.uNadir.value.setHex(cfg.nadirColor);
    skyMat.uniforms.uSunColor.value.setHex(cfg.sunColor);
    skyMat.uniforms.uSunDir.value.set(...cfg.sunDir).normalize();
    skyMat.uniforms.uSunSize.value = cfg.sunSize;
    skyMat.uniforms.uStars.value = cfg.starIntensity;
    skyMat.uniforms.uEclipse.value = mood === 'crimson_eclipse' ? 1.0 : 0.0;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    scene.background = new THREE.Color(cfg.fogColor);

    keyLight.color.setHex(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    keyLight.position.set(cfg.sunDir[0] * 500, cfg.sunDir[1] * 500 + 180, cfg.sunDir[2] * 500);

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(-cfg.sunDir[0] * 420, 160, -cfg.sunDir[2] * 420);

    lavaFillLight.color.setHex(cfg.lavaBounceColor);
    lavaFillLight.intensity = cfg.lavaBounceIntensity;

    r.toneMappingExposure = cfg.exposure;
  };

  applyMood(initialMood, renderer);

  return {
    skyMesh,
    keyLight,
    hemiLight,
    rimLight,
    lavaFillLight,
    fog,
    applyMood,
    update: (time: number) => {
      skyMat.uniforms.uTime.value = time;
    },
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}
