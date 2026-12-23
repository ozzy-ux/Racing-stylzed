import * as THREE from 'three';
import { resolveSplitDividerAt, TrackAdapter, TrackSurfaceKind } from './trackAdapter';

export interface TrackSplitFeaturesResult {
  group: THREE.Group;
  update: (time: number) => void;
  dispose: () => void;
}

function makeFrameBasis(f: ReturnType<TrackAdapter['sampleAt']>, out = new THREE.Matrix4()): THREE.Matrix4 {
  const right = new THREE.Vector3(f.binormal.x, f.binormal.y, f.binormal.z);
  const up = new THREE.Vector3(f.normal.x, f.normal.y, f.normal.z);
  const back = new THREE.Vector3(-f.tangent.x, -f.tangent.y, -f.tangent.z);
  out.makeBasis(right, up, back);
  out.setPosition(f.position.x, f.position.y, f.position.z);
  return out;
}

function makeSignTexture(
  leftLabel: string,
  rightLabel: string,
  shortcutSide: 'left' | 'right',
  accentHex: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const accent = `#${accentHex.toString(16).padStart(6, '0')}`;
    ctx.fillStyle = '#07111f';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 504, 120);

    // Center divider bar
    ctx.fillStyle = accent;
    ctx.fillRect(253, 18, 6, 92);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const drawSide = (label: string, isShortcut: boolean, cx: number, arrow: string) => {
      if (isShortcut) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(cx - 118, 18, 236, 92);
      }
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = isShortcut ? accent : '#e2e8f0';
      ctx.fillText(arrow + ' ' + label, cx, 56);
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = isShortcut ? '#fef08a' : '#94a3b8';
      ctx.fillText(isShortcut ? 'FAST / RISKY' : 'WIDE / SAFE', cx, 92);
    };
    drawSide(leftLabel, shortcutSide === 'left', 128, '←');
    drawSide(rightLabel, shortcutSide === 'right', 384, '→');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeChevronPadTexture(accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const accent = `#${accentHex.toString(16).padStart(6, '0')}`;
    ctx.fillStyle = 'rgba(4, 14, 28, 0.85)';
    ctx.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 4; i++) {
      const y = i * 64 + 14;
      ctx.strokeStyle = i % 2 === 0 ? accent : '#ffffff';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(18, y + 34);
      ctx.lineTo(64, y + 6);
      ctx.lineTo(110, y + 34);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getSurfaceStyle(kind: TrackSurfaceKind): {
  color: number;
  edgeColor: number;
  opacity: number;
} {
  switch (kind) {
    case 'ice':
      return { color: 0x7dd3fc, edgeColor: 0xe0f2fe, opacity: 0.34 };
    case 'slag':
      return { color: 0xf97316, edgeColor: 0xfde047, opacity: 0.24 };
    case 'turbo':
      return { color: 0x38bdf8, edgeColor: 0xa5f3fc, opacity: 0.22 };
    default:
      return { color: 0x94a3b8, edgeColor: 0xe2e8f0, opacity: 0.14 };
  }
}

/**
 * Builds synchronized 3D geometry for Blur-style Split-Path median dividers,
 * overhead lane signs, bonus shortcut boost pads, and special surface overlays
 * (Black Ice sheets, Superheated Slag channels, Turbo Lane strips).
 */
export function buildTrackSplitFeatures(track: TrackAdapter): TrackSplitFeaturesResult {
  const group = new THREE.Group();
  group.name = `TrackSplitFeatures_${track.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const pulseMaterials: THREE.MeshBasicMaterial[] = [];
  let padTex: THREE.CanvasTexture | null = null;

  // 1. Render distinct surface zone overlays (Black Ice, Hot Slag, Turbo Lane)
  for (let zi = 0; zi < track.surfaceZones.length; zi++) {
    const zone = track.surfaceZones[zi];
    const style = getSurfaceStyle(zone.kind);
    const SEG = 60;
    const pos: number[] = [];
    const idx: number[] = [];
    const edgePos: number[] = [];
    const edgeIdx: number[] = [];

    for (let i = 0; i <= SEG; i++) {
      const t = zone.startT + (i / SEG) * (zone.endT - zone.startT);
      const f = track.sampleAt(t);
      const hw = f.width * 0.5 - 1.1;
      const latL = zone.latMin !== undefined ? Math.max(-hw, zone.latMin) : -hw;
      const latR = zone.latMax !== undefined ? Math.min(hw, zone.latMax) : hw;
      const lift = 0.08;

      const pushPt = (arr: number[], lat: number, h: number) => {
        arr.push(
          f.position.x + f.binormal.x * lat + f.normal.x * h,
          f.position.y + f.binormal.y * lat + f.normal.y * h,
          f.position.z + f.binormal.z * lat + f.normal.z * h
        );
      };

      pushPt(pos, latL, lift);
      pushPt(pos, latR, lift);
      if (i < SEG) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }

      // Crisp thin glowing boundary edges so players immediately read where ice/slag begins
      const edgeW = 0.42;
      pushPt(edgePos, latL, lift + 0.03);
      pushPt(edgePos, latL + edgeW, lift + 0.03);
      pushPt(edgePos, latR - edgeW, lift + 0.03);
      pushPt(edgePos, latR, lift + 0.03);
      if (i < SEG) {
        const base = i * 4;
        edgeIdx.push(base, base + 1, base + 4, base + 1, base + 5, base + 4);
        edgeIdx.push(base + 2, base + 3, base + 6, base + 3, base + 7, base + 6);
      }
    }

    const sheetGeom = new THREE.BufferGeometry();
    sheetGeom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    sheetGeom.setIndex(idx);
    sheetGeom.computeVertexNormals();
    geometries.push(sheetGeom);

    const sheetMat = new THREE.MeshBasicMaterial({
      color: style.color,
      transparent: true,
      opacity: style.opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(sheetMat);
    const sheetMesh = new THREE.Mesh(sheetGeom, sheetMat);
    sheetMesh.name = `SurfaceZone_${zone.kind}_${zi}`;
    group.add(sheetMesh);

    const edgeGeom = new THREE.BufferGeometry();
    edgeGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
    edgeGeom.setIndex(edgeIdx);
    geometries.push(edgeGeom);

    const edgeMat = new THREE.MeshBasicMaterial({
      color: style.edgeColor,
      transparent: true,
      opacity: zone.kind === 'slag' ? 0.72 : 0.65,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(edgeMat);
    pulseMaterials.push(edgeMat);
    group.add(new THREE.Mesh(edgeGeom, edgeMat));
  }

  // 2. Render physical Split-Path raised median island + lane sign + bonus boost pad
  const split = track.splitSection;
  if (split) {
    const SEG = 64;
    const bodyPos: number[] = [];
    const bodyIdx: number[] = [];
    const railPos: number[] = [];
    const railIdx: number[] = [];

    for (let i = 0; i <= SEG; i++) {
      const t = split.startT + (i / SEG) * (split.endT - split.startT);
      const f = track.sampleAt(t);
      const div = resolveSplitDividerAt(split, t);
      const hw = div ? div.halfWidth : split.dividerHalfWidth * 0.2;
      const topHw = hw * 0.66;
      const cLat = split.dividerLateral;
      const h = 1.65;

      const pushV = (arr: number[], lat: number, y: number) => {
        arr.push(
          f.position.x + f.binormal.x * lat + f.normal.x * y,
          f.position.y + f.binormal.y * lat + f.normal.y * y,
          f.position.z + f.binormal.z * lat + f.normal.z * y
        );
      };

      // 4-point trapezoidal barrier profile: bottom-L, top-L, top-R, bottom-R
      pushV(bodyPos, cLat - hw, -0.05);
      pushV(bodyPos, cLat - topHw, h);
      pushV(bodyPos, cLat + topHw, h);
      pushV(bodyPos, cLat + hw, -0.05);

      if (i < SEG) {
        const b0 = i * 4;
        const b1 = (i + 1) * 4;
        // Left flank, top cap, right flank
        bodyIdx.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
        bodyIdx.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
        bodyIdx.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
      }

      // Glowing top guide strip right along the median apex
      pushV(railPos, cLat - topHw * 0.85, h + 0.08);
      pushV(railPos, cLat + topHw * 0.85, h + 0.08);
      if (i < SEG) {
        const r0 = i * 2;
        railIdx.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);
      }
    }

    const bodyGeom = new THREE.BufferGeometry();
    bodyGeom.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
    bodyGeom.setIndex(bodyIdx);
    bodyGeom.computeVertexNormals();
    geometries.push(bodyGeom);

    const bodyColor =
      track.id === 'volcanic' ? 0x262124 : track.id === 'glacier' ? 0xdbeafe : 0x1e293b;
    const bodyMat = new THREE.MeshStandardMaterial({
      color: bodyColor,
      roughness: track.id === 'glacier' ? 0.32 : 0.72,
      metalness: track.id === 'glacier' ? 0.15 : 0.45,
      side: THREE.DoubleSide,
    });
    materials.push(bodyMat);
    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
    bodyMesh.name = 'SplitDividerWall';
    group.add(bodyMesh);

    const railGeom = new THREE.BufferGeometry();
    railGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
    railGeom.setIndex(railIdx);
    geometries.push(railGeom);

    const railMat = new THREE.MeshBasicMaterial({
      color: split.accentHex,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    materials.push(railMat);
    pulseMaterials.push(railMat);
    group.add(new THREE.Mesh(railGeom, railMat));

    // Glowing entry nose beacon bollard so the split is unmistakable from afar
    const fStart = track.sampleAt(split.startT);
    const noseMat = new THREE.MeshBasicMaterial({ color: split.accentHex });
    materials.push(noseMat);
    const noseGeom = new THREE.ConeGeometry(0.95, 3.2, 6);
    geometries.push(noseGeom);
    const nose = new THREE.Mesh(noseGeom, noseMat);
    const basisStart = makeFrameBasis(fStart);
    nose.applyMatrix4(basisStart);
    nose.position.set(
      fStart.position.x + fStart.binormal.x * split.dividerLateral + fStart.normal.x * 2.1,
      fStart.position.y + fStart.binormal.y * split.dividerLateral + fStart.normal.y * 2.1,
      fStart.position.z + fStart.binormal.z * split.dividerLateral + fStart.normal.z * 2.1
    );
    group.add(nose);

    // Overhead lane fork sign at the start of the split
    const signFrame = track.sampleAt(split.startT - 0.004);
    const signBasis = makeFrameBasis(signFrame);
    const signGroup = new THREE.Group();
    signGroup.applyMatrix4(signBasis);

    const halfW = signFrame.width * 0.5 + 0.8;
    const postGeom = new THREE.BoxGeometry(0.55, 11.2, 0.55);
    geometries.push(postGeom);
    const postMat = new THREE.MeshStandardMaterial({
      color: track.id === 'glacier' ? 0xf1f5f9 : 0x334155,
      metalness: 0.65,
      roughness: 0.35,
    });
    materials.push(postMat);
    const leftPost = new THREE.Mesh(postGeom, postMat);
    leftPost.position.set(-halfW, 5.4, 0);
    const rightPost = new THREE.Mesh(postGeom, postMat);
    rightPost.position.set(halfW, 5.4, 0);
    signGroup.add(leftPost, rightPost);

    const leftLabel = split.shortcutSide === 'left' ? split.shortcutLabel : split.safeLabel;
    const rightLabel = split.shortcutSide === 'right' ? split.shortcutLabel : split.safeLabel;
    const signTex = makeSignTexture(leftLabel, rightLabel, split.shortcutSide, split.accentHex);
    textures.push(signTex);
    const boardGeom = new THREE.PlaneGeometry(Math.min(18, signFrame.width * 0.68), 4.0);
    geometries.push(boardGeom);
    const boardMat = new THREE.MeshBasicMaterial({
      map: signTex,
      side: THREE.DoubleSide,
    });
    materials.push(boardMat);
    const board = new THREE.Mesh(boardGeom, boardMat);
    board.position.set(0, 10.6, 0);
    signGroup.add(board);

    // Crossbar
    const barGeom = new THREE.BoxGeometry(halfW * 2 + 0.8, 0.5, 0.5);
    geometries.push(barGeom);
    const bar = new THREE.Mesh(barGeom, postMat);
    bar.position.set(0, 10.6, -0.15);
    signGroup.add(bar);
    group.add(signGroup);

    // Bonus glowing boost pad inside the risky shortcut lane
    const pad = split.shortcutBoostPad;
    const pf = track.sampleAt(pad.t);
    const pBasis = makeFrameBasis(pf);
    padTex = makeChevronPadTexture(split.accentHex);
    textures.push(padTex);
    const padGeom = new THREE.PlaneGeometry(pad.widthMeters, pad.lengthMeters);
    geometries.push(padGeom);
    const padMat = new THREE.MeshBasicMaterial({
      map: padTex,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(padMat);
    const padMesh = new THREE.Mesh(padGeom, padMat);
    const padGroup = new THREE.Group();
    padGroup.applyMatrix4(pBasis);
    padMesh.rotation.x = -Math.PI * 0.5;
    padMesh.position.set(pad.lateralCenter, 0.16, 0);
    padGroup.add(padMesh);
    group.add(padGroup);
  }

  return {
    group,
    update: (time: number) => {
      if (padTex) {
        padTex.offset.y = -(time * 2.2) % 1;
      }
      const pulse = 0.72 + Math.sin(time * 4.2) * 0.18;
      for (let i = 0; i < pulseMaterials.length; i++) {
        pulseMaterials[i].opacity = Math.min(0.95, pulse);
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
