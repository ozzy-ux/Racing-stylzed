import * as THREE from 'three';
import { TrackAdapter, TrackSurfaceKind } from './trackAdapter';
import { getGlacierHeight } from './glacierWorld';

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

function makeShortcutSignTexture(savedMeters: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#061524';
    ctx.fillRect(0, 0, 512, 144);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 504, 136);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText('← ICE SHORTCUT', 256, 56);
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#fef08a';
    ctx.fillText(`-${Math.round(savedMeters)}m · NARROW & SLICK`, 256, 106);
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
      return { color: 0x7dd3fc, edgeColor: 0xe0f2fe, opacity: 0.3 };
    case 'slag':
      return { color: 0xf97316, edgeColor: 0xfde047, opacity: 0.22 };
    default:
      return { color: 0x94a3b8, edgeColor: 0xe2e8f0, opacity: 0.14 };
  }
}

/**
 * Renders full-width special surface overlays (Black Ice, Hot Slag) across all tracks
 * and, ONLY when `track.shortcut` exists (Boreal Ridge), builds the standalone narrow
 * Ice Shortcut bridge curving cleanly off the left curb across the Frozen Lagoon.
 */
export function buildTrackSplitFeatures(track: TrackAdapter): TrackSplitFeaturesResult {
  const group = new THREE.Group();
  group.name = `TrackFeatures_${track.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const pulseMaterials: THREE.MeshBasicMaterial[] = [];
  let padTex: THREE.CanvasTexture | null = null;

  // 1. Full-width special surface zone overlays (Black Ice, Hot Slag) — zero mid-road walls!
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
      const hw = f.width * 0.5 - 1.05;
      const lift = 0.08;

      const pushPt = (arr: number[], lat: number, h: number) => {
        arr.push(
          f.position.x + f.binormal.x * lat + f.normal.x * h,
          f.position.y + f.binormal.y * lat + f.normal.y * h,
          f.position.z + f.binormal.z * lat + f.normal.z * h
        );
      };

      pushPt(pos, -hw, lift);
      pushPt(pos, hw, lift);
      if (i < SEG) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }

      const edgeW = 0.42;
      pushPt(edgePos, -hw, lift + 0.03);
      pushPt(edgePos, -hw + edgeW, lift + 0.03);
      pushPt(edgePos, hw - edgeW, lift + 0.03);
      pushPt(edgePos, hw, lift + 0.03);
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
    group.add(new THREE.Mesh(sheetGeom, sheetMat));

    const edgeGeom = new THREE.BufferGeometry();
    edgeGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
    edgeGeom.setIndex(edgeIdx);
    geometries.push(edgeGeom);

    const edgeMat = new THREE.MeshBasicMaterial({
      color: style.edgeColor,
      transparent: true,
      opacity: zone.kind === 'slag' ? 0.68 : 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(edgeMat);
    pulseMaterials.push(edgeMat);
    group.add(new THREE.Mesh(edgeGeom, edgeMat));
  }

  // 2. Standalone narrow curving Ice Shortcut Bridge (EXCLUSIVELY on Boreal Ridge!)
  const sc = track.shortcut;
  if (sc) {
    const SEG = 96;
    const deckPos: number[] = [];
    const deckIdx: number[] = [];
    const underPos: number[] = [];
    const underIdx: number[] = [];
    const railPos: number[] = [];
    const railIdx: number[] = [];

    const pushPt = (arr: number[], f: ReturnType<typeof sc.sampleAt>, lat: number, h: number) => {
      arr.push(
        f.position.x + f.binormal.x * lat + f.normal.x * h,
        f.position.y + f.binormal.y * lat + f.normal.y * h,
        f.position.z + f.binormal.z * lat + f.normal.z * h
      );
    };

    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      const f = sc.sampleAt(u);
      const hw = f.width * 0.5;
      // Blend height subtly down to avoid z-fighting at entry/exit aprons
      const apronBlend = Math.min(1, Math.min(u, 1 - u) / 0.06);
      const deckY = 0.05 + apronBlend * 0.02;
      const thick = 2.6;

      // Top translucent ice-tarmac deck
      pushPt(deckPos, f, -hw, deckY);
      pushPt(deckPos, f, hw, deckY);
      if (i < SEG) {
        const a = i * 2;
        deckIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }

      // Solid steel underside + side fascia
      const bHw = hw * 0.84;
      pushPt(underPos, f, -hw, deckY);
      pushPt(underPos, f, -bHw, -thick);
      pushPt(underPos, f, bHw, -thick);
      pushPt(underPos, f, hw, deckY);
      if (i < SEG) {
        const b0 = i * 4;
        const b1 = (i + 1) * 4;
        underIdx.push(b0, b0 + 1, b1, b1, b0 + 1, b1 + 1);
        underIdx.push(b0 + 1, b0 + 2, b1 + 1, b1 + 1, b0 + 2, b1 + 2);
        underIdx.push(b0 + 2, b0 + 3, b1 + 2, b1 + 2, b0 + 3, b1 + 3);
      }

      // Glowing crisp cyan guide edge strips along both edges of the narrow ice bridge
      const stripW = 0.45;
      pushPt(railPos, f, -hw, deckY + 0.08);
      pushPt(railPos, f, -hw + stripW, deckY + 0.08);
      pushPt(railPos, f, hw - stripW, deckY + 0.08);
      pushPt(railPos, f, hw, deckY + 0.08);
      if (i < SEG) {
        const r0 = i * 4;
        railIdx.push(r0, r0 + 1, r0 + 4, r0 + 1, r0 + 5, r0 + 4);
        railIdx.push(r0 + 2, r0 + 3, r0 + 6, r0 + 3, r0 + 7, r0 + 6);
      }
    }

    const deckGeom = new THREE.BufferGeometry();
    deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    deckGeom.setIndex(deckIdx);
    deckGeom.computeVertexNormals();
    geometries.push(deckGeom);

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.45,
      roughness: 0.16,
      metalness: 0.25,
      side: THREE.DoubleSide,
    });
    materials.push(deckMat);
    const deckMesh = new THREE.Mesh(deckGeom, deckMat);
    deckMesh.name = 'IceShortcutDeck';
    group.add(deckMesh);

    const underGeom = new THREE.BufferGeometry();
    underGeom.setAttribute('position', new THREE.Float32BufferAttribute(underPos, 3));
    underGeom.setIndex(underIdx);
    underGeom.computeVertexNormals();
    geometries.push(underGeom);

    const underMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.42,
      metalness: 0.55,
      side: THREE.DoubleSide,
    });
    materials.push(underMat);
    group.add(new THREE.Mesh(underGeom, underMat));

    const railGeom = new THREE.BufferGeometry();
    railGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
    railGeom.setIndex(railIdx);
    geometries.push(railGeom);

    const railMat = new THREE.MeshBasicMaterial({
      color: 0xa5f3fc,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    materials.push(railMat);
    pulseMaterials.push(railMat);
    group.add(new THREE.Mesh(railGeom, railMat));

    // Slender white-steel support piers grounded cleanly to the frozen lagoon bed
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.48,
      metalness: 0.42,
    });
    const collarMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    materials.push(pierMat, collarMat);
    const pierStops = [0.22, 0.36, 0.5, 0.64, 0.78];
    for (const u of pierStops) {
      const f = sc.sampleAt(u);
      const topY = f.position.y - 2.3;
      const groundY = Math.min(0, getGlacierHeight(f.position.x, f.position.z)) - 2.0;
      const h = Math.max(4, topY - groundY);
      const pierGeom = new THREE.CylinderGeometry(0.95, 1.45, h, 8);
      geometries.push(pierGeom);
      const pier = new THREE.Mesh(pierGeom, pierMat);
      pier.position.set(f.position.x, groundY + h * 0.5, f.position.z);
      group.add(pier);

      const collarGeom = new THREE.TorusGeometry(1.45, 0.16, 6, 14);
      geometries.push(collarGeom);
      const collar = new THREE.Mesh(collarGeom, collarMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.position.set(f.position.x, 0.4, f.position.z);
      group.add(collar);
    }

    // Gentle roadside sign on the LEFT shoulder outside the main road (never blocking the road!)
    const signF = track.sampleAt(sc.startT - 0.011);
    const signGroup = new THREE.Group();
    signGroup.applyMatrix4(makeFrameBasis(signF));
    const postX = -signF.width * 0.5 - 2.6;
    const postGeom = new THREE.BoxGeometry(0.45, 9.5, 0.45);
    geometries.push(postGeom);
    const post = new THREE.Mesh(postGeom, pierMat);
    post.position.set(postX, 4.4, 0);
    signGroup.add(post);

    const signTex = makeShortcutSignTexture(sc.savedMeters);
    textures.push(signTex);
    const boardGeom = new THREE.PlaneGeometry(11.5, 3.2);
    geometries.push(boardGeom);
    const boardMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
    materials.push(boardMat);
    const board = new THREE.Mesh(boardGeom, boardMat);
    board.position.set(postX + 2.2, 8.2, 0);
    board.rotation.y = 0.24;
    signGroup.add(board);
    group.add(signGroup);

    // Subtle glowing chevron lead-in strip along the LEFT entry apron of the main road
    const apronTex = makeChevronPadTexture(0x22d3ee);
    textures.push(apronTex);
    const apronMat = new THREE.MeshBasicMaterial({
      map: apronTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(apronMat);
    const entryF = track.sampleAt(sc.startT - 0.002);
    const entryGrp = new THREE.Group();
    entryGrp.applyMatrix4(makeFrameBasis(entryF));
    const apronGeom = new THREE.PlaneGeometry(4.2, 16);
    geometries.push(apronGeom);
    const apronMesh = new THREE.Mesh(apronGeom, apronMat);
    apronMesh.rotation.x = -Math.PI * 0.5;
    apronMesh.rotation.z = 0.28; // matches 16° shallow left entry!
    apronMesh.position.set(-entryF.width * 0.5 + 2.6, 0.14, 0);
    entryGrp.add(apronMesh);
    group.add(entryGrp);

    // Bonus glowing boost pad centered on the narrow Ice Shortcut bridge
    const pf = sc.sampleAt(sc.boostPadU);
    padTex = makeChevronPadTexture(0x38bdf8);
    textures.push(padTex);
    const padGeom = new THREE.PlaneGeometry(sc.boostPadWidthMeters, sc.boostPadLengthMeters);
    geometries.push(padGeom);
    const padMat = new THREE.MeshBasicMaterial({
      map: padTex,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(padMat);
    const padGrp = new THREE.Group();
    padGrp.applyMatrix4(makeFrameBasis(pf));
    const padMesh = new THREE.Mesh(padGeom, padMat);
    padMesh.rotation.x = -Math.PI * 0.5;
    padMesh.position.set(0, 0.16, 0);
    padGrp.add(padMesh);
    group.add(padGrp);
  }

  return {
    group,
    update: (time: number) => {
      if (padTex) {
        padTex.offset.y = -(time * 2.2) % 1;
      }
      const pulse = 0.7 + Math.sin(time * 3.8) * 0.18;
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
