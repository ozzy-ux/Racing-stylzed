import * as THREE from 'three';
import { createSeededRandom } from './seededRandom';

export interface ProceduralTextureSet {
  roadAlbedo: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  deckSideAlbedo: THREE.CanvasTexture;
  rainforestRoadAlbedo: THREE.CanvasTexture;
  rainforestRoadBump: THREE.CanvasTexture;
  rainforestDeckSideAlbedo: THREE.CanvasTexture;
  finishBanner: THREE.CanvasTexture;
  chevronSign: THREE.CanvasTexture;
  startGridDecal: THREE.CanvasTexture;
  dispose: () => void;
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(16, maxAnisotropy);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Draws a hand-painted rounded asymmetric stone slab (tileable vertically).
 */
function drawWonkySlab(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  highlight: string,
  shadow: string,
  rng: () => number
): void {
  const s = Math.max(0.5, Math.min(w, h) / 40);
  const j = (amp: number) => (rng() - 0.5) * amp * s;
  const pad = 2.2 * s;
  const x0 = x + pad + j(2.0);
  const y0 = y + pad + j(1.6);
  const x1 = x + w - pad + j(2.0);
  const y1 = y + pad + j(1.6);
  const x2 = x + w - pad + j(2.0);
  const y2 = y + h - pad + j(1.6);
  const x3 = x + pad + j(2.0);
  const y3 = y + h - pad + j(1.6);
  const r = 3.5 * s;

  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x0, y0 + r);
    ctx.quadraticCurveTo((x0 + x1) * 0.5, y0 + j(1.8), x1 - r, y1);
    ctx.quadraticCurveTo(x1 + 1.5 * s, (y1 + y2) * 0.5, x2, y2 - r);
    ctx.quadraticCurveTo((x2 + x3) * 0.5, y2 + j(1.8), x3 + r, y3);
    ctx.quadraticCurveTo(x3 - 1.5 * s, (y3 + y0) * 0.5, x0, y0 + r);
    ctx.closePath();
  };

  path();
  ctx.fillStyle = fill;
  ctx.fill();

  // Warm painted top-left highlight brushstroke
  ctx.save();
  path();
  ctx.clip();
  ctx.strokeStyle = highlight;
  ctx.lineWidth = 2.8 * s;
  ctx.beginPath();
  ctx.moveTo(x0 + 1.5 * s, y0 + 3 * s);
  ctx.lineTo(x1 - 4 * s, y1 + 2.5 * s);
  ctx.stroke();

  // Soft bottom-right shadow bevel
  ctx.strokeStyle = shadow;
  ctx.lineWidth = 3.0 * s;
  ctx.beginPath();
  ctx.moveTo(x1 - 1.5 * s, y1 + 3 * s);
  ctx.lineTo(x2 - 1.5 * s, y2 - 1.5 * s);
  ctx.lineTo(x3 + 3 * s, y3 - 1.5 * s);
  ctx.stroke();

  // Painterly dabs
  ctx.fillStyle = highlight;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.ellipse(x + w * 0.36 + j(3), y + h * 0.38 + j(3), w * 0.16, h * 0.1, j(0.4), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws a tileable, crisp, bright high-contrast racing surface (512x512)
 * designed so every car, shadow, boost pad, and pickup pops effortlessly.
 */
function paintRoadSurface(
  size: number,
  isRainforest: boolean,
  seed: number
): { albedo: HTMLCanvasElement; bump: HTMLCanvasElement } {
  const rng = createSeededRandom(seed);
  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const ctx = aCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  // Crisp light architectural stone mortar / expansion joint base (bright, clean, non-swampy)
  ctx.fillStyle = isRainforest ? '#9aa09a' : '#9c9ea3';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#8e8e8e';
  bCtx.fillRect(0, 0, size, size);

  const palettes = isRainforest
    ? [
        ['#d2d4ce', '#e3e5df', '#b8bcb4'],
        ['#c9cdc7', '#dbdfd8', '#b0b5ad'],
        ['#d6d8d2', '#e7e9e3', '#bdc0b9'],
        ['#c4c8c2', '#d6dad4', '#abb0a9'],
      ]
    : [
        ['#d4d6d8', '#e5e7e9', '#b8bcc0'],
        ['#cccfd2', '#dde0e3', '#b0b4b9'],
        ['#d9dbdd', '#e9ebed', '#bdc1c6'],
        ['#c6c9cd', '#d7dade', '#aab0b5'],
      ];

  const curbW = Math.round(size * 0.072);
  const roadInnerX = curbW;
  const roadInnerW = size - curbW * 2;

  // Large clean architectural skyway stone/concrete panels (lower visual noise than tiny bricks)
  const rows = 4;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 4;
    const colW = roadInnerW / cols;
    const stagger = (row % 2) * (colW * 0.5);
    const y = row * rowH;

    for (let col = -1; col <= cols; col++) {
      const x = roadInnerX + col * colW + stagger;
      const p = palettes[(row * 3 + col * 5 + 16) % palettes.length];
      ctx.fillStyle = p[0];
      ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);

      // Soft top highlight edge & bottom subtle bevel
      ctx.fillStyle = p[1];
      ctx.fillRect(x + 2, y + 2, colW - 4, 4);
      ctx.fillStyle = p[2];
      ctx.fillRect(x + 2, y + rowH - 6, colW - 4, 4);

      // Crisp clean expansion seam
      ctx.strokeStyle = isRainforest ? 'rgba(130, 121, 106, 0.34)' : 'rgba(122, 118, 112, 0.32)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1.5, y + 1.5, colW - 3, rowH - 3);

      // Raised smooth bump slab
      bCtx.fillStyle = '#cfcfcf';
      bCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
    }
  }

  // Subtle brushed mineral grain so the bright track feels handcrafted rather than plastic
  for (let i = 0; i < 900; i++) {
    const gx = roadInnerX + rng() * roadInnerW;
    const gy = rng() * size;
    const gr = 1 + rng() * 2.4;
    const dark = rng() > 0.45;
    ctx.fillStyle = dark
      ? 'rgba(110, 104, 92, 0.055)'
      : 'rgba(255, 255, 250, 0.09)';
    ctx.fillRect(gx, gy, gr, gr);
  }

  // Subtle twin racing-line tire tracks for crisp speed perception without darkening the street
  const drawLaneWear = (cx: number, w: number) => {
    const grad = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
    grad.addColorStop(0, 'rgba(92, 88, 82, 0)');
    grad.addColorStop(0.32, isRainforest ? 'rgba(95, 92, 82, 0.13)' : 'rgba(84, 92, 104, 0.12)');
    grad.addColorStop(0.5, isRainforest ? 'rgba(95, 92, 82, 0.08)' : 'rgba(84, 92, 104, 0.07)');
    grad.addColorStop(0.68, isRainforest ? 'rgba(95, 92, 82, 0.13)' : 'rgba(84, 92, 104, 0.12)');
    grad.addColorStop(1, 'rgba(92, 88, 82, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - w, 0, w * 2, size);
  };
  drawLaneWear(size * 0.29, size * 0.13);
  drawLaneWear(size * 0.71, size * 0.13);

  // Subtle faint longitudinal brush streaks (reinforces forward velocity)
  ctx.strokeStyle = isRainforest ? 'rgba(255, 252, 244, 0.22)' : 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 18; i++) {
    const sx = roadInnerX + 12 + rng() * (roadInnerW - 24);
    const sy = rng() * size;
    const len = 32 + rng() * 58;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy + len);
    ctx.stroke();
  }

  // Crisp center dashed racing line (golden-amber with subtle dark casing for high legibility)
  const dashCount = 4;
  const dashStep = size / dashCount;
  for (let i = 0; i < dashCount; i++) {
    const dy = i * dashStep + 14;
    const dh = dashStep * 0.56;
    ctx.fillStyle = isRainforest ? '#3f3222' : '#333b48';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 8.5, dy - 2, 17, dh + 4, 6);
    ctx.fill();

    ctx.fillStyle = isRainforest ? '#f59e0b' : '#eab308';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 6, dy, 12, dh, 4.5);
    ctx.fill();

    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 2.2, dy + 4, 4.4, dh - 8, 2);
    ctx.fill();
  }

  // Clean subtle painted lane guide chevrons (complementing the bright road without clutter)
  for (const cx of [size * 0.29, size * 0.71]) {
    for (let r = 0; r < 2; r++) {
      const cy = size * 0.25 + r * size * 0.5;
      ctx.strokeStyle = isRainforest
        ? 'rgba(20, 128, 114, 0.52)'
        : 'rgba(37, 99, 155, 0.48)';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 34, cy + 28);
      ctx.lineTo(cx, cy - 10);
      ctx.lineTo(cx + 34, cy + 28);
      ctx.stroke();

      ctx.strokeStyle = isRainforest
        ? 'rgba(240, 253, 250, 0.55)'
        : 'rgba(241, 245, 249, 0.6)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 34, cy + 28);
      ctx.lineTo(cx, cy - 10);
      ctx.lineTo(cx + 34, cy + 28);
      ctx.stroke();
    }
  }

  // Crisp deep-charcoal inner boundary pinstripes framing the track edges clearly
  const edgeLineW = 8;
  ctx.fillStyle = '#243038';
  ctx.fillRect(curbW, 0, edgeLineW, size);
  ctx.fillRect(size - curbW - edgeLineW, 0, edgeLineW, size);
  ctx.fillStyle = '#faf8f2';
  ctx.fillRect(curbW + edgeLineW, 0, 4, size);
  ctx.fillRect(size - curbW - edgeLineW - 4, 0, 4, size);

  // High-contrast candy-striped racing kerbs along left & right edges
  const stripeCount = 8;
  const stripeH = size / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const sy = i * stripeH;
    const isAlt = i % 2 === 0;
    const col = isRainforest
      ? isAlt
        ? '#d9483b'
        : '#faf7f0'
      : isAlt
        ? '#dc3e3a'
        : '#f8fafc';
    const hi = isRainforest
      ? isAlt
        ? '#f26f60'
        : '#ffffff'
      : isAlt
        ? '#f0625d'
        : '#ffffff';
    for (const side of [0, 1]) {
      const sx = side === 0 ? 0 : size - curbW;
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy, curbW, stripeH);
      ctx.fillStyle = hi;
      ctx.fillRect(sx + 3, sy + 3, curbW - 6, 9);
      ctx.strokeStyle = 'rgba(30, 36, 44, 0.45)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + curbW, sy);
      ctx.stroke();
    }
    bCtx.fillStyle = '#f2f2f2';
    bCtx.fillRect(0, sy + 2, curbW, stripeH - 4);
    bCtx.fillRect(size - curbW, sy + 2, curbW, stripeH - 4);
  }

  // Light tasteful moss tufts strictly hugging the outermost kerb edge in rainforest mode
  if (isRainforest) {
    for (const side of [0, 1]) {
      for (let i = 0; i < 18; i++) {
        const my = (i / 18) * size;
        const mx = side === 0 ? 3 + rng() * 5 : size - 3 - rng() * 5;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(54, 152, 76, 0.65)' : 'rgba(84, 184, 92, 0.55)';
        ctx.beginPath();
        ctx.ellipse(mx, my, 4 + rng() * 5, 6 + rng() * 8, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  return { albedo: aCanvas, bump: bCanvas };
}

/**
 * Draws sunlit asymmetric staggered stone masonry for the floating deck sides.
 */
function paintDeckSide(w: number, h: number, isRainforest: boolean, seed: number): HTMLCanvasElement {
  const rng = createSeededRandom(seed);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isRainforest ? '#6e695c' : '#736553';
  ctx.fillRect(0, 0, w, h);

  const palettes = isRainforest
    ? [
        ['#9e9788', '#b8b1a2', '#706a5c'],
        ['#918a7b', '#aba495', '#666053'],
      ]
    : [
        ['#c9ae89', '#e3cca8', '#8c7250'],
        ['#ba9b74', '#d4b891', '#7d6243'],
      ];

  const rows = 3;
  const rowH = h / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 4 + (row % 2);
    const colW = w / cols;
    const offset = (row % 2) * (colW * 0.4);
    for (let col = -1; col <= cols; col++) {
      const p = palettes[(row + col + 8) % palettes.length];
      drawWonkySlab(ctx, col * colW + offset, row * rowH, colW, rowH, p[0], p[1], p[2], rng);
    }
  }

  // Painted overhanging mossy/terracotta cornice band along top lip (resolution-independent)
  const corniceH = Math.max(8, Math.round(h * 0.16));
  if (isRainforest) {
    ctx.fillStyle = '#389c5e';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    const stepX = Math.max(8, Math.round(w / 18));
    for (let x = w; x >= 0; x -= stepX) {
      ctx.lineTo(x, corniceH + Math.sin(x * 0.08) * (corniceH * 0.32) + (rng() - 0.5) * (corniceH * 0.25));
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#70d984';
    ctx.fillRect(0, 0, w, Math.max(4, Math.round(h * 0.055)));
  } else {
    ctx.fillStyle = '#cc5241';
    ctx.fillRect(0, 0, w, corniceH * 0.8);
    ctx.fillStyle = '#ef8870';
    ctx.fillRect(0, 0, w, Math.max(3, Math.round(h * 0.045)));
  }

  return canvas;
}

/**
 * Generates crisp 512x512 procedural textures for the bright high-contrast track deck,
 * masonry sides, start/finish banner, chevron signs, and start grid decal.
 */
export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const warmRoad = paintRoadSurface(512, false, 4023);
  const roadAlbedo = configureTexture(new THREE.CanvasTexture(warmRoad.albedo), true, maxAniso, 1, 1);
  const roadBump = configureTexture(new THREE.CanvasTexture(warmRoad.bump), false, maxAniso, 1, 1);

  const deckSideAlbedo = configureTexture(
    new THREE.CanvasTexture(paintDeckSide(512, 256, false, 4021)),
    true,
    maxAniso,
    1,
    1
  );

  const rainRoad = paintRoadSurface(512, true, 8841);
  const rainforestRoadAlbedo = configureTexture(new THREE.CanvasTexture(rainRoad.albedo), true, maxAniso, 1, 1);
  const rainforestRoadBump = configureTexture(new THREE.CanvasTexture(rainRoad.bump), false, maxAniso, 1, 1);

  const rainforestDeckSideAlbedo = configureTexture(
    new THREE.CanvasTexture(paintDeckSide(512, 256, true, 5519)),
    true,
    maxAniso,
    1,
    1
  );

  // Start/Finish Checkered Storybook Banner (1024x256 crisp close-up resolution)
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 1024;
  bCanvas.height = 256;
  const bnCtx = bCanvas.getContext('2d')!;
  bnCtx.scale(4, 4);
  bnCtx.fillStyle = '#2c1e2e';
  bnCtx.fillRect(0, 0, 256, 64);
  bnCtx.fillStyle = '#f59e0b';
  bnCtx.fillRect(0, 0, 256, 9);
  bnCtx.fillRect(0, 55, 256, 9);
  bnCtx.fillStyle = '#fef08a';
  bnCtx.fillRect(0, 2, 256, 3);
  bnCtx.fillRect(0, 57, 256, 3);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 16; col++) {
      if ((row + col) % 2 === 0) {
        bnCtx.fillStyle = '#fff3d6';
        bnCtx.beginPath();
        bnCtx.roundRect(col * 16 + 1, 9 + row * 15.3 + 1, 14, 13.3, 2);
        bnCtx.fill();
      }
    }
  }
  const finishBanner = configureTexture(new THREE.CanvasTexture(bCanvas), true, maxAniso, 1, 1);
  finishBanner.wrapS = THREE.ClampToEdgeWrapping;
  finishBanner.wrapT = THREE.ClampToEdgeWrapping;

  // Corner Chevron Sign (512x256 crisp close-up resolution)
  const cCanvas = document.createElement('canvas');
  cCanvas.width = 512;
  cCanvas.height = 256;
  const cCtx = cCanvas.getContext('2d')!;
  cCtx.scale(4, 4);
  cCtx.fillStyle = '#261b29';
  cCtx.fillRect(0, 0, 128, 64);
  cCtx.fillStyle = '#cc583f';
  cCtx.fillRect(0, 0, 128, 6);
  cCtx.fillRect(0, 58, 128, 6);
  cCtx.strokeStyle = '#fbbf24';
  cCtx.lineWidth = 10;
  cCtx.lineCap = 'round';
  cCtx.lineJoin = 'round';
  cCtx.beginPath();
  cCtx.moveTo(46, 12);
  cCtx.lineTo(78, 32);
  cCtx.lineTo(46, 52);
  cCtx.stroke();
  cCtx.strokeStyle = '#fef9c3';
  cCtx.lineWidth = 4;
  cCtx.beginPath();
  cCtx.moveTo(64, 12);
  cCtx.lineTo(96, 32);
  cCtx.lineTo(64, 52);
  cCtx.stroke();
  const chevronSign = configureTexture(new THREE.CanvasTexture(cCanvas), true, maxAniso, 1, 1);
  chevronSign.wrapS = THREE.ClampToEdgeWrapping;
  chevronSign.wrapT = THREE.ClampToEdgeWrapping;

  // Start/Finish Line Grid Decal (512x512 crisp close-up resolution)
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 512;
  gCanvas.height = 512;
  const gCtx = gCanvas.getContext('2d')!;
  gCtx.scale(2, 2);
  gCtx.clearRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 13; col++) {
      const check = (row + col) % 2 === 0;
      gCtx.fillStyle = check ? 'rgba(255,244,218,0.96)' : 'rgba(44,30,44,0.88)';
      gCtx.beginPath();
      gCtx.roundRect(24 + col * 16 + 0.5, row * 16 + 0.5, 15, 15, 2.5);
      gCtx.fill();
    }
  }
  gCtx.fillStyle = '#f59e0b';
  gCtx.beginPath();
  gCtx.roundRect(22, 64, 212, 9, 4);
  gCtx.fill();
  gCtx.fillStyle = 'rgba(255,244,218,0.88)';
  const drawSlot = (sx: number, sy: number) => {
    gCtx.beginPath();
    gCtx.roundRect(sx, sy, 32, 5, 2.5);
    gCtx.fill();
    gCtx.beginPath();
    gCtx.roundRect(sx, sy, 5, 21, 2.5);
    gCtx.fill();
    gCtx.beginPath();
    gCtx.roundRect(sx + 27, sy, 5, 21, 2.5);
    gCtx.fill();
  };
  for (let row = 0; row < 3; row++) {
    drawSlot(56, 96 + row * 48);
    drawSlot(168, 112 + row * 48);
  }
  const startGridDecal = configureTexture(new THREE.CanvasTexture(gCanvas), true, maxAniso, 1, 1);
  startGridDecal.wrapS = THREE.ClampToEdgeWrapping;
  startGridDecal.wrapT = THREE.ClampToEdgeWrapping;

  return {
    roadAlbedo,
    roadBump,
    deckSideAlbedo,
    rainforestRoadAlbedo,
    rainforestRoadBump,
    rainforestDeckSideAlbedo,
    finishBanner,
    chevronSign,
    startGridDecal,
    dispose: () => {
      roadAlbedo.dispose();
      roadBump.dispose();
      deckSideAlbedo.dispose();
      rainforestRoadAlbedo.dispose();
      rainforestRoadBump.dispose();
      rainforestDeckSideAlbedo.dispose();
      finishBanner.dispose();
      chevronSign.dispose();
      startGridDecal.dispose();
    },
  };
}
