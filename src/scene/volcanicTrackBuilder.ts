import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  getVolcanicTrackMetadata,
  sampleVolcanicTrackArray,
  sampleVolcanicTrackAt,
  VOLCANIC_BOOST_PADS,
  VOLCANIC_DECK_THICKNESS,
  VOLCANIC_START_T,
  VOLCANIC_TUNNEL_RANGE,
  VolcanicTrackFrame,
} from './volcanicTrackMath';
import { VOLCANIC_MOODS, VolcanicMood } from './volcanicSky';
import { createSeededRandom, range } from './seededRandom';
import {
  applySolidVertexColor,
  applyVertexGradient,
  createSmoothOutlineGeometry,
  createStylizedMaterial,
  createToonGradientMap,
  prepForVertexBatch,
  warpWonkyGeometry,
} from './stylizedGeo';

export interface VolcanicTrackBuildResult {
  group: THREE.Group;
  applyMood: (mood: VolcanicMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

function frameToMatrix(frame: VolcanicTrackFrame, out = new THREE.Matrix4()): THREE.Matrix4 {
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

function paintVolcanicRoadTexture(size: number, seed: number): {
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

  // Warm charcoal-plum mortar base (reads crisply against glowing lava & dark cliffs)
  ctx.fillStyle = '#332939';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  const curbW = Math.round(size * 0.075);
  const innerX = curbW;
  const innerW = size - curbW * 2;

  const slabs = [
    ['#524758', '#685b6d', '#3e3545'],
    ['#4b4152', '#5f5466', '#393140'],
    ['#584c5c', '#6e6072', '#423848'],
    ['#4d4454', '#635969', '#3b3442'],
  ];

  // Staggered volcanic basalt roadway slabs
  const rows = 4;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 4;
    const colW = innerW / cols;
    const stagger = (row % 2) * (colW * 0.5);
    const y = row * rowH;
    for (let col = -1; col <= cols; col++) {
      const x = innerX + col * colW + stagger;
      const p = slabs[(row * 3 + col * 5 + 16) % slabs.length];
      ctx.fillStyle = p[0];
      ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
      ctx.fillStyle = p[1];
      ctx.fillRect(x + 2, y + 2, colW - 4, 4);
      ctx.fillStyle = p[2];
      ctx.fillRect(x + 2, y + rowH - 6, colW - 4, 4);

      ctx.strokeStyle = 'rgba(28, 20, 32, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1.5, y + 1.5, colW - 3, rowH - 3);

      // Subtle glowing ember crack vein on occasional slab joints
      if ((row + col) % 3 === 0) {
        ctx.strokeStyle = 'rgba(255, 118, 36, 0.24)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 3, y + rowH - 1);
        ctx.lineTo(x + colW - 3, y + rowH - 1);
        ctx.stroke();
      }

      bCtx.fillStyle = '#cfcfcf';
      bCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
    }
  }

  // Subtle mineral speckles
  for (let i = 0; i < 850; i++) {
    const gx = innerX + rng() * innerW;
    const gy = rng() * size;
    const gr = 1 + rng() * 2.2;
    ctx.fillStyle = rng() > 0.45 ? 'rgba(255, 224, 194, 0.065)' : 'rgba(22, 14, 26, 0.14)';
    ctx.fillRect(gx, gy, gr, gr);
  }

  // Subtle tire wear lanes
  const drawLaneWear = (cx: number, w: number) => {
    const grad = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
    grad.addColorStop(0, 'rgba(20, 14, 24, 0)');
    grad.addColorStop(0.32, 'rgba(18, 12, 22, 0.24)');
    grad.addColorStop(0.5, 'rgba(18, 12, 22, 0.12)');
    grad.addColorStop(0.68, 'rgba(18, 12, 22, 0.24)');
    grad.addColorStop(1, 'rgba(20, 14, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - w, 0, w * 2, size);
  };
  drawLaneWear(size * 0.29, size * 0.13);
  drawLaneWear(size * 0.71, size * 0.13);

  // Subtle painted lane chevrons (warm amber & sulfur-ivory for high readability)
  for (const cx of [size * 0.29, size * 0.71]) {
    for (let r = 0; r < 2; r++) {
      const cy = size * 0.25 + r * size * 0.5;
      ctx.strokeStyle = 'rgba(255, 166, 56, 0.34)';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 32, cy + 26);
      ctx.lineTo(cx, cy - 10);
      ctx.lineTo(cx + 32, cy + 26);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 242, 212, 0.42)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx - 32, cy + 26);
      ctx.lineTo(cx, cy - 10);
      ctx.lineTo(cx + 32, cy + 26);
      ctx.stroke();
    }
  }

  // Glowing molten-amber dashed center racing line
  const dashCount = 4;
  const dashStep = size / dashCount;
  for (let i = 0; i < dashCount; i++) {
    const dy = i * dashStep + 14;
    const dh = dashStep * 0.55;
    ctx.fillStyle = '#241724';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 9, dy - 2, 18, dh + 4, 6);
    ctx.fill();

    ctx.fillStyle = '#ff9224';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 6.5, dy, 13, dh, 4.5);
    ctx.fill();

    ctx.fillStyle = '#fff0b3';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 2.4, dy + 4, 4.8, dh - 8, 2);
    ctx.fill();
  }

  // Crisp boundary pinstripes
  ctx.fillStyle = '#1b111f';
  ctx.fillRect(curbW, 0, 8, size);
  ctx.fillRect(size - curbW - 8, 0, 8, size);
  ctx.fillStyle = '#ffd9a0';
  ctx.fillRect(curbW + 8, 0, 4, size);
  ctx.fillRect(size - curbW - 12, 0, 4, size);

  // High-contrast molten-crimson & pale-bone candy-striped kerbs
  const stripes = 8;
  const sH = size / stripes;
  for (let i = 0; i < stripes; i++) {
    const sy = i * sH;
    const alt = i % 2 === 0;
    const col = alt ? '#e8492c' : '#f7ead6';
    const hi = alt ? '#ff7c4c' : '#ffffff';
    for (const side of [0, 1]) {
      const sx = side === 0 ? 0 : size - curbW;
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy, curbW, sH);
      ctx.fillStyle = hi;
      ctx.fillRect(sx + 3, sy + 3, curbW - 6, 8);
      ctx.strokeStyle = 'rgba(26, 16, 28, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + curbW, sy);
      ctx.stroke();
    }
    bCtx.fillStyle = '#f2f2f2';
    bCtx.fillRect(0, sy + 2, curbW, sH - 4);
    bCtx.fillRect(size - curbW, sy + 2, curbW, sH - 4);
  }

  return { albedo: aCanvas, bump: bCanvas };
}

function paintVolcanicDeckSideTexture(w: number, h: number, seed: number): HTMLCanvasElement {
  const rng = createSeededRandom(seed);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#251c2c';
  ctx.fillRect(0, 0, w, h);

  const palettes = [
    ['#4a3748', '#694e5a', '#2c2030'],
    ['#413245', '#5d4758', '#261c2b'],
    ['#543b42', '#78514e', '#312028'],
  ];

  const rows = 3;
  const rowH = h / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 4 + (row % 2);
    const colW = w / cols;
    const off = (row % 2) * (colW * 0.42);
    for (let col = -1; col <= cols; col++) {
      const p = palettes[(row + col + 8) % palettes.length];
      const x = col * colW + off + 3;
      const y = row * rowH + 3;
      ctx.fillStyle = p[0];
      ctx.beginPath();
      ctx.roundRect(x, y, colW - 6, rowH - 6, 6);
      ctx.fill();
      ctx.fillStyle = p[1];
      ctx.fillRect(x + 2, y + 2, colW - 10, 6);
      ctx.fillStyle = p[2];
      ctx.fillRect(x + 2, y + rowH - 12, colW - 10, 6);

      // Subtle forged bronze rivet on corner blocks
      if (row === 1 && rng() > 0.35) {
        ctx.fillStyle = '#d48a48';
        ctx.beginPath();
        ctx.arc(x + 12, y + rowH * 0.5, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Molten copper cornice band hugging top edge of deck fascia
  const corniceH = Math.max(10, Math.round(h * 0.16));
  ctx.fillStyle = '#c4512b';
  ctx.fillRect(0, 0, w, corniceH);
  ctx.fillStyle = '#ff9d42';
  ctx.fillRect(0, 0, w, Math.max(4, Math.round(h * 0.055)));

  return canvas;
}

function paintBannerTexture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(4, 4);
  ctx.fillStyle = '#201324';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#ff6d1f';
  ctx.fillRect(0, 0, 256, 9);
  ctx.fillRect(0, 55, 256, 9);
  ctx.fillStyle = '#ffe599';
  ctx.fillRect(0, 2, 256, 3);
  ctx.fillRect(0, 57, 256, 3);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 16; col++) {
      if ((row + col) % 2 === 0) {
        ctx.fillStyle = '#ffe8c2';
        ctx.beginPath();
        ctx.roundRect(col * 16 + 1, 9 + row * 15.3 + 1, 14, 13.3, 2);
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
      const check = (row + col) % 2 === 0;
      ctx.fillStyle = check ? 'rgba(255,232,194,0.96)' : 'rgba(30,18,34,0.9)';
      ctx.beginPath();
      ctx.roundRect(24 + col * 16 + 0.5, row * 16 + 0.5, 15, 15, 2.5);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#ff7b1f';
  ctx.beginPath();
  ctx.roundRect(22, 64, 212, 9, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,234,196,0.9)';
  const drawSlot = (sx: number, sy: number) => {
    ctx.beginPath();
    ctx.roundRect(sx, sy, 32, 5, 2.5);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(sx, sy, 5, 21, 2.5);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(sx + 27, sy, 5, 21, 2.5);
    ctx.fill();
  };
  for (let row = 0; row < 3; row++) {
    drawSlot(56, 96 + row * 48);
    drawSlot(168, 112 + row * 48);
  }
  return canvas;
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
    float distCenter = abs(vUv.x - 0.5) * 2.0;
    float scroll = fract(vUv.y * 3.5 - uTime * 2.9 + distCenter * 0.65);
    float chev = smoothstep(0.06, 0.22, scroll) * (1.0 - smoothstep(0.55, 0.72, scroll));
    float chevCore = smoothstep(0.24, 0.34, scroll) * (1.0 - smoothstep(0.45, 0.56, scroll));

    float border = smoothstep(0.82, 0.90, distCenter) * (1.0 - smoothstep(0.96, 1.0, distCenter));
    float innerMask = 1.0 - smoothstep(0.92, 1.0, distCenter);
    float endFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);

    vec3 baseCol = vec3(0.32, 0.10, 0.04);
    vec3 goldCol = vec3(1.0, 0.68, 0.18);
    vec3 tealCol = vec3(0.18, 0.95, 0.80);
    float pulse = 0.88 + 0.12 * sin(uTime * 6.5 - vUv.y * 10.0);

    vec3 col = mix(baseCol, goldCol, chev * 0.95);
    col = mix(col, tealCol, chevCore * 0.58);
    col = mix(col, vec3(1.0, 0.96, 0.82), border * 0.9 + chevCore * 0.32);
    col *= pulse * uGlow;

    float alpha = (0.44 * innerMask + chev * 0.56 * innerMask + border * 0.88) * endFade;
    if (alpha < 0.03) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function addTrackBeam(
  solid: THREE.BufferGeometry[],
  outline: THREE.BufferGeometry[] | undefined,
  worldMat: THREE.Matrix4,
  a: THREE.Vector3,
  b: THREE.Vector3,
  width: number,
  depth: number,
  cBot: number,
  cMid: number,
  cTop: number,
  seed: number,
  outlineThickness = 0.24
): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.01) return;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const raw = new THREE.BoxGeometry(width, len, depth, 1, 2, 1);
  applyVertexGradient(raw, cBot, cMid, cTop, { seed, directionalWarmth: 0.12 });
  const m = new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  pushStyled(solid, raw, m, outline, outline ? outlineThickness : 0);
}

function stampFoundryGantryPylon(
  solid: THREE.BufferGeometry[],
  glow: THREE.BufferGeometry[],
  outline: THREE.BufferGeometry[],
  worldMat: THREE.Matrix4,
  side: -1 | 1,
  seed: number
): void {
  // Heavy stepped basalt & concrete blast-furnace footing sunk firmly beneath deck level
  const baseRaw = new THREE.BoxGeometry(10.5, 14, 12.5);
  applyVertexGradient(baseRaw, 0x1e1824, 0x3b2d3b, 0x614645, { seed: seed + 1 });
  pushStyled(
    solid,
    baseRaw,
    new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(0, -1.5, 0)),
    outline,
    0.34
  );

  // Twin massive vertical I-beam forged-iron stanchions
  for (const dz of [-3.8, 3.8]) {
    addTrackBeam(
      solid,
      outline,
      worldMat,
      new THREE.Vector3(-side * 1.4, 4.5, dz),
      new THREE.Vector3(side * 0.2, 22.8, dz),
      2.6,
      2.4,
      0x1e1724,
      0x3d2d36,
      0x7a4f38,
      seed + 10 + dz,
      0.26
    );
  }
  // Diagonal X-braced steel truss struts connecting stanchions
  addTrackBeam(solid, undefined, worldMat, new THREE.Vector3(-side * 1.0, 5.5, -3.5), new THREE.Vector3(-side * 0.2, 13.5, 3.5), 1.0, 1.0, 0x261c26, 0x5c3828, 0x995e36, seed + 20, 0);
  addTrackBeam(solid, undefined, worldMat, new THREE.Vector3(-side * 1.0, 5.5, 3.5), new THREE.Vector3(-side * 0.2, 13.5, -3.5), 1.0, 1.0, 0x261c26, 0x5c3828, 0x995e36, seed + 21, 0);
  addTrackBeam(solid, undefined, worldMat, new THREE.Vector3(-side * 0.4, 13.8, -3.5), new THREE.Vector3(side * 0.1, 21.8, 3.5), 1.0, 1.0, 0x261c26, 0x5c3828, 0x995e36, seed + 22, 0);
  addTrackBeam(solid, undefined, worldMat, new THREE.Vector3(-side * 0.4, 13.8, 3.5), new THREE.Vector3(side * 0.1, 21.8, -3.5), 1.0, 1.0, 0x261c26, 0x5c3828, 0x995e36, seed + 23, 0);

  // Heavy forged blast-furnace block flanking outer side
  const coreRaw = new THREE.BoxGeometry(6.8, 13.0, 8.8);
  applyVertexGradient(coreRaw, 0x211926, 0x452d34, 0x7d4c38, { seed: seed + 30 });
  pushStyled(
    solid,
    coreRaw,
    new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(side * 2.4, 10.5, 0)),
    outline,
    0.32
  );

  // Glowing molten slag cauldron trough facing the track
  const troughRaw = new THREE.BoxGeometry(2.6, 3.2, 6.4);
  applyVertexGradient(troughRaw, 0x3b2420, 0x6b3828, 0xa85e32, { seed: seed + 35 });
  pushStyled(
    solid,
    troughRaw,
    new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(-side * 2.2, 6.6, 0)),
    outline,
    0.18
  );
  const magmaRaw = new THREE.BoxGeometry(2.2, 1.1, 5.6);
  applyVertexGradient(magmaRaw, 0xff4500, 0xffa624, 0xfff3ad, { seed: seed + 36 });
  pushStyled(
    glow,
    magmaRaw,
    new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(-side * 2.2, 8.1, 0))
  );

  // Twin tall riveted cylindrical foundry smokestacks crowning each pylon (no cone roofs!)
  for (const [idx, sz, sh, sr] of [[0, -2.5, 16.5, 1.75], [1, 2.7, 13.2, 1.45]] as const) {
    const stRaw = new THREE.CylinderGeometry(sr * 0.88, sr * 1.14, sh, 8, 1);
    stRaw.translate(0, sh * 0.5, 0);
    applyVertexGradient(stRaw, 0x201824, 0x453036, 0x734b3b, { seed: seed + 40 + idx });
    pushStyled(
      solid,
      stRaw,
      new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(side * 2.6, 16.8, sz)),
      outline,
      0.26
    );
    const rimRaw = new THREE.CylinderGeometry(sr * 1.08, sr * 0.94, 1.3, 8, 1);
    applyVertexGradient(rimRaw, 0x8f240e, 0xff621a, 0xffdb7a, { seed: seed + 45 + idx });
    pushStyled(
      glow,
      rimRaw,
      new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(side * 2.6, 16.8 + sh, sz))
    );
    const collarRaw = new THREE.CylinderGeometry(sr * 1.16, sr * 1.16, 0.9, 8, 1);
    applyVertexGradient(collarRaw, 0x5c2c16, 0xa85d2d, 0xd98e48, { seed: seed + 48 + idx });
    pushStyled(
      solid,
      collarRaw,
      new THREE.Matrix4().copy(worldMat).multiply(new THREE.Matrix4().makeTranslation(side * 2.6, 16.8 + sh * 0.52, sz))
    );
  }
}

/**
 * Builds the complete ~3.55 km stylized volcanic road circuit for Ignis Caldera,
 * anchored to the exact spline in `volcanicTrackMath.ts`.
 */
export function buildVolcanicTrack(options: {
  maxAnisotropy: number;
  getTerrainHeight: (x: number, z: number) => number;
}): VolcanicTrackBuildResult {
  const { maxAnisotropy, getTerrainHeight } = options;
  const group = new THREE.Group();
  group.name = 'VolcanicRaceTrack';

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

  const roadPaint = paintVolcanicRoadTexture(512, 6031);
  const roadAlbedo = configureTex(roadPaint.albedo, true);
  const roadBump = configureTex(roadPaint.bump, false);
  const deckSideAlbedo = configureTex(paintVolcanicDeckSideTexture(512, 256, 7093), true);
  const bannerTex = configureTex(paintBannerTexture(), true);
  bannerTex.wrapS = THREE.ClampToEdgeWrapping;
  bannerTex.wrapT = THREE.ClampToEdgeWrapping;
  const startGridTex = configureTex(paintStartGridTexture(), true);
  startGridTex.wrapS = THREE.ClampToEdgeWrapping;
  startGridTex.wrapT = THREE.ClampToEdgeWrapping;

  const toonGrad = createToonGradientMap([112, 186, 255]);
  const glowUniform = { value: 1.05 };
  const rimColorUniform = { value: new THREE.Color(0xff925c) };
  const rimStrengthUniform = { value: 0.25 };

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
  const outlineMat = new THREE.MeshBasicMaterial({
    color: VOLCANIC_MOODS.ember_dusk.outlineColor,
    side: THREE.BackSide,
  });
  materials.push(solidMat, glowMat, outlineMat);

  const meta = getVolcanicTrackMetadata();
  const SEGMENTS = 1080;
  const CROSS_SEGS = 8;
  const frames = sampleVolcanicTrackArray(SEGMENTS);
  const totalV = Math.max(1, Math.round(meta.totalLengthMeters / 26));
  const deckTotalV = Math.max(1, Math.round(meta.totalLengthMeters / 18));

  // --- 1. Top Volcanic Flagstone Road Surface Ribbon ---
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUV: number[] = [];
  const roadIdx: number[] = [];
  const cols = CROSS_SEGS + 1;

  for (let i = 0; i <= SEGMENTS; i++) {
    const f = frames[i % SEGMENTS];
    const v = (i / SEGMENTS) * totalV;
    for (let c = 0; c <= CROSS_SEGS; c++) {
      const u = c / CROSS_SEGS;
      const offset = (u - 0.5) * f.width;
      roadPos.push(
        f.position.x + f.binormal.x * offset,
        f.position.y + f.binormal.y * offset,
        f.position.z + f.binormal.z * offset
      );
      roadNorm.push(f.normal.x, f.normal.y, f.normal.z);
      roadUV.push(u, v);
    }
    if (i < SEGMENTS) {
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
    emissive: 0x705348,
    emissiveMap: roadAlbedo,
    emissiveIntensity: 0.18,
  });
  materials.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeom, roadMat);
  roadMesh.name = 'VolcanicRoadSurface';
  group.add(roadMesh);

  // --- 2. Thick Trapezoidal Obsidian Deck Underside & Retaining Walls ---
  const dropY = VOLCANIC_DECK_THICKNESS;
  const sidePos: number[] = [];
  const sideUV: number[] = [];
  const sideIdx: number[] = [];

  const makePt = (f: VolcanicTrackFrame, right: number, up: number) =>
    new THREE.Vector3(
      f.position.x + f.binormal.x * right + f.normal.x * up,
      f.position.y + f.binormal.y * right + f.normal.y * up,
      f.position.z + f.binormal.z * right + f.normal.z * up
    );

  const addQuadStrip = (
    samplePair: (f: VolcanicTrackFrame) => [THREE.Vector3, THREE.Vector3],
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
      if (i < SEGMENTS) {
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

  const botHalf = (f: VolcanicTrackFrame) => Math.max(3.6, f.width * 0.5 - 3.6);
  addQuadStrip((f) => [makePt(f, -f.width * 0.5, 0.0), makePt(f, -botHalf(f), -dropY)], 0.5, true);
  addQuadStrip((f) => [makePt(f, -botHalf(f), -dropY), makePt(f, botHalf(f), -dropY)], 2.0, true);
  addQuadStrip((f) => [makePt(f, botHalf(f), -dropY), makePt(f, f.width * 0.5, 0.0)], 0.5, true);

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(sideUV, 2));
  deckGeom.setIndex(sideIdx);
  deckGeom.computeVertexNormals();
  geometries.push(deckGeom);

  const deckMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: deckSideAlbedo,
    emissive: 0x7a4228,
    emissiveMap: deckSideAlbedo,
    emissiveIntensity: 0.24,
  });
  materials.push(deckMat);
  const deckMesh = new THREE.Mesh(deckGeom, deckMat);
  deckMesh.name = 'VolcanicDeckBody';
  group.add(deckMesh);

  // --- 3. Continuous Animated Molten-Ember Energy Guardrails ---
  const railTimeUniform = { value: 0 };
  const railGlowUniform = { value: 1.08 };
  const railMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  railMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = railGlowUniform;
    shader.uniforms.uTime = railTimeUniform;
    shader.vertexShader =
      'varying float vRailDist;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRailDist = uv.y;');
    shader.fragmentShader =
      'uniform float uGlowIntensity;\nuniform float uTime;\nvarying float vRailDist;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float railWave = pow(0.5 + 0.5 * sin(vRailDist * 0.36 - uTime * 6.2), 4.0);
        float railPulse = 0.66 + 0.95 * railWave;
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity * railPulse;`
      );
  };
  materials.push(railMat);

  const railPos: number[] = [];
  const railCol: number[] = [];
  const railUV: number[] = [];
  const railIdx: number[] = [];
  const cGold = new THREE.Color(0xffb52e);
  const cOrange = new THREE.Color(0xff5e1a);
  const cCrimson = new THREE.Color(0xff2957);

  const addRailStrip = (
    samplePair: (f: VolcanicTrackFrame) => [THREE.Vector3, THREE.Vector3],
    flipWinding: boolean
  ) => {
    const startV = railPos.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      railPos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const absK = Math.abs(f.curvature);
      const col = absK > 0.011 ? cCrimson : absK > 0.007 ? cOrange : cGold;
      railCol.push(col.r, col.g, col.b, col.r, col.g, col.b);
      const dist = (i / SEGMENTS) * meta.totalLengthMeters;
      railUV.push(0, dist, 1, dist);
      if (i < SEGMENTS) {
        const i0 = startV + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) {
          railIdx.push(i0, i2, i1, i1, i2, i3);
        } else {
          railIdx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  const railHalf = 0.16;
  for (const side of [-1, 1]) {
    addRailStrip((f) => {
      const cx = side * (f.width * 0.5 + 0.18);
      return [makePt(f, cx - railHalf, 0.08), makePt(f, cx + railHalf, 0.08)];
    }, false);
    addRailStrip((f) => {
      const cx = side * (f.width * 0.5 + 0.18);
      return [makePt(f, cx - railHalf, 0.08), makePt(f, cx - railHalf, -0.32)];
    }, true);
    addRailStrip((f) => {
      const cx = side * (f.width * 0.5 + 0.18);
      return [makePt(f, cx + railHalf, -0.32), makePt(f, cx + railHalf, 0.08)];
    }, true);
  }
  const railGeom = new THREE.BufferGeometry();
  railGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
  railGeom.setAttribute('color', new THREE.Float32BufferAttribute(railCol, 3));
  railGeom.setAttribute('uv', new THREE.Float32BufferAttribute(railUV, 2));
  railGeom.setIndex(railIdx);
  railGeom.computeVertexNormals();
  geometries.push(railGeom);
  const railsMesh = new THREE.Mesh(railGeom, railMat);
  railsMesh.name = 'VolcanicEnergyRails';
  group.add(railsMesh);

  // --- Collectors for merged static landmarks (ultra-low draw calls!) ---
  const solidGeoms: THREE.BufferGeometry[] = [];
  const glowGeoms: THREE.BufferGeometry[] = [];
  const outlineGeoms: THREE.BufferGeometry[] = [];

  // --- 4. Grounded Forged Basalt Viaduct Piers (strict clearance from lower road deck!) ---
  const pierHitsAnyOtherRoad = (
    px: number,
    pz: number,
    pierRadius: number,
    topY: number,
    selfT: number
  ): boolean => {
    const safeEdgeMargin = pierRadius + 5.5;
    for (let j = 0; j < SEGMENTS; j++) {
      const other = frames[j];
      const dt = Math.min(Math.abs(other.t - selfT), 1 - Math.abs(other.t - selfT));
      if (dt < 0.04) continue;
      // Check against any road segment passing underneath or at similar elevation
      if (other.position.y > topY + 2) continue;
      const hd = Math.hypot(px - other.position.x, pz - other.position.z);
      if (hd < other.width * 0.5 + safeEdgeMargin) {
        return true;
      }
    }
    return false;
  };

  const pierStride = 18;
  for (let i = 0; i < SEGMENTS; i += pierStride) {
    const f = frames[i];
    const deckBotY = f.position.y - VOLCANIC_DECK_THICKNESS + 0.8;
    const terrainY = getTerrainHeight(f.position.x, f.position.z);
    const groundY = Math.max(-8, terrainY);
    const dropH = deckBotY - groundY;
    if (dropH < 3.5) continue;

    // Cleanly skip any pier whose footprint would encroach on a lower/same-level road deck
    // so the upper overpass forms an unobstructed span with zero floating side columns.
    const rTop = 4.8;
    const rBot = 7.4;
    if (pierHitsAnyOtherRoad(f.position.x, f.position.z, rBot, f.position.y, f.t)) continue;

    const px = f.position.x;
    const pz = f.position.z;
    const pTerrainY = Math.max(-10, getTerrainHeight(px, pz));
    const pH = Math.max(8, deckBotY - pTerrainY + 6);

    const pRaw = new THREE.CylinderGeometry(rTop, rBot, pH, 6, 2);
    const pier = warpWonkyGeometry(pRaw, { seed: 2000 + i, jitter: 0.45, pinBottom: false });
    pRaw.dispose();
    applyVertexGradient(
      pier,
      pTerrainY < 3 ? 0x9c2810 : 0x261d2e,
      0x453548,
      0x78564a,
      { seed: 2001 + i }
    );
    const pm = new THREE.Matrix4().makeTranslation(px, deckBotY - pH * 0.5 + 1.0, pz);
    pushStyled(solidGeoms, pier, pm, i % (pierStride * 2) === 0 ? outlineGeoms : undefined, 0.36);

    // Glowing lava collar ring where piers plunge straight into the molten lake
    if (pTerrainY < 2.5) {
      const collarRaw = new THREE.TorusGeometry(rBot * 1.08, 1.05, 5, 10);
      collarRaw.rotateX(Math.PI * 0.5);
      applyVertexGradient(collarRaw, 0xff4000, 0xff9f1c, 0xfff099, { seed: 2100 + i });
      const cm = new THREE.Matrix4().makeTranslation(px, 0.9, pz);
      pushStyled(glowGeoms, collarRaw, cm);
    }
  }

  // --- 5. Start / Finish Line Decal & Iron Maw Foundry Citadel Gate (aligned on VOLCANIC_START_T) ---
  const startFrame = sampleVolcanicTrackAt(VOLCANIC_START_T);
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
  const dSegW = CROSS_SEGS;
  const dPos: number[] = [];
  const dUV: number[] = [];
  const dIdx: number[] = [];
  const decalSpanT = 28 / meta.totalLengthMeters;
  for (let i = 0; i <= dSegL; i++) {
    const v = i / dSegL;
    const f = sampleVolcanicTrackAt(VOLCANIC_START_T + (v - 0.875) * decalSpanT);
    for (let c = 0; c <= dSegW; c++) {
      const u = c / dSegW;
      const ox = (u - 0.5) * f.width;
      dPos.push(
        f.position.x + f.binormal.x * ox + f.normal.x * 0.03,
        f.position.y + f.binormal.y * ox + f.normal.y * 0.03,
        f.position.z + f.binormal.z * ox + f.normal.z * 0.03
      );
      dUV.push(u, v);
    }
    if (i < dSegL) {
      const rowA = i * (dSegW + 1);
      const rowB = (i + 1) * (dSegW + 1);
      for (let c = 0; c < dSegW; c++) {
        dIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
      }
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
  const halfGate = startFrame.width * 0.5 + 6.4;
  stampFoundryGantryPylon(
    solidGeoms,
    glowGeoms,
    outlineGeoms,
    new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(-halfGate, 0, 0)),
    -1,
    8101
  );
  stampFoundryGantryPylon(
    solidGeoms,
    glowGeoms,
    outlineGeoms,
    new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(halfGate, 0, 0)),
    1,
    8121
  );

  // Heavy squared industrial Iron Foundry overhead gantry truss bridge spanning the Start/Finish straight
  const gantryYBot = 17.8;
  const gantryYTop = 21.8;
  const gantrySpan = halfGate + 1.2;
  for (const gz of [-3.4, 3.4]) {
    addTrackBeam(
      solidGeoms,
      outlineGeoms,
      startMat4,
      new THREE.Vector3(-gantrySpan, gantryYBot, gz),
      new THREE.Vector3(gantrySpan, gantryYBot, gz),
      1.6,
      1.6,
      0x201826,
      0x47333b,
      0x85543c,
      8130 + gz,
      0.24
    );
    addTrackBeam(
      solidGeoms,
      outlineGeoms,
      startMat4,
      new THREE.Vector3(-gantrySpan, gantryYTop, gz),
      new THREE.Vector3(gantrySpan, gantryYTop, gz),
      1.8,
      1.8,
      0x241b28,
      0x4e363c,
      0x99603c,
      8135 + gz,
      0.26
    );
    const trussSegs = 6;
    for (let k = 0; k < trussSegs; k++) {
      const x0 = -gantrySpan + (k / trussSegs) * gantrySpan * 2;
      const x1 = -gantrySpan + ((k + 1) / trussSegs) * gantrySpan * 2;
      const upFirst = k % 2 === 0;
      addTrackBeam(
        solidGeoms,
        undefined,
        startMat4,
        new THREE.Vector3(x0, upFirst ? gantryYBot : gantryYTop, gz),
        new THREE.Vector3(x1, upFirst ? gantryYTop : gantryYBot, gz),
        0.85,
        0.85,
        0x261d28,
        0x613c2c,
        0xa8663a,
        8140 + k,
        0
      );
      addTrackBeam(
        solidGeoms,
        undefined,
        startMat4,
        new THREE.Vector3(x0, gantryYBot, gz),
        new THREE.Vector3(x0, gantryYTop, gz),
        0.85,
        0.85,
        0x221926,
        0x4a3438,
        0x80513a,
        8150 + k,
        0
      );
    }
  }
  // Overhead steel catwalk deck plate + cross ties
  const catwalkRaw = new THREE.BoxGeometry(gantrySpan * 2, 0.9, 7.6);
  applyVertexGradient(catwalkRaw, 0x201824, 0x423038, 0x734b3b, { seed: 8158 });
  pushStyled(
    solidGeoms,
    catwalkRaw,
    new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(0, gantryYTop + 0.8, 0)),
    outlineGeoms,
    0.22
  );
  // 5 rectangular industrial downward-facing starting-light lamp housings across front edge
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * (startFrame.width * 0.16);
    const housingRaw = new THREE.BoxGeometry(2.6, 2.2, 2.2);
    applyVertexGradient(housingRaw, 0x1a1420, 0x332732, 0x5c3c32, { seed: 8160 + i });
    pushStyled(
      solidGeoms,
      housingRaw,
      new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(lx, gantryYBot - 1.4, 3.8)),
      outlineGeoms,
      0.16
    );
    const lampRaw = new THREE.BoxGeometry(1.9, 1.3, 0.6);
    applyVertexGradient(lampRaw, 0xff3300, 0xff9f1f, 0xfff5b0, { seed: 8166 + i });
    pushStyled(
      glowGeoms,
      lampRaw,
      new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(lx, gantryYBot - 1.5, 4.75))
    );
    pushStyled(
      glowGeoms,
      lampRaw.clone(),
      new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(lx, gantryYBot - 1.5, 2.85))
    );
  }
  // Dual center industrial hazard beacon masts atop the gantry bridge (zero crystal spires!)
  for (const mx of [-4.2, 4.2]) {
    addTrackBeam(
      solidGeoms,
      outlineGeoms,
      startMat4,
      new THREE.Vector3(mx, gantryYTop + 1.2, 0),
      new THREE.Vector3(mx, gantryYTop + 7.2, 0),
      0.9,
      0.9,
      0x241b28,
      0x523638,
      0x8c593c,
      8172 + mx,
      0.16
    );
    const beaconRaw = new THREE.BoxGeometry(1.6, 1.4, 1.6);
    applyVertexGradient(beaconRaw, 0xff4000, 0xffad29, 0xfff8bf, { seed: 8176 + mx });
    pushStyled(
      glowGeoms,
      beaconRaw,
      new THREE.Matrix4().copy(startMat4).multiply(new THREE.Matrix4().makeTranslation(mx, gantryYTop + 7.8, 0))
    );
  }

  // Overhead checkered banner tightly framed inside the steel gantry truss
  const bannerGeom = new THREE.PlaneGeometry(startFrame.width + 1.2, 4.1);
  geometries.push(bannerGeom);
  const bannerMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: bannerTex,
    emissive: 0xffa04a,
    emissiveMap: bannerTex,
    emissiveIntensity: 0.34,
    side: THREE.DoubleSide,
  });
  materials.push(bannerMat);
  const bannerGroup = new THREE.Group();
  const bFront = new THREE.Mesh(bannerGeom, bannerMat);
  bFront.position.set(0, gantryYBot + 2.0, 2.95);
  const bBack = new THREE.Mesh(bannerGeom, bannerMat);
  bBack.position.set(0, gantryYBot + 2.0, -2.95);
  bannerGroup.add(bFront, bBack);
  bannerGroup.applyMatrix4(startMat4);
  group.add(bannerGroup);

  // Tiered forged-iron smelter pit bunkers flanking the Foundry straight (distinct industrial silhouette)
  for (const side of [-1, 1]) {
    const sf = sampleVolcanicTrackAt(VOLCANIC_START_T + (side < 0 ? -0.015 : 0.018));
    const sm4 = frameToMatrix(sf).multiply(
      new THREE.Matrix4().makeTranslation(side * (sf.width * 0.5 + 9.2), -1.0, 0)
    );
    // Low heavy stepped bunker block sunk firmly into ground
    const baseRaw = new THREE.BoxGeometry(11.4, 9.6, 28, 1, 1, 2);
    applyVertexGradient(baseRaw, 0x1e1824, 0x3b2c3b, 0x6b4b42, { seed: 301 + side });
    pushStyled(
      solidGeoms,
      baseRaw,
      new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(0, 1.5, 0)),
      outlineGeoms,
      0.24
    );
    // Upper recessed control deck tier
    const deckTierRaw = new THREE.BoxGeometry(7.2, 4.4, 24);
    applyVertexGradient(deckTierRaw, 0x261c28, 0x4a343b, 0x80513c, { seed: 308 + side });
    pushStyled(
      solidGeoms,
      deckTierRaw,
      new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(side * 1.8, 8.2, 0)),
      outlineGeoms,
      0.22
    );
    // Flat heavy steel blast visor cantilevered over pit bays
    const visorRaw = new THREE.BoxGeometry(12.6, 1.2, 29.2);
    applyVertexGradient(visorRaw, 0x3a201c, 0x7a3d2a, 0xc26e3a, { seed: 315 + side });
    pushStyled(
      solidGeoms,
      visorRaw,
      new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(-side * 0.4, 6.4, 0)),
      outlineGeoms,
      0.18
    );
    // 3 glowing recessed garage work-bay doorways facing the track
    for (const bz of [-8.2, 0, 8.2]) {
      const bayRaw = new THREE.BoxGeometry(1.1, 3.6, 5.2);
      applyVertexGradient(bayRaw, 0xff4500, 0xffa624, 0xfff0aa, { seed: 320 + bz });
      pushStyled(
        glowGeoms,
        bayRaw,
        new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(-side * 5.6, 3.4, bz))
      );
      // Small industrial exhaust vent stack on bunker roof
      const stackRaw = new THREE.CylinderGeometry(0.75, 0.95, 5.8, 6, 1);
      applyVertexGradient(stackRaw, 0x211926, 0x4a3338, 0x78503d, { seed: 330 + bz });
      pushStyled(
        solidGeoms,
        stackRaw,
        new THREE.Matrix4().copy(sm4).multiply(new THREE.Matrix4().makeTranslation(side * 3.4, 13.0, bz)),
        outlineGeoms,
        0.16
      );
    }
  }

  // --- 6. Enclosed Carved Basalt Lava-Tube Cavern Tunnel (VOLCANIC_TUNNEL_RANGE) ---
  {
    const T_LEN = 46;
    const T_ARC = 10;
    const INNER_WALL_H = 6.2;
    const INNER_ARCH_RISE = 8.6; // Apex at ~13.6m (9m headroom over chase camera!)
    const WALL_THICK_BASE = 5.4;
    const rng = createSeededRandom(8601);

    const tPos: number[] = [];
    const tCol: number[] = [];
    const tIdx: number[] = [];

    const innerGrid: number[][] = [];
    const outerGrid: number[][] = [];
    const pushVert = (v: THREE.Vector3, c: THREE.Color) => {
      const idx = tPos.length / 3;
      tPos.push(v.x, v.y, v.z);
      tCol.push(c.r, c.g, c.b);
      return idx;
    };

    const cInnerBot = new THREE.Color(0x6e2b1d);
    const cInnerMid = new THREE.Color(0x322536);
    const cInnerTop = new THREE.Color(0x4b3545);
    const cOuterBot = new THREE.Color(0x231a29);
    const cOuterMid = new THREE.Color(0x423042);
    const cOuterTop = new THREE.Color(0x6b4e4c);
    const tmpCol = new THREE.Color();

    const evalProfileLocal = (
      halfWidth: number,
      ang: number,
      extraR: number,
      extraH: number,
      jitterR: number,
      sinkBase = 0
    ): { x: number; y: number } => {
      const halfSpan = halfWidth + 1.75 + extraR + jitterR;
      const cosA = Math.cos(ang); // +1 right, -1 left
      const sinA = Math.sin(ang); // 0 base, +1 apex
      const x = cosA * halfSpan;
      if (sinA < 0.01) return { x, y: -sinkBase };
      const wallLift = Math.min(1, sinA / 0.42) * (INNER_WALL_H + extraH * 0.45);
      const archLift = Math.pow(Math.max(0, sinA), 0.78) * (INNER_ARCH_RISE + extraH);
      return { x, y: (wallLift + archLift) * 0.92 + jitterR * 0.5 };
    };

    const makeProfilePt = (
      f: VolcanicTrackFrame,
      ang: number,
      extraR: number,
      extraH: number,
      jitterR: number,
      sinkBase = 0
    ): THREE.Vector3 => {
      const { x, y } = evalProfileLocal(f.width * 0.5, ang, extraR, extraH, jitterR, sinkBase);
      return new THREE.Vector3(
        f.position.x + f.binormal.x * x + f.normal.x * y,
        f.position.y + f.binormal.y * x + f.normal.y * y,
        f.position.z + f.binormal.z * x + f.normal.z * y
      );
    };

    for (let i = 0; i <= T_LEN; i++) {
      const u = i / T_LEN;
      const t = VOLCANIC_TUNNEL_RANGE.startT + u * (VOLCANIC_TUNNEL_RANGE.endT - VOLCANIC_TUNNEL_RANGE.startT);
      const f = sampleVolcanicTrackAt(t);
      const isPortal = i === 0 || i === T_LEN;
      const portalFlare = Math.pow(Math.max(0, 1 - Math.min(u, 1 - u) * 14), 2) * 2.2;
      const iRow: number[] = [];
      const oRow: number[] = [];

      for (let j = 0; j <= T_ARC; j++) {
        const v = j / T_ARC;
        const ang = Math.PI * (1 - v); // π (left wall) -> π/2 (apex) -> 0 (right wall)
        const sinA = Math.sin(ang);
        const rockNoise = isPortal
          ? 0.25 * Math.sin(j * 2.3)
          : (Math.sin(i * 1.15 + j * 1.9) * 0.55 + Math.cos(i * 0.7 - j * 2.4) * 0.45) * 0.95;

        const inPt = makeProfilePt(f, ang, portalFlare * 0.5, portalFlare * 0.45, rockNoise * 0.55, 2.2);
        const outerThick =
          WALL_THICK_BASE +
          portalFlare * 1.6 +
          (isPortal ? 1.8 : 0) +
          Math.abs(Math.sin(i * 0.63 + j * 1.37)) * 3.8 +
          sinA * 2.6;
        const outPt = makeProfilePt(f, ang, outerThick, outerThick * 0.95, rockNoise * 1.35, 9.0);

        tmpCol.copy(cInnerBot).lerp(cInnerMid, Math.min(1, sinA * 1.4)).lerp(cInnerTop, sinA * 0.55);
        iRow.push(pushVert(inPt, tmpCol));

        const ridgeWarm = Math.sin(i * 0.9 + j * 0.7) * 0.04;
        tmpCol.copy(cOuterBot).lerp(cOuterMid, Math.min(1, sinA * 1.3)).lerp(cOuterTop, Math.max(0, sinA * 0.8 + ridgeWarm));
        oRow.push(pushVert(outPt, tmpCol));
      }
      innerGrid.push(iRow);
      outerGrid.push(oRow);
    }

    // Inner cavern vault triangles (verified inward winding: tangent x binormal = -normal)
    for (let i = 0; i < T_LEN; i++) {
      for (let j = 0; j < T_ARC; j++) {
        const a = innerGrid[i][j];
        const b = innerGrid[i + 1][j];
        const c = innerGrid[i][j + 1];
        const d = innerGrid[i + 1][j + 1];
        tIdx.push(a, b, c, b, d, c);

        // Outer mountain carapace triangles (outward winding)
        const oa = outerGrid[i][j];
        const ob = outerGrid[i + 1][j];
        const oc = outerGrid[i][j + 1];
        const od = outerGrid[i + 1][j + 1];
        tIdx.push(oa, oc, ob, ob, oc, od);
      }
    }
    // Thick rock portal end-caps sealing inner wall to outer mountain ridge
    for (let j = 0; j < T_ARC; j++) {
      // Entry face (-tangent): normal x binormal = +tangent, so (ia, ic, ib) faces -tangent
      const ia = innerGrid[0][j];
      const ib = outerGrid[0][j];
      const ic = innerGrid[0][j + 1];
      const id = outerGrid[0][j + 1];
      tIdx.push(ia, ic, ib, ib, ic, id);
      // Exit face (+tangent): (ea, eb, ec) faces +tangent
      const ea = innerGrid[T_LEN][j];
      const eb = outerGrid[T_LEN][j];
      const ec = innerGrid[T_LEN][j + 1];
      const ed = outerGrid[T_LEN][j + 1];
      tIdx.push(ea, eb, ec, eb, ed, ec);
    }

    const tunnelGeom = new THREE.BufferGeometry();
    tunnelGeom.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    tunnelGeom.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
    tunnelGeom.setIndex(tIdx);
    tunnelGeom.computeVertexNormals();
    solidGeoms.push(prepForVertexBatch(tunnelGeom));
    tunnelGeom.dispose();

    // Glowing magma fissure cracks embedded along the inner cavern ceiling & lower wall baseboards
    const veinCount = 10;
    for (let i = 0; i < veinCount; i++) {
      const u = 0.06 + (i / (veinCount - 1)) * 0.88;
      const t = VOLCANIC_TUNNEL_RANGE.startT + u * (VOLCANIC_TUNNEL_RANGE.endT - VOLCANIC_TUNNEL_RANGE.startT);
      const f = sampleVolcanicTrackAt(t);
      const fm = frameToMatrix(f);
      const ang = i % 2 === 0 ? Math.PI * (0.28 + (i % 3) * 0.09) : Math.PI * (0.72 - (i % 3) * 0.09);
      const vp = makeProfilePt(f, ang, -0.35, -0.35, 0);
      const veinLen = range(rng, 7.5, 13.5);
      const vRaw = new THREE.BoxGeometry(0.95, 0.55, veinLen);
      applyVertexGradient(vRaw, 0xff3b00, 0xff9e1f, 0xfff5a8, { seed: 8700 + i });
      const vm = new THREE.Matrix4()
        .makeTranslation(vp.x, vp.y, vp.z)
        .multiply(
          new THREE.Matrix4().extractRotation(fm)
        )
        .multiply(new THREE.Matrix4().makeRotationZ(ang - Math.PI * 0.5))
        .multiply(new THREE.Matrix4().makeRotationY((i % 2 === 0 ? 1 : -1) * 0.18));
      pushStyled(glowGeoms, vRaw, vm);
    }

    // Heavy forged-iron mine-brace steel arches bolted inside the basalt vault + warm wall sconces
    const braceCount = 9;
    for (let i = 0; i < braceCount; i++) {
      const u = i / (braceCount - 1);
      const t = VOLCANIC_TUNNEL_RANGE.startT + u * (VOLCANIC_TUNNEL_RANGE.endT - VOLCANIC_TUNNEL_RANGE.startT);
      const f = sampleVolcanicTrackAt(t);
      const fm = frameToMatrix(f);
      const isEntryExit = i === 0 || i === braceCount - 1;
      const bracePts: THREE.Vector3[] = [];
      const segs = 10;
      for (let j = 0; j <= segs; j++) {
        const ang = Math.PI * (1 - j / segs);
        const { x, y } = evalProfileLocal(f.width * 0.5, ang, -0.15, -0.25, 0, 2.0);
        bracePts.push(new THREE.Vector3(x, y, 0));
      }
      for (let j = 0; j < segs; j++) {
        addTrackBeam(
          solidGeoms,
          isEntryExit ? outlineGeoms : undefined,
          fm,
          bracePts[j],
          bracePts[j + 1],
          isEntryExit ? 1.8 : 1.05,
          isEntryExit ? 2.6 : 1.25,
          0x201824,
          0x4a3438,
          0x8f593b,
          8740 + i * 10 + j,
          isEntryExit ? 0.28 : 0
        );
      }

      // Glowing amber industrial wall sconces lining both inner baseboards for crisp speed sensation
      for (const side of [-1, 1]) {
        const sx = side * (f.width * 0.5 + 1.05);
        const lampRaw = new THREE.BoxGeometry(0.55, 1.4, isEntryExit ? 1.8 : 3.2);
        applyVertexGradient(lampRaw, 0xff4500, 0xffaa24, 0xfff8bf, { seed: 8780 + i * 3 + side });
        pushStyled(
          glowGeoms,
          lampRaw,
          new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(sx, 3.8, 0))
        );
      }

      // Monumental chamfered basalt portal brow fangs framing both tunnel mouths (frameToMatrix +Z = -tangent!)
      if (isEntryExit) {
        const zSign = i === 0 ? 1 : -1;
        for (const side of [-1, 1]) {
          const bRaw = new THREE.BoxGeometry(5.6, 15.5, 6.2);
          const bWarped = warpWonkyGeometry(bRaw, { seed: 8820 + i + side * 5, jitter: 0.75, pinBottom: false });
          bRaw.dispose();
          applyVertexGradient(bWarped, 0x1e1624, 0x3b2c3b, 0x6b4b45, { seed: 8825 + i });
          pushStyled(
            solidGeoms,
            bWarped,
            new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(side * (f.width * 0.5 + 3.4), 4.8, zSign * 1.6)),
            outlineGeoms,
            0.34
          );
          const seamRaw = new THREE.BoxGeometry(1.1, 10.5, 1.4);
          applyVertexGradient(seamRaw, 0xff3b00, 0xff9e1f, 0xfff4a8, { seed: 8830 + i + side });
          pushStyled(
            glowGeoms,
            seamRaw,
            new THREE.Matrix4().copy(fm).multiply(new THREE.Matrix4().makeTranslation(side * (f.width * 0.5 + 1.0), 5.2, zSign * 3.8))
          );
        }
      }
    }
  }

  // --- 7. Animated Molten Boost Pads Flush on Road ---
  const boostPadMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGlow: { value: 1.48 } },
    vertexShader: BOOST_PAD_VERT,
    fragmentShader: BOOST_PAD_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  materials.push(boostPadMat);

  VOLCANIC_BOOST_PADS.forEach((pad, idx) => {
    const segL = 8;
    const pPos: number[] = [];
    const pUV: number[] = [];
    const pIdx: number[] = [];
    const spanT = pad.lengthMeters / meta.totalLengthMeters;
    for (let i = 0; i <= segL; i++) {
      const v = i / segL;
      const f = sampleVolcanicTrackAt(pad.t + (v - 0.5) * spanT);
      for (let c = 0; c <= 2; c++) {
        const u = c / 2;
        const ox = pad.lateralCenter + (u - 0.5) * pad.widthMeters;
        pPos.push(
          f.position.x + f.binormal.x * ox + f.normal.x * 0.045,
          f.position.y + f.binormal.y * ox + f.normal.y * 0.045,
          f.position.z + f.binormal.z * ox + f.normal.z * 0.045
        );
        pUV.push(u, v);
      }
      if (i < segL) {
        const rA = i * 3;
        const rB = (i + 1) * 3;
        for (let c = 0; c < 2; c++) {
          pIdx.push(rA + c, rA + c + 1, rB + c, rA + c + 1, rB + c + 1, rB + c);
        }
      }
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    pg.setAttribute('uv', new THREE.Float32BufferAttribute(pUV, 2));
    pg.setIndex(pIdx);
    pg.computeBoundingSphere();
    geometries.push(pg);
    const pm = new THREE.Mesh(pg, boostPadMat);
    pm.name = `VolcanicBoostPad_${idx}`;
    pm.renderOrder = 3;
    group.add(pm);
  });

  // --- 8. Instanced Curved Forged-Iron Trackside Lanterns ---
  const hookCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.4, 0),
    new THREE.Vector3(0.32, 3.0, 0),
    new THREE.Vector3(0.18, 6.4, 0),
    new THREE.Vector3(-1.2, 6.85, 0),
    new THREE.Vector3(-1.5, 5.95, 0),
  ]);
  const hookPostGeom = new THREE.TubeGeometry(hookCurve, 10, 0.25, 5, false);
  const bulbGeom = new THREE.OctahedronGeometry(0.95, 0);
  bulbGeom.scale(0.84, 1.25, 0.84);
  geometries.push(hookPostGeom, bulbGeom);

  const ironMat = new THREE.MeshToonMaterial({ color: 0x382834, gradientMap: toonGrad });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffc154 });
  materials.push(ironMat, bulbMat);

  const lampStride = 24;
  const maxLamps = Math.ceil(SEGMENTS / lampStride) * 2;
  const postsMesh = new THREE.InstancedMesh(hookPostGeom, ironMat, maxLamps);
  const bulbsMesh = new THREE.InstancedMesh(bulbGeom, bulbMat, maxLamps);

  const m4 = new THREE.Matrix4();
  const qBase = new THREE.Quaternion();
  const qLamp = new THREE.Quaternion();
  const qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const posV = new THREE.Vector3();
  const rightV = new THREE.Vector3();
  const upV = new THREE.Vector3();
  const fwdV = new THREE.Vector3();
  const basisM = new THREE.Matrix4();
  const unitS = new THREE.Vector3(1, 1, 1);

  let li = 0;
  for (let i = 0; i < SEGMENTS; i += lampStride) {
    const f = frames[i];
    // Skip right under the start/finish towers
    if (Math.abs(f.t - VOLCANIC_START_T) < 0.012) continue;
    rightV.set(f.binormal.x, f.binormal.y, f.binormal.z);
    upV.set(f.normal.x, f.normal.y, f.normal.z);
    fwdV.set(-f.tangent.x, -f.tangent.y, -f.tangent.z);
    basisM.makeBasis(rightV, upV, fwdV);
    qBase.setFromRotationMatrix(basisM);

    for (const side of [-1, 1]) {
      if (li >= maxLamps) break;
      const ox = side * (f.width * 0.5 + 0.72);
      posV.set(
        f.position.x + f.binormal.x * ox,
        f.position.y + f.binormal.y * ox,
        f.position.z + f.binormal.z * ox
      );
      qLamp.copy(qBase);
      if (side < 0) qLamp.multiply(qFlip);
      const hScale = 0.94 + ((i / lampStride + (side > 0 ? 1 : 0)) % 3) * 0.08;
      m4.compose(posV, qLamp, new THREE.Vector3(1, hScale, 1));
      postsMesh.setMatrixAt(li, m4);

      const bx = ox - side * 1.5;
      posV.set(
        f.position.x + f.binormal.x * bx + f.normal.x * (5.4 * hScale),
        f.position.y + f.binormal.y * bx + f.normal.y * (5.4 * hScale),
        f.position.z + f.binormal.z * bx + f.normal.z * (5.4 * hScale)
      );
      m4.compose(posV, qBase, unitS);
      bulbsMesh.setMatrixAt(li, m4);
      bulbsMesh.setColorAt(li, new THREE.Color(i % (lampStride * 2) === 0 ? 0xff9f2e : 0xffe484));
      li++;
    }
  }
  postsMesh.count = li;
  bulbsMesh.count = li;
  postsMesh.instanceMatrix.needsUpdate = true;
  bulbsMesh.instanceMatrix.needsUpdate = true;
  if (bulbsMesh.instanceColor) bulbsMesh.instanceColor.needsUpdate = true;
  postsMesh.computeBoundingSphere();
  bulbsMesh.computeBoundingSphere();
  group.add(postsMesh, bulbsMesh);

  // --- 9. Instanced Corner Chevron Markers on Sharp Outer Bends ---
  const chevShape = new THREE.Shape();
  chevShape.moveTo(0.85, 0);
  chevShape.lineTo(-0.2, 1.05);
  chevShape.lineTo(-0.75, 1.05);
  chevShape.lineTo(0.18, 0);
  chevShape.lineTo(-0.75, -1.05);
  chevShape.lineTo(-0.2, -1.05);
  chevShape.closePath();
  const chevGeom = new THREE.ExtrudeGeometry(chevShape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 1,
  });
  chevGeom.center();
  geometries.push(chevGeom);
  const chevMat = new THREE.MeshBasicMaterial({ color: 0xffc83d });
  materials.push(chevMat);

  const chevIndices: Array<{ i: number; side: number }> = [];
  for (let i = 0; i < SEGMENTS; i += 10) {
    const f = frames[i];
    if (Math.abs(f.curvature) > 0.0085) {
      // Outside of the turn (opposite curvature sign)
      chevIndices.push({ i, side: f.curvature > 0 ? -1 : 1 });
    }
  }
  if (chevIndices.length > 0) {
    const chevMesh = new THREE.InstancedMesh(chevGeom, chevMat, chevIndices.length);
    const qTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.5);
    chevIndices.forEach((ci, idx) => {
      const f = frames[ci.i];
      rightV.set(f.binormal.x, f.binormal.y, f.binormal.z);
      upV.set(f.normal.x, f.normal.y, f.normal.z);
      fwdV.set(-f.tangent.x, -f.tangent.y, -f.tangent.z);
      basisM.makeBasis(rightV, upV, fwdV);
      qBase.setFromRotationMatrix(basisM).multiply(qTurn);
      if (ci.side > 0) qBase.multiply(qFlip);
      const ox = ci.side * (f.width * 0.5 + 1.85);
      posV.set(
        f.position.x + f.binormal.x * ox + f.normal.x * 2.2,
        f.position.y + f.binormal.y * ox + f.normal.y * 2.2,
        f.position.z + f.binormal.z * ox + f.normal.z * 2.2
      );
      m4.compose(posV, qBase, unitS);
      chevMesh.setMatrixAt(idx, m4);
    });
    chevMesh.instanceMatrix.needsUpdate = true;
    chevMesh.computeBoundingSphere();
    group.add(chevMesh);
  }

  // --- 10. Collapse Static Track Architecture Into 3 Fast Batched Meshes ---
  if (solidGeoms.length > 0) {
    const mergedSolid = mergeGeometries(solidGeoms, false)!;
    solidGeoms.forEach((g) => g.dispose());
    mergedSolid.computeBoundingSphere();
    geometries.push(mergedSolid);
    const m = new THREE.Mesh(mergedSolid, solidMat);
    m.name = 'VolcanicTrackSolidBatch';
    group.add(m);
  }
  if (glowGeoms.length > 0) {
    const mergedGlow = mergeGeometries(glowGeoms, false)!;
    glowGeoms.forEach((g) => g.dispose());
    mergedGlow.computeBoundingSphere();
    geometries.push(mergedGlow);
    const m = new THREE.Mesh(mergedGlow, glowMat);
    m.name = 'VolcanicTrackGlowBatch';
    group.add(m);
  }
  if (outlineGeoms.length > 0) {
    const mergedOut = mergeGeometries(outlineGeoms, false)!;
    outlineGeoms.forEach((g) => g.dispose());
    mergedOut.computeBoundingSphere();
    geometries.push(mergedOut);
    const m = new THREE.Mesh(mergedOut, outlineMat);
    m.name = 'VolcanicTrackOutlineBatch';
    group.add(m);
  }

  const applyMood = (mood: VolcanicMood) => {
    const cfg = VOLCANIC_MOODS[mood];
    outlineMat.color.setHex(cfg.outlineColor);
    rimColorUniform.value.setHex(cfg.rimTint);
    glowUniform.value = cfg.crystalEmissive;
    railGlowUniform.value = Math.max(0.85, cfg.lavaGlow * 0.92);
  };

  return {
    group,
    applyMood,
    update: (time: number) => {
      railTimeUniform.value = time;
      boostPadMat.uniforms.uTime.value = time;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      toonGrad.dispose();
    },
  };
}
