import * as THREE from 'three';
import { POWER_UPS, PowerUpType, POWER_UP_ORDER } from './raceSystem';

/**
 * Draws the shared high-contrast Blur-style power-up vector glyph centered at (0, 0).
 */
function drawPowerUpGlyph(
  ctx: CanvasRenderingContext2D,
  type: PowerUpType,
  meta: { hex: string; accentHex: string }
): void {
  ctx.save();
  ctx.fillStyle = meta.hex;
  ctx.strokeStyle = meta.hex;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (type) {
    case 'nitro': {
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(34, 2);
      ctx.lineTo(18, 2);
      ctx.lineTo(0, -20);
      ctx.lineTo(-18, 2);
      ctx.lineTo(-34, 2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(30, 32);
      ctx.lineTo(14, 32);
      ctx.lineTo(0, 12);
      ctx.lineTo(-14, 32);
      ctx.lineTo(-30, 32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'shunt': {
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 2);
      ctx.stroke();
      for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 20, Math.sin(a) * 20);
        ctx.lineTo(Math.cos(a) * 44, Math.sin(a) * 44);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bolt': {
      ctx.beginPath();
      ctx.moveTo(10, -44);
      ctx.lineTo(-26, 6);
      ctx.lineTo(-2, 6);
      ctx.lineTo(-12, 44);
      ctx.lineTo(28, -8);
      ctx.lineTo(4, -8);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = meta.accentHex;
      ctx.stroke();
      break;
    }
    case 'barge': {
      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(0, 0, 28, -0.8, 0.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 28, Math.PI - 0.8, Math.PI + 0.8);
      ctx.stroke();
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.arc(0, 0, 42, -0.95, 0.95);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 42, Math.PI - 0.95, Math.PI + 0.95);
      ctx.stroke();
      break;
    }
    case 'mine': {
      ctx.beginPath();
      ctx.arc(0, 2, 24, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 18, 2 + Math.sin(a) * 18);
        ctx.lineTo(Math.cos(a) * 40, 2 + Math.sin(a) * 40);
        ctx.lineWidth = 9;
        ctx.stroke();
      }
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(0, 2, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 2, 5.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'shield': {
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(34, -24);
      ctx.lineTo(30, 8);
      ctx.quadraticCurveTo(22, 30, 0, 42);
      ctx.quadraticCurveTo(-22, 30, -30, 8);
      ctx.lineTo(-34, -24);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(-26, -19);
      ctx.lineTo(-22, 6);
      ctx.quadraticCurveTo(-16, 22, 0, 32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'repair': {
      ctx.fillRect(-13, -38, 26, 76);
      ctx.fillRect(-38, -13, 76, 26);
      ctx.fillStyle = meta.accentHex;
      ctx.fillRect(-7, -30, 14, 60);
      ctx.fillRect(-30, -7, 60, 14);
      break;
    }
    case 'shock': {
      ctx.lineWidth = 7.5;
      for (const rad of [20, 34]) {
        ctx.beginPath();
        ctx.arc(0, -6, rad, -0.75, 0.75);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -6, rad, Math.PI - 0.75, Math.PI + 0.75);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, -6, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-14, 38);
      ctx.lineTo(0, 6);
      ctx.lineTo(14, 38);
      ctx.closePath();
      ctx.fillStyle = meta.hex;
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

/**
 * Draws a crystal-clear, high-contrast 256x256 Blur-style power-up medallion texture.
 * Always rendered on a billboard Sprite facing the driver so every item is 100% legible at 250+ km/h.
 */
function createPickupBadgeTexture(type: PowerUpType): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const meta = POWER_UPS[type];
  const cx = size / 2;
  const cy = 104;
  const r = 74;

  ctx.clearRect(0, 0, size, size);

  const halo = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.45);
  halo.addColorStop(0, `${meta.hex}88`);
  halo.addColorStop(0.55, `${meta.hex}2e`);
  halo.addColorStop(1, `${meta.hex}00`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  const bg = ctx.createRadialGradient(cx, cy - 22, 10, cx, cy, r);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(1, '#070e1f');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 10;
  ctx.strokeStyle = meta.hex;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = `${meta.accentHex}cc`;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 11, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.translate(cx, cy);
  drawPowerUpGlyph(ctx, type, meta);
  ctx.restore();

  // High-contrast uppercase label pill right below medallion (e.g. "NITRO", "SHIELD")
  const label = meta.label.toUpperCase();
  ctx.font = '800 32px "Oxanium", "Plus Jakarta Sans", system-ui, sans-serif';
  const textW = ctx.measureText(label).width;
  const pillW = Math.min(232, Math.max(122, textW + 40));
  const pillH = 46;
  const pillX = (size - pillW) / 2;
  const pillY = 194;
  const pillR = 23;

  ctx.fillStyle = '#070e1f';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillR);
  ctx.fill();

  ctx.lineWidth = 4;
  ctx.strokeStyle = meta.hex;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillR);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, pillY + pillH / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sleek icon-only medallion texture for the car's rear Blur-style diegetic power-up rack.
 */
function createRackBadgeTexture(type: PowerUpType): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const meta = POWER_UPS[type];
  const cx = size / 2;
  const cy = size / 2;
  const r = 82;

  ctx.clearRect(0, 0, size, size);

  const halo = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.48);
  halo.addColorStop(0, `${meta.hex}aa`);
  halo.addColorStop(0.55, `${meta.hex}36`);
  halo.addColorStop(1, `${meta.hex}00`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.48, 0, Math.PI * 2);
  ctx.fill();

  const bg = ctx.createRadialGradient(cx, cy - 26, 8, cx, cy, r);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(1, '#060c1b');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 12;
  ctx.strokeStyle = meta.hex;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.strokeStyle = `${meta.accentHex}dd`;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 14, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.12, 1.12);
  drawPowerUpGlyph(ctx, type, meta);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createSelectionRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineWidth = 12;

  // Four crisp segmented HUD-like targeting arcs around the armed slot
  const seg = Math.PI * 0.34;
  for (let i = 0; i < 4; i++) {
    const start = i * (Math.PI * 0.5) - seg * 0.5;
    ctx.beginPath();
    ctx.arc(c, c, 96, start, start + seg);
    ctx.stroke();
  }

  // Subtle bright cardinal ticks
  ctx.lineWidth = 8;
  for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 102, c + Math.sin(a) * 102);
    ctx.lineTo(c + Math.cos(a) * 119, c + Math.sin(a) * 119);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

export interface PickupVisualEntry {
  id: string;
  root: THREE.Group;
  badge: THREE.Sprite;
  pillar: THREE.Mesh;
  baseGlow: THREE.Mesh;
}

export interface PickupVisualSet {
  group: THREE.Group;
  entries: Map<string, PickupVisualEntry>;
  update: (
    time: number,
    activeStates: ReadonlyArray<{ id: string; respawnTimer: number }>
  ) => void;
  dispose: () => void;
}

export function createPickupVisualSet(
  spawns: ReadonlyArray<{
    id: string;
    type: PowerUpType;
    position: THREE.Vector3;
    normal: THREE.Vector3;
  }>
): PickupVisualSet {
  const group = new THREE.Group();
  group.name = 'TrackPickups';

  const disposables: Array<{ dispose: () => void }> = [];
  const spriteMats = new Map<PowerUpType, THREE.SpriteMaterial>();
  const baseMats = new Map<PowerUpType, THREE.MeshBasicMaterial>();
  const pillarMats = new Map<PowerUpType, THREE.MeshBasicMaterial>();

  const baseRingGeom = new THREE.RingGeometry(1.1, 1.72, 28);
  baseRingGeom.rotateX(-Math.PI * 0.5);
  const pillarGeom = new THREE.CylinderGeometry(0.18, 1.25, 2.5, 16, 1, true);
  disposables.push(baseRingGeom, pillarGeom);

  for (const type of POWER_UP_ORDER) {
    const tex = createPickupBadgeTexture(type);
    const sm = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const bm = new THREE.MeshBasicMaterial({
      color: POWER_UPS[type].color,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pm = new THREE.MeshBasicMaterial({
      color: POWER_UPS[type].color,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    spriteMats.set(type, sm);
    baseMats.set(type, bm);
    pillarMats.set(type, pm);
    disposables.push(tex, sm, bm, pm);
  }

  const entries = new Map<string, PickupVisualEntry>();
  const upDefault = new THREE.Vector3(0, 1, 0);

  for (const sp of spawns) {
    const root = new THREE.Group();
    root.position.copy(sp.position);
    root.quaternion.setFromUnitVectors(upDefault, sp.normal);

    const baseGlow = new THREE.Mesh(baseRingGeom, baseMats.get(sp.type)!);
    baseGlow.position.y = 0.15;
    baseGlow.renderOrder = 3;

    const pillar = new THREE.Mesh(pillarGeom, pillarMats.get(sp.type)!);
    pillar.position.y = 1.3;
    pillar.renderOrder = 3;

    const badge = new THREE.Sprite(spriteMats.get(sp.type)!);
    badge.position.y = 2.85;
    badge.scale.set(4.1, 4.1, 1);
    badge.renderOrder = 5;

    root.add(baseGlow, pillar, badge);
    group.add(root);

    entries.set(sp.id, { id: sp.id, root, badge, pillar, baseGlow });
  }

  const update = (
    time: number,
    activeStates: ReadonlyArray<{ id: string; respawnTimer: number }>
  ) => {
    for (let i = 0; i < activeStates.length; i++) {
      const st = activeStates[i];
      const entry = entries.get(st.id);
      if (!entry) continue;
      if (st.respawnTimer > 0) {
        entry.badge.visible = false;
        entry.pillar.visible = false;
        const frac = 1 - Math.min(1, st.respawnTimer / 6.0);
        entry.baseGlow.scale.setScalar(0.3 + frac * 0.7);
      } else {
        entry.badge.visible = true;
        entry.pillar.visible = true;
        const bob = Math.sin(time * 2.4 + i * 0.7) * 0.32;
        entry.badge.position.y = 2.85 + bob;
        const pulse = 1 + Math.sin(time * 3.6 + i) * 0.05;
        entry.badge.scale.set(4.1 * pulse, 4.1 * pulse, 1);
        entry.baseGlow.scale.setScalar(0.95 + Math.sin(time * 3.4 + i) * 0.08);
      }
    }
  };

  return {
    group,
    entries,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/**
 * Translucent glowing Fresnel-style crystalline shield dome mounted on any shielded kart.
 */
export function createShieldDome(): THREE.Mesh {
  const geom = new THREE.IcosahedronGeometry(2.65, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x67e8f9) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(0.0, dot(vNormal, vViewDir)), 2.2);
        float pulse = 0.78 + 0.22 * sin(uTime * 8.0);
        float alpha = (0.14 + fresnel * 0.72) * pulse;
        gl_FragColor = vec4(uColor * (0.9 + fresnel * 0.6), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.visible = false;
  mesh.renderOrder = 6;
  return mesh;
}

/**
 * Builds crisp 3D combat projectile/hazard meshes for live Shunt, Bolt, Mine, and Shock zones.
 */
export function createProjectileVisual(kind: 'shunt' | 'bolt' | 'mine' | 'shock'): THREE.Group {
  const g = new THREE.Group();
  const color = POWER_UPS[kind].color;

  if (kind === 'shunt') {
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.92, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    const halo = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.38, 0),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(core, halo);
  } else if (kind === 'bolt') {
    const spear = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.38, 2.8),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
    );
    const aura = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.65, 3.4),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(spear, aura);
  } else if (kind === 'mine') {
    const body = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.05, 0),
      new THREE.MeshLambertMaterial({ color: 0x1e293b })
    );
    const beacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.72, 0.72, 0.72),
      new THREE.MeshBasicMaterial({ color })
    );
    beacon.position.y = 1.05;
    const dangerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.35, 20).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    dangerRing.position.y = 0.16;
    g.add(body, beacon, dangerRing);
  } else {
    // Shock EMP sky ring
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.4, 0.28, 8, 24).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(3.3, 20).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x93c5fd,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    ring.position.y = 0.65;
    disc.position.y = 0.22;
    g.add(ring, disc);
  }
  return g;
}

export function createBargeWaveMesh(): THREE.Mesh {
  const geom = new THREE.TorusGeometry(1, 0.055, 8, 36).rotateX(Math.PI * 0.5);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xc084fc,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 6;
  return mesh;
}

/**
 * High-contrast crimson lock-on target diamond hovering over the nearest rival ahead
 * whenever the player holds a Shunt power-up.
 */
export function createLockOnReticle(): THREE.Sprite {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  // Outer rotating diamond frame
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(Math.PI / 4);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#ff4d6d';
  ctx.strokeRect(-68, -68, 136, 136);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#fecdd3';
  ctx.strokeRect(-52, -52, 104, 104);
  ctx.restore();

  // Four crisp crosshair ticks
  ctx.strokeStyle = '#ff4d6d';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 58, c + Math.sin(a) * 58);
    ctx.lineTo(c + Math.cos(a) * 114, c + Math.sin(a) * 114);
    ctx.stroke();
  }

  // "LOCK" crisp tag
  ctx.fillStyle = '#070e1f';
  ctx.beginPath();
  ctx.roundRect(c - 44, c + 78, 88, 30, 15);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ff4d6d';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '800 18px "Oxanium", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LOCK', c, c + 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(5.4, 5.4, 1);
  sprite.visible = false;
  sprite.renderOrder = 12;
  return sprite;
}

export interface RearPowerUpRack {
  group: THREE.Group;
  update: (
    slots: readonly PowerUpType[],
    selectedIndex: number,
    shuntLocked: boolean,
    visible: boolean,
    time: number,
    dt: number
  ) => void;
  dispose: () => void;
}

/**
 * Blur-style diegetic 3D power-up rack floating directly behind the player's rear bumper.
 * The armed slot centers prominently above the spoiler with a rotating selection ring;
 * up to 2 held reserve items fan neatly to the left and right.
 * Note: car rig local basis uses +Z forward, +Y up, +X left.
 */
export function createRearPowerUpRack(): RearPowerUpRack {
  const group = new THREE.Group();
  group.name = 'RearPowerUpRack';

  const textures = new Map<PowerUpType, THREE.CanvasTexture>();
  const ringTex = createSelectionRingTexture();
  for (const type of POWER_UP_ORDER) {
    textures.set(type, createRackBadgeTexture(type));
  }

  const slotSprites: THREE.Sprite[] = [];
  const slotMats: THREE.SpriteMaterial[] = [];
  const slotLastPos = [
    new THREE.Vector3(0, 2.05, -2.38),
    new THREE.Vector3(-1.18, 1.82, -2.18),
    new THREE.Vector3(1.18, 1.82, -2.18),
  ];
  const slotLastScale = [1.0, 0.72, 0.72];
  const slotPrevType: Array<PowerUpType | null> = [null, null, null];

  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({
      map: textures.get('nitro')!,
      transparent: true,
      depthWrite: false,
      opacity: 1,
    });
    const sp = new THREE.Sprite(mat);
    sp.visible = false;
    sp.renderOrder = 9;
    sp.position.copy(slotLastPos[i]);
    sp.scale.set(slotLastScale[i], slotLastScale[i], 1);
    group.add(sp);
    slotSprites.push(sp);
    slotMats.push(mat);
  }

  const ringMat = new THREE.SpriteMaterial({
    map: ringTex,
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.92,
  });
  const ringSprite = new THREE.Sprite(ringMat);
  ringSprite.visible = false;
  ringSprite.renderOrder = 8;
  ringSprite.position.set(0, 2.08, -2.44);
  ringSprite.scale.set(1.52, 1.52, 1);
  group.add(ringSprite);

  const _tgtPos = new THREE.Vector3();

  const update = (
    slots: readonly PowerUpType[],
    selectedIndex: number,
    shuntLocked: boolean,
    visible: boolean,
    time: number,
    dt: number
  ) => {
    const count = Math.min(3, slots.length);
    group.visible = visible && count > 0;
    if (!group.visible) {
      ringSprite.visible = false;
      for (let i = 0; i < 3; i++) {
        slotSprites[i].visible = false;
        slotPrevType[i] = null;
      }
      return;
    }

    const sel = Math.max(0, Math.min(count - 1, selectedIndex));
    const damp = 1 - Math.exp(-13 * Math.min(0.1, Math.max(0.001, dt)));

    for (let i = 0; i < 3; i++) {
      const sp = slotSprites[i];
      const mat = slotMats[i];
      if (i >= count) {
        sp.visible = false;
        slotPrevType[i] = null;
        continue;
      }

      const itemType = slots[i];
      const meta = POWER_UPS[itemType];
      const isSelected = i === sel;
      const isNew = slotPrevType[i] !== itemType;
      slotPrevType[i] = itemType;

      mat.map = textures.get(itemType)!;
      mat.opacity = isSelected ? 1.0 : 0.82;
      sp.renderOrder = isSelected ? 10 : 9;

      // Relative slot order around the armed center slot: 0 = center, +1 = right (-X), -1 = left (+X)
      const bob = Math.sin(time * 3.6 + i * 1.45) * 0.055;
      let tx = 0;
      let ty = 2.04;
      let tz = -2.38;
      let ts = 1.08;

      if (isSelected) {
        tx = 0;
        ty = count === 1 ? 2.04 : 2.1;
        tz = count === 1 ? -2.36 : -2.44;
        ts = 1.1 + (shuntLocked && itemType === 'shunt' ? Math.sin(time * 12) * 0.06 : 0);
      } else {
        const rel = (i - sel + count) % count;
        // With 2 items, reserve sits on the driver's right (-X); with 3, next on right (-X) and prev on left (+X)
        const sideRight = rel === 1;
        tx = sideRight ? -1.18 : 1.18;
        ty = 1.82;
        tz = -2.14;
        ts = 0.72;
      }

      _tgtPos.set(tx, ty + bob, tz);
      if (isNew || !sp.visible) {
        slotLastPos[i].copy(_tgtPos);
        slotLastScale[i] = ts * 0.35; // snappy pop-in when picked up
      } else {
        slotLastPos[i].lerp(_tgtPos, damp);
      }
      slotLastScale[i] = THREE.MathUtils.lerp(slotLastScale[i], ts, damp);

      sp.position.copy(slotLastPos[i]);
      sp.scale.set(slotLastScale[i], slotLastScale[i], 1);
      sp.visible = true;

      if (isSelected) {
        const lockHot = shuntLocked && itemType === 'shunt';
        ringSprite.visible = true;
        ringSprite.position.set(slotLastPos[i].x, slotLastPos[i].y, slotLastPos[i].z - 0.04);
        const rPulse = 1.48 + Math.sin(time * (lockHot ? 12 : 4.2)) * (lockHot ? 0.14 : 0.05);
        ringSprite.scale.set(rPulse, rPulse, 1);
        ringMat.color.setHex(lockHot ? 0xff3b5c : meta.color);
        ringMat.opacity = lockHot ? 1.0 : 0.88;
        ringMat.rotation += dt * (lockHot ? 2.4 : 0.85);
      }
    }
  };

  const dispose = () => {
    textures.forEach((t) => t.dispose());
    ringTex.dispose();
    slotMats.forEach((m) => m.dispose());
    ringMat.dispose();
  };

  return { group, update, dispose };
}
