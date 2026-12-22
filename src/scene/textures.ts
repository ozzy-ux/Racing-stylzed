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
  const j = (amp: number) => (rng() - 0.5) * amp;
  const pad = 2.6;
  const x0 = x + pad + j(2.4);
  const y0 = y + pad + j(1.8);
  const x1 = x + w - pad + j(2.4);
  const y1 = y + pad + j(1.8);
  const x2 = x + w - pad + j(2.4);
  const y2 = y + h - pad + j(1.8);
  const x3 = x + pad + j(2.4);
  const y3 = y + h - pad + j(1.8);

  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x0, y0 + 4);
    ctx.quadraticCurveTo((x0 + x1) * 0.5, y0 + j(2.2), x1 - 4, y1);
    ctx.quadraticCurveTo(x1 + 2, (y1 + y2) * 0.5, x2, y2 - 4);
    ctx.quadraticCurveTo((x2 + x3) * 0.5, y2 + j(2.2), x3 + 4, y3);
    ctx.quadraticCurveTo(x3 - 2, (y3 + y0) * 0.5, x0, y0 + 4);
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
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(x0 + 2, y0 + 4);
  ctx.lineTo(x1 - 5, y1 + 3);
  ctx.stroke();

  // Soft bottom-right shadow bevel
  ctx.strokeStyle = shadow;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(x1 - 2, y1 + 4);
  ctx.lineTo(x2 - 2, y2 - 2);
  ctx.lineTo(x3 + 4, y3 - 2);
  ctx.stroke();

  // Painterly dabs
  ctx.fillStyle = highlight;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.ellipse(x + w * 0.36 + j(4), y + h * 0.38 + j(4), w * 0.16, h * 0.1, j(0.6), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws a tileable hand-painted stylized flagstone road surface.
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

  // Base mortar color
  ctx.fillStyle = isRainforest ? '#1b2d2b' : '#8a6f52';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#484848';
  bCtx.fillRect(0, 0, size, size);

  const palettes = isRainforest
    ? [
        ['#314848', '#4a6b69', '#203132'],
        ['#2c4142', '#426160', '#1c2b2c'],
        ['#374f4c', '#53736e', '#233633'],
        ['#2f4549', '#48686d', '#1e2f33'],
      ]
    : [
        ['#e6d5b8', '#f6ead4', '#bfa580'],
        ['#dcc6a2', '#f0dec0', '#b39670'],
        ['#e8d9be', '#faf0de', '#c4ab87'],
        ['#d7bf9b', '#ebd6b6', '#aa8d66'],
      ];

  const rows = 8;
  const rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 6;
    const colW = (size - 40) / cols;
    const stagger = (row % 2) * (colW * 0.45);
    const y = row * rowH;

    for (let col = -1; col <= cols; col++) {
      const x = 20 + col * colW + stagger;
      const p = palettes[(row * 5 + col * 3 + 12) % palettes.length];
      drawWonkySlab(ctx, x, y, colW, rowH, p[0], p[1], p[2], rng);

      // Matching raised bump slab
      bCtx.fillStyle = '#c4c4c4';
      bCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
    }
  }

  // Subtle wet sky-reflecting teal puddles & creeping painterly moss in rainforest mode
  if (isRainforest) {
    for (let i = 0; i < 6; i++) {
      const px = 44 + rng() * (size - 88);
      const py = rng() * size;
      const rx = 14 + rng() * 18;
      const ry = 10 + rng() * 22;
      const grad = ctx.createRadialGradient(px, py, 2, px, py, Math.max(rx, ry));
      grad.addColorStop(0, 'rgba(66, 178, 175, 0.56)');
      grad.addColorStop(0.7, 'rgba(42, 118, 128, 0.28)');
      grad.addColorStop(1, 'rgba(42, 118, 128, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, (rng() - 0.5) * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lush wavy creeping moss borders along edges
    for (const side of [0, 1]) {
      for (let i = 0; i < 24; i++) {
        const my = (i / 24) * size;
        const mx = side === 0 ? 18 + rng() * 16 : size - 18 - rng() * 16;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 158, 86, 0.72)' : 'rgba(92, 186, 98, 0.62)';
        ctx.beginPath();
        ctx.ellipse(mx, my, 8 + rng() * 11, 7 + rng() * 9, (rng() - 0.5) * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    // Sunlit golden dust streaks on warm temple stone
    ctx.strokeStyle = 'rgba(255, 240, 200, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 14; i++) {
      const sx = 28 + rng() * (size - 56);
      const sy = rng() * size;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + (rng() - 0.5) * 20, sy + 18, sx + (rng() - 0.5) * 16, sy + 36);
      ctx.stroke();
    }
  }

  // Stylized painted lane center dashes (slightly soft rounded ends)
  ctx.fillStyle = isRainforest ? '#fcd34d' : '#d89b32';
  for (let i = 0; i < 4; i++) {
    const dy = i * (size / 4) + 8;
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 4.5, dy, 9, size / 8 + 4, 4);
    ctx.fill();
    ctx.fillStyle = isRainforest ? '#fef3c7' : '#f7d883';
    ctx.beginPath();
    ctx.roundRect(size * 0.5 - 2, dy + 3, 4, size / 8 - 2, 2);
    ctx.fill();
    ctx.fillStyle = isRainforest ? '#fcd34d' : '#d89b32';
  }

  // Sweeping hand-painted lane guide chevrons
  for (const cx of [size * 0.27, size * 0.73]) {
    for (let r = 0; r < 2; r++) {
      const cy = size * 0.24 + r * size * 0.5;
      ctx.strokeStyle = isRainforest ? 'rgba(94, 242, 200, 0.85)' : 'rgba(222, 162, 54, 0.85)';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 20, cy + 16);
      ctx.lineTo(cx, cy - 6);
      ctx.lineTo(cx + 20, cy + 16);
      ctx.stroke();
    }
  }

  // Inner luminous painted pinstripe bordering the curbs
  ctx.fillStyle = isRainforest ? '#52efc0' : '#d49a35';
  ctx.fillRect(19, 0, 4, size);
  ctx.fillRect(size - 23, 0, 4, size);

  // Hand-painted whimsical asymmetric candy-striped kerbs along left & right edges
  const curbW = 19;
  const stripeCount = 8;
  const stripeH = size / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const sy = i * stripeH;
    const isAlt = i % 2 === 0;
    const col = isRainforest
      ? isAlt
        ? '#2ea86f'
        : '#dff2dd'
      : isAlt
        ? '#cc583f'
        : '#f7ebd4';
    const hi = isRainforest
      ? isAlt
        ? '#52cf8f'
        : '#f4fff2'
      : isAlt
        ? '#e87a5e'
        : '#fff8ea';
    for (const side of [0, 1]) {
      const sx = side === 0 ? 0 : size - curbW;
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy, curbW, stripeH);
      ctx.fillStyle = hi;
      ctx.fillRect(sx + 2, sy + 2, curbW - 4, 6);
      ctx.strokeStyle = isRainforest ? '#18362a' : '#5e3c2c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + curbW, sy + (rng() - 0.5) * 2.5);
      ctx.stroke();
    }
    bCtx.fillStyle = '#efefef';
    bCtx.fillRect(0, sy + 1, curbW, stripeH - 2);
    bCtx.fillRect(size - curbW, sy + 1, curbW, stripeH - 2);
  }

  return { albedo: aCanvas, bump: bCanvas };
}

/**
 * Draws hand-painted asymmetric staggered stone masonry for the floating deck sides.
 */
function paintDeckSide(w: number, h: number, isRainforest: boolean, seed: number): HTMLCanvasElement {
  const rng = createSeededRandom(seed);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isRainforest ? '#1f2e2b' : '#69503b';
  ctx.fillRect(0, 0, w, h);

  const palettes = isRainforest
    ? [
        ['#3a524c', '#54736b', '#23332f'],
        ['#314744', '#496662', '#1d2b29'],
      ]
    : [
        ['#c9a980', '#e3c9a3', '#8c6e4b'],
        ['#b8956c', '#d4b48c', '#7a5d3e'],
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

  // Painted overhanging mossy/terracotta cornice band along top lip
  if (isRainforest) {
    ctx.fillStyle = '#3a9b5f';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    for (let x = w; x >= 0; x -= 8) {
      ctx.lineTo(x, 12 + Math.sin(x * 0.25) * 4 + (rng() - 0.5) * 4);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#6bd17e';
    ctx.fillRect(0, 0, w, 5);
  } else {
    ctx.fillStyle = '#c95c40';
    ctx.fillRect(0, 0, w, 8);
    ctx.fillStyle = '#eb8966';
    ctx.fillRect(0, 0, w, 3);
  }

  return canvas;
}

/**
 * Generates hand-painted whimsical stylized procedural textures for the track deck,
 * masonry sides, start/finish banner, chevron signs, and start grid decal.
 */
export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const warmRoad = paintRoadSurface(256, false, 4023);
  const roadAlbedo = configureTexture(new THREE.CanvasTexture(warmRoad.albedo), true, maxAniso, 1, 1);
  const roadBump = configureTexture(new THREE.CanvasTexture(warmRoad.bump), false, maxAniso, 1, 1);

  const deckSideAlbedo = configureTexture(
    new THREE.CanvasTexture(paintDeckSide(128, 64, false, 4021)),
    true,
    maxAniso,
    1,
    1
  );

  const rainRoad = paintRoadSurface(256, true, 8841);
  const rainforestRoadAlbedo = configureTexture(new THREE.CanvasTexture(rainRoad.albedo), true, maxAniso, 1, 1);
  const rainforestRoadBump = configureTexture(new THREE.CanvasTexture(rainRoad.bump), false, maxAniso, 1, 1);

  const rainforestDeckSideAlbedo = configureTexture(
    new THREE.CanvasTexture(paintDeckSide(128, 64, true, 5519)),
    true,
    maxAniso,
    1,
    1
  );

  // Start/Finish Checkered Storybook Banner (256x64)
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 256;
  bCanvas.height = 64;
  const bnCtx = bCanvas.getContext('2d')!;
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

  // Corner Chevron Sign (128x64)
  const cCanvas = document.createElement('canvas');
  cCanvas.width = 128;
  cCanvas.height = 64;
  const cCtx = cCanvas.getContext('2d')!;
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

  // Start/Finish Line Grid Decal (256x256)
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 256;
  gCanvas.height = 256;
  const gCtx = gCanvas.getContext('2d')!;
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
