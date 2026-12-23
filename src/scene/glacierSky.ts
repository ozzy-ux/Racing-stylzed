import * as THREE from 'three';

export type GlacierMood = 'aurora_night' | 'polar_dawn' | 'arctic_day' | 'whiteout_dusk';

export interface GlacierMoodConfig {
  label: string;
  zenithColor: number;
  midSkyColor: number;
  horizonColor: number;
  nadirColor: number;
  sunColor: number;
  sunDir: [number, number, number];
  sunSize: number;
  starIntensity: number;
  auroraIntensity: number;
  auroraColorA: number;
  auroraColorB: number;
  fogColor: number;
  fogDensity: number;
  keyColor: number;
  keyIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  iceBounceColor: number;
  iceBounceIntensity: number;
  exposure: number;
  cloudTint: number;
  iceGlow: number;
  outlineColor: number;
  rimTint: number;
  snowColor: number;
}

export const GLACIER_MOODS: Record<GlacierMood, GlacierMoodConfig> = {
  aurora_night: {
    label: 'Aurora',
    zenithColor: 0x0b1736,
    midSkyColor: 0x163259,
    horizonColor: 0x3b7a9e,
    nadirColor: 0x102840,
    sunColor: 0xc2f2ff,
    sunDir: [-0.48, 0.34, -0.81],
    sunSize: 0.064,
    starIntensity: 0.95,
    auroraIntensity: 1.15,
    auroraColorA: 0x29f2c2,
    auroraColorB: 0x9b66ff,
    fogColor: 0x25496b,
    fogDensity: 0.00058,
    keyColor: 0xcceeff,
    keyIntensity: 2.35,
    hemiSky: 0x80d4f5,
    hemiGround: 0x2e5273,
    hemiIntensity: 2.1,
    rimColor: 0x52ffd8,
    rimIntensity: 1.45,
    iceBounceColor: 0x61cfff,
    iceBounceIntensity: 0.95,
    exposure: 1.18,
    cloudTint: 0x628fb0,
    iceGlow: 1.2,
    outlineColor: 0x0f2036,
    rimTint: 0x66ffdf,
    snowColor: 0xe6f6ff,
  },
  polar_dawn: {
    label: 'Polar Dawn',
    zenithColor: 0x1f497d,
    midSkyColor: 0x5e95c7,
    horizonColor: 0xf7bfa4,
    nadirColor: 0x3a6485,
    sunColor: 0xffe6cc,
    sunDir: [0.58, 0.22, -0.78],
    sunSize: 0.072,
    starIntensity: 0.15,
    auroraIntensity: 0.32,
    auroraColorA: 0x45f0cf,
    auroraColorB: 0xff9ec2,
    fogColor: 0x99b3cc,
    fogDensity: 0.00054,
    keyColor: 0xffe6d1,
    keyIntensity: 2.95,
    hemiSky: 0xcce8ff,
    hemiGround: 0x617d9c,
    hemiIntensity: 2.15,
    rimColor: 0xffc7a6,
    rimIntensity: 1.25,
    iceBounceColor: 0x80d4ff,
    iceBounceIntensity: 0.8,
    exposure: 1.08,
    cloudTint: 0xe3cad1,
    iceGlow: 0.95,
    outlineColor: 0x1d3147,
    rimTint: 0xffd0b0,
    snowColor: 0xfff5f0,
  },
  arctic_day: {
    label: 'Arctic Day',
    zenithColor: 0x1c69b5,
    midSkyColor: 0x5da9e6,
    horizonColor: 0xd4f0ff,
    nadirColor: 0x4c8ab8,
    sunColor: 0xffffff,
    sunDir: [0.42, 0.56, -0.71],
    sunSize: 0.06,
    starIntensity: 0.0,
    auroraIntensity: 0.0,
    auroraColorA: 0x45e6cc,
    auroraColorB: 0x88bfff,
    fogColor: 0xaed9f2,
    fogDensity: 0.00046,
    keyColor: 0xfffdf7,
    keyIntensity: 3.15,
    hemiSky: 0xe6f6ff,
    hemiGround: 0x739cc2,
    hemiIntensity: 2.35,
    rimColor: 0x8ae8ff,
    rimIntensity: 1.0,
    iceBounceColor: 0x8cdbff,
    iceBounceIntensity: 0.75,
    exposure: 1.0,
    cloudTint: 0xf2faff,
    iceGlow: 0.82,
    outlineColor: 0x1e3f5e,
    rimTint: 0x9ceeff,
    snowColor: 0xffffff,
  },
  whiteout_dusk: {
    label: 'Storm Dusk',
    zenithColor: 0x192b40,
    midSkyColor: 0x3b5873,
    horizonColor: 0x89a8ba,
    nadirColor: 0x263f54,
    sunColor: 0xd6f0ff,
    sunDir: [-0.62, 0.25, -0.74],
    sunSize: 0.056,
    starIntensity: 0.28,
    auroraIntensity: 0.78,
    auroraColorA: 0x36f5e5,
    auroraColorB: 0x5c9eff,
    fogColor: 0x5d798f,
    fogDensity: 0.00092,
    keyColor: 0xd6edff,
    keyIntensity: 2.15,
    hemiSky: 0xa8c8db,
    hemiGround: 0x47657a,
    hemiIntensity: 2.1,
    rimColor: 0x45f5dc,
    rimIntensity: 1.5,
    iceBounceColor: 0x62d9f2,
    iceBounceIntensity: 0.9,
    exposure: 1.15,
    cloudTint: 0x7a96ab,
    iceGlow: 1.15,
    outlineColor: 0x172b3b,
    rimTint: 0x6bf0e6,
    snowColor: 0xdbf0ff,
  },
};

export interface GlacierSkyRig {
  skyMesh: THREE.Mesh;
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  iceFillLight: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  applyMood: (mood: GlacierMood, renderer: THREE.WebGLRenderer) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const GLACIER_SKY_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GLACIER_SKY_FRAG = `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uSunSize;
  uniform float uStars;
  uniform float uAurora;
  uniform vec3 uAuroraA;
  uniform vec3 uAuroraB;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 41.32);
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
      col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, y));
      col = mix(col, uZenith, smoothstep(0.24, 0.88, y));
    } else {
      col = mix(uHorizon, uNadir, smoothstep(0.0, -0.45, y));
    }

    // Crisp shimmering glacial horizon ice-blink band
    float iceBlink = exp(-abs(y - 0.015) * 11.0);
    col += mix(uHorizon, vec3(0.76, 0.94, 1.0), 0.5) * iceBlink * 0.22;

    // Animated flowing Aurora Borealis ribbon curtains!
    if (uAurora > 0.02 && y > 0.05) {
      float ang = atan(d.z, d.x);
      float band1 = sin(ang * 3.0 + y * 5.2 + uTime * 0.28 + vnoise(vec2(ang * 2.2, uTime * 0.08)) * 2.4);
      float curtain1 = smoothstep(0.35, 0.95, 0.5 + 0.5 * band1);
      float stria1 = 0.55 + 0.45 * vnoise(vec2(ang * 22.0 + uTime * 0.35, y * 4.0));
      float hMask1 = smoothstep(0.06, 0.24, y) * (1.0 - smoothstep(0.46, 0.82, y));

      float band2 = sin(ang * 4.0 - y * 6.5 - uTime * 0.21 + 1.8);
      float curtain2 = smoothstep(0.45, 0.98, 0.5 + 0.5 * band2);
      float hMask2 = smoothstep(0.14, 0.32, y) * (1.0 - smoothstep(0.56, 0.88, y));

      vec3 aCol1 = mix(uAuroraA, uAuroraB, smoothstep(0.16, 0.62, y));
      vec3 aCol2 = mix(uAuroraB, uAuroraA, smoothstep(0.20, 0.55, y));
      col += aCol1 * curtain1 * stria1 * hMask1 * uAurora * 0.52;
      col += aCol2 * curtain2 * stria1 * hMask2 * uAurora * 0.30;
    }

    // Crisp sun/moon halo disc with ice-dog parhelion ring
    vec3 sd = normalize(uSunDir);
    float sunDot = max(0.0, dot(d, sd));
    col += uSunColor * (pow(sunDot, 7.0) * 0.30 + pow(sunDot, 36.0) * 0.34);

    float discDist = length(d - sd);
    float halo22 = (1.0 - smoothstep(0.008, 0.022, abs(discDist - uSunSize * 2.1))) * 0.22;
    col += uSunColor * halo22;
    float disc = 1.0 - smoothstep(uSunSize * 0.78, uSunSize * 1.02, discDist);
    col = mix(col, mix(uSunColor, vec3(1.0), 0.55) * 1.32, disc);

    // Crisp twinkling polar stars
    if (uStars > 0.01 && y > 0.05) {
      vec3 cell = floor(d * 118.0);
      vec3 frac = fract(d * 118.0) - 0.5;
      float rnd = hash31(cell);
      if (rnd > 0.984) {
        float dist = length(frac);
        float starSize = 0.14 + fract(rnd * 43.1) * 0.15;
        float core = 1.0 - smoothstep(starSize * 0.25, starSize, dist);
        float twinkle = 0.68 + 0.32 * sin(uTime * (1.7 + fract(rnd * 11.0) * 2.0) + rnd * 90.0);
        col += vec3(0.92, 0.97, 1.0) * uStars * smoothstep(0.05, 0.3, y) * twinkle * core * 0.9;
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createGlacierSkyAndLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  initialMood: GlacierMood
): GlacierSkyRig {
  const m = GLACIER_MOODS[initialMood];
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
      uAurora: { value: m.auroraIntensity },
      uAuroraA: { value: new THREE.Color(m.auroraColorA) },
      uAuroraB: { value: new THREE.Color(m.auroraColorB) },
      uTime: { value: 0 },
    },
    vertexShader: GLACIER_SKY_VERT,
    fragmentShader: GLACIER_SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'GlacierSkyDome';
  scene.add(skyMesh);

  const fog = new THREE.FogExp2(m.fogColor, m.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(m.fogColor);

  const hemiLight = new THREE.HemisphereLight(m.hemiSky, m.hemiGround, m.hemiIntensity);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(m.keyColor, m.keyIntensity);
  keyLight.position.set(m.sunDir[0] * 500, m.sunDir[1] * 500 + 220, m.sunDir[2] * 500);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(m.rimColor, m.rimIntensity);
  rimLight.position.set(-m.sunDir[0] * 420, 180, -m.sunDir[2] * 420);
  scene.add(rimLight);

  const iceFillLight = new THREE.DirectionalLight(m.iceBounceColor, m.iceBounceIntensity);
  iceFillLight.position.set(0, -160, 40);
  scene.add(iceFillLight);

  const applyMood = (mood: GlacierMood, r: THREE.WebGLRenderer) => {
    const cfg = GLACIER_MOODS[mood];
    skyMat.uniforms.uZenith.value.setHex(cfg.zenithColor);
    skyMat.uniforms.uMid.value.setHex(cfg.midSkyColor);
    skyMat.uniforms.uHorizon.value.setHex(cfg.horizonColor);
    skyMat.uniforms.uNadir.value.setHex(cfg.nadirColor);
    skyMat.uniforms.uSunColor.value.setHex(cfg.sunColor);
    skyMat.uniforms.uSunDir.value.set(...cfg.sunDir).normalize();
    skyMat.uniforms.uSunSize.value = cfg.sunSize;
    skyMat.uniforms.uStars.value = cfg.starIntensity;
    skyMat.uniforms.uAurora.value = cfg.auroraIntensity;
    skyMat.uniforms.uAuroraA.value.setHex(cfg.auroraColorA);
    skyMat.uniforms.uAuroraB.value.setHex(cfg.auroraColorB);

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    scene.background = new THREE.Color(cfg.fogColor);

    keyLight.color.setHex(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    keyLight.position.set(cfg.sunDir[0] * 500, cfg.sunDir[1] * 500 + 220, cfg.sunDir[2] * 500);

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(-cfg.sunDir[0] * 420, 180, -cfg.sunDir[2] * 420);

    iceFillLight.color.setHex(cfg.iceBounceColor);
    iceFillLight.intensity = cfg.iceBounceIntensity;

    r.toneMappingExposure = cfg.exposure;
  };

  applyMood(initialMood, renderer);

  return {
    skyMesh,
    keyLight,
    hemiLight,
    rimLight,
    iceFillLight,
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
