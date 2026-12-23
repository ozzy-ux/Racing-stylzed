import * as THREE from 'three';
import { createSeededRandom, fbm2D } from './seededRandom';

/**
 * Shared procedural toolkit for the Whimsical / Wonky Stylized art direction.
 * Builds asymmetric, leaning, tapered, vertex-warped faceted meshes, seamless
 * inverted-hull ink outlines, soft cel-shaded toon materials, and vertical
 * vertex-color gradients so every landmark looks hand-sculpted.
 */

export interface WonkyWarpOptions {
  /** Seed for deterministic organic wobble */
  seed?: number;
  /** Asymmetric horizontal lean per unit Y (x slope, z slope) */
  leanX?: number;
  leanZ?: number;
  /** Twist around Y axis (radians per unit Y) */
  twistY?: number;
  /** Multiply X/Z by lerp(1, taperTop, yNorm). >1 creates playful inverse-taper! */
  taperTop?: number;
  /** Slight curve bowing along X (quadratic in yNorm) */
  bowX?: number;
  /** Slight curve bowing along Z (quadratic in yNorm) */
  bowZ?: number;
  /** Diagonal slant cutting the roof/top plane higher on one side */
  slantY?: number;
  /** Slant direction in radians on XZ plane */
  slantAngle?: number;
  /** Random vertex wobble amplitude in local units */
  jitter?: number;
  /** Frequency for noise wobble */
  jitterFreq?: number;
  /** Pin bottom vertices (yNorm near 0) so objects always sit flush on the ground */
  pinBottom?: boolean;
  /** Optional non-uniform asymmetric flare on top vs bottom */
  asymScaleX?: number;
  asymScaleZ?: number;
}

/**
 * Returns a smooth 3-band toon ramp DataTexture (bright highlight, soft mid,
 * luminous shadow) so stylized lighting reads crisply without dead black faces.
 */
export function createToonGradientMap(steps: number[] = [118, 186, 255]): THREE.DataTexture {
  const width = steps.length;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const v = Math.max(0, Math.min(255, Math.round(steps[i])));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a stylized cel-shaded vertex-color material with subtle painted Fresnel
 * rim tint and optional emissive glow injection (keeping WebGL / SwiftShader fast).
 */
export function createStylizedMaterial(options: {
  gradientMap?: THREE.DataTexture;
  vertexColors?: boolean;
  color?: number;
  side?: THREE.Side;
  glowIntensity?: { value: number };
  rimColor?: { value: THREE.Color };
  rimStrength?: { value: number };
}): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({
    vertexColors: options.vertexColors ?? true,
    color: options.color ?? 0xffffff,
    gradientMap: options.gradientMap ?? null,
    side: options.side ?? THREE.FrontSide,
  });

  if (options.glowIntensity || (options.rimColor && options.rimStrength)) {
    mat.onBeforeCompile = (shader) => {
      let header = '';
      if (options.glowIntensity) {
        shader.uniforms.uGlowIntensity = options.glowIntensity;
        header += 'uniform float uGlowIntensity;\n';
      }
      if (options.rimColor && options.rimStrength) {
        shader.uniforms.uRimColor = options.rimColor;
        shader.uniforms.uRimStrength = options.rimStrength;
        header += 'uniform vec3 uRimColor;\nuniform float uRimStrength;\n';
      }
      shader.fragmentShader = header + shader.fragmentShader;

      let inject = '#include <emissivemap_fragment>\n';
      if (options.glowIntensity) {
        inject += 'totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity;\n';
      }
      if (options.rimColor && options.rimStrength) {
        inject += `
          float styRim = pow(1.0 - max(0.0, dot(normalize(vNormal), normalize(vViewPosition))), 3.0);
          totalEmissiveRadiance += uRimColor * styRim * uRimStrength;
        `;
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', inject);
    };
  }
  return mat;
}

/**
 * Warps a BufferGeometry into an asymmetric, leaning, twisted, tapered stylized
 * shape while keeping bottom-anchored vertices grounded if `pinBottom` is true.
 * Returns a fresh non-indexed flat-shaded geometry with recomputed vertex normals.
 */
export function warpWonkyGeometry(
  source: THREE.BufferGeometry,
  opts: WonkyWarpOptions = {},
  flatShade = true
): THREE.BufferGeometry {
  const geom = source.index && flatShade ? source.toNonIndexed() : source.clone();
  geom.computeBoundingBox();
  const box = geom.boundingBox!;
  const minY = box.min.y;
  const height = Math.max(0.001, box.max.y - box.min.y);

  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const seed = opts.seed ?? 1337;
  const leanX = opts.leanX ?? 0;
  const leanZ = opts.leanZ ?? 0;
  const twistY = opts.twistY ?? 0;
  const taperTop = opts.taperTop ?? 1;
  const bowX = opts.bowX ?? 0;
  const bowZ = opts.bowZ ?? 0;
  const slantY = opts.slantY ?? 0;
  const slantAngle = opts.slantAngle ?? 0;
  const slantDirX = Math.cos(slantAngle);
  const slantDirZ = Math.sin(slantAngle);
  const jitter = opts.jitter ?? 0;
  const jFreq = opts.jitterFreq ?? 0.35;
  const pinBottom = opts.pinBottom ?? true;
  const asymX = opts.asymScaleX ?? 1;
  const asymZ = opts.asymScaleZ ?? 1;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const yNorm = Math.max(0, Math.min(1, (y - minY) / height));
    const pin = pinBottom ? Math.min(1, yNorm * 2.5) : 1;

    // Asymmetric width flare (e.g. wider house roof, narrower base!)
    const scaleF = THREE.MathUtils.lerp(1, taperTop, yNorm);
    x *= scaleF * (x >= 0 ? asymX : 1);
    z *= scaleF * (z >= 0 ? asymZ : 1);

    // Twist around Y
    if (twistY !== 0) {
      const a = twistY * (y - minY) * pin;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      const rx = x * cs - z * sn;
      const rz = x * sn + z * cs;
      x = rx;
      z = rz;
    }

    // Playful lean & bow
    const yRel = y - minY;
    const bowFactor = Math.sin(yNorm * Math.PI);
    x += leanX * yRel + bowX * bowFactor;
    z += leanZ * yRel + bowZ * bowFactor;

    // Slant roof/top taller on one side, shorter on the opposite side
    if (slantY !== 0) {
      y += (x * slantDirX + z * slantDirZ) * slantY * yNorm;
    }

    // Quantize-free deterministic vertex wobble (continuous across coincident corners)
    if (jitter > 0) {
      const qx = Math.round(x * 100) * 0.01;
      const qy = Math.round(y * 100) * 0.01;
      const qz = Math.round(z * 100) * 0.01;
      const nx = fbm2D(qx * jFreq + qz * jFreq * 0.7, qy * jFreq + seed * 0.13, 2, seed) * 2 - 1;
      const ny = fbm2D(qy * jFreq + qx * jFreq * 0.5, qz * jFreq + seed * 0.37, 2, seed + 19) * 2 - 1;
      const nz = fbm2D(qz * jFreq + qy * jFreq * 0.6, qx * jFreq + seed * 0.71, 2, seed + 47) * 2 - 1;
      x += nx * jitter * pin;
      y += ny * jitter * 0.55 * pin;
      z += nz * jitter * pin;
    }

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Stamps per-vertex RGB colors with a smooth vertical gradient (dark/cool base
 * to bright/warm top), plus optional facet tint jitter for painted low-poly charm.
 */
export function applyVertexGradient(
  geom: THREE.BufferGeometry,
  bottomHex: number,
  midHex: number,
  topHex: number,
  options?: { jitter?: number; seed?: number; directionalWarmth?: number }
): THREE.BufferGeometry {
  geom.computeBoundingBox();
  const box = geom.boundingBox!;
  const minY = box.min.y;
  const spanY = Math.max(0.001, box.max.y - box.min.y);

  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const norm = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  const cBot = new THREE.Color(bottomHex);
  const cMid = new THREE.Color(midHex);
  const cTop = new THREE.Color(topHex);
  const cOut = new THREE.Color();
  const jitter = options?.jitter ?? 0.04;
  const warmth = options?.directionalWarmth ?? 0.08;
  const rng = createSeededRandom(options?.seed ?? 917);

  let faceJitter = 0;
  for (let i = 0; i < count; i++) {
    if (i % 3 === 0) {
      faceJitter = (rng() - 0.5) * jitter * 2;
    }
    const yNorm = Math.max(0, Math.min(1, (pos.getY(i) - minY) / spanY));
    if (yNorm < 0.5) {
      cOut.copy(cBot).lerp(cMid, yNorm * 2);
    } else {
      cOut.copy(cMid).lerp(cTop, (yNorm - 0.5) * 2);
    }

    // Subtle upward-facing facet brightness lift so sculpted planes pop cleanly
    let lift = 1 + faceJitter;
    if (norm && warmth !== 0) {
      lift += norm.getY(i) * warmth;
    }
    cOut.multiplyScalar(Math.max(0.25, lift));

    colors[i * 3] = cOut.r;
    colors[i * 3 + 1] = cOut.g;
    colors[i * 3 + 2] = cOut.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

/**
 * Stamps a solid uniform vertex color onto a geometry (with optional per-face
 * hand-painted tint jitter) so it can merge cleanly into vertex-colored batches.
 */
export function applySolidVertexColor(
  geom: THREE.BufferGeometry,
  hex: number,
  jitter = 0.035,
  seed = 41
): THREE.BufferGeometry {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const base = new THREE.Color(hex);
  const c = new THREE.Color();
  const rng = createSeededRandom(seed);
  let faceJ = 0;
  for (let i = 0; i < count; i++) {
    if (i % 3 === 0) faceJ = (rng() - 0.5) * jitter * 2;
    c.copy(base).multiplyScalar(Math.max(0.2, 1 + faceJ));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

/**
 * Normalizes a geometry to non-indexed with position, normal, and color attributes
 * (stripping uv/tangent mismatches) so `mergeGeometries` never returns null.
 */
export function prepForVertexBatch(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('color')) {
    applySolidVertexColor(g, 0xffffff, 0, 1);
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'color') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Builds a crack-free inverted-hull ink outline geometry from a flat-shaded or
 * indexed source geometry by welding coincident vertex normals before extruding.
 */
export function createSmoothOutlineGeometry(
  source: THREE.BufferGeometry,
  thickness: number
): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  g.computeVertexNormals();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;

  // Weld averaged unit normals per spatial position (robust tolerance prevents corner splitting on warped meshes)
  const avgMap = new Map<string, [number, number, number]>();
  const keyAt = (i: number) =>
    `${Math.round(pos.getX(i) * 50)}_${Math.round(pos.getY(i) * 50)}_${Math.round(pos.getZ(i) * 50)}`;

  const keys = new Array<string>(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const key = keyAt(i);
    keys[i] = key;
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-5) continue;
    const ux = nx / nLen;
    const uy = ny / nLen;
    const uz = nz / nLen;
    const acc = avgMap.get(key);
    if (acc) {
      acc[0] += ux;
      acc[1] += uy;
      acc[2] += uz;
    } else {
      avgMap.set(key, [ux, uy, uz]);
    }
  }

  for (let i = 0; i < pos.count; i++) {
    const acc = avgMap.get(keys[i]);
    if (!acc) continue;
    const len = Math.hypot(acc[0], acc[1], acc[2]);
    if (len < 1e-5) continue;
    pos.setXYZ(
      i,
      pos.getX(i) + (acc[0] / len) * thickness,
      pos.getY(i) + (acc[1] / len) * thickness,
      pos.getZ(i) + (acc[2] / len) * thickness
    );
  }
  pos.needsUpdate = true;

  // Strip extra attributes to keep outline memory ultra-light
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position') g.deleteAttribute(key);
  }
  return g;
}

/**
 * Generates an asymmetric, crooked faceted crystal prism spire anchored at y = 0.
 */
export function buildStylizedCrystalSpireGeom(
  radius: number,
  height: number,
  sides: number,
  palette: { base: number; mid: number; tip: number },
  seed: number,
  leanX: number,
  leanZ: number
): THREE.BufferGeometry {
  const rng = createSeededRandom(seed);
  // 2-stage body (tapered faceted prism) + skewed oblique sharp crown pyramid
  const bodyH = height * 0.68;
  const tipH = height * 0.34;
  const body = new THREE.CylinderGeometry(radius * 0.72, radius * 1.0, bodyH, sides, 2, false);
  body.translate(0, bodyH * 0.5, 0);

  const tip = new THREE.ConeGeometry(radius * 0.72, tipH, sides, 1, false);
  // Tilt the crown apex asymmetrically for that hand-carved crystal silhouette
  tip.translate(0, tipH * 0.5, 0);
  const tipPos = tip.getAttribute('position') as THREE.BufferAttribute;
  const skewX = (rng() - 0.5) * radius * 0.55;
  const skewZ = (rng() - 0.5) * radius * 0.55;
  for (let i = 0; i < tipPos.count; i++) {
    if (tipPos.getY(i) > tipH * 0.85) {
      tipPos.setX(i, tipPos.getX(i) + skewX);
      tipPos.setZ(i, tipPos.getZ(i) + skewZ);
    }
  }
  tipPos.needsUpdate = true;
  tip.translate(0, bodyH - 0.04, 0);

  const bNon = body.toNonIndexed();
  const tNon = tip.toNonIndexed();
  body.dispose();
  tip.dispose();

  const bPos = bNon.getAttribute('position') as THREE.BufferAttribute;
  const tPos = tNon.getAttribute('position') as THREE.BufferAttribute;
  const merged = new Float32Array((bPos.count + tPos.count) * 3);
  merged.set(bPos.array as Float32Array, 0);
  merged.set(tPos.array as Float32Array, bPos.count * 3);
  bNon.dispose();
  tNon.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(merged, 3));

  const warped = warpWonkyGeometry(geom, {
    seed,
    leanX,
    leanZ,
    twistY: (rng() - 0.5) * 0.14,
    jitter: radius * 0.12,
    jitterFreq: 0.65,
    pinBottom: true,
  });
  geom.dispose();
  applyVertexGradient(warped, palette.base, palette.mid, palette.tip, {
    jitter: 0.06,
    seed: seed + 13,
    directionalWarmth: 0.12,
  });
  return warped;
}
