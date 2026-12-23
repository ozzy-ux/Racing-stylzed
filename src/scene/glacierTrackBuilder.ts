import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  getGlacierRampOffsetAt,
  getGlacierTrackMetadata,
  GLACIER_BOOST_PADS,
  GLACIER_DECK_THICKNESS,
  GLACIER_GAP_JUMP,
  GLACIER_START_T,
  GLACIER_TUNNEL_RANGE,
  GlacierTrackFrame,
  isInGlacierGap,
  sampleGlacierTrackArray,
  sampleGlacierTrackAt,
} from './glacierTrackMath';
import { GLACIER_MOODS, GlacierMood } from './glacierSky';
import { createSeededRandom } from './seededRandom';
import {
  applyVertexGradient,
  createSmoothOutlineGeometry,
  createStylizedMaterial,
  createToonGradientMap,
  prepForVertexBatch,
} from './stylizedGeo';

export interface GlacierTrackBuildResult {
  group: THREE.Group;
  applyMood: (mood: GlacierMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

function frameToMatrix(frame: GlacierTrackFrame, out = new THREE.Matrix4()): THREE.Matrix4 {
  const right = new THREE.Vector3(frame.binormal.x, frame.binormal.y, frame.binormal.z);
  const up = new THREE.Vector3(frame.normal.x, frame.normal.y, frame.normal.z);
  const back = new THREE.Vector3(-frame.tangent.x, -frame.tangent.y, -frame.tangent.z);
  out.makeBasis(right, up, back);
  out.setPosition(frame.position.x, frame.position.y, frame.position.z);
  return out;
}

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

function addBeam(
  solid: THREE.BufferGeometry[],
  outline: THREE.BufferGeometry[] | undefined,
  worldMat: THREE.Matrix4,
  a: THREE.Vector3,
  b: THREE.Vector3,
  w: number,
  d: number,
  cBot: number,
  cMid: number,
  cTop: number,
  seed: number,
  outlineThickness = 0.2
): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.01) return;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const raw = new THREE.BoxGeometry(w, len, d, 1, 2, 1);
  applyVertexGradient(raw, cBot, cMid, cTop, { seed, directionalWarmth: 0.1 });
  const m = new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  pushStyled(solid, raw, m, outline, outline ? outlineThickness : 0);
}

function paintGlacierRoadTexture(size: number, seed: number): {
  albedo: HTMLCanvasElement;
  bump: HTMLCanvasElement;
} {
  const rng = createSeededRandom(seed);
  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const ctx = aCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  // Crisp slate-blue packed arctic tarmac with high readability against white snow
  ctx.fillStyle = '#33485c';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, size, size);

  const curbW = Math.round(size * 0.075);
  const innerX = curbW;
  const innerW = size - curbW * 2;

  // Grooved icy asphalt aggregate slabs
  const rows = 4;
  const rowH = size / rows;
  const cols = 4;
  const colW = innerW / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (colW * 0.45);
    for (let c = -1; c <= cols; c++) {
      const sx = innerX + c * colW + off;
      const sy = r * rowH;
      const tone = 56 + Math.floor(rng() * 14);
      ctx.fillStyle = `rgb(${tone}, ${tone + 20}, ${tone + 38})`;
      ctx.fillRect(sx + 2, sy + 2, colW - 4, rowH - 4);
      bCtx.fillStyle = `rgb(${120 + Math.floor(rng() * 24)}, ${120 + Math.floor(rng() * 24)}, ${120 + Math.floor(rng() * 24)})`;
      bCtx.fillRect(sx + 3, sy + 3, colW - 6, rowH - 6);
    }
  }

  // Soft snow-drift dusting hugging both inner shoulder edges
  for (const side of [0, 1]) {
    const x0 = side === 0 ? curbW : size - curbW - size * 0.14;
    const g = ctx.createLinearGradient(side === 0 ? curbW : size - curbW, 0, side === 0 ? curbW + size * 0.14 : size - curbW - size * 0.14, 0);
    g.addColorStop(0, 'rgba(226, 244, 255, 0.42)');
    g.addColorStop(1, 'rgba(226, 244, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x0, 0, size * 0.14, size);
  }

  // Subtle tire wear lanes
  for (const cx of [size * 0.29, size * 0.71]) {
    const w = size * 0.12;
    const grad = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
    grad.addColorStop(0, 'rgba(18, 30, 44, 0)');
    grad.addColorStop(0.5, 'rgba(18, 30, 44, 0.26)');
    grad.addColorStop(1, 'rgba(18, 30, 44, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - w, 0, w * 2, size);
  }

  // Crisp luminous frost-cyan lane chevrons
  for (const cx of [size * 0.29, size * 0.71]) {
    for (let r = 0; r < 2; r++) {
      const cy = size * 0.25 + r * size * 0.5;
      ctx.strokeStyle = 'rgba(72, 224, 255, 0.34)';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 30, cy + 24);
      ctx.lineTo(cx, cy - 10);
      ctx.lineTo(cx + 30, cy + 24);
      ctx.stroke();
    }
  }

  // Crisp arctic cyan & pure-white dashed centerline
  const dashCount = 4;
  const dashStep = size / dashCount;
  for (let i = 0; i < dashCount; i++) {
    const dy = i * dashStep + 14;
    const dh = dashStep * 0.54;
    ctx.fillStyle = '#1b3145';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 8, dy - 2, 16, dh + 4, 6);
    ctx.fill();
    ctx.fillStyle = '#4be3ff';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 5.5, dy, 11, dh, 4);
    ctx.fill();
    ctx.fillStyle = '#e8fbff';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 2, dy + 4, 4, dh - 8, 2);
    ctx.fill();
  }

  // High-contrast safety-orange & snow-white alpine candy kerbs
  const stripes = 8;
  const sH = size / stripes;
  for (let i = 0; i < stripes; i++) {
    const sy = i * sH;
    const alt = i % 2 === 0;
    const col = alt ? '#f26419' : '#f0f8ff';
    for (const side of [0, 1]) {
      const sx = side === 0 ? 0 : size - curbW;
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy, curbW, sH);
      ctx.strokeStyle = 'rgba(20, 42, 62, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx, sy, curbW, sH);
    }
    bCtx.fillStyle = '#efefef';
    bCtx.fillRect(0, sy + 2, curbW, sH - 4);
    bCtx.fillRect(size - curbW, sy + 2, curbW, sH - 4);
  }

  return { albedo: aCanvas, bump: bCanvas };
}

function paintGlacierDeckSideTexture(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2d4963';
  ctx.fillRect(0, 0, w, h);

  // Clean modern white-steel alpine viaduct panels with cyan LED seam
  for (let i = 0; i < 4; i++) {
    const x = i * (w / 4);
    ctx.fillStyle = i % 2 === 0 ? '#b7d4e8' : '#a3c4db';
    ctx.fillRect(x + 4, 8, w / 4 - 8, h - 24);
    ctx.fillStyle = '#e6f5ff';
    ctx.fillRect(x + 4, 8, w / 4 - 8, 12);
    ctx.fillStyle = '#365873';
    ctx.fillRect(x + 12, h - 52, w / 4 - 24, 10);
  }
  // Crisp cyan top trim fascia band
  ctx.fillStyle = '#2ad4f5';
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = '#e0f9ff';
  ctx.fillRect(0, 2, w, 6);
  return canvas;
}

function paintBannerTexture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(4, 4);
  ctx.fillStyle = '#0f2238';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#38d9f5';
  ctx.fillRect(0, 0, 256, 8);
  ctx.fillRect(0, 56, 256, 8);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 16; col++) {
      if ((row + col) % 2 === 0) {
        ctx.fillStyle = '#f0faff';
        ctx.beginPath();
        ctx.roundRect(col * 16 + 1, 8 + row * 16 + 1, 14, 14, 2);
        ctx.fill();
      }
    }
  }
  return canvas;
}

function paintStartGridTexture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.clearRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 13; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? 'rgba(240,250,255,0.96)' : 'rgba(18,38,58,0.9)';
      ctx.beginPath();
      ctx.roundRect(24 + col * 16 + 0.5, row * 16 + 0.5, 15, 15, 2.5);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#f26419';
  ctx.beginPath();
  ctx.roundRect(22, 64, 212, 9, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(220,248,255,0.92)';
  const drawSlot = (sx: number, sy: number) => {
    ctx.beginPath();
    ctx.roundRect(sx, sy, 32, 5, 2.5);
    ctx.fill();
    ctx.fillRect(sx, sy, 5, 21);
    ctx.fillRect(sx + 27, sy, 5, 21);
  };
  for (let row = 0; row < 3; row++) {
    drawSlot(56, 96 + row * 48);
    drawSlot(168, 112 + row * 48);
  }
  return canvas;
}

const FROST_PAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FROST_PAD_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  varying vec2 vUv;

  void main() {
    float distCenter = abs(vUv.x - 0.5) * 2.0;
    float scroll = fract(vUv.y * 3.5 - uTime * 3.1 + distCenter * 0.65);
    float chev = smoothstep(0.06, 0.22, scroll) * (1.0 - smoothstep(0.55, 0.72, scroll));
    float chevCore = smoothstep(0.24, 0.34, scroll) * (1.0 - smoothstep(0.45, 0.56, scroll));
    float border = smoothstep(0.82, 0.90, distCenter) * (1.0 - smoothstep(0.96, 1.0, distCenter));
    float innerMask = 1.0 - smoothstep(0.92, 1.0, distCenter);
    float endFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);

    vec3 baseCol = vec3(0.06, 0.22, 0.36);
    vec3 cyanCol = vec3(0.22, 0.92, 1.0);
    vec3 orangeCol = vec3(1.0, 0.46, 0.14);
    float pulse = 0.88 + 0.12 * sin(uTime * 6.5 - vUv.y * 10.0);

    vec3 col = mix(baseCol, cyanCol, chev * 0.95);
    col = mix(col, orangeCol, chevCore * 0.48);
    col = mix(col, vec3(0.95, 1.0, 1.0), border * 0.9 + chevCore * 0.35);
    col *= pulse * uGlow;

    float alpha = (0.44 * innerMask + chev * 0.56 * innerMask + border * 0.88) * endFade;
    if (alpha < 0.03) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function buildGlacierTrack(options: {
  maxAnisotropy: number;
  getTerrainHeight: (x: number, z: number) => number;
}): GlacierTrackBuildResult {
  const { maxAnisotropy, getTerrainHeight } = options;
  const group = new THREE.Group();
  group.name = 'GlacierRaceTrack';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const configureTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    textures.push(tex);
    return tex;
  };

  const roadPaint = paintGlacierRoadTexture(512, 9101);
  const roadAlbedo = configureTex(roadPaint.albedo, true);
  const roadBump = configureTex(roadPaint.bump, false);
  const deckSideAlbedo = configureTex(paintGlacierDeckSideTexture(512, 256), true);
  const bannerTex = configureTex(paintBannerTexture(), true);
  bannerTex.wrapS = THREE.ClampToEdgeWrapping;
  bannerTex.wrapT = THREE.ClampToEdgeWrapping;
  const startGridTex = configureTex(paintStartGridTexture(), true);
  startGridTex.wrapS = THREE.ClampToEdgeWrapping;
  startGridTex.wrapT = THREE.ClampToEdgeWrapping;

  const toonGrad = createToonGradientMap([118, 194, 255]);
  const glowUniform = { value: 1.2 };
  const rimColorUniform = { value: new THREE.Color(0x66ffdf) };
  const rimStrengthUniform = { value: 0.28 };

  const solidMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    rimColor: rimColorUniform,
    rimStrength: rimStrengthUniform,
  });
  const glowMat = createStylizedMaterial({
    gradientMap: toonGrad,
    vertexColors: true,
    glowIntensity: glowUniform,
  });
  const iceVaultMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.84,
    emissive: 0x3b9ec4,
    emissiveIntensity: 0.28,
  });
  const outlineMat = new THREE.MeshBasicMaterial({
    color: GLACIER_MOODS.aurora_night.outlineColor,
    side: THREE.BackSide,
  });
  materials.push(solidMat, glowMat, iceVaultMat, outlineMat);

  const meta = getGlacierTrackMetadata();
  const SEGMENTS = 1080;
  const CROSS_SEGS = 8;
  const frames = sampleGlacierTrackArray(SEGMENTS);
  const totalV = Math.max(1, Math.round(meta.totalLengthMeters / 26));
  const deckTotalV = Math.max(1, Math.round(meta.totalLengthMeters / 18));
  const isGapSeg = (i: number) => isInGlacierGap((i + 0.5) / SEGMENTS);

  // --- 1. Top Frosted-Asphalt Road Surface Ribbon (with crevasse jump ramp + gap) ---
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUV: number[] = [];
  const roadIdx: number[] = [];
  const cols = CROSS_SEGS + 1;

  for (let i = 0; i <= SEGMENTS; i++) {
    const f = frames[i % SEGMENTS];
    const v = (i / SEGMENTS) * totalV;
    const rampY = getGlacierRampOffsetAt(f.t);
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
        roadIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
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
    map: roadAlbedo,
    bumpMap: roadBump,
    bumpScale: 0.14,
    emissive: 0x3b6380,
    emissiveMap: roadAlbedo,
    emissiveIntensity: 0.2,
  });
  materials.push(roadMat);
  const roadMesh = new THREE.Mesh(roadGeom, roadMat);
  roadMesh.name = 'GlacierRoadSurface';
  group.add(roadMesh);

  // --- 2. Frosted White-Steel Viaduct Deck Underside & End Caps ---
  const dropY = GLACIER_DECK_THICKNESS;
  const sidePos: number[] = [];
  const sideUV: number[] = [];
  const sideIdx: number[] = [];
  const makePt = (f: GlacierTrackFrame, right: number, up: number) => {
    const rampY = getGlacierRampOffsetAt(f.t);
    const totalUp = up + rampY;
    return new THREE.Vector3(
      f.position.x + f.binormal.x * right + f.normal.x * totalUp,
      f.position.y + f.binormal.y * right + f.normal.y * totalUp,
      f.position.z + f.binormal.z * right + f.normal.z * totalUp
    );
  };
  const addQuadStrip = (
    samplePair: (f: GlacierTrackFrame) => [THREE.Vector3, THREE.Vector3],
    uScale: number,
    flipWinding: boolean
  ) => {
    const startVert = sidePos.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      sidePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const v = (i / SEGMENTS) * deckTotalV;
      sideUV.push(0, v, uScale, v);
      if (i < SEGMENTS && !isGapSeg(i)) {
        const i0 = startVert + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) sideIdx.push(i0, i2, i1, i1, i2, i3);
        else sideIdx.push(i0, i1, i2, i1, i3, i2);
      }
    }
  };
  const botHalf = (f: GlacierTrackFrame) => Math.max(3.4, f.width * 0.5 - 3.0);
  addQuadStrip((f) => [makePt(f, -f.width * 0.5, 0), makePt(f, -botHalf(f), -dropY)], 0.5, true);
  addQuadStrip((f) => [makePt(f, -botHalf(f), -dropY), makePt(f, botHalf(f), -dropY)], 2.0, true);
  addQuadStrip((f) => [makePt(f, botHalf(f), -dropY), makePt(f, f.width * 0.5, 0)], 0.5, true);

  const addEndCap = (f: GlacierTrackFrame, faceForward: boolean, extraLift = 0) => {
    const hwTop = f.width * 0.5;
    const hwBot = botHalf(f);
    const tl = new THREE.Vector3(f.position.x + f.binormal.x * -hwTop + f.normal.x * extraLift, f.position.y + f.binormal.y * -hwTop + f.normal.y * extraLift, f.position.z + f.binormal.z * -hwTop + f.normal.z * extraLift);
    const tr = new THREE.Vector3(f.position.x + f.binormal.x * hwTop + f.normal.x * extraLift, f.position.y + f.binormal.y * hwTop + f.normal.y * extraLift, f.position.z + f.binormal.z * hwTop + f.normal.z * extraLift);
    const bl = new THREE.Vector3(f.position.x + f.binormal.x * -hwBot + f.normal.x * -dropY, f.position.y + f.binormal.y * -hwBot + f.normal.y * -dropY, f.position.z + f.binormal.z * -hwBot + f.normal.z * -dropY);
    const br = new THREE.Vector3(f.position.x + f.binormal.x * hwBot + f.normal.x * -dropY, f.position.y + f.binormal.y * hwBot + f.normal.y * -dropY, f.position.z + f.binormal.z * hwBot + f.normal.z * -dropY);
    const base = sidePos.length / 3;
    sidePos.push(tl.x, tl.y, tl.z, tr.x, tr.y, tr.z, bl.x, bl.y, bl.z, br.x, br.y, br.z);
    sideUV.push(0, 0, 1.5, 0, 0, 0.8, 1.5, 0.8);
    if (faceForward) sideIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    else sideIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };
  addEndCap(sampleGlacierTrackAt(GLACIER_GAP_JUMP.gapStartT), true, GLACIER_GAP_JUMP.rampHeightMeters);
  addEndCap(sampleGlacierTrackAt(GLACIER_GAP_JUMP.gapEndT), false, 0);

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(sideUV, 2));
  deckGeom.setIndex(sideIdx);
  deckGeom.computeVertexNormals();
  geometries.push(deckGeom);
  const deckMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: deckSideAlbedo,
    emissive: 0x3a6f94,
    emissiveMap: deckSideAlbedo,
    emissiveIntensity: 0.22,
  });
  materials.push(deckMat);
  const deckMesh = new THREE.Mesh(deckGeom, deckMat);
  deckMesh.name = 'GlacierDeckBody';
  group.add(deckMesh);

  // --- 3. Continuous Animated Frost-Cyan / Safety-Orange Energy Guardrails ---
  const railTimeUniform = { value: 0 };
  const railGlowUniform = { value: 1.05 };
  const railMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  railMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = railGlowUniform;
    shader.uniforms.uTime = railTimeUniform;
    shader.vertexShader = 'varying float vRailDist;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRailDist = uv.y;');
    shader.fragmentShader =
      'uniform float uGlowIntensity;\nuniform float uTime;\nvarying float vRailDist;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float railWave = pow(0.5 + 0.5 * sin(vRailDist * 0.36 - uTime * 6.2), 4.0);
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity * (0.68 + 0.92 * railWave);`
      );
  };
  materials.push(railMat);

  const railPos: number[] = [];
  const railCol: number[] = [];
  const railUV: number[] = [];
  const railIdx: number[] = [];
  const cCyan = new THREE.Color(0x3be8ff);
  const cTeal = new THREE.Color(0x36ffc9);
  const cOrange = new THREE.Color(0xff6b24);
  const addRailStrip = (samplePair: (f: GlacierTrackFrame) => [THREE.Vector3, THREE.Vector3], flipWinding: boolean) => {
    const startV = railPos.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      railPos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const absK = Math.abs(f.curvature);
      const col = absK > 0.011 ? cOrange : absK > 0.007 ? cTeal : cCyan;
      railCol.push(col.r, col.g, col.b, col.r, col.g, col.b);
      const dist = (i / SEGMENTS) * meta.totalLengthMeters;
      railUV.push(0, dist, 1, dist);
      if (i < SEGMENTS && !isGapSeg(i)) {
        const i0 = startV + i * 2;
        if (flipWinding) railIdx.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3);
        else railIdx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
    }
  };
  for (const side of [-1, 1]) {
    addRailStrip((f) => { const cx = side * (f.width * 0.5 + 0.18); return [makePt(f, cx - 0.16, 0.08), makePt(f, cx + 0.16, 0.08)]; }, false);
    addRailStrip((f) => { const cx = side * (f.width * 0.5 + 0.18); return [makePt(f, cx - 0.16, 0.08), makePt(f, cx - 0.16, -0.32)]; }, true);
    addRailStrip((f) => { const cx = side * (f.width * 0.5 + 0.18); return [makePt(f, cx + 0.16, -0.32), makePt(f, cx + 0.16, 0.08)]; }, true);
  }
  const railGeom = new THREE.BufferGeometry();
  railGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
  railGeom.setAttribute('color', new THREE.Float32BufferAttribute(railCol, 3));
  railGeom.setAttribute('uv', new THREE.Float32BufferAttribute(railUV, 2));
  railGeom.setIndex(railIdx);
  railGeom.computeVertexNormals();
  geometries.push(railGeom);
  group.add(new THREE.Mesh(railGeom, railMat));

  const solidGeoms: THREE.BufferGeometry[] = [];
  const glowGeoms: THREE.BufferGeometry[] = [];
  const outlineGeoms: THREE.BufferGeometry[] = [];

  // --- 4. Sleek White-Steel Viaduct Piers (strict stride-1 clearance check!) ---
  const pierHitsRoad = (px: number, pz: number, rBot: number, topY: number, selfT: number): boolean => {
    const safeMargin = rBot + 6.0;
    for (let j = 0; j < SEGMENTS; j++) {
      const other = frames[j];
      const dt = Math.min(Math.abs(other.t - selfT), 1 - Math.abs(other.t - selfT));
      if (dt < 0.04) continue;
      if (other.position.y > topY + 2) continue;
      if (Math.hypot(px - other.position.x, pz - other.position.z) < other.width * 0.5 + safeMargin) return true;
    }
    return false;
  };
  for (let i = 0; i < SEGMENTS; i += 20) {
    const f = frames[i];
    if (isGapSeg(i)) continue;
    const deckBotY = f.position.y - GLACIER_DECK_THICKNESS + 0.6;
    const terrainY = Math.max(-12, getTerrainHeight(f.position.x, f.position.z));
    if (deckBotY - terrainY < 3.5) continue;
    if (pierHitsRoad(f.position.x, f.position.z, 6.2, f.position.y, f.t)) continue;
    const pH = Math.max(8, deckBotY - terrainY + 6);
    const pRaw = new THREE.CylinderGeometry(3.8, 5.8, pH, 6, 1);
    applyVertexGradient(pRaw, 0x3b5c78, 0xa8cde3, 0xe8f6ff, { seed: 9100 + i });
    pushStyled(solidGeoms, pRaw, new THREE.Matrix4().makeTranslation(f.position.x, deckBotY - pH * 0.5 + 1.0, f.position.z), i % 40 === 0 ? outlineGeoms : undefined, 0.28);
    // Crisp glowing frost ring where pier meets frozen lagoon ice
    if (terrainY < 1.5) {
      const collar = new THREE.TorusGeometry(6.4, 0.72, 5, 10);
      collar.rotateX(Math.PI * 0.5);
      applyVertexGradient(collar, 0x16a6c9, 0x52ebff, 0xe0fbff, { seed: 9150 + i });
      pushStyled(glowGeoms, collar, new THREE.Matrix4().makeTranslation(f.position.x, 0.65, f.position.z));
    }
  }

  // --- 5. Start / Finish Line Decal & Sleek Modern Boreal Outpost Arch (ZERO towers/smokestacks!) ---
  const startFrame = sampleGlacierTrackAt(GLACIER_START_T);
  const startMat = new THREE.MeshBasicMaterial({
    map: startGridTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materials.push(startMat);
  const dSegL = 12;
  const dPos: number[] = [];
  const dUV: number[] = [];
  const dIdx: number[] = [];
  const decalSpanT = 28 / meta.totalLengthMeters;
  for (let i = 0; i <= dSegL; i++) {
    const v = i / dSegL;
    const f = sampleGlacierTrackAt(GLACIER_START_T + (v - 0.875) * decalSpanT);
    for (let c = 0; c <= CROSS_SEGS; c++) {
      const u = c / CROSS_SEGS;
      const ox = (u - 0.5) * f.width;
      dPos.push(f.position.x + f.binormal.x * ox + f.normal.x * 0.03, f.position.y + f.binormal.y * ox + f.normal.y * 0.03, f.position.z + f.binormal.z * ox + f.normal.z * 0.03);
      dUV.push(u, v);
    }
    if (i < dSegL) {
      const rA = i * (CROSS_SEGS + 1);
      const rB = (i + 1) * (CROSS_SEGS + 1);
      for (let c = 0; c < CROSS_SEGS; c++) dIdx.push(rA + c, rA + c + 1, rB + c, rA + c + 1, rB + c + 1, rB + c);
    }
  }
  const decalGeom = new THREE.BufferGeometry();
  decalGeom.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
  decalGeom.setAttribute('uv', new THREE.Float32BufferAttribute(dUV, 2));
  decalGeom.setIndex(dIdx);
  geometries.push(decalGeom);
  const decalMesh = new THREE.Mesh(decalGeom, startMat);
  decalMesh.renderOrder = 2;
  group.add(decalMesh);

  const startMat4 = frameToMatrix(startFrame);
  const halfGate = startFrame.width * 0.5 + 4.4;
  // Swept modern angled white-steel alpine A-frame arch spanning the wide start straight
  const archPts = [
    new THREE.Vector3(-halfGate - 1.5, -3.5, 0),
    new THREE.Vector3(-halfGate, 10.5, 0),
    new THREE.Vector3(-halfGate * 0.55, 19.2, 0),
    new THREE.Vector3(0, 22.0, 0),
    new THREE.Vector3(halfGate * 0.55, 19.2, 0),
    new THREE.Vector3(halfGate, 10.5, 0),
    new THREE.Vector3(halfGate + 1.5, -3.5, 0),
  ];
  for (let i = 0; i < archPts.length - 1; i++) {
    addBeam(solidGeoms, outlineGeoms, startMat4, archPts[i], archPts[i + 1], 2.4, 3.8, 0x739cc2, 0xd8f0ff, 0xffffff, 9200 + i, 0.24);
    // Crisp glowing cyan LED ribbon along front & rear edges of arch
    addBeam(glowGeoms, undefined, startMat4, archPts[i].clone().add(new THREE.Vector3(0, -0.8, 2.05)), archPts[i + 1].clone().add(new THREE.Vector3(0, -0.8, 2.05)), 0.45, 0.45, 0x1ce0ff, 0x6bf5ff, 0xe8fbff, 9210 + i, 0);
    addBeam(glowGeoms, undefined, startMat4, archPts[i].clone().add(new THREE.Vector3(0, -0.8, -2.05)), archPts[i + 1].clone().add(new THREE.Vector3(0, -0.8, -2.05)), 0.45, 0.45, 0x1ce0ff, 0x6bf5ff, 0xe8fbff, 9215 + i, 0);
  }
  // Safety-orange fluttering vertical wind pennant flags crowning the outpost arch
  const pennantMeshes: THREE.Mesh[] = [];
  const pennantGeo = new THREE.PlaneGeometry(5.6, 2.4, 4, 1);
  pennantGeo.translate(2.8, 0, 0);
  geometries.push(pennantGeo);
  const pennantMat = new THREE.MeshLambertMaterial({ color: 0xf26419, emissive: 0xc2400c, emissiveIntensity: 0.35, side: THREE.DoubleSide });
  materials.push(pennantMat);
  for (const px of [-halfGate * 0.55, 0, halfGate * 0.55]) {
    const py = px === 0 ? 22.8 : 20.0;
    addBeam(solidGeoms, undefined, startMat4, new THREE.Vector3(px, py - 0.5, 0), new THREE.Vector3(px, py + 6.5, 0), 0.42, 0.42, 0x456b8c, 0xc8e4f5, 0xffffff, 9230 + px, 0);
    const flag = new THREE.Mesh(pennantGeo, pennantMat);
    flag.position.set(px, py + 5.1, 0);
    flag.applyMatrix4(startMat4);
    group.add(flag);
    pennantMeshes.push(flag);
  }
  // Sleek checkered banner suspended cleanly underneath arch apex
  const bannerGeom = new THREE.PlaneGeometry(startFrame.width + 0.8, 3.8);
  geometries.push(bannerGeom);
  const bannerMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: bannerTex, emissive: 0x38d9f5, emissiveMap: bannerTex, emissiveIntensity: 0.28, side: THREE.DoubleSide });
  materials.push(bannerMat);
  const bannerGroup = new THREE.Group();
  const bf = new THREE.Mesh(bannerGeom, bannerMat);
  bf.position.set(0, 16.5, 1.85);
  const bb = new THREE.Mesh(bannerGeom, bannerMat);
  bb.position.set(0, 16.5, -1.85);
  bannerGroup.add(bf, bb);
  bannerGroup.applyMatrix4(startMat4);
  group.add(bannerGroup);

  // Flanking modern white-and-glass Polar Timing Control Pods
  for (const side of [-1, 1]) {
    const sf = sampleGlacierTrackAt(GLACIER_START_T + (side < 0 ? -0.015 : 0.017));
    const sm4 = frameToMatrix(sf).multiply(new THREE.Matrix4().makeTranslation(side * (sf.width * 0.5 + 8.6), -1.0, 0));
    const pod = new THREE.BoxGeometry(9.2, 6.4, 24);
    applyVertexGradient(pod, 0x8fb8d6, 0xdcf0ff, 0xffffff, { seed: 9300 + side });
    pushStyled(solidGeoms, pod, new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(0, 2.2, 0)), outlineGeoms, 0.22);
    const glass = new THREE.BoxGeometry(9.6, 2.2, 20);
    applyVertexGradient(glass, 0x1e8ec4, 0x62e6ff, 0xe8fbff, { seed: 9310 + side });
    pushStyled(glowGeoms, glass, new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(0, 3.6, 0)));
    const accent = new THREE.BoxGeometry(9.8, 1.0, 24.6);
    applyVertexGradient(accent, 0xc2400c, 0xf26419, 0xffa64d, { seed: 9320 + side });
    pushStyled(solidGeoms, accent, new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(0, 5.8, 0)));
  }

  // --- 6. Translucent Glacial Ice Cave Vault (GLACIER_TUNNEL_RANGE — bright airy cyan skylight!) ---
  {
    const T_LEN = 46;
    const T_ARC = 10;
    const INNER_WALL_H = 6.2;
    const INNER_ARCH_RISE = 8.6; // ~13.6m apex (9m clear headroom over chase camera!)
    const tPos: number[] = [];
    const tCol: number[] = [];
    const tIdx: number[] = [];
    const innerGrid: number[][] = [];
    const outerGrid: number[][] = [];
    const pushV = (v: THREE.Vector3, c: THREE.Color) => {
      const idx = tPos.length / 3;
      tPos.push(v.x, v.y, v.z);
      tCol.push(c.r, c.g, c.b);
      return idx;
    };
    const evalLocal = (hw: number, ang: number, extraR: number, extraH: number, jitterR: number, sinkBase = 0) => {
      const halfSpan = hw + 1.85 + extraR + jitterR;
      const x = Math.cos(ang) * halfSpan;
      const sinA = Math.sin(ang);
      if (sinA < 0.01) return { x, y: -sinkBase };
      const wallLift = Math.min(1, sinA / 0.42) * (INNER_WALL_H + extraH * 0.45);
      const archLift = Math.pow(Math.max(0, sinA), 0.78) * (INNER_ARCH_RISE + extraH);
      return { x, y: (wallLift + archLift) * 0.92 + jitterR * 0.45 };
    };
    const makeIcePt = (f: GlacierTrackFrame, ang: number, extraR: number, extraH: number, jitterR: number, sinkBase = 0) => {
      const { x, y } = evalLocal(f.width * 0.5, ang, extraR, extraH, jitterR, sinkBase);
      return new THREE.Vector3(f.position.x + f.binormal.x * x + f.normal.x * y, f.position.y + f.binormal.y * x + f.normal.y * y, f.position.z + f.binormal.z * x + f.normal.z * y);
    };
    const cIceBot = new THREE.Color(0x1f6fa1);
    const cIceMid = new THREE.Color(0x52bce6);
    const cIceTop = new THREE.Color(0xdcf7ff);
    const cOutBot = new THREE.Color(0x28638c);
    const cOutTop = new THREE.Color(0xf2fbff);
    const tmp = new THREE.Color();

    for (let i = 0; i <= T_LEN; i++) {
      const u = i / T_LEN;
      const t = GLACIER_TUNNEL_RANGE.startT + u * (GLACIER_TUNNEL_RANGE.endT - GLACIER_TUNNEL_RANGE.startT);
      const f = sampleGlacierTrackAt(t);
      const isPortal = i === 0 || i === T_LEN;
      const flare = Math.pow(Math.max(0, 1 - Math.min(u, 1 - u) * 14), 2) * 2.0;
      const iRow: number[] = [];
      const oRow: number[] = [];
      for (let j = 0; j <= T_ARC; j++) {
        const ang = Math.PI * (1 - j / T_ARC);
        const sinA = Math.sin(ang);
        const noise = isPortal ? 0.2 : (Math.sin(i * 1.1 + j * 1.8) * 0.5 + Math.cos(i * 0.65 - j * 2.2) * 0.5) * 0.85;
        iRow.push(pushV(makeIcePt(f, ang, flare * 0.45, flare * 0.4, noise * 0.5, 2.2), tmp.copy(cIceBot).lerp(cIceMid, Math.min(1, sinA * 1.35)).lerp(cIceTop, sinA * 0.72)));
        const thick = 4.2 + flare * 1.4 + Math.abs(Math.sin(i * 0.7 + j * 1.4)) * 2.8 + sinA * 1.8;
        oRow.push(pushV(makeIcePt(f, ang, thick, thick * 0.92, noise * 1.25, 8.0), tmp.copy(cOutBot).lerp(cOutTop, Math.pow(sinA, 0.7))));
      }
      innerGrid.push(iRow);
      outerGrid.push(oRow);
    }
    for (let i = 0; i < T_LEN; i++) {
      for (let j = 0; j < T_ARC; j++) {
        const a = innerGrid[i][j], b = innerGrid[i + 1][j], c = innerGrid[i][j + 1], d = innerGrid[i + 1][j + 1];
        tIdx.push(a, c, b, b, c, d);
        const oa = outerGrid[i][j], ob = outerGrid[i + 1][j], oc = outerGrid[i][j + 1], od = outerGrid[i + 1][j + 1];
        tIdx.push(oa, ob, oc, ob, od, oc);
      }
    }
    for (let j = 0; j < T_ARC; j++) {
      // Entry cap (-tangent)
      tIdx.push(innerGrid[0][j], outerGrid[0][j], innerGrid[0][j + 1], innerGrid[0][j + 1], outerGrid[0][j], outerGrid[0][j + 1]);
      // Exit cap (+tangent)
      tIdx.push(innerGrid[T_LEN][j], innerGrid[T_LEN][j + 1], outerGrid[T_LEN][j], innerGrid[T_LEN][j + 1], outerGrid[T_LEN][j + 1], outerGrid[T_LEN][j]);
    }
    const caveGeom = new THREE.BufferGeometry();
    caveGeom.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    caveGeom.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
    caveGeom.setIndex(tIdx);
    caveGeom.computeVertexNormals();
    geometries.push(caveGeom);
    const caveMesh = new THREE.Mesh(caveGeom, iceVaultMat);
    caveMesh.name = 'GlacierIceCave';
    group.add(caveMesh);

    // Bright cyan-white aurora skylight strips + sleek white-steel snow-shed ribs inside cave
    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      const t = GLACIER_TUNNEL_RANGE.startT + u * (GLACIER_TUNNEL_RANGE.endT - GLACIER_TUNNEL_RANGE.startT);
      const f = sampleGlacierTrackAt(t);
      const fm = frameToMatrix(f);
      const isMouth = i === 0 || i === 8;
      for (let j = 0; j < 10; j++) {
        const p0 = evalLocal(f.width * 0.5, Math.PI * (1 - j / 10), -0.15, -0.25, 0, 2.0);
        const p1 = evalLocal(f.width * 0.5, Math.PI * (1 - (j + 1) / 10), -0.15, -0.25, 0, 2.0);
        addBeam(solidGeoms, isMouth ? outlineGeoms : undefined, fm, new THREE.Vector3(p0.x, p0.y, 0), new THREE.Vector3(p1.x, p1.y, 0), isMouth ? 1.5 : 0.9, isMouth ? 2.2 : 1.1, 0x628fb0, 0xd8f0ff, 0xffffff, 9400 + i * 12 + j, isMouth ? 0.24 : 0);
      }
      // Glowing cyan-white ceiling skylight bar right down the cave apex
      if (!isMouth) {
        const skyLight = new THREE.BoxGeometry(2.6, 0.45, 9.5);
        applyVertexGradient(skyLight, 0x45f2ff, 0xc2fbff, 0xffffff, { seed: 9500 + i });
        pushStyled(glowGeoms, skyLight, new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(0, 12.8, 0)));
      }
    }
  }

  // --- 7. Glacier Crevasse Gap Jump Launch & Touchdown Beacons ---
  for (const [tVal, isLaunch] of [[GLACIER_GAP_JUMP.gapStartT, true], [GLACIER_GAP_JUMP.gapEndT, false]] as const) {
    const f = sampleGlacierTrackAt(tVal);
    const fm = frameToMatrix(f);
    const lift = isLaunch ? GLACIER_GAP_JUMP.rampHeightMeters : 0;
    for (const side of [-1, 1]) {
      const px = side * (f.width * 0.5 + 1.6);
      const pylon = new THREE.BoxGeometry(1.4, 9.5, 1.4);
      applyVertexGradient(pylon, 0x3b6380, 0xdcf0ff, 0xffffff, { seed: 9550 + side });
      pushStyled(solidGeoms, pylon, new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(px, lift + 4.5, 0)), outlineGeoms, 0.18);
      const strip = new THREE.BoxGeometry(1.6, 3.8, 1.6);
      applyVertexGradient(strip, isLaunch ? 0xff4d1a : 0x1ce0ff, isLaunch ? 0xffa624 : 0x66ffdf, 0xffffff, { seed: 9560 + side });
      pushStyled(glowGeoms, strip, new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(px, lift + 7.2, 0)));
    }
  }

  // --- 8. Animated Frost-Cyan Boost Pads Flush on Road ---
  const boostPadMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGlow: { value: 1.42 } },
    vertexShader: FROST_PAD_VERT,
    fragmentShader: FROST_PAD_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  materials.push(boostPadMat);
  GLACIER_BOOST_PADS.forEach((pad) => {
    const segL = 8;
    const pPos: number[] = [];
    const pUV: number[] = [];
    const pIdx: number[] = [];
    const spanT = pad.lengthMeters / meta.totalLengthMeters;
    for (let i = 0; i <= segL; i++) {
      const v = i / segL;
      const f = sampleGlacierTrackAt(pad.t + (v - 0.5) * spanT);
      const rY = getGlacierRampOffsetAt(f.t) + 0.05;
      for (let c = 0; c <= 1; c++) {
        const ox = pad.lateralCenter + (c - 0.5) * pad.widthMeters;
        pPos.push(f.position.x + f.binormal.x * ox + f.normal.x * rY, f.position.y + f.binormal.y * ox + f.normal.y * rY, f.position.z + f.binormal.z * ox + f.normal.z * rY);
        pUV.push(c, v);
      }
      if (i < segL) {
        const rA = i * 2;
        pIdx.push(rA, rA + 1, rA + 2, rA + 1, rA + 3, rA + 2);
      }
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    pg.setAttribute('uv', new THREE.Float32BufferAttribute(pUV, 2));
    pg.setIndex(pIdx);
    geometries.push(pg);
    const pm = new THREE.Mesh(pg, boostPadMat);
    pm.renderOrder = 3;
    group.add(pm);
  });

  // --- 9. Instanced Sleek Polar Trackside Beacon Poles & Corner Chevrons ---
  const lampIndices: number[] = [];
  for (let i = 0; i < SEGMENTS; i += 24) {
    if (isGapSeg(i)) continue;
    const t = i / SEGMENTS;
    if (t > GLACIER_TUNNEL_RANGE.startT - 0.008 && t < GLACIER_TUNNEL_RANGE.endT + 0.008) continue;
    if (Math.abs(t - GLACIER_START_T) < 0.012) continue;
    lampIndices.push(i);
  }
  const poleRaw = new THREE.BoxGeometry(0.32, 6.2, 0.32);
  poleRaw.translate(0, 3.1, 0);
  const bulbRaw = new THREE.BoxGeometry(0.65, 1.35, 0.65);
  bulbRaw.translate(0, 6.5, 0);
  geometries.push(poleRaw, bulbRaw);
  const poleMat = new THREE.MeshLambertMaterial({ color: 0xd8f0ff });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0x45f2ff });
  materials.push(poleMat, bulbMat);
  const poleMesh = new THREE.InstancedMesh(poleRaw, poleMat, lampIndices.length * 2);
  const bulbMesh = new THREE.InstancedMesh(bulbRaw, bulbMat, lampIndices.length * 2);
  const dMat = new THREE.Matrix4();
  const qM = new THREE.Quaternion();
  const vPos = new THREE.Vector3();
  const vOne = new THREE.Vector3(1, 1, 1);
  lampIndices.forEach((fi, idx) => {
    const f = frames[fi];
    const basis = frameToMatrix(f);
    qM.setFromRotationMatrix(basis);
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      const ox = side * (f.width * 0.5 + 1.0);
      vPos.set(f.position.x + f.binormal.x * ox, f.position.y + f.binormal.y * ox, f.position.z + f.binormal.z * ox);
      dMat.compose(vPos, qM, vOne);
      poleMesh.setMatrixAt(idx * 2 + s, dMat);
      bulbMesh.setMatrixAt(idx * 2 + s, dMat);
    }
  });
  poleMesh.instanceMatrix.needsUpdate = true;
  bulbMesh.instanceMatrix.needsUpdate = true;
  group.add(poleMesh, bulbMesh);

  // Corner chevron signs on sharp outer curves
  const chevItems: Array<{ i: number; side: number }> = [];
  for (let i = 0; i < SEGMENTS; i += 10) {
    if (isGapSeg(i)) continue;
    const f = frames[i];
    if (Math.abs(f.curvature) > 0.0095) chevItems.push({ i, side: f.curvature > 0 ? -1 : 1 });
  }
  if (chevItems.length > 0) {
    const chShape = new THREE.Shape();
    chShape.moveTo(-1.1, 1.4); chShape.lineTo(0.25, 1.4); chShape.lineTo(1.25, 0);
    chShape.lineTo(0.25, -1.4); chShape.lineTo(-1.1, -1.4); chShape.lineTo(-0.1, 0); chShape.closePath();
    const chGeo = new THREE.ExtrudeGeometry(chShape, { depth: 0.25, bevelEnabled: false });
    chGeo.center();
    geometries.push(chGeo);
    const chMat = new THREE.MeshBasicMaterial({ color: 0xff7729 });
    materials.push(chMat);
    const chMesh = new THREE.InstancedMesh(chGeo, chMat, chevItems.length);
    const qTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5);
    const qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    chevItems.forEach((ci, idx) => {
      const f = frames[ci.i];
      qM.setFromRotationMatrix(frameToMatrix(f)).multiply(qTurn);
      if (ci.side > 0) qM.multiply(qFlip);
      const ox = ci.side * (f.width * 0.5 + 1.85);
      vPos.set(f.position.x + f.binormal.x * ox + f.normal.x * 2.2, f.position.y + f.binormal.y * ox + f.normal.y * 2.2, f.position.z + f.binormal.z * ox + f.normal.z * 2.2);
      dMat.compose(vPos, qM, vOne);
      chMesh.setMatrixAt(idx, dMat);
    });
    chMesh.instanceMatrix.needsUpdate = true;
    group.add(chMesh);
  }

  // --- 10. Collapse Static Architecture Into 3 Batched Meshes ---
  if (solidGeoms.length > 0) {
    const m = mergeGeometries(solidGeoms, false)!;
    solidGeoms.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    geometries.push(m);
    const mesh = new THREE.Mesh(m, solidMat);
    mesh.name = 'GlacierTrackSolidBatch';
    group.add(mesh);
  }
  if (glowGeoms.length > 0) {
    const m = mergeGeometries(glowGeoms, false)!;
    glowGeoms.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    geometries.push(m);
    const mesh = new THREE.Mesh(m, glowMat);
    mesh.name = 'GlacierTrackGlowBatch';
    group.add(mesh);
  }
  if (outlineGeoms.length > 0) {
    const m = mergeGeometries(outlineGeoms, false)!;
    outlineGeoms.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    geometries.push(m);
    const mesh = new THREE.Mesh(m, outlineMat);
    mesh.name = 'GlacierTrackOutlineBatch';
    group.add(mesh);
  }

  const applyMood = (mood: GlacierMood) => {
    const cfg = GLACIER_MOODS[mood];
    outlineMat.color.setHex(cfg.outlineColor);
    rimColorUniform.value.setHex(cfg.rimTint);
    glowUniform.value = cfg.iceGlow;
    railGlowUniform.value = Math.max(0.85, cfg.iceGlow * 0.95);
    iceVaultMat.opacity = mood === 'arctic_day' ? 0.78 : 0.85;
  };

  return {
    group,
    applyMood,
    update: (time: number) => {
      railTimeUniform.value = time;
      boostPadMat.uniforms.uTime.value = time;
      // Gently wave the rescue-orange outpost pennants in the polar wind
      for (let i = 0; i < pennantMeshes.length; i++) {
        pennantMeshes[i].rotation.y = Math.sin(time * 4.2 + i * 1.1) * 0.22;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      toonGrad.dispose();
    },
  };
}
