import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BOOST_PADS,
  getTrackRampOffsetAt,
  isInTrackGap,
  sampleTrackArray,
  sampleTrackAt,
  TRACK_DECK_THICKNESS,
  TRACK_GAP_JUMP,
  TrackFrame,
  WORLD_SCALE,
  getTrackMetadata,
} from './trackMath';
import { ProceduralTextureSet } from './textures';
import { LIGHTING_MOODS, LightingMood } from './skyAndLighting';
import {
  applySolidVertexColor,
  applyVertexGradient,
  buildStylizedCrystalSpireGeom,
  createSmoothOutlineGeometry,
  createStylizedMaterial,
  createToonGradientMap,
  prepForVertexBatch,
  warpWonkyGeometry,
} from './stylizedGeo';

export interface TrackBuildResult {
  group: THREE.Group;
  emissiveMaterials: THREE.MeshLambertMaterial[];
  animatedCrystals: THREE.Object3D[];
  applyMood: (mood: LightingMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

function frameToMatrix(frame: TrackFrame, out = new THREE.Matrix4()): THREE.Matrix4 {
  const right = new THREE.Vector3(frame.binormal.x, frame.binormal.y, frame.binormal.z);
  const up = new THREE.Vector3(frame.normal.x, frame.normal.y, frame.normal.z);
  const back = new THREE.Vector3(-frame.tangent.x, -frame.tangent.y, -frame.tangent.z);
  out.makeBasis(right, up, back);
  out.setPosition(frame.position.x, frame.position.y, frame.position.z);
  return out;
}

const BOOST_PAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOOST_PAD_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  varying vec2 vUv;

  void main() {
    // Smooth painted forward-scrolling glowing chevrons (zero pixel blocks!)
    float distCenter = abs(vUv.x - 0.5) * 2.0;
    float scroll = fract(vUv.y * 3.5 - uTime * 2.8 + distCenter * 0.65);
    float chev = smoothstep(0.06, 0.22, scroll) * (1.0 - smoothstep(0.55, 0.72, scroll));
    float chevCore = smoothstep(0.24, 0.34, scroll) * (1.0 - smoothstep(0.45, 0.56, scroll));

    float border = smoothstep(0.82, 0.90, distCenter) * (1.0 - smoothstep(0.96, 1.0, distCenter));
    float innerMask = 1.0 - smoothstep(0.92, 1.0, distCenter);
    float endFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);

    vec3 baseCol = vec3(0.28, 0.16, 0.06);
    vec3 goldCol = vec3(1.0, 0.78, 0.24);
    vec3 aquaCol = vec3(0.28, 0.92, 0.88);
    float pulse = 0.88 + 0.12 * sin(uTime * 6.5 - vUv.y * 10.0);

    vec3 col = mix(baseCol, goldCol, chev * 0.95);
    col = mix(col, aquaCol, chevCore * 0.65);
    col = mix(col, vec3(1.0, 0.97, 0.88), border * 0.9 + chevCore * 0.35);
    col *= pulse * uGlow;

    float alpha = (0.42 * innerMask + chev * 0.58 * innerMask + border * 0.85) * endFade;
    if (alpha < 0.03) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const CRYSTAL_SHARD_PALETTES = [
  { base: 0x067494, mid: 0x22e0f5, tip: 0xc2fbff },
  { base: 0x5c1d96, mid: 0xb660ff, tip: 0xf4dcff },
  { base: 0xad1241, mid: 0xff4c75, tip: 0xffc2d1 },
  { base: 0x056b4c, mid: 0x1ad694, tip: 0x9effd6 },
  { base: 0x9e4b08, mid: 0xffaa1f, tip: 0xfff1a6 },
] as const;

function pushStyled(
  list: THREE.BufferGeometry[],
  geom: THREE.BufferGeometry,
  matrix?: THREE.Matrix4,
  outlineList?: THREE.BufferGeometry[],
  outlineThickness = 0
): void {
  const g = prepForVertexBatch(geom);
  if (matrix) g.applyMatrix4(matrix);
  list.push(g);
  if (outlineList && outlineThickness > 0) {
    outlineList.push(createSmoothOutlineGeometry(g, outlineThickness));
  }
  geom.dispose();
}

/**
 * Creates a stylized curved fern tuft geometry (4 arched blades fanning outward)
 * for lush rainforest roadside decor.
 */
function createFernTuftGeometry(): THREE.BufferGeometry {
  const blades: THREE.BufferGeometry[] = [];
  for (let b = 0; b < 5; b++) {
    const ang = (b / 5) * Math.PI * 2 + 0.25;
    const len = 1.65 + (b % 2) * 0.55;
    const blade = new THREE.ConeGeometry(0.46, len, 3, 2);
    blade.scale(1.0, 1.0, 0.24);
    blade.translate(0, len * 0.5, 0);
    const warped = warpWonkyGeometry(blade, {
      seed: 70 + b * 11,
      bowZ: 0.48,
      jitter: 0.08,
      pinBottom: true,
    });
    blade.dispose();
    warped.rotateX(0.72 + (b % 2) * 0.16);
    warped.rotateY(ang);
    blades.push(prepForVertexBatch(warped));
    warped.dispose();
  }
  const merged = mergeGeometries(blades, false)!;
  blades.forEach((b) => b.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds the 3.5 km floating sky race track with Whimsical / Wonky Stylized
 * architecture: asymmetric crooked Start/Finish towers, drooping scalloped
 * grandstands, alternating wonky crystal tunnel arches, curved shepherd's-hook
 * lanterns, twisted under-deck anchor pylons, and hand-painted flagstones.
 */
export function buildRaceTrack(textures: ProceduralTextureSet): TrackBuildResult {
  const group = new THREE.Group();
  group.name = 'RaceTrack';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const emissiveMaterials: THREE.MeshLambertMaterial[] = [];
  const animatedCrystals: THREE.Object3D[] = [];

  const toonGrad = createToonGradientMap([112, 186, 255]);
  const propGlowUniform = { value: 0.88 };
  const rimColorUniform = { value: new THREE.Color(0x8ef5c8) };
  const rimStrengthUniform = { value: 0.22 };

  const stylSolidMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    rimColor: rimColorUniform,
    rimStrength: rimStrengthUniform,
  });
  const stylGlowMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: propGlowUniform,
  });
  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x102826,
    side: THREE.BackSide,
  });
  materials.push(stylSolidMat, stylGlowMat, outlineMat);

  const meta = getTrackMetadata();
  const SEGMENTS = 1080;
  const CROSS_SEGS = 8;
  const frames = sampleTrackArray(SEGMENTS);
  const uvTileLength = 26;
  // Round to an exact integer repeat count so the closed loop wraps with zero seam at t = 0
  const totalV = Math.max(1, Math.round(meta.totalLengthMeters / uvTileLength));
  const deckTotalV = Math.max(1, Math.round(meta.totalLengthMeters / 16));

  const isGapSeg = (i: number): boolean => {
    const tMid = (i + 0.5) / SEGMENTS;
    return isInTrackGap(tMid);
  };

  // --- 1. Top Road Surface Ribbon (exact spline physics match!) ---
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUV: number[] = [];
  const roadIdx: number[] = [];
  const cols = CROSS_SEGS + 1;

  for (let i = 0; i <= SEGMENTS; i++) {
    const f = frames[i % SEGMENTS];
    const v = (i / SEGMENTS) * totalV;
    const rampY = getTrackRampOffsetAt(f.t);

    for (let c = 0; c <= CROSS_SEGS; c++) {
      const u = c / CROSS_SEGS;
      const offset = (u - 0.5) * f.width;
      roadPos.push(
        f.position.x + f.binormal.x * offset + f.normal.x * rampY,
        f.position.y + f.binormal.y * offset + f.normal.y * rampY,
        f.position.z + f.binormal.z * offset + f.normal.z * rampY
      );
      roadNorm.push(f.normal.x, f.normal.y, f.normal.z);
      roadUV.push(u, v);
    }

    if (i < SEGMENTS && !isGapSeg(i)) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let c = 0; c < CROSS_SEGS; c++) {
        const a = rowA + c;
        const b = rowA + c + 1;
        const d0 = rowB + c;
        const d1 = rowB + c + 1;
        roadIdx.push(a, b, d0, b, d1, d0);
      }
    }
  }

  const roadGeom = new THREE.BufferGeometry();
  roadGeom.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeom.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  roadGeom.setAttribute('uv', new THREE.Float32BufferAttribute(roadUV, 2));
  roadGeom.setIndex(roadIdx);
  roadGeom.computeVertexNormals();
  geometries.push(roadGeom);

  const roadMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: textures.roadAlbedo,
    bumpMap: textures.roadBump,
    bumpScale: 0.14,
    emissive: 0x9b9485,
    emissiveMap: textures.roadAlbedo,
    emissiveIntensity: 0.14,
  });
  materials.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeom, roadMat);
  roadMesh.name = 'TrackRoadSurface';
  group.add(roadMesh);

  // --- 2. Thick Trapezoidal Painted Deck Underside & Retaining Sides ---
  const dropY = TRACK_DECK_THICKNESS;
  const sidePos: number[] = [];
  const sideUV: number[] = [];
  const sideIdx: number[] = [];

  const addQuadStrip = (
    samplePair: (f: TrackFrame) => [THREE.Vector3, THREE.Vector3],
    uScale: number,
    flipWinding: boolean
  ) => {
    const startVert = sidePos.length / 3;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      pA.copy(a);
      pB.copy(b);
      sidePos.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
      const v = (i / SEGMENTS) * deckTotalV;
      sideUV.push(0, v, uScale, v);
      if (i < SEGMENTS && !isGapSeg(i)) {
        const i0 = startVert + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) {
          sideIdx.push(i0, i2, i1, i1, i2, i3);
        } else {
          sideIdx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  const makePt = (f: TrackFrame, right: number, up: number) => {
    const rampY = getTrackRampOffsetAt(f.t);
    const totalUp = up + rampY;
    return new THREE.Vector3(
      f.position.x + f.binormal.x * right + f.normal.x * totalUp,
      f.position.y + f.binormal.y * right + f.normal.y * totalUp,
      f.position.z + f.binormal.z * right + f.normal.z * totalUp
    );
  };

  const botHalf = (f: TrackFrame) => Math.max(3.2, f.width * 0.5 - 3.2);
  addQuadStrip((f) => [makePt(f, -f.width * 0.5, 0.0), makePt(f, -botHalf(f), -dropY)], 0.5, true);
  addQuadStrip((f) => [makePt(f, -botHalf(f), -dropY), makePt(f, botHalf(f), -dropY)], 2.0, true);
  addQuadStrip((f) => [makePt(f, botHalf(f), -dropY), makePt(f, f.width * 0.5, 0.0)], 0.5, true);

  const addEndCap = (f: TrackFrame, faceForward: boolean, extraDrop = 0) => {
    const hwTop = f.width * 0.5;
    const hwBot = botHalf(f);
    const rampLift = faceForward ? TRACK_GAP_JUMP.rampHeightMeters : 0;
    const tl = new THREE.Vector3(
      f.position.x + f.binormal.x * -hwTop + f.normal.x * rampLift,
      f.position.y + f.binormal.y * -hwTop + f.normal.y * rampLift,
      f.position.z + f.binormal.z * -hwTop + f.normal.z * rampLift
    );
    const tr = new THREE.Vector3(
      f.position.x + f.binormal.x * hwTop + f.normal.x * rampLift,
      f.position.y + f.binormal.y * hwTop + f.normal.y * rampLift,
      f.position.z + f.binormal.z * hwTop + f.normal.z * rampLift
    );
    const bl = new THREE.Vector3(
      f.position.x + f.binormal.x * -hwBot + f.normal.x * (-dropY - extraDrop),
      f.position.y + f.binormal.y * -hwBot + f.normal.y * (-dropY - extraDrop),
      f.position.z + f.binormal.z * -hwBot + f.normal.z * (-dropY - extraDrop)
    );
    const br = new THREE.Vector3(
      f.position.x + f.binormal.x * hwBot + f.normal.x * (-dropY - extraDrop),
      f.position.y + f.binormal.y * hwBot + f.normal.y * (-dropY - extraDrop),
      f.position.z + f.binormal.z * hwBot + f.normal.z * (-dropY - extraDrop)
    );
    const base = sidePos.length / 3;
    sidePos.push(tl.x, tl.y, tl.z, tr.x, tr.y, tr.z, bl.x, bl.y, bl.z, br.x, br.y, br.z);
    sideUV.push(0, 0, 1.5, 0, 0, 0.8, 1.5, 0.8);
    if (faceForward) {
      sideIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    } else {
      sideIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  };
  addEndCap(sampleTrackAt(TRACK_GAP_JUMP.gapStartT), true, 0.6);
  addEndCap(sampleTrackAt(TRACK_GAP_JUMP.gapEndT), false, 0.2);

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(sideUV, 2));
  deckGeom.setIndex(sideIdx);
  deckGeom.computeVertexNormals();
  geometries.push(deckGeom);

  const deckMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: textures.deckSideAlbedo,
    emissive: 0x9b8060,
    emissiveMap: textures.deckSideAlbedo,
    emissiveIntensity: 0.26,
  });
  materials.push(deckMat);

  const deckMesh = new THREE.Mesh(deckGeom, deckMat);
  deckMesh.name = 'TrackDeckBody';
  group.add(deckMesh);

  // --- 3. Continuous Glowing Side Energy Guardrails ---
  const railTimeUniform = { value: 0 };
  const cyanRailMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  cyanRailMat.userData.glowIntensity = { value: 0.92 };
  cyanRailMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = cyanRailMat.userData.glowIntensity;
    shader.uniforms.uTime = railTimeUniform;
    shader.vertexShader =
      'varying float vRailDist;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRailDist = uv.y;');
    shader.fragmentShader =
      'uniform float uGlowIntensity;\nuniform float uTime;\nvarying float vRailDist;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float railWave = pow(0.5 + 0.5 * sin(vRailDist * 0.42 - uTime * 6.5), 4.0);
        float railPulse = 0.62 + 0.95 * railWave;
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity * railPulse;`
      );
  };
  materials.push(cyanRailMat);
  emissiveMaterials.push(cyanRailMat);

  const amberRailMat = new THREE.MeshLambertMaterial({
    color: 0xfcd34d,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.35,
  });
  materials.push(amberRailMat);
  emissiveMaterials.push(amberRailMat);

  const railPosArr: number[] = [];
  const railColArr: number[] = [];
  const railUvArr: number[] = [];
  const railIdxArr: number[] = [];
  const railColCyan = new THREE.Color(0xfbbf24);
  const railColCoral = new THREE.Color(0xf97316);
  const railColApex = new THREE.Color(0xff3b5c);

  const addColoredQuadStrip = (
    posOut: number[],
    colOut: number[],
    idxOut: number[],
    samplePair: (f: TrackFrame) => [THREE.Vector3, THREE.Vector3],
    colorAt: (f: TrackFrame, i: number) => THREE.Color,
    flipWinding: boolean,
    predicate?: (f: TrackFrame) => boolean,
    uvOut?: number[]
  ) => {
    const startVert = posOut.length / 3;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      pA.copy(a);
      pB.copy(b);
      posOut.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
      const col = colorAt(f, i);
      colOut.push(col.r, col.g, col.b, col.r, col.g, col.b);
      if (uvOut) {
        const dist = (i / SEGMENTS) * meta.totalLengthMeters;
        uvOut.push(0, dist, 1, dist);
      }
      if (i < SEGMENTS && !isGapSeg(i) && (!predicate || predicate(f))) {
        const i0 = startVert + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) {
          idxOut.push(i0, i2, i1, i1, i2, i3);
        } else {
          idxOut.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  const railHalf = 0.14;
  const railYBot = -0.22;
  const railYTop = 0.02;
  const railColorFn = (f: TrackFrame, i: number) => {
    const absCurv = Math.abs(f.curvature);
    if (absCurv > 0.0165 / WORLD_SCALE) return railColApex;
    if (f.t >= TRACK_GAP_JUMP.rampStartT && f.t <= TRACK_GAP_JUMP.gapStartT) return railColApex;
    if (absCurv > 0.012 / WORLD_SCALE) return railColCoral;
    for (let look = 10; look <= 30; look += 5) {
      const fAhead = frames[(i + look) % SEGMENTS];
      const crestDrop = f.tangent.y - fAhead.tangent.y;
      if (Math.abs(fAhead.curvature) > 0.0145 / WORLD_SCALE || crestDrop > 0.075) {
        return railColCoral;
      }
    }
    return railColCyan;
  };

  for (const side of [-1, 1]) {
    // Shift energy rail outward so inner edge clears the road deck (eliminates edge z-fighting shimmer)
    addColoredQuadStrip(railPosArr, railColArr, railIdxArr, (f) => {
      const cx = side * (f.width * 0.5 + 0.16);
      return [makePt(f, cx - railHalf, railYTop), makePt(f, cx + railHalf, railYTop)];
    }, railColorFn, false, undefined, railUvArr);
    addColoredQuadStrip(railPosArr, railColArr, railIdxArr, (f) => {
      const cx = side * (f.width * 0.5 + 0.16);
      return [makePt(f, cx - railHalf, railYTop), makePt(f, cx - railHalf, railYBot)];
    }, railColorFn, true, undefined, railUvArr);
    addColoredQuadStrip(railPosArr, railColArr, railIdxArr, (f) => {
      const cx = side * (f.width * 0.5 + 0.16);
      return [makePt(f, cx + railHalf, railYBot), makePt(f, cx + railHalf, railYTop)];
    }, railColorFn, true, undefined, railUvArr);
  }

  const railRibbonGeom = new THREE.BufferGeometry();
  railRibbonGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPosArr, 3));
  railRibbonGeom.setAttribute('color', new THREE.Float32BufferAttribute(railColArr, 3));
  railRibbonGeom.setAttribute('uv', new THREE.Float32BufferAttribute(railUvArr, 2));
  railRibbonGeom.setIndex(railIdxArr);
  railRibbonGeom.computeVertexNormals();
  geometries.push(railRibbonGeom);
  const railsMesh = new THREE.Mesh(railRibbonGeom, cyanRailMat);
  railsMesh.name = 'TrackGuardrailEnergy';
  group.add(railsMesh);

  // --- 4. Instanced Curved Shepherd's-Hook Trackside Lanterns ---
  const hookCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.4, 0),
    new THREE.Vector3(0.32, 3.0, 0),
    new THREE.Vector3(0.18, 6.2, 0),
    new THREE.Vector3(-1.15, 6.65, 0),
    new THREE.Vector3(-1.45, 5.85, 0),
  ]);
  const hookPostGeom = new THREE.TubeGeometry(hookCurve, 10, 0.24, 5, false);
  const lanternBulbGeom = new THREE.OctahedronGeometry(0.92, 0);
  lanternBulbGeom.scale(0.82, 1.25, 0.82);
  geometries.push(hookPostGeom, lanternBulbGeom);

  const darkBronzeMat = new THREE.MeshToonMaterial({
    color: 0x4a3530,
    gradientMap: toonGrad,
  });
  materials.push(darkBronzeMat);

  const lampStride = 26;
  const lampCount = Math.ceil(SEGMENTS / lampStride) * 2;
  const lampPostsMesh = new THREE.InstancedMesh(hookPostGeom, darkBronzeMat, lampCount);
  const lampHeadsMesh = new THREE.InstancedMesh(lanternBulbGeom, amberRailMat, lampCount);

  const railMat4 = new THREE.Matrix4();
  const railQuat = new THREE.Quaternion();
  const railPos = new THREE.Vector3();
  const rightV = new THREE.Vector3();
  const upV = new THREE.Vector3();
  const fwdV = new THREE.Vector3();
  const basisM = new THREE.Matrix4();
  const flipYQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const lampQ = new THREE.Quaternion();

  let li = 0;
  for (let i = 0; i < SEGMENTS; i++) {
    const f = frames[i];
    if (isInTrackGap(f.t)) continue;
    const rampY = getTrackRampOffsetAt(f.t);
    const localHalfW = f.width * 0.5;
    rightV.set(f.binormal.x, f.binormal.y, f.binormal.z);
    upV.set(f.normal.x, f.normal.y, f.normal.z);
    fwdV.set(-f.tangent.x, -f.tangent.y, -f.tangent.z);
    basisM.makeBasis(rightV, upV, fwdV);
    railQuat.setFromRotationMatrix(basisM);

    if (i % lampStride === 0 && li + 1 < lampCount) {
      const tint = new THREE.Color(i % (lampStride * 2) === 0 ? 0xfbbf24 : 0xffe885);
      for (const side of [-1, 1]) {
        const ox = side * (localHalfW + 0.65);
        railPos.set(
          f.position.x + f.binormal.x * ox + f.normal.x * rampY,
          f.position.y + f.binormal.y * ox + f.normal.y * rampY,
          f.position.z + f.binormal.z * ox + f.normal.z * rampY
        );
        // Curve hook inward over shoulder!
        lampQ.copy(railQuat);
        if (side < 0) lampQ.multiply(flipYQuat);
        // Subtle playful alternating height variation on every other post
        const hScale = 0.92 + ((i / lampStride + (side > 0 ? 1 : 0)) % 3) * 0.1;
        railMat4.compose(railPos, lampQ, new THREE.Vector3(1, hScale, 1));
        lampPostsMesh.setMatrixAt(li, railMat4);

        const bulbIn = ox - side * 1.45;
        railPos.set(
          f.position.x + f.binormal.x * bulbIn + f.normal.x * (5.35 * hScale + rampY),
          f.position.y + f.binormal.y * bulbIn + f.normal.y * (5.35 * hScale + rampY),
          f.position.z + f.binormal.z * bulbIn + f.normal.z * (5.35 * hScale + rampY)
        );
        railMat4.compose(railPos, railQuat, new THREE.Vector3(1, 1, 1));
        lampHeadsMesh.setMatrixAt(li, railMat4);
        lampHeadsMesh.setColorAt(li, tint);
        li++;
      }
    }
  }
  lampPostsMesh.count = li;
  lampHeadsMesh.count = li;
  lampPostsMesh.instanceMatrix.needsUpdate = true;
  lampHeadsMesh.instanceMatrix.needsUpdate = true;
  if (lampHeadsMesh.instanceColor) lampHeadsMesh.instanceColor.needsUpdate = true;
  lampPostsMesh.computeBoundingSphere();
  lampHeadsMesh.computeBoundingSphere();
  group.add(lampPostsMesh, lampHeadsMesh);

  // --- 5. Start / Finish Line Road Decal ---
  const startFrame = sampleTrackAt(0.04);
  const startMat = new THREE.MeshBasicMaterial({
    map: textures.startGridDecal,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materials.push(startMat);
  const dSegL = 12;
  const dSegW = CROSS_SEGS;
  const decalPos: number[] = [];
  const decalUV: number[] = [];
  const decalIdx: number[] = [];
  const decalSpanT = 26 / meta.totalLengthMeters;
  for (let i = 0; i <= dSegL; i++) {
    const v = i / dSegL;
    const f = sampleTrackAt(0.04 + (v - 0.875) * decalSpanT);
    for (let c = 0; c <= dSegW; c++) {
      const u = c / dSegW;
      const ox = (u - 0.5) * f.width;
      decalPos.push(
        f.position.x + f.binormal.x * ox + f.normal.x * 0.025,
        f.position.y + f.binormal.y * ox + f.normal.y * 0.025,
        f.position.z + f.binormal.z * ox + f.normal.z * 0.025
      );
      decalUV.push(u, v);
    }
    if (i < dSegL) {
      const rowA = i * (dSegW + 1);
      const rowB = (i + 1) * (dSegW + 1);
      for (let c = 0; c < dSegW; c++) {
        decalIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
      }
    }
  }
  const decalGeom = new THREE.BufferGeometry();
  decalGeom.setAttribute('position', new THREE.Float32BufferAttribute(decalPos, 3));
  decalGeom.setAttribute('uv', new THREE.Float32BufferAttribute(decalUV, 2));
  decalGeom.setIndex(decalIdx);
  geometries.push(decalGeom);
  const decalMesh = new THREE.Mesh(decalGeom, startMat);
  decalMesh.renderOrder = 2;
  group.add(decalMesh);

  // Collectors for all stylized static track architecture (collapsed to 3 draw calls!)
  const solidGeoms: THREE.BufferGeometry[] = [];
  const glowGeoms: THREE.BufferGeometry[] = [];
  const outlineGeoms: THREE.BufferGeometry[] = [];

  // --- 6. Grand Asymmetric Wonky Start / Finish Citadel Gate ---
  const startMat4 = frameToMatrix(startFrame);
  const halfGate = startFrame.width * 0.5 + 3.2;

  // LEFT TOWER (TALLER, leaning subtly inward with crooked coral witch-hat spire!)
  {
    const lm = new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(-halfGate, -3.5, 0));
    const shaftRaw = new THREE.CylinderGeometry(4.8, 3.6, 32, 7, 4);
    shaftRaw.translate(0, 16, 0);
    const shaft = warpWonkyGeometry(shaftRaw, {
      seed: 101,
      leanX: 0.08,
      leanZ: -0.04,
      bowX: -1.4,
      slantY: 0.24,
      slantAngle: 0.3,
      jitter: 0.45,
      pinBottom: false,
    });
    shaftRaw.dispose();
    applyVertexGradient(shaft, 0x856a5c, 0xd8c3a3, 0xf7e8d0, { seed: 102, directionalWarmth: 0.1 });
    pushStyled(solidGeoms, shaft, lm, outlineGeoms, 0.18);

    // Crooked terracotta timber belt collar
    const collarRaw = new THREE.CylinderGeometry(5.2, 4.9, 1.8, 7, 1);
    const collar = warpWonkyGeometry(collarRaw, { seed: 103, jitter: 0.22, pinBottom: false });
    collarRaw.dispose();
    applySolidVertexColor(collar, 0xc84e4c, 0.05, 104);
    pushStyled(solidGeoms, collar, new THREE.Matrix4().copy(lm).multiply(new THREE.Matrix4().makeTranslation(1.2, 22, 0)));

    // Tall curved witch-hat coral spire roof
    const spireRaw = new THREE.ConeGeometry(6.6, 17.5, 7, 4);
    spireRaw.translate(0, 8.75, 0);
    const spire = warpWonkyGeometry(spireRaw, {
      seed: 105,
      leanX: 0.22,
      leanZ: 0.12,
      bowX: 2.2,
      jitter: 0.4,
      pinBottom: false,
    });
    spireRaw.dispose();
    applyVertexGradient(spire, 0x7c2d3e, 0xd1524e, 0xf58468, { seed: 106, directionalWarmth: 0.14 });
    pushStyled(
      solidGeoms,
      spire,
      new THREE.Matrix4().copy(lm).multiply(new THREE.Matrix4().makeTranslation(2.2, 28.5, -1.0)),
      outlineGeoms,
      0.18
    );

    // Glowing solar crystal finial & underside anchor shard
    const fin = buildStylizedCrystalSpireGeom(1.4, 6.5, 5, CRYSTAL_SHARD_PALETTES[4], 107, 0.1, 0.05);
    pushStyled(glowGeoms, fin, new THREE.Matrix4().copy(lm).multiply(new THREE.Matrix4().makeTranslation(5.2, 44.5, 1.0)));
    const under = buildStylizedCrystalSpireGeom(2.2, 9.0, 5, CRYSTAL_SHARD_PALETTES[0], 108, 0, 0);
    under.rotateX(Math.PI);
    pushStyled(glowGeoms, under, new THREE.Matrix4().copy(lm).multiply(new THREE.Matrix4().makeTranslation(0, 0.2, 0)));

    // Glowing arched belfry window facing drivers
    const winRaw = new THREE.OctahedronGeometry(1.75, 0);
    winRaw.scale(0.85, 1.35, 0.5);
    applyVertexGradient(winRaw, 0xff9b1f, 0xffe066, 0xfffad1, { seed: 109 });
    pushStyled(glowGeoms, winRaw, new THREE.Matrix4().copy(lm).multiply(new THREE.Matrix4().makeTranslation(1.2, 18.5, 4.4)));
  }

  // RIGHT TOWER (SHORTER & STOUT, bulging belfry + tilted turquoise observatory dome!)
  {
    const rm = new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(halfGate + 0.6, -3.5, 0.6));
    const shaftRaw = new THREE.CylinderGeometry(5.6, 3.9, 25, 7, 3);
    shaftRaw.translate(0, 12.5, 0);
    const shaft = warpWonkyGeometry(shaftRaw, {
      seed: 201,
      leanX: -0.07,
      leanZ: 0.04,
      bowX: 1.6,
      slantY: 0.28,
      slantAngle: 2.5,
      jitter: 0.45,
      pinBottom: false,
    });
    shaftRaw.dispose();
    applyVertexGradient(shaft, 0x806658, 0xd4bea0, 0xf2e3cc, { seed: 202, directionalWarmth: 0.1 });
    pushStyled(solidGeoms, shaft, rm, outlineGeoms, 0.18);

    // Crooked outward buttress fin
    const butRaw = new THREE.BoxGeometry(3.8, 12, 2.8, 1, 2, 1);
    const but = warpWonkyGeometry(butRaw, { seed: 203, leanX: -0.35, taperTop: 0.55, jitter: 0.25, pinBottom: true });
    butRaw.dispose();
    applyVertexGradient(but, 0x70584d, 0xb89c7f, 0xe0c8aa, { seed: 204 });
    pushStyled(solidGeoms, but, new THREE.Matrix4().copy(rm).multiply(new THREE.Matrix4().makeTranslation(4.4, 7, 0)));

    // Tilted turquoise onion/observatory dome!
    const domeRaw = new THREE.IcosahedronGeometry(6.8, 1);
    domeRaw.scale(1.06, 1.18, 1.0);
    const dome = warpWonkyGeometry(domeRaw, { seed: 205, leanX: -0.18, jitter: 0.42, pinBottom: false });
    domeRaw.dispose();
    applyVertexGradient(dome, 0x165b6e, 0x2ca5a8, 0x7cf0df, { seed: 206, directionalWarmth: 0.14 });
    pushStyled(
      solidGeoms,
      dome,
      new THREE.Matrix4().copy(rm).multiply(new THREE.Matrix4().makeTranslation(-1.5, 25.5, 0)),
      outlineGeoms,
      0.18
    );

    const under = buildStylizedCrystalSpireGeom(2.2, 8.5, 5, CRYSTAL_SHARD_PALETTES[0], 208, 0, 0);
    under.rotateX(Math.PI);
    pushStyled(glowGeoms, under, new THREE.Matrix4().copy(rm).multiply(new THREE.Matrix4().makeTranslation(0, 0.2, 0)));

    const winRaw = new THREE.OctahedronGeometry(1.7, 0);
    winRaw.scale(0.95, 1.1, 0.5);
    applyVertexGradient(winRaw, 0xff9b1f, 0xffe066, 0xfffad1, { seed: 209 });
    pushStyled(glowGeoms, winRaw, new THREE.Matrix4().copy(rm).multiply(new THREE.Matrix4().makeTranslation(-0.9, 15.8, 4.9)));
  }

  // Bowed arched overhead bridge beam + keystone crystal linking the asymmetric towers!
  // Note: scale along Z only via non-uniform vertex stretch so Y coordinates match flags & banner exactly!
  const beamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-halfGate + 0.5, 17.8, 0.5),
    new THREE.Vector3(-halfGate * 0.35, 19.6, 0.5),
    new THREE.Vector3(halfGate * 0.3, 19.3, 0.5),
    new THREE.Vector3(halfGate + 0.2, 17.2, 0.5),
  ]);
  const beamGeom = new THREE.TubeGeometry(beamCurve, 18, 2.0, 6, false);
  const bPosAttr = beamGeom.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < bPosAttr.count; i++) {
    bPosAttr.setZ(i, 0.5 + (bPosAttr.getZ(i) - 0.5) * 1.75);
  }
  bPosAttr.needsUpdate = true;
  beamGeom.computeVertexNormals();
  applyVertexGradient(beamGeom, 0x8a4738, 0xd8b892, 0xf7e6ca, { seed: 220, directionalWarmth: 0.12 });
  pushStyled(solidGeoms, beamGeom, startMat4, outlineGeoms, 0.22);

  // Giant glowing skewed keystone crystal firmly anchored into the bowed beam crown
  const keyCrys = buildStylizedCrystalSpireGeom(2.5, 11.2, 6, CRYSTAL_SHARD_PALETTES[4], 222, 0.08, -0.06);
  pushStyled(glowGeoms, keyCrys, new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(-0.6, 19.8, 0.5)), outlineGeoms, 0.2);

  // Colorful triangular bunting pennants hanging cleanly in front of the arched beam (no banner clipping)
  const flagPalette = [0xf43f5e, 0xfbbf24, 0x22d3ee, 0x34d399, 0xa855f7];
  for (let i = 0; i < 9; i++) {
    const u = 0.14 + (i / 8) * 0.72;
    const p = beamCurve.getPoint(u);
    const flagRaw = new THREE.ConeGeometry(1.05, 2.4, 3, 1);
    flagRaw.rotateX(Math.PI);
    flagRaw.rotateZ((i % 2 === 0 ? 1 : -1) * 0.14);
    applySolidVertexColor(flagRaw, flagPalette[i % flagPalette.length], 0.03, 230 + i);
    pushStyled(
      solidGeoms,
      flagRaw,
      new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(p.x, p.y - 1.95, 4.25))
    );
  }

  // Checkered banner raised cleanly into the arched bridge beam underside (zero air gap!)
  const bannerGeom = new THREE.PlaneGeometry(startFrame.width + 2.5, 4.8);
  geometries.push(bannerGeom);
  const bannerMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: textures.finishBanner,
    emissive: 0xffffff,
    emissiveMap: textures.finishBanner,
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide,
  });
  materials.push(bannerMat);
  const archBannerGroup = new THREE.Group();
  const bannerFront = new THREE.Mesh(bannerGeom, bannerMat);
  bannerFront.position.set(0, 15.9, 2.6);
  const bannerBack = new THREE.Mesh(bannerGeom, bannerMat);
  bannerBack.position.set(0, 15.9, -1.6);
  archBannerGroup.add(bannerFront, bannerBack);
  archBannerGroup.applyMatrix4(startMat4);
  archBannerGroup.name = 'StartFinishBanner';
  group.add(archBannerGroup);

  // --- 6b. Crooked Asymmetric Spectator / Pit Grandstand Pavilions ---
  for (const side of [-1, 1]) {
    const sf = sampleTrackAt(side < 0 ? 0.024 : 0.056);
    const sm4 = frameToMatrix(sf).multiply(
      new THREE.Matrix4().makeTranslation(side * (sf.width * 0.5 + 6.4), -1.0, 0)
    );
    const roofCol = side < 0 ? { b: 0x7c2d3e, m: 0xcc4f4d, t: 0xf58468 } : { b: 0x164e5e, m: 0x2c949c, t: 0x62d9ce };

    // Floating cantilevered stone deck + jagged rocky keel underside
    const baseRaw = new THREE.BoxGeometry(10.5, 3.2, 26, 2, 1, 3);
    const base = warpWonkyGeometry(baseRaw, { seed: 300 + side, jitter: 0.55, slantY: 0.08 * side, pinBottom: false });
    baseRaw.dispose();
    applyVertexGradient(base, 0x6b5648, 0xbfa382, 0xe8d5b8, { seed: 301 + side });
    pushStyled(solidGeoms, base, sm4, outlineGeoms, 0.22);

    const keelRaw = new THREE.ConeGeometry(7.2, 14, 6, 2);
    keelRaw.rotateX(Math.PI);
    keelRaw.scale(0.85, 1.0, 1.85);
    keelRaw.translate(0, -7.2, 0);
    const keel = warpWonkyGeometry(keelRaw, { seed: 302 + side, leanX: side * 0.14, jitter: 0.85, pinBottom: false });
    keelRaw.dispose();
    applyVertexGradient(keel, 0x4c3f46, 0x876a56, 0xb89678, { seed: 303 + side });
    pushStyled(solidGeoms, keel, sm4);

    // Tiered seating bleachers with warm painted riser trim for crisp depth!
    for (let step = 0; step < 3; step++) {
      const seatRaw = new THREE.BoxGeometry(2.3, 1.5 + step * 1.4, 22, 1, 1, 2);
      seatRaw.translate(side * (-1.8 + step * 2.2), 2.1 + step * 0.7, 0);
      const seat = warpWonkyGeometry(seatRaw, { seed: 310 + step + side, jitter: 0.16, pinBottom: false });
      seatRaw.dispose();
      applyVertexGradient(seat, 0x8a6d56, 0xbf9f7c, 0xebd7bc, { seed: 311 + step, directionalWarmth: 0.12 });
      pushStyled(solidGeoms, seat, sm4);

      const trimRaw = new THREE.BoxGeometry(0.42, 0.55, 22.3);
      trimRaw.translate(side * (-2.85 + step * 2.2), 2.65 + step * 1.4, 0);
      applySolidVertexColor(trimRaw, side < 0 ? 0xb54442 : 0x257c85, 0.04, 315 + step);
      pushStyled(solidGeoms, trimRaw, sm4);
    }

    // Trackside timber railing along front of grandstand deck
    const railRaw = new THREE.BoxGeometry(0.55, 0.55, 25.2);
    railRaw.translate(-side * 4.5, 3.3, 0);
    applySolidVertexColor(railRaw, 0x5c3a28, 0.05, 318 + side);
    pushStyled(solidGeoms, railRaw, sm4);
    for (const pz of [-11, -5.5, 0, 5.5, 11]) {
      const rpRaw = new THREE.BoxGeometry(0.55, 2.2, 0.55);
      rpRaw.translate(-side * 4.5, 2.2, pz);
      applySolidVertexColor(rpRaw, 0x4f3021, 0.05, 319 + pz);
      pushStyled(solidGeoms, rpRaw, sm4);
    }

    // Leaning crooked timber support pillars
    for (const pz of [-9.5, 0, 9.5]) {
      const pRaw = new THREE.CylinderGeometry(0.55, 0.78, 12, 5, 2);
      pRaw.translate(0, 6, 0);
      const post = warpWonkyGeometry(pRaw, { seed: 320 + pz, leanX: -side * 0.14, bowZ: 0.4, jitter: 0.12 });
      pRaw.dispose();
      applySolidVertexColor(post, 0x5c3a28, 0.05, 321 + pz);
      pushStyled(solidGeoms, post, new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(side * 3.8, 1.4, pz)));
    }

    // Swooping drooping asymmetric scalloped roof awning!
    const roofRaw = new THREE.BoxGeometry(11.6, 1.6, 28, 2, 1, 4);
    const roof = warpWonkyGeometry(roofRaw, {
      seed: 330 + side,
      bowX: -0.9 * side,
      slantY: 0.24 * side,
      slantAngle: 0,
      jitter: 0.52,
      pinBottom: false,
    });
    roofRaw.dispose();
    applyVertexGradient(roof, roofCol.b, roofCol.m, roofCol.t, { seed: 331 + side, directionalWarmth: 0.14 });
    pushStyled(
      solidGeoms,
      roof,
      new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(side * 0.4, 13.4, 0)).multiply(new THREE.Matrix4().makeRotationZ(side * 0.24)),
      outlineGeoms,
      0.18
    );

    // Glowing hanging brazier orbs under awning front edge
    for (const pz of [-8, -2.5, 2.5, 8]) {
      const orbRaw = new THREE.OctahedronGeometry(0.95, 0);
      applyVertexGradient(orbRaw, 0xff9f1c, 0xffe066, 0xfffce0, { seed: 340 + pz });
      pushStyled(glowGeoms, orbRaw, new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(-side * 3.8, 10.6, pz)));
    }
  }

  // --- 6d. Glowing Suspension Tethers Linking Overpass to Central Sanctum ---
  const tetherMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.72,
  });
  materials.push(tetherMat);
  const tetherAnchors: Array<{ t: number; side: number; target: THREE.Vector3 }> = [
    { t: 0.725, side: -1, target: new THREE.Vector3(-48 * WORLD_SCALE, 86 * WORLD_SCALE, -54 * WORLD_SCALE) },
    { t: 0.742, side: -1, target: new THREE.Vector3(-44 * WORLD_SCALE, 78 * WORLD_SCALE, -48 * WORLD_SCALE) },
    { t: 0.764, side: -1, target: new THREE.Vector3(-42 * WORLD_SCALE, 70 * WORLD_SCALE, -45 * WORLD_SCALE) },
  ];
  for (const ta of tetherAnchors) {
    const f = sampleTrackAt(ta.t);
    const tetherLat = ta.side * (f.width * 0.5 + 1.0);
    const rampY = getTrackRampOffsetAt(f.t);
    const startPt = new THREE.Vector3(
      f.position.x + f.binormal.x * tetherLat + f.normal.x * (rampY + 1.2),
      f.position.y + f.binormal.y * tetherLat + f.normal.y * (rampY + 1.2),
      f.position.z + f.binormal.z * tetherLat + f.normal.z * (rampY + 1.2)
    );
    const midPt = startPt.clone().lerp(ta.target, 0.5);
    midPt.y -= 7;
    const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, ta.target);
    const tubeGeom = new THREE.TubeGeometry(curve, 16, 0.42, 6, false);
    geometries.push(tubeGeom);
    group.add(new THREE.Mesh(tubeGeom, tetherMat));
  }

  // --- 6e. Skybridge Gap Jump Launch & Landing Stylized Beacons ---
  const jumpTakeoffF = sampleTrackAt(TRACK_GAP_JUMP.gapStartT);
  const jumpLandF = sampleTrackAt(TRACK_GAP_JUMP.gapEndT);
  const launchStripGeom = new THREE.BoxGeometry(jumpTakeoffF.width - 0.8, 0.32, 2.0);
  const beaconCapGeom = new THREE.OctahedronGeometry(1.45, 0);
  beaconCapGeom.scale(1.0, 1.35, 1.0);
  geometries.push(launchStripGeom, beaconCapGeom);

  const launchMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff });
  const landMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
  materials.push(launchMat, landMat);

  const takeoffBar = new THREE.Mesh(launchStripGeom, launchMat);
  takeoffBar.position.set(
    jumpTakeoffF.position.x + jumpTakeoffF.normal.x * (TRACK_GAP_JUMP.rampHeightMeters - 0.04),
    jumpTakeoffF.position.y + jumpTakeoffF.normal.y * (TRACK_GAP_JUMP.rampHeightMeters - 0.04),
    jumpTakeoffF.position.z + jumpTakeoffF.normal.z * (TRACK_GAP_JUMP.rampHeightMeters - 0.04)
  );
  takeoffBar.quaternion.setFromRotationMatrix(frameToMatrix(jumpTakeoffF));
  group.add(takeoffBar);

  for (const jp of [
    { f: jumpTakeoffF, mat: launchMat, yLift: TRACK_GAP_JUMP.rampHeightMeters },
    { f: jumpLandF, mat: landMat, yLift: 0 },
  ]) {
    const q = new THREE.Quaternion().setFromRotationMatrix(frameToMatrix(jp.f));
    for (const side of [-1, 1]) {
      // Plant beacon pillars solidly inside the outer deck shoulder (never floating off the edge)
      const lat = side * (jp.f.width * 0.5 - 0.35);
      const pillarRaw = new THREE.CylinderGeometry(0.95, 0.55, 8.2, 5, 2);
      const pillar = warpWonkyGeometry(pillarRaw, { seed: 400 + side * 7, leanX: side * 0.14, jitter: 0.14 });
      pillarRaw.dispose();
      applyVertexGradient(pillar, 0x4c3a32, 0x806352, 0xb89a7d, { seed: 401 });
      const pm = new THREE.Matrix4().compose(
        new THREE.Vector3(
          jp.f.position.x + jp.f.binormal.x * lat + jp.f.normal.x * (jp.yLift + 3.4),
          jp.f.position.y + jp.f.binormal.y * lat + jp.f.normal.y * (jp.yLift + 3.4),
          jp.f.position.z + jp.f.binormal.z * lat + jp.f.normal.z * (jp.yLift + 3.4)
        ),
        q,
        new THREE.Vector3(1, 1, 1)
      );
      pushStyled(solidGeoms, pillar, pm, outlineGeoms, 0.18);

      const capAnchor = new THREE.Group();
      capAnchor.position.set(
        jp.f.position.x + jp.f.binormal.x * lat + jp.f.normal.x * (jp.yLift + 8.6),
        jp.f.position.y + jp.f.binormal.y * lat + jp.f.normal.y * (jp.yLift + 8.6),
        jp.f.position.z + jp.f.binormal.z * lat + jp.f.normal.z * (jp.yLift + 8.6)
      );
      capAnchor.quaternion.copy(q);
      const cap = new THREE.Mesh(beaconCapGeom, jp.mat);
      capAnchor.add(cap);
      animatedCrystals.push(cap);
      group.add(capAnchor);
    }
  }

  // Rising glowing launch ramp chevrons
  const rampChevMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGlow: { value: 1.5 } },
    vertexShader: BOOST_PAD_VERT,
    fragmentShader: BOOST_PAD_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  materials.push(rampChevMat);
  const rcPos: number[] = [];
  const rcUV: number[] = [];
  const rcIdx: number[] = [];
  const rcLen = 10;
  for (let i = 0; i <= rcLen; i++) {
    const v = i / rcLen;
    const f = sampleTrackAt(TRACK_GAP_JUMP.rampStartT + v * (TRACK_GAP_JUMP.gapStartT - TRACK_GAP_JUMP.rampStartT));
    const rampY = getTrackRampOffsetAt(f.t);
    const hwRamp = f.width * 0.36;
    for (let c = 0; c <= 2; c++) {
      const u = c / 2;
      const ox = (u - 0.5) * hwRamp * 2;
      rcPos.push(
        f.position.x + f.binormal.x * ox + f.normal.x * (rampY + 0.04),
        f.position.y + f.binormal.y * ox + f.normal.y * (rampY + 0.04),
        f.position.z + f.binormal.z * ox + f.normal.z * (rampY + 0.04)
      );
      rcUV.push(u, v);
    }
    if (i < rcLen) {
      const rowA = i * 3;
      const rowB = (i + 1) * 3;
      for (let c = 0; c < 2; c++) {
        rcIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
      }
    }
  }
  const rampChevGeom = new THREE.BufferGeometry();
  rampChevGeom.setAttribute('position', new THREE.Float32BufferAttribute(rcPos, 3));
  rampChevGeom.setAttribute('uv', new THREE.Float32BufferAttribute(rcUV, 2));
  rampChevGeom.setIndex(rcIdx);
  rampChevGeom.computeBoundingSphere();
  geometries.push(rampChevGeom);
  const rampChevMesh = new THREE.Mesh(rampChevGeom, rampChevMat);
  rampChevMesh.name = 'SkyGapLaunchRamp';
  rampChevMesh.renderOrder = 3;
  group.add(rampChevMesh);

  // --- 7. Wonky Organic Crystal Tunnel Arches (alternating asymmetric lean!) ---
  const tunnelStart = 0.562;
  const tunnelEnd = 0.678;
  const ribCountTunnel = 14;
  for (let i = 0; i < ribCountTunnel; i++) {
    const t = tunnelStart + (i / (ribCountTunnel - 1)) * (tunnelEnd - tunnelStart);
    const f = sampleTrackAt(t);
    const fm = frameToMatrix(f);
    const halfSpan = f.width * 0.5 + 2.1;
    const alt = i % 2 === 0 ? 1 : -1;
    // Asymmetric peaked gothic/storybook curve: one shoulder higher & skewed!
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-halfSpan, -1.8, 0),
      new THREE.Vector3(-halfSpan * 1.05, 9.5 + alt * 1.4, alt * 0.6),
      new THREE.Vector3(-halfSpan * 0.42 + alt * 2.1, 17.5, 0),
      new THREE.Vector3(alt * 1.6, 20.8 + (i % 3) * 0.9, -alt * 0.5),
      new THREE.Vector3(halfSpan * 0.45 + alt * 1.2, 16.8 - alt * 1.0, 0),
      new THREE.Vector3(halfSpan * 1.06, 9.2 - alt * 1.5, -alt * 0.6),
      new THREE.Vector3(halfSpan, -1.8, 0),
    ]);
    const ribGeom = new THREE.TubeGeometry(archCurve, 20, 1.55, 5, false);
    const warpedRib = warpWonkyGeometry(ribGeom, {
      seed: 500 + i * 13,
      jitter: 0.45,
      jitterFreq: 0.18,
      pinBottom: false,
    });
    ribGeom.dispose();
    applyVertexGradient(warpedRib, 0x7c6252, 0xcab092, 0xf2e0c4, { seed: 501 + i, directionalWarmth: 0.12 });
    pushStyled(solidGeoms, warpedRib, fm, outlineGeoms, 0.22);

    // Pedestal rock boots anchoring each rib flush into deck shoulders
    for (const s of [-1, 1]) {
      const bootRaw = new THREE.CylinderGeometry(2.4, 1.8, 4.6, 5, 1);
      const boot = warpWonkyGeometry(bootRaw, { seed: 520 + i + s, leanX: s * 0.12, jitter: 0.3 });
      bootRaw.dispose();
      applyVertexGradient(boot, 0x5c473d, 0x9e8268, 0xba583e, { seed: 521 + i });
      pushStyled(solidGeoms, boot, new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(s * halfSpan, -0.5, 0)));
    }

    // Hanging glowing faceted crystal shards studding the inner vault!
    const pal = CRYSTAL_SHARD_PALETTES[i % CRYSTAL_SHARD_PALETTES.length];
    for (const u of [0.24, 0.5, 0.76]) {
      const pt = archCurve.getPoint(u);
      const shardLen = u === 0.5 ? 5.6 : 4.2;
      const shard = buildStylizedCrystalSpireGeom(0.95, shardLen, 5, pal, 560 + i * 17 + Math.round(u * 10), (u - 0.5) * 0.55, 0.08);
      shard.rotateX(Math.PI);
      const inward = new THREE.Matrix4()
        .copy(fm)
        .multiply(new THREE.Matrix4().makeTranslation(pt.x, pt.y - 0.8, pt.z))
        .multiply(new THREE.Matrix4().makeRotationZ((0.5 - u) * 0.85));
      pushStyled(glowGeoms, shard, inward);
    }
  }

  // --- 8. Twisted Leaning Under-Deck Anchor Pylons with Inverted Crystal Cores ---
  const pylonTValues = [0.08, 0.16, 0.24, 0.32, 0.42, 0.5, 0.71, 0.78, 0.85, 0.92];
  pylonTValues.forEach((t, idx) => {
    const f = sampleTrackAt(t);
    const pm = new THREE.Matrix4().makeTranslation(
      f.position.x - f.normal.x * (TRACK_DECK_THICKNESS + 0.3),
      f.position.y - f.normal.y * (TRACK_DECK_THICKNESS + 0.3),
      f.position.z - f.normal.z * (TRACK_DECK_THICKNESS + 0.3)
    );
    const coneRaw = new THREE.ConeGeometry(5.6, 22, 6, 3);
    coneRaw.rotateX(Math.PI);
    coneRaw.translate(0, -11, 0);
    const cone = warpWonkyGeometry(coneRaw, {
      seed: 600 + idx * 19,
      leanX: (idx % 2 === 0 ? 1 : -1) * 0.12,
      twistY: 0.06,
      jitter: 0.65,
      pinBottom: false,
    });
    coneRaw.dispose();
    applyVertexGradient(cone, 0x4f4048, 0x8f715d, 0xcab092, { seed: 601 + idx });
    pushStyled(solidGeoms, cone, pm);

    // Inverted glowing floating cyan crystal thruster beneath each pylon
    const thr = buildStylizedCrystalSpireGeom(2.5, 11.5, 5, CRYSTAL_SHARD_PALETTES[0], 620 + idx, 0.06, -0.05);
    thr.rotateX(Math.PI);
    const gm = new THREE.Mesh(thr, stylGlowMat);
    gm.position.set(
      f.position.x - f.normal.x * (TRACK_DECK_THICKNESS + 20.5),
      f.position.y - f.normal.y * (TRACK_DECK_THICKNESS + 20.5),
      f.position.z - f.normal.z * (TRACK_DECK_THICKNESS + 20.5)
    );
    geometries.push(thr);
    animatedCrystals.push(gm);
    group.add(gm);
  });

  // --- 9. Sculpted Floating 3D Double-Chevron Corner Guides ---
  const createChevronBlade = (scaleXY: number, depth: number) => {
    const shape = new THREE.Shape();
    shape.moveTo(0.84 * scaleXY, 0);
    shape.lineTo(-0.22 * scaleXY, 1.06 * scaleXY);
    shape.lineTo(-0.78 * scaleXY, 1.06 * scaleXY);
    shape.lineTo(0.14 * scaleXY, 0);
    shape.lineTo(-0.78 * scaleXY, -1.06 * scaleXY);
    shape.lineTo(-0.22 * scaleXY, -1.06 * scaleXY);
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.05,
      bevelSegments: 1,
      curveSegments: 1,
    });
    geom.translate(0, 0, -depth * 0.5);
    return geom;
  };
  const chevLeadBase = createChevronBlade(1.0, 0.24);
  const chevTrailBase = createChevronBlade(0.82, 0.2);
  geometries.push(chevLeadBase, chevTrailBase);

  const chevTimeUniform = { value: 0 };
  const chevGlowUniform = { value: 1.0 };
  const chevBaseColor = { value: new THREE.Color(0x00d9b8) };
  const chevPulseColor = { value: new THREE.Color(0xd9ff6b) };

  const chevMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: chevTimeUniform,
      uGlow: chevGlowUniform,
      uBaseColor: chevBaseColor,
      uPulseColor: chevPulseColor,
    },
    vertexShader: `
      attribute float aPhase;
      attribute float aTip;
      varying float vPhase;
      varying float vTip;
      varying vec3 vObjNormal;
      void main() {
        vPhase = aPhase;
        vTip = aTip;
        vObjNormal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uGlow;
      uniform vec3 uBaseColor;
      uniform vec3 uPulseColor;
      varying float vPhase;
      varying float vTip;
      varying vec3 vObjNormal;
      void main() {
        float wave = pow(0.5 + 0.5 * sin(uTime * 6.4 - vPhase * 1.15), 2.8);
        float tipGrad = smoothstep(0.0, 1.0, vTip);
        vec3 col = mix(uBaseColor, uPulseColor, clamp(tipGrad * 0.45 + wave * 0.72, 0.0, 1.0));
        float rim = 0.78 + 0.34 * abs(dot(normalize(vObjNormal), vec3(0.0, 0.55, 0.83)));
        float energy = (0.85 + 0.95 * wave + 0.25 * tipGrad) * rim * max(0.7, uGlow * 0.95);
        gl_FragColor = vec4(col * energy, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
  chevMat.userData = { glowIntensity: chevGlowUniform };
  materials.push(chevMat);

  const chevGeoms: THREE.BufferGeometry[] = [];
  const chevPostGeoms: THREE.BufferGeometry[] = [];
  const chevPos = new THREE.Vector3();
  const chevDummy = new THREE.Object3D();
  const postMat4 = new THREE.Matrix4();
  const postPos = new THREE.Vector3();
  const postQuat = new THREE.Quaternion();
  const postScale = new THREE.Vector3();
  const chevDirVec = new THREE.Vector3();
  const postBaseGeom = new THREE.BoxGeometry(0.32, 1.0, 0.38);
  const footBaseGeom = new THREE.BoxGeometry(0.86, 0.38, 0.86);
  const crossBarGeom = new THREE.BoxGeometry(1.72, 0.2, 0.22);
  geometries.push(postBaseGeom, footBaseGeom, crossBarGeom);

  const stampChevronBlade = (src: THREE.BufferGeometry, matrix: THREE.Matrix4, phase: number, mirrorX: boolean) => {
    const g = src.clone();
    g.applyMatrix4(matrix);
    if (mirrorX) {
      const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
      const nrmAttr = g.getAttribute('normal') as THREE.BufferAttribute;
      const uvAttr = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k + 2 < posAttr.count; k += 3) {
        for (const attr of [posAttr, nrmAttr]) {
          const x1 = attr.getX(k + 1), y1 = attr.getY(k + 1), z1 = attr.getZ(k + 1);
          attr.setXYZ(k + 1, attr.getX(k + 2), attr.getY(k + 2), attr.getZ(k + 2));
          attr.setXYZ(k + 2, x1, y1, z1);
        }
        const u1 = uvAttr.getX(k + 1), v1 = uvAttr.getY(k + 1);
        uvAttr.setXY(k + 1, uvAttr.getX(k + 2), uvAttr.getY(k + 2));
        uvAttr.setXY(k + 2, u1, v1);
      }
      posAttr.needsUpdate = true;
      nrmAttr.needsUpdate = true;
      uvAttr.needsUpdate = true;
    }
    const vCount = src.getAttribute('position').count;
    const phases = new Float32Array(vCount);
    phases.fill(phase);
    g.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    const tips = new Float32Array(vCount);
    const localPos = src.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < vCount; k++) {
      tips[k] = Math.max(0, Math.min(1, (localPos.getX(k) + 0.78) / 1.62));
    }
    g.setAttribute('aTip', new THREE.BufferAttribute(tips, 1));
    chevGeoms.push(g);
  };

  let chevSeq = 0;
  for (let i = 0; i < SEGMENTS; i += 6) {
    const f = frames[i];
    if (Math.abs(f.curvature) < 0.0105 / WORLD_SCALE || isInTrackGap(f.t)) continue;
    const outsideSign = f.curvature > 0 ? -1 : 1;
    const fAhead = frames[(i + 12) % SEGMENTS];
    const crestDrop = Math.max(0, f.tangent.y - fAhead.tangent.y);
    const climbLead = Math.max(0, f.tangent.y);
    const signHeight = 2.95 + Math.min(1.65, crestDrop * 9.0 + climbLead * 5.5);
    const latOffset = outsideSign * (f.width * 0.5 + 1.95);

    chevPos.set(
      f.position.x + f.binormal.x * latOffset + f.normal.x * signHeight,
      f.position.y + f.binormal.y * latOffset + f.normal.y * signHeight,
      f.position.z + f.binormal.z * latOffset + f.normal.z * signHeight
    );
    chevDummy.position.copy(chevPos);
    const mirrorX = outsideSign !== -1;
    chevDummy.scale.set(mirrorX ? -1 : 1, 1, 1);
    chevDummy.up.set(f.normal.x, f.normal.y, f.normal.z);
    chevDirVec.set(f.tangent.x, f.tangent.y, f.tangent.z);
    chevDummy.lookAt(chevPos.clone().addScaledVector(chevDirVec, -10));
    chevDummy.updateMatrix();

    stampChevronBlade(
      chevTrailBase,
      new THREE.Matrix4().multiplyMatrices(chevDummy.matrix, new THREE.Matrix4().makeTranslation(-0.76, 0, 0)),
      chevSeq,
      mirrorX
    );
    stampChevronBlade(
      chevLeadBase,
      new THREE.Matrix4().multiplyMatrices(chevDummy.matrix, new THREE.Matrix4().makeTranslation(0.62, 0, 0.08)),
      chevSeq + 0.36,
      mirrorX
    );
    chevSeq++;

    const postH = Math.max(0.9, signHeight - 0.55);
    postPos.set(
      f.position.x + f.binormal.x * latOffset + f.normal.x * (postH * 0.5 - 0.72),
      f.position.y + f.binormal.y * latOffset + f.normal.y * (postH * 0.5 - 0.72),
      f.position.z + f.binormal.z * latOffset + f.normal.z * (postH * 0.5 - 0.72)
    );
    postQuat.copy(chevDummy.quaternion);
    postScale.set(1, postH, 1);
    postMat4.compose(postPos, postQuat, postScale);
    const pg = postBaseGeom.clone().applyMatrix4(postMat4);
    chevPostGeoms.push(pg);

    postPos.set(
      f.position.x + f.binormal.x * latOffset + f.normal.x * -0.45,
      f.position.y + f.binormal.y * latOffset + f.normal.y * -0.45,
      f.position.z + f.binormal.z * latOffset + f.normal.z * -0.45
    );
    postScale.set(1, 1, 1);
    postMat4.compose(postPos, postQuat, postScale);
    chevPostGeoms.push(footBaseGeom.clone().applyMatrix4(postMat4));

    const barLocalOffset = new THREE.Vector3(mirrorX ? 0.12 : -0.12, 0, -0.22).applyQuaternion(postQuat);
    postPos.copy(chevPos).add(barLocalOffset);
    postMat4.compose(postPos, postQuat, postScale);
    chevPostGeoms.push(crossBarGeom.clone().applyMatrix4(postMat4));
  }
  if (chevGeoms.length > 0) {
    const mergedChev = mergeGeometries(chevGeoms, false);
    chevGeoms.forEach((g) => g.dispose());
    if (mergedChev) {
      mergedChev.computeBoundingSphere();
      geometries.push(mergedChev);
      const chevBatch = new THREE.Mesh(mergedChev, chevMat);
      chevBatch.name = 'TrackChevronsBatch';
      group.add(chevBatch);
    }
  }
  if (chevPostGeoms.length > 0) {
    const mergedPosts = mergeGeometries(chevPostGeoms, false);
    chevPostGeoms.forEach((g) => g.dispose());
    if (mergedPosts) {
      mergedPosts.computeBoundingSphere();
      geometries.push(mergedPosts);
      const postMat = new THREE.MeshToonMaterial({ color: 0x35252f, gradientMap: toonGrad });
      materials.push(postMat);
      const postBatch = new THREE.Mesh(mergedPosts, postMat);
      postBatch.name = 'TrackChevronPostsBatch';
      group.add(postBatch);
    }
  }

  // --- 10. Animated Scrolling Boost Pad Chevron Ribbons ---
  const boostPadMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGlow: { value: 1.35 } },
    vertexShader: BOOST_PAD_VERT,
    fragmentShader: BOOST_PAD_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  materials.push(boostPadMat);

  const padPos: number[] = [];
  const padUV: number[] = [];
  const padIdx: number[] = [];
  const pSegL = 10;
  const pSegW = 2;
  for (const pad of BOOST_PADS) {
    const spanT = pad.lengthMeters / meta.totalLengthMeters;
    const baseVert = padPos.length / 3;
    for (let i = 0; i <= pSegL; i++) {
      const v = i / pSegL;
      const f = sampleTrackAt(pad.t + (v - 0.5) * spanT);
      for (let c = 0; c <= pSegW; c++) {
        const u = c / pSegW;
        const ox = pad.lateralCenter + (u - 0.5) * pad.widthMeters;
        padPos.push(
          f.position.x + f.binormal.x * ox + f.normal.x * 0.032,
          f.position.y + f.binormal.y * ox + f.normal.y * 0.032,
          f.position.z + f.binormal.z * ox + f.normal.z * 0.032
        );
        padUV.push(u, v);
      }
      if (i < pSegL) {
        const rowA = baseVert + i * (pSegW + 1);
        const rowB = baseVert + (i + 1) * (pSegW + 1);
        for (let c = 0; c < pSegW; c++) {
          padIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
        }
      }
    }
  }
  const boostPadsGeom = new THREE.BufferGeometry();
  boostPadsGeom.setAttribute('position', new THREE.Float32BufferAttribute(padPos, 3));
  boostPadsGeom.setAttribute('uv', new THREE.Float32BufferAttribute(padUV, 2));
  boostPadsGeom.setIndex(padIdx);
  boostPadsGeom.computeBoundingSphere();
  geometries.push(boostPadsGeom);
  const boostPadsMesh = new THREE.Mesh(boostPadsGeom, boostPadMat);
  boostPadsMesh.name = 'TrackBoostPads';
  boostPadsMesh.renderOrder = 3;
  group.add(boostPadsMesh);

  // Batch static stylized props into 3 crisp draw calls!
  if (solidGeoms.length > 0) {
    const merged = mergeGeometries(solidGeoms, false);
    solidGeoms.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      geometries.push(merged);
      const mesh = new THREE.Mesh(merged, stylSolidMat);
      mesh.name = 'TrackPropsSolidBatch';
      group.add(mesh);
    }
  }
  if (glowGeoms.length > 0) {
    const merged = mergeGeometries(glowGeoms, false);
    glowGeoms.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      geometries.push(merged);
      const mesh = new THREE.Mesh(merged, stylGlowMat);
      mesh.name = 'TrackPropsGlowBatch';
      group.add(mesh);
    }
  }
  if (outlineGeoms.length > 0) {
    const merged = mergeGeometries(outlineGeoms, false);
    outlineGeoms.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      geometries.push(merged);
      const mesh = new THREE.Mesh(merged, outlineMat);
      mesh.name = 'TrackPropsOutlineBatch';
      group.add(mesh);
    }
  }

  // --- 11. Stylized Arched Rainforest Fern Clusters ---
  const rainforestGroup = new THREE.Group();
  rainforestGroup.name = 'RainforestTrackDecor';
  const fernGeom = createFernTuftGeometry();
  geometries.push(fernGeom);
  const fernMat = new THREE.MeshToonMaterial({ color: 0x45b05c, gradientMap: toonGrad });
  materials.push(fernMat);

  const rfStride = 10;
  const maxFernCount = Math.ceil(SEGMENTS / rfStride) * 2;
  const fernsMesh = new THREE.InstancedMesh(fernGeom, fernMat, maxFernCount);
  const rfMat4 = new THREE.Matrix4();
  const rfPos = new THREE.Vector3();
  const rfScale = new THREE.Vector3();
  const rfQuat = new THREE.Quaternion();
  const rfUp = new THREE.Vector3(0, 1, 0);
  const rfLeafTint = new THREE.Color();
  const rfPalette = [0x308c4c, 0x49b85c, 0x2a7846, 0x6cd162];
  const rfFrameMat = new THREE.Matrix4();
  const rfFrameQuat = new THREE.Quaternion();
  const rfSpinQuat = new THREE.Quaternion();
  let fi = 0;

  for (let i = 0; i < SEGMENTS; i += rfStride) {
    const f = frames[i];
    if (isInTrackGap(f.t)) continue;
    const rampY = getTrackRampOffsetAt(f.t);
    const localHalfW = f.width * 0.5;
    // Align ferns to the actual banked track surface so they never float on tilted turns
    frameToMatrix(f, rfFrameMat);
    rfFrameQuat.setFromRotationMatrix(rfFrameMat);
    for (const side of [-1, 1]) {
      const hHash = Math.abs(Math.sin(i * 12.9898 + side * 78.233) * 43758.5453) % 1;
      const fx = localHalfW - 0.15;
      rfPos.set(
        f.position.x + f.binormal.x * (side * fx) + f.normal.x * (rampY - 0.12),
        f.position.y + f.binormal.y * (side * fx) + f.normal.y * (rampY - 0.12),
        f.position.z + f.binormal.z * (side * fx) + f.normal.z * (rampY - 0.12)
      );
      rfSpinQuat.setFromAxisAngle(rfUp, hHash * Math.PI * 2);
      rfQuat.copy(rfFrameQuat).multiply(rfSpinQuat);
      rfScale.set(0.75 + hHash * 0.72, 0.65 + hHash * 0.65, 0.75 + hHash * 0.72);
      rfMat4.compose(rfPos, rfQuat, rfScale);
      fernsMesh.setMatrixAt(fi, rfMat4);
      rfLeafTint.setHex(rfPalette[(i * 3 + (side > 0 ? 2 : 0)) % rfPalette.length]);
      fernsMesh.setColorAt(fi, rfLeafTint);
      fi++;
    }
  }
  fernsMesh.count = fi;
  fernsMesh.instanceMatrix.needsUpdate = true;
  if (fernsMesh.instanceColor) fernsMesh.instanceColor.needsUpdate = true;
  fernsMesh.computeBoundingSphere();
  rainforestGroup.add(fernsMesh);
  rainforestGroup.visible = false;
  group.add(rainforestGroup);

  const applyMood = (mood: LightingMood) => {
    const cfg = LIGHTING_MOODS[mood];
    const isRain = mood === 'rainforest';
    rainforestGroup.visible = isRain;
    outlineMat.color.setHex(cfg.outlineColor);
    rimColorUniform.value.setHex(cfg.rimTint);
    rimStrengthUniform.value = mood === 'daybreak' ? 0.16 : mood === 'starlight' ? 0.32 : 0.24;
    propGlowUniform.value = cfg.crystalEmissive;

    if (isRain) {
      roadMat.map = textures.rainforestRoadAlbedo;
      roadMat.bumpMap = textures.rainforestRoadBump;
      roadMat.bumpScale = 0.14;
      roadMat.emissive.setHex(0xb8b2a4);
      roadMat.emissiveMap = textures.rainforestRoadAlbedo;
      roadMat.emissiveIntensity = 0.18;

      deckMat.map = textures.rainforestDeckSideAlbedo;
      deckMat.emissive.setHex(0x6e6a5c);
      deckMat.emissiveMap = textures.rainforestDeckSideAlbedo;
      deckMat.emissiveIntensity = 0.18;
    } else {
      roadMat.map = textures.roadAlbedo;
      roadMat.bumpMap = textures.roadBump;
      roadMat.bumpScale = 0.14;
      roadMat.emissive.setHex(
        mood === 'starlight' ? 0x62809e : mood === 'twilight' ? 0x9d8f9e : 0xb0a99c
      );
      roadMat.emissiveMap = textures.roadAlbedo;
      roadMat.emissiveIntensity = mood === 'starlight' ? 0.28 : mood === 'daybreak' ? 0.1 : 0.18;

      deckMat.map = textures.deckSideAlbedo;
      deckMat.emissive.setHex(mood === 'starlight' ? 0x455873 : 0x8f7a62);
      deckMat.emissiveMap = textures.deckSideAlbedo;
      deckMat.emissiveIntensity = 0.2;
    }
    if (mood === 'rainforest') {
      chevBaseColor.value.setHex(0x00d9b8);
      chevPulseColor.value.setHex(0xd9ff6b);
      chevGlowUniform.value = 1.08;
    } else if (mood === 'daybreak') {
      chevBaseColor.value.setHex(0xff6b35);
      chevPulseColor.value.setHex(0xfff4c2);
      chevGlowUniform.value = 0.85;
    } else if (mood === 'starlight') {
      chevBaseColor.value.setHex(0x38bdf8);
      chevPulseColor.value.setHex(0xe0f2fe);
      chevGlowUniform.value = 1.25;
    } else {
      chevBaseColor.value.setHex(0xf59e0b);
      chevPulseColor.value.setHex(0xfff1a8);
      chevGlowUniform.value = 1.0;
    }
    roadMat.needsUpdate = true;
    deckMat.needsUpdate = true;
  };

  const update = (time: number) => {
    railTimeUniform.value = time;
    chevTimeUniform.value = time;
    boostPadMat.uniforms.uTime.value = time;
    rampChevMat.uniforms.uTime.value = time * 1.4;
    for (let i = 0; i < animatedCrystals.length; i++) {
      animatedCrystals[i].position.y += 0;
    }
  };

  // Capture base heights for bobbing pylons / jump caps cleanly
  const crystalBaseY = animatedCrystals.map((obj) => obj.position.y);
  const updateWithBob = (time: number) => {
    update(time);
    for (let i = 0; i < animatedCrystals.length; i++) {
      animatedCrystals[i].position.y = crystalBaseY[i] + Math.sin(time * 1.45 + i * 0.9) * 0.52;
    }
  };

  return {
    group,
    emissiveMaterials,
    animatedCrystals,
    applyMood,
    update: updateWithBob,
    dispose: () => {
      toonGrad.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
