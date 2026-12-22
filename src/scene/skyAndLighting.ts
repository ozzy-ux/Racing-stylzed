import * as THREE from 'three';
import { WORLD_SCALE } from './trackMath';

export type LightingMood = 'twilight' | 'daybreak' | 'starlight' | 'rainforest';

interface MoodConfig {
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
  exposure: number;
  cloudTint: number;
  crystalEmissive: number;
  waterfallGlow: number;
  outlineColor: number;
  rimTint: number;
}

export const LIGHTING_MOODS: Record<LightingMood, MoodConfig> = {
  twilight: {
    label: 'Twilight',
    zenithColor: 0x1e1d52,
    midSkyColor: 0x5c3e80,
    horizonColor: 0xf4a29a,
    nadirColor: 0x2e2a5c,
    sunColor: 0xffe0ad,
    sunDir: [-0.58, 0.26, -0.77],
    sunSize: 0.068,
    starIntensity: 0.72,
    fogColor: 0x8d6c99,
    fogDensity: 0.00088 / WORLD_SCALE,
    keyColor: 0xffd09e,
    keyIntensity: 2.85,
    hemiSky: 0xd6d2ff,
    hemiGround: 0x7b5687,
    hemiIntensity: 2.25,
    rimColor: 0x80f0ff,
    rimIntensity: 1.45,
    exposure: 1.18,
    cloudTint: 0xffd9de,
    crystalEmissive: 0.92,
    waterfallGlow: 1.08,
    outlineColor: 0x3b2a4d,
    rimTint: 0xffb3c6,
  },
  daybreak: {
    label: 'Daybreak',
    zenithColor: 0x1e60b8,
    midSkyColor: 0x56b2ed,
    horizonColor: 0xffe0a8,
    nadirColor: 0x8ac9e8,
    sunColor: 0xfff5cc,
    sunDir: [0.55, 0.36, -0.75],
    sunSize: 0.064,
    starIntensity: 0.0,
    fogColor: 0xb5def2,
    fogDensity: 0.00078 / WORLD_SCALE,
    keyColor: 0xfff0c2,
    keyIntensity: 3.1,
    hemiSky: 0xdbf1ff,
    hemiGround: 0x80a88e,
    hemiIntensity: 2.2,
    rimColor: 0x9cf2ff,
    rimIntensity: 1.15,
    exposure: 1.08,
    cloudTint: 0xfff6eb,
    crystalEmissive: 0.78,
    waterfallGlow: 0.98,
    outlineColor: 0x3a4d66,
    rimTint: 0xfff1c4,
  },
  starlight: {
    label: 'Starlight',
    zenithColor: 0x0a102e,
    midSkyColor: 0x1d2d66,
    horizonColor: 0x2f6c8f,
    nadirColor: 0x121d3d,
    sunColor: 0xdaf2ff,
    sunDir: [-0.48, 0.46, -0.74],
    sunSize: 0.058,
    starIntensity: 1.0,
    fogColor: 0x1c3a5e,
    fogDensity: 0.00098 / WORLD_SCALE,
    keyColor: 0xb8dcff,
    keyIntensity: 2.15,
    hemiSky: 0x8cb8ff,
    hemiGround: 0x3b4975,
    hemiIntensity: 2.05,
    rimColor: 0x52f2ff,
    rimIntensity: 1.65,
    exposure: 1.24,
    cloudTint: 0x6f8ec2,
    crystalEmissive: 1.18,
    waterfallGlow: 1.32,
    outlineColor: 0x1a2747,
    rimTint: 0x62f2ff,
  },
  rainforest: {
    label: 'Rainforest',
    zenithColor: 0x123836,
    midSkyColor: 0x256b60,
    horizonColor: 0x9ad1ac,
    nadirColor: 0x194238,
    sunColor: 0xeaffcf,
    sunDir: [-0.36, 0.42, -0.83],
    sunSize: 0.072,
    starIntensity: 0.12,
    fogColor: 0x4b8773,
    fogDensity: 0.00108 / WORLD_SCALE,
    keyColor: 0xfff2c7,
    keyIntensity: 2.75,
    hemiSky: 0xaef5d8,
    hemiGround: 0x2c5c3e,
    hemiIntensity: 2.25,
    rimColor: 0x64f7c8,
    rimIntensity: 1.55,
    exposure: 1.12,
    cloudTint: 0xbce3d0,
    crystalEmissive: 1.05,
    waterfallGlow: 1.28,
    outlineColor: 0x203d38,
    rimTint: 0x8ef5c8,
  },
};

export interface SkyAndLightingRig {
  skyMesh: THREE.Mesh;
  keyLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  applyMood: (mood: LightingMood, renderer: THREE.WebGLRenderer) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const SKY_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uSunSize;
  uniform float uStars;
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

    // Painterly multi-stop sky gradient with subtle warm horizon sweep
    vec3 col;
    if (y >= 0.0) {
      float tMid = smoothstep(0.0, 0.30, y);
      float tZen = smoothstep(0.24, 0.92, y);
      col = mix(uHorizon, uMid, tMid);
      col = mix(col, uZenith, tZen);
    } else {
      float tNad = smoothstep(0.0, -0.45, y);
      col = mix(uHorizon, uNadir, tNad);
    }

    // Whimsical painted cloud swirls arcing gently across the upper dome
    if (y > 0.01) {
      float ang = atan(d.z, d.x);
      vec2 swirlUv = vec2(ang * 2.2 + sin(y * 8.0 + uTime * 0.018) * 0.55 + uTime * 0.008, y * 5.0);
      float w1 = vnoise(swirlUv * vec2(2.4, 1.6));
      float w2 = vnoise(swirlUv * vec2(5.2, 3.0) + 4.1);
      float ribbon = smoothstep(0.54, 0.78, w1 * 0.65 + w2 * 0.35);
      float bandMask = smoothstep(0.02, 0.14, y) * (1.0 - smoothstep(0.55, 0.88, y));
      vec3 swirlCol = mix(uHorizon, uSunColor, 0.45);
      col = mix(col, swirlCol, ribbon * bandMask * 0.24);
    }

    // Soft atmospheric halo + stylized storybook concentric sun/moon rings
    vec3 sd = normalize(uSunDir);
    float sunDot = max(0.0, dot(d, sd));
    float halo = pow(sunDot, 7.0) * 0.38 + pow(sunDot, 36.0) * 0.30;
    col += uSunColor * halo;

    float discDist = length(d - sd);
    // Concentric stylized storybook halo rings around the sun/moon
    float ringA = (1.0 - smoothstep(0.008, 0.022, abs(discDist - uSunSize * 1.55))) * 0.22;
    float ringB = (1.0 - smoothstep(0.006, 0.018, abs(discDist - uSunSize * 2.25))) * 0.11;
    col += uSunColor * (ringA + ringB);

    // Crisp smooth painterly sun/moon disc with subtle golden core
    float outerDisc = 1.0 - smoothstep(uSunSize * 0.90, uSunSize * 1.04, discDist);
    float innerDisc = 1.0 - smoothstep(uSunSize * 0.45, uSunSize * 0.65, discDist);
    col = mix(col, uSunColor * 1.25, outerDisc);
    col = mix(col, vec3(1.0, 0.98, 0.92) * 1.4, innerDisc * 0.65);

    // Round twinkling storybook stars (twilight, starlight, subtle rainforest sparkles)
    if (uStars > 0.01 && y > 0.04) {
      vec3 cell = floor(d * 115.0);
      vec3 frac = fract(d * 115.0) - 0.5;
      float rnd = hash31(cell);
      if (rnd > 0.985) {
        float dist = length(frac);
        float starSize = 0.14 + fract(rnd * 37.3) * 0.16;
        float core = 1.0 - smoothstep(starSize * 0.25, starSize, dist);
        // Playful 4-point sparkle cross on the brightest stars
        float crossH = (1.0 - smoothstep(0.03, 0.08, abs(frac.y))) * (1.0 - smoothstep(0.1, 0.45, abs(frac.x)));
        float crossV = (1.0 - smoothstep(0.03, 0.08, abs(frac.x))) * (1.0 - smoothstep(0.1, 0.45, abs(frac.y)));
        float sparkle = rnd > 0.996 ? max(core, (crossH + crossV) * 0.55) : core;
        float twinkle = 0.62 + 0.38 * sin(uTime * (1.8 + fract(rnd * 13.0) * 2.2) + rnd * 120.0);
        float horizonFade = smoothstep(0.04, 0.32, y);
        col += vec3(0.95, 0.97, 1.0) * uStars * horizonFade * twinkle * sparkle * 0.95;
      }
    }

    // Sweeping whimsical aurora ribbon at high twilight / starlight skies
    if (uStars > 0.55 && y > 0.08 && y < 0.58) {
      float wave = sin(d.x * 4.5 + uTime * 0.14) * 0.11 + sin(d.z * 6.5 - uTime * 0.09) * 0.07;
      float band = smoothstep(0.17, 0.0, abs(y - 0.31 + wave));
      vec3 aurCol = mix(vec3(0.14, 0.85, 0.82), vec3(0.68, 0.38, 0.95), 0.5 + 0.5 * sin(d.x * 3.0 + uTime * 0.06));
      col += aurCol * band * 0.25 * uStars;
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createSkyAndLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  _isSoftwareGl: boolean,
  initialMood: LightingMood
): SkyAndLightingRig {
  const m = LIGHTING_MOODS[initialMood];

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
      uTime: { value: 0 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'SkyDome';
  scene.add(skyMesh);

  const fog = new THREE.FogExp2(m.fogColor, m.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(m.fogColor);

  // Warm/cool 3-point stylized sky lighting rig
  const hemiLight = new THREE.HemisphereLight(m.hemiSky, m.hemiGround, m.hemiIntensity);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(m.keyColor, m.keyIntensity);
  keyLight.position.set(m.sunDir[0] * 450, m.sunDir[1] * 450 + 180, m.sunDir[2] * 450);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(m.rimColor, m.rimIntensity);
  rimLight.position.set(-m.sunDir[0] * 360, 140, -m.sunDir[2] * 360);
  scene.add(rimLight);

  const applyMood = (mood: LightingMood, r: THREE.WebGLRenderer) => {
    const cfg = LIGHTING_MOODS[mood];
    skyMat.uniforms.uZenith.value.setHex(cfg.zenithColor);
    skyMat.uniforms.uMid.value.setHex(cfg.midSkyColor);
    skyMat.uniforms.uHorizon.value.setHex(cfg.horizonColor);
    skyMat.uniforms.uNadir.value.setHex(cfg.nadirColor);
    skyMat.uniforms.uSunColor.value.setHex(cfg.sunColor);
    skyMat.uniforms.uSunDir.value.set(...cfg.sunDir).normalize();
    skyMat.uniforms.uSunSize.value = cfg.sunSize;
    skyMat.uniforms.uStars.value = cfg.starIntensity;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    scene.background = new THREE.Color(cfg.fogColor);

    keyLight.color.setHex(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    keyLight.position.set(cfg.sunDir[0] * 450, cfg.sunDir[1] * 450 + 180, cfg.sunDir[2] * 450);

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(-cfg.sunDir[0] * 360, 140, -cfg.sunDir[2] * 360);

    r.toneMappingExposure = cfg.exposure;
  };

  applyMood(initialMood, renderer);

  return {
    skyMesh,
    keyLight,
    hemiLight,
    rimLight,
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
