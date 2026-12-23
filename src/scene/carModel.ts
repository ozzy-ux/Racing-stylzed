import * as THREE from 'three';
import { createSmoothOutlineGeometry } from './stylizedGeo';

export interface CarPaintDef {
  id: string;
  name: string;
  primaryColor: number;
  accentColor: number;
  trimColor?: number;
  caliperColor?: number;
}

/**
 * Single closed-cabin GT coupe available in 10 vibrant, high-contrast finishes.
 * Every paint pairs a crisp body color with a contrasting racing stripe so cars
 * stand out effortlessly against the bright sunlit limestone circuit.
 */
export const CAR_PAINTS: CarPaintDef[] = [
  {
    id: 'crimson',
    name: 'Crimson',
    primaryColor: 0xd92638,
    accentColor: 0xf8fafc,
    caliperColor: 0xfbbf24,
  },
  {
    id: 'cobalt',
    name: 'Cobalt',
    primaryColor: 0x1d6feb,
    accentColor: 0xf8fafc,
    caliperColor: 0xf97316,
  },
  {
    id: 'tangerine',
    name: 'Tangerine',
    primaryColor: 0xf26419,
    accentColor: 0xfff3d6,
    caliperColor: 0x06b6d4,
  },
  {
    id: 'sunburst',
    name: 'Sunburst',
    primaryColor: 0xe09600,
    accentColor: 0x1e293b,
    caliperColor: 0xef4444,
  },
  {
    id: 'emerald',
    name: 'Emerald',
    primaryColor: 0x0d9468,
    accentColor: 0xfef3c7,
    caliperColor: 0xf59e0b,
  },
  {
    id: 'amethyst',
    name: 'Amethyst',
    primaryColor: 0x7c3aed,
    accentColor: 0xf5f3ff,
    caliperColor: 0x38e8ff,
  },
  {
    id: 'berry',
    name: 'Berry',
    primaryColor: 0xdb2777,
    accentColor: 0xfce7f3,
    caliperColor: 0x22d3ee,
  },
  {
    id: 'arctic',
    name: 'Arctic',
    primaryColor: 0xeef2f6,
    accentColor: 0xd92638,
    caliperColor: 0xd92638,
  },
  {
    id: 'lagoon',
    name: 'Lagoon',
    primaryColor: 0x0891b2,
    accentColor: 0xfef08a,
    caliperColor: 0xf97316,
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    primaryColor: 0x263142,
    accentColor: 0x38e8ff,
    caliperColor: 0x38e8ff,
  },
];

// Same world envelope as before (~2.6 m wide × ~3.75 m long × ~1.82 m tall)
export const KART_SCALE = 0.145;

export interface KartAnimState {
  speedRatio: number; // -1..1.4
  steerAngle: number; // -0.5..0.5 rad (positive = turning right)
  wheelSpin: number; // cumulative rad
  boosting: boolean;
  braking: boolean;
  drifting: boolean;
  driftSlip?: number; // signed rad visual drift slip
  driftCharge?: number; // 0..1 mini-turbo charge
  wallHit: boolean;
  hitIntensity?: number; // 0..1 shock/hit rattle
  falling?: boolean; // true while tumbling off the skybridge
  fallProgress?: number; // 0..1 progress through fall animation
  airHeight?: number; // meters above road deck (shrinks/fades contact shadow)
  squash?: number; // -0.6..0.6 jump stretch/squash
  time: number;
  dt: number;
}

export interface CarRig {
  group: THREE.Group;
  paintId: string;
  update: (state: KartAnimState) => void;
  dispose: () => void;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

/**
 * Helper to extrude a 2D side profile drawn in (z, y) coordinates and orient it
 * so +z points forward, +y points up, and width is centered symmetrically on X.
 */
function extrudeSideProfile(
  shape: THREE.Shape,
  width: number,
  bevelThickness = 0.6,
  bevelSize = 0.45,
  bevelSegments = 2,
  curveSegments = 8
): THREE.ExtrudeGeometry {
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevelThickness > 0 && bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments,
  });
  // Center extruded Z around 0, then rotate -90 deg around Y so shape +X -> car +Z
  geom.translate(0, 0, -width * 0.5);
  geom.rotateY(-Math.PI * 0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Smoothly tapers a geometry inward along X as Y increases (automotive tumblehome)
 * so the enclosed cabin greenhouse slopes inward realistically toward the roof.
 */
function applyTumblehome(
  geom: THREE.BufferGeometry,
  yBottom: number,
  yTop: number,
  topScaleX: number,
  topScaleZ = 1
): void {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const span = Math.max(0.001, yTop - yBottom);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (y - yBottom) / span));
    const sx = THREE.MathUtils.lerp(1, topScaleX, t);
    const sz = THREE.MathUtils.lerp(1, topScaleZ, t);
    pos.setX(i, pos.getX(i) * sx);
    if (sz !== 1) {
      pos.setZ(i, pos.getZ(i) * sz);
    }
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
}

/**
 * Builds a solid curved half-ring fender flare wrapping neatly over a wheel arch.
 */
function createFenderArchGeometry(
  innerR: number,
  outerR: number,
  depth: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const startA = -0.18;
  const endA = Math.PI + 0.18;
  shape.absarc(0, 0, outerR, startA, endA, false);
  shape.absarc(0, 0, innerR, endA, startA, true);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.25,
    bevelSize: 0.2,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geom.translate(0, 0, -depth * 0.5);
  geom.rotateY(-Math.PI * 0.5);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Creates a rounded soft rectangular contact shadow texture matching a coupe footprint.
 */
function createCarShadowTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(1, 1.48);
    const grad = ctx.createRadialGradient(0, 0, 14, 0, 0, 56);
    grad.addColorStop(0, 'rgba(10, 16, 28, 0.68)');
    grad.addColorStop(0.58, 'rgba(10, 16, 28, 0.42)');
    grad.addColorStop(0.84, 'rgba(10, 16, 28, 0.14)');
    grad.addColorStop(1, 'rgba(10, 16, 28, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Reusable math temporaries for zero-GC per-frame spark updates
const _sparkMat4 = new THREE.Matrix4();
const _sparkPos = new THREE.Vector3();
const _sparkScale = new THREE.Vector3();
const _sparkQuat = new THREE.Quaternion();

/**
 * Builds the closed-cabin stylized GT coupe in any of the 10 paint finishes.
 * Completely opaque tinted greenhouse — no interior or driver is visible.
 */
export function createCarRig(paintId = 'crimson'): CarRig {
  const def = CAR_PAINTS.find((c) => c.id === paintId) ?? CAR_PAINTS[0];

  const group = new THREE.Group();
  group.name = `CoupeCar_${def.id}`;

  const inner = new THREE.Group();
  inner.scale.setScalar(KART_SCALE);
  group.add(inner);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // --- Shared automotive PBR materials (paired with scene RoomEnvironment + ink outlines) ---
  const paintMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: def.primaryColor,
      roughness: 0.3,
      metalness: 0.18,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    })
  );
  const stripeMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: def.accentColor,
      roughness: 0.34,
      metalness: 0.14,
      clearcoat: 0.78,
      clearcoatRoughness: 0.18,
    })
  );
  // Opaque deep smoked mirror-tinted glass — ZERO interior visible from any angle!
  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0e1828,
      roughness: 0.11,
      metalness: 0.62,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: false,
      envMapIntensity: 1.35,
    })
  );
  const glassSheenMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xcbe6ff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: def.trimColor ?? 0x1e2532,
      roughness: 0.72,
      metalness: 0.22,
    })
  );
  const wellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x121721,
      roughness: 0.92,
      metalness: 0.05,
    })
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.18,
      metalness: 0.92,
    })
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1c212c,
      roughness: 0.9,
      metalness: 0.04,
    })
  );
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9e1ec,
      roughness: 0.22,
      metalness: 0.88,
    })
  );
  const caliperMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: def.caliperColor ?? 0xfbbf24,
      roughness: 0.35,
      metalness: 0.45,
    })
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfffbe0,
      emissive: 0xffe896,
      emissiveIntensity: 1.5,
      roughness: 0.15,
      metalness: 0.1,
    })
  );
  const taillightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff3b47,
      emissive: 0xff1e2d,
      emissiveIntensity: 1.15,
      roughness: 0.2,
      metalness: 0.15,
    })
  );
  const exhaustGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38e8ff,
      emissive: 0x38e8ff,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    })
  );
  const plateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.55,
      metalness: 0.05,
    })
  );
  // Crisp deep-slate ink outline tying the sleek coupe directly into the cel-shaded world
  const outlineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x141b29,
      side: THREE.BackSide,
    })
  );

  // Soft rectangular contact shadow grounded right beneath the tires
  const shadowTex = createCarShadowTexture();
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(25, 34));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    })
  );
  const blobShadow = new THREE.Mesh(shadowGeo, shadowMat);
  blobShadow.rotation.x = -Math.PI / 2;
  blobShadow.position.set(0, 0.08, 0.2);
  blobShadow.name = 'CarContactShadow';
  inner.add(blobShadow);

  // Suspended body group (rolls, pitches, squats & bounces independently of grounded wheels)
  const bodyRig = new THREE.Group();
  bodyRig.name = 'CarBodyRig';
  inner.add(bodyRig);

  const addOutlinedMesh = (
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D,
    outlineThickness = 0.24
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geom, mat);
    parent.add(mesh);
    if (outlineThickness > 0) {
      const outGeo = trackGeo(createSmoothOutlineGeometry(geom, outlineThickness));
      const outMesh = new THREE.Mesh(outGeo, outlineMat);
      parent.add(outMesh);
    }
    return mesh;
  };

  // --- 1. Sealed Dark Underbody Floorpan & Side Skirts ---
  const underGeo = trackGeo(new THREE.BoxGeometry(14.8, 1.35, 22.8));
  const underMesh = new THREE.Mesh(underGeo, wellMat);
  underMesh.position.set(0, 2.25, 0.15);
  bodyRig.add(underMesh);

  // Sporty side skirts connecting front and rear wheel arches (exact wheelbase clearance)
  [-1, 1].forEach((side) => {
    const skirtGeo = trackGeo(new THREE.BoxGeometry(1.6, 1.35, 7.6));
    const skirt = new THREE.Mesh(skirtGeo, trimMat);
    skirt.position.set(side * 7.85, 2.25, -0.05);
    bodyRig.add(skirt);
  });

  // --- 2. Primary Sculpted Lower Body Shell (sealed side-profile extrusion) ---
  const lowerShape = new THREE.Shape();
  lowerShape.moveTo(-12.2, 2.5); // Rear lower diffuser corner
  lowerShape.lineTo(-12.6, 5.2); // Rear bumper vertical
  lowerShape.quadraticCurveTo(-12.5, 7.1, -10.8, 7.45); // Rear tail deck edge
  lowerShape.lineTo(-7.6, 7.6); // Base of rear window / trunk deck
  lowerShape.lineTo(5.6, 7.35); // Beltline forward to windshield cowl
  lowerShape.lineTo(10.8, 6.25); // Sculpted sloped hood
  lowerShape.quadraticCurveTo(12.8, 5.75, 13.0, 4.1); // Rounded sporty nose
  lowerShape.lineTo(12.7, 2.45); // Front bumper chin
  lowerShape.lineTo(-12.2, 2.5);
  lowerShape.closePath();

  // Inner monocoque width stays inside inner tire faces so turning wheels never clip
  const coreBodyGeo = trackGeo(extrudeSideProfile(lowerShape, 11.1, 0.55, 0.4, 2, 10));
  addOutlinedMesh(coreBodyGeo, paintMat, bodyRig, 0.24);

  // Wide full-body side flanks between axles (doors & mid-quarter panels)
  const flankShape = new THREE.Shape();
  flankShape.moveTo(-3.9, 2.35);
  flankShape.lineTo(3.65, 2.35);
  flankShape.lineTo(3.65, 7.0);
  flankShape.lineTo(-3.9, 7.25);
  flankShape.closePath();
  const flankGeo = trackGeo(extrudeSideProfile(flankShape, 15.6, 0.55, 0.35, 2, 4));
  addOutlinedMesh(flankGeo, paintMat, bodyRig, 0.2);

  // Full-width sculpted upper shoulder haunches following the exact hood & deck slope (clears tire tops!)
  const shoulderShape = new THREE.Shape();
  shoulderShape.moveTo(-11.4, 6.4);
  shoulderShape.lineTo(-10.8, 7.25);
  shoulderShape.lineTo(-7.6, 7.45);
  shoulderShape.lineTo(5.6, 7.2);
  shoulderShape.lineTo(10.5, 6.18);
  shoulderShape.lineTo(11.65, 5.55);
  shoulderShape.lineTo(11.4, 5.3);
  shoulderShape.lineTo(10.2, 6.15);
  shoulderShape.lineTo(4.4, 6.38);
  shoulderShape.lineTo(-4.4, 6.42);
  shoulderShape.lineTo(-10.4, 6.38);
  shoulderShape.closePath();
  const shoulderGeo = trackGeo(extrudeSideProfile(shoulderShape, 15.8, 0.4, 0.22, 2, 6));
  addOutlinedMesh(shoulderGeo, paintMat, bodyRig, 0.16);

  // Front sculpted wrap-around bumper fascia (clear of full-lock steering arc)
  const noseParent = new THREE.Group();
  noseParent.position.set(0, 4.15, 11.95);
  bodyRig.add(noseParent);
  addOutlinedMesh(trackGeo(new THREE.BoxGeometry(16.6, 3.2, 2.1)), paintMat, noseParent, 0.22);

  // Front lower dark aero splitter lip
  const splitterGeo = trackGeo(new THREE.BoxGeometry(17.1, 0.72, 2.3));
  const splitter = new THREE.Mesh(splitterGeo, trimMat);
  splitter.position.set(0, 2.1, 12.15);
  bodyRig.add(splitter);

  // Rear sculpted wide bumper & dark diffuser (clear of rear tires)
  const rearBumperGroup = new THREE.Group();
  rearBumperGroup.position.set(0, 4.4, -11.75);
  bodyRig.add(rearBumperGroup);
  addOutlinedMesh(trackGeo(new THREE.BoxGeometry(16.8, 3.6, 2.1)), paintMat, rearBumperGroup, 0.22);

  const diffuserGeo = trackGeo(new THREE.BoxGeometry(15.2, 1.4, 1.4));
  const diffuser = new THREE.Mesh(diffuserGeo, trimMat);
  diffuser.position.set(0, 2.6, -12.25);
  bodyRig.add(diffuser);

  // Subtle diffuser strake fins
  [-4.8, -1.8, 1.8, 4.8].forEach((fx) => {
    const finGeo = trackGeo(new THREE.BoxGeometry(0.32, 1.15, 0.85));
    const fin = new THREE.Mesh(finGeo, wellMat);
    fin.position.set(fx, 2.5, -12.7);
    bodyRig.add(fin);
  });

  // --- 3. Wheel-Well Arch Drums & Flared Body-Color Fender Arches ---
  const AXLES = [
    { z: 7.4, x: 7.9, r: 2.95, w: 2.35, steer: true },
    { z: -7.4, x: 8.0, r: 3.0, w: 2.6, steer: false },
  ] as const;

  AXLES.forEach((ax) => {
    [-1, 1].forEach((side) => {
      // Dark enclosed wheel-well liner tucked inward so you can never see through the chassis
      const wellGeo = trackGeo(new THREE.CylinderGeometry(ax.r + 0.52, ax.r + 0.52, 2.8, 14, 1, false, 0, Math.PI));
      wellGeo.rotateZ(Math.PI * 0.5);
      const well = new THREE.Mesh(wellGeo, wellMat);
      well.position.set(side * (ax.x - 0.8), ax.r + 0.05, ax.z);
      bodyRig.add(well);

      // Sculpted body-colored outer fender flare wrapping smoothly over each tire
      const flareGeo = trackGeo(createFenderArchGeometry(ax.r + 0.38, ax.r + 1.38, 1.75));
      const flareHolder = new THREE.Group();
      flareHolder.position.set(side * (ax.x + 0.02), ax.r + 0.05, ax.z);
      bodyRig.add(flareHolder);
      addOutlinedMesh(flareGeo, paintMat, flareHolder, 0.18);
    });
  });

  // --- 4. Enclosed Cabin Greenhouse (100% Opaque Tinted Glass + Solid Roof & Pillars) ---
  // Classic fastback coupe silhouette sitting flush on beltline y=6.6..12.1
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(-8.3, 6.55); // Rear glass base
  cabinShape.lineTo(-4.1, 11.75); // Fastback slope to roof trailing edge
  cabinShape.lineTo(1.25, 11.85); // Flat slightly arched roofline
  cabinShape.lineTo(5.35, 6.65); // Raked windshield down to cowl
  cabinShape.closePath();

  const cabinGlassGeo = trackGeo(extrudeSideProfile(cabinShape, 12.6, 0.35, 0.22, 2, 6));
  applyTumblehome(cabinGlassGeo, 6.55, 11.85, 0.80, 1.0);
  addOutlinedMesh(cabinGlassGeo, glassMat, bodyRig, 0.18);

  // Subtle painted diagonal sky-reflection highlight strips on front windshield & rear glass
  const frontSheenA = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.1, 5.1)), glassSheenMat);
  frontSheenA.position.set(-2.2, 9.4, 3.68);
  frontSheenA.rotation.set(-0.67, 0, -0.22);
  bodyRig.add(frontSheenA);

  const frontSheenB = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.85, 5.0)), glassSheenMat);
  frontSheenB.position.set(-0.25, 9.4, 3.68);
  frontSheenB.rotation.set(-0.67, 0, -0.22);
  bodyRig.add(frontSheenB);

  const rearSheenA = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.9, 5.0)), glassSheenMat);
  rearSheenA.position.set(1.9, 9.3, -6.55);
  rearSheenA.rotation.set(0.68, Math.PI, 0.2);
  bodyRig.add(rearSheenA);

  // Side window subtle horizon highlight bands aligned flush with sloped tumblehome
  [-1, 1].forEach((side) => {
    const sSheen = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(5.6, 0.68)), glassSheenMat);
    sSheen.position.set(side * 6.08, 9.75, -0.95);
    sSheen.rotation.order = 'ZYX';
    sSheen.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    sSheen.rotation.z = side * 0.246;
    bodyRig.add(sSheen);
  });

  // Solid body-colored roof panel overhanging the glass cleanly
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-4.45, 11.45);
  roofShape.lineTo(1.55, 11.5);
  roofShape.quadraticCurveTo(1.8, 12.15, 0.85, 12.3);
  roofShape.lineTo(-3.8, 12.26);
  roofShape.quadraticCurveTo(-4.7, 12.05, -4.45, 11.45);
  roofShape.closePath();

  const roofGeo = trackGeo(extrudeSideProfile(roofShape, 10.2, 0.45, 0.22, 2, 6));
  addOutlinedMesh(roofGeo, paintMat, bodyRig, 0.2);

  // Body-colored A-pillars, B-pillars, and C-pillars wrapping flush around the tinted glass
  const addPillar = (
    p0: [number, number, number],
    p1: [number, number, number],
    thickness: number,
    depth: number,
    mat: THREE.Material
  ) => {
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const len = v0.distanceTo(v1);
    const mid = v0.clone().add(v1).multiplyScalar(0.5);
    const dir = v1.clone().sub(v0).normalize();
    const pillarGeo = trackGeo(new THREE.BoxGeometry(thickness, len, depth));
    const mesh = new THREE.Mesh(pillarGeo, mat);
    mesh.position.copy(mid);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    bodyRig.add(mesh);
  };

  [-1, 1].forEach((side) => {
    // A-pillar (front windshield frame)
    addPillar([side * 6.55, 6.95, 4.95], [side * 5.25, 11.82, 1.25], 0.82, 0.95, paintMat);
    // B-pillar (door window divider, dark satin blackout)
    addPillar([side * 6.62, 7.0, -0.75], [side * 5.32, 11.78, -0.95], 0.48, 0.88, trimMat);
    // C-pillar (chunky sporty rear fastback sail panel)
    addPillar([side * 6.5, 6.95, -7.75], [side * 5.2, 11.76, -4.05], 1.1, 1.55, paintMat);
  });

  // --- 5. Continuous Center Racing Stripe (Hood -> Roof -> Rear Deck) ---
  const hoodStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.22, 6.2)), stripeMat);
  hoodStripe.position.set(0, 6.94, 8.2);
  hoodStripe.rotation.x = 0.205;
  bodyRig.add(hoodStripe);

  const roofStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.6, 0.22, 5.7)), stripeMat);
  roofStripe.position.set(0, 12.48, -1.45);
  bodyRig.add(roofStripe);

  const rearStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.22, 3.6)), stripeMat);
  rearStripe.position.set(0, 7.62, -9.45);
  rearStripe.rotation.x = -0.065;
  bodyRig.add(rearStripe);

  // Subtle dark lower beltline pinstripe along doors for crisp side definition
  [-1, 1].forEach((side) => {
    const beltTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.4, 9.2)), trimMat);
    beltTrim.position.set(side * 8.42, 6.6, 0.1);
    bodyRig.add(beltTrim);
  });

  // --- 6. Integrated Rear GT Wing Spoiler ---
  const spoilerGroup = new THREE.Group();
  spoilerGroup.name = 'RearSpoiler';
  bodyRig.add(spoilerGroup);

  [-4.6, 4.6].forEach((sx) => {
    const strut = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.72, 2.35, 1.9)), trimMat);
    strut.position.set(sx, 8.55, -10.8);
    strut.rotation.x = -0.22;
    spoilerGroup.add(strut);
  });
  const wingHolder = new THREE.Group();
  wingHolder.position.set(0, 9.75, -11.35);
  wingHolder.rotation.x = 0.16;
  spoilerGroup.add(wingHolder);
  addOutlinedMesh(trackGeo(new THREE.BoxGeometry(15.6, 0.56, 2.65)), paintMat, wingHolder, 0.18);

  // Wing endplates
  [-7.9, 7.9].forEach((ex) => {
    const endplate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 1.65, 3.0)), trimMat);
    endplate.position.set(ex, 9.8, -11.4);
    endplate.rotation.x = 0.14;
    spoilerGroup.add(endplate);
  });

  // --- 7. Aero Side Mirrors ---
  [-1, 1].forEach((side) => {
    const stalk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.15, 0.42, 0.65)), trimMat);
    stalk.position.set(side * 7.35, 7.3, 3.75);
    bodyRig.add(stalk);

    const mirrorCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 0.95, 1.35)), paintMat);
    mirrorCap.position.set(side * 8.15, 7.62, 3.6);
    mirrorCap.rotation.y = side * -0.18;
    bodyRig.add(mirrorCap);

    const mirrorGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.3, 0.62, 0.18)), chromeMat);
    mirrorGlass.position.set(side * 8.12, 7.62, 2.92);
    mirrorGlass.rotation.y = side * -0.18;
    bodyRig.add(mirrorGlass);
  });

  // --- 8. Front Grille, LED Headlights, Rear Lightbar & Twin Chrome Exhausts ---
  // Front upper & lower grilles
  const grilleHousing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 1.45, 0.7)), wellMat);
  grilleHousing.position.set(0, 3.65, 12.65);
  bodyRig.add(grilleHousing);
  const grilleBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.8, 0.24, 0.85)), chromeMat);
  grilleBar.position.set(0, 3.92, 12.68);
  bodyRig.add(grilleBar);

  // Twin sculpted LED headlights
  [-5.7, 5.7].forEach((lx) => {
    const bezel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 1.25, 0.75)), trimMat);
    bezel.position.set(lx, 4.95, 12.48);
    bezel.rotation.y = lx > 0 ? 0.12 : -0.12;
    bodyRig.add(bezel);

    const lens = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.85, 0.78, 0.82)), headlightMat);
    lens.position.set(lx, 4.95, 12.56);
    lens.rotation.y = lx > 0 ? 0.12 : -0.12;
    bodyRig.add(lens);
  });

  // Rear full-width sporty taillight frame + glowing dual LED pods + center lightbar
  const tailHousing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(14.8, 1.55, 0.65)), trimMat);
  tailHousing.position.set(0, 5.25, -12.38);
  bodyRig.add(tailHousing);

  const tailBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(13.6, 0.36, 0.72)), taillightMat);
  tailBar.position.set(0, 5.25, -12.44);
  bodyRig.add(tailBar);

  [-5.4, 5.4].forEach((lx) => {
    const pod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.0, 0.96, 0.74)), taillightMat);
    pod.position.set(lx, 5.25, -12.46);
    bodyRig.add(pod);
  });

  // Clean stylized rear license plate badge
  const plateFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 1.35, 0.45)), trimMat);
  plateFrame.position.set(0, 3.85, -12.48);
  bodyRig.add(plateFrame);
  const plate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 0.98, 0.52)), plateMat);
  plate.position.set(0, 3.85, -12.52);
  bodyRig.add(plate);

  // Twin chrome exhaust pipes with boost/drift-reactive inner glow rings
  const pipeGeo = trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 2.2, 12));
  pipeGeo.rotateX(Math.PI * 0.5);
  const glowRingGeo = trackGeo(new THREE.CylinderGeometry(0.66, 0.66, 0.5, 10));
  glowRingGeo.rotateX(Math.PI * 0.5);

  [-3.85, 3.85].forEach((ex) => {
    const pipe = new THREE.Mesh(pipeGeo, chromeMat);
    pipe.position.set(ex, 2.55, -12.55);
    bodyRig.add(pipe);

    const glow = new THREE.Mesh(glowRingGeo, exhaustGlowMat);
    glow.position.set(ex, 2.55, -13.52);
    bodyRig.add(glow);
  });

  // --- 9. Grounded Sport Wheels (5-spoke alloy rims + brake calipers) ---
  const spinGroups: THREE.Group[] = [];
  const steerGroups: THREE.Group[] = [];

  AXLES.forEach((ax) => {
    const tireGeo = trackGeo(new THREE.CylinderGeometry(ax.r, ax.r, ax.w, 16));
    tireGeo.rotateZ(Math.PI * 0.5);
    const rimGeo = trackGeo(new THREE.CylinderGeometry(ax.r * 0.66, ax.r * 0.66, ax.w + 0.14, 12));
    rimGeo.rotateZ(Math.PI * 0.5);
    const capGeo = trackGeo(new THREE.CylinderGeometry(ax.r * 0.24, ax.r * 0.24, ax.w + 0.34, 10));
    capGeo.rotateZ(Math.PI * 0.5);
    const spokeGeo = trackGeo(new THREE.BoxGeometry(ax.w + 0.26, ax.r * 1.18, 0.48));
    const caliperGeo = trackGeo(new THREE.BoxGeometry(0.6, ax.r * 0.6, ax.r * 0.42));

    [-1, 1].forEach((side) => {
      const steerG = new THREE.Group();
      steerG.position.set(side * ax.x, ax.r, ax.z);
      const spinG = new THREE.Group();
      steerG.add(spinG);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      spinG.add(tire);

      const rim = new THREE.Mesh(rimGeo, rimMat);
      spinG.add(rim);

      // 5 stylized alloy spokes for readable wheel spin at high speed
      for (let s = 0; s < 5; s++) {
        const spoke = new THREE.Mesh(spokeGeo, wellMat);
        spoke.rotation.x = (s / 5) * Math.PI * 2;
        spoke.position.x = side * 0.04;
        spinG.add(spoke);
      }

      const cap = new THREE.Mesh(capGeo, paintMat);
      spinG.add(cap);

      // Non-spinning brake caliper visible slightly behind outer wheel face
      const caliper = new THREE.Mesh(caliperGeo, caliperMat);
      caliper.position.set(side * (ax.w * 0.24), ax.r * 0.18, -ax.r * 0.38);
      steerG.add(caliper);

      inner.add(steerG);
      spinGroups.push(spinG);
      if (ax.steer) steerGroups.push(steerG);
    });
  });

  // --- 10. Local Turbo Exhaust Spark Trail (InstancedMesh) ---
  const SPARK_COUNT = 24;
  const sparkGeo = trackGeo(new THREE.BoxGeometry(0.85, 0.85, 1.5));
  const sparkMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_COUNT);
  sparkMesh.frustumCulled = false;
  inner.add(sparkMesh);

  const sparks: SparkParticle[] = Array.from({ length: SPARK_COUNT }, () => ({
    x: 0,
    y: -100,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 0.4,
    color: new THREE.Color(0x38e8ff),
  }));
  let sparkCursor = 0;
  let sparkSpawnAccum = 0;

  _sparkMat4.makeScale(0, 0, 0);
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkMesh.setMatrixAt(i, _sparkMat4);
    sparkMesh.setColorAt(i, sparks[i].color);
  }
  sparkMesh.instanceMatrix.needsUpdate = true;

  const update = (s: KartAnimState) => {
    const absSpeed = Math.min(1.4, Math.abs(s.speedRatio));
    const wheelSteer = -s.steerAngle;

    for (let i = 0; i < spinGroups.length; i++) {
      spinGroups[i].rotation.x = s.wheelSpin;
    }
    for (let i = 0; i < steerGroups.length; i++) {
      steerGroups[i].rotation.y = wheelSteer;
    }

    const hitAmt = Math.max(0, Math.min(1, s.hitIntensity ?? 0));
    const isFalling = Boolean(s.falling);
    const panic = isFalling ? 1 : hitAmt;
    const airH = Math.max(0, s.airHeight ?? 0);
    const sq = Math.max(-0.65, Math.min(0.65, s.squash ?? 0));

    // Volume-preserving cartoon squash & stretch
    inner.scale.set(
      KART_SCALE * (1 - sq * 0.28),
      KART_SCALE * (1 + sq * 0.34),
      KART_SCALE * (1 - sq * 0.22)
    );

    // Contact shadow tracks air height cleanly
    if (isFalling) {
      blobShadow.visible = false;
    } else {
      blobShadow.visible = true;
      const shScale = 1 / (1 + airH * 0.14);
      blobShadow.scale.set(shScale, shScale, 1);
      blobShadow.position.y = 0.08 - (airH / KART_SCALE) * 0.82;
      shadowMat.opacity = Math.max(0.14, 1 - airH * 0.13);
    }

    // Lively coupe suspension roll, squat & dive
    const vib =
      panic > 0.05
        ? Math.sin(s.time * 34) * 0.28 * panic
        : absSpeed > 0.04
          ? Math.sin(s.wheelSpin * 0.55) * 0.08 * absSpeed
          : Math.sin(s.time * 2.4) * 0.04;
    bodyRig.position.y = vib;

    const kBody = 1 - Math.exp(-12 * s.dt);
    const driftSlip = s.driftSlip ?? 0;
    const driftCharge = s.driftCharge ?? 0;
    const targetRoll =
      panic > 0.05
        ? Math.sin(s.time * 24) * 0.22 * panic
        : -s.steerAngle * 0.24 + driftSlip * 0.32;
    const targetPitch =
      panic > 0.05
        ? -0.16 * panic + Math.sin(s.time * 19) * 0.12 * panic
        : s.boosting
          ? -0.075 // squat rear under hard boost
          : s.braking
            ? 0.065 // dip nose under braking
            : s.drifting
              ? -0.025
              : 0;
    bodyRig.rotation.z = THREE.MathUtils.lerp(bodyRig.rotation.z, targetRoll, kBody);
    bodyRig.rotation.x = THREE.MathUtils.lerp(bodyRig.rotation.x, targetPitch, kBody);

    // Exhaust glow matched to drift charge tiers & boosting
    if (s.boosting) {
      exhaustGlowMat.emissiveIntensity = 3.2;
      exhaustGlowMat.emissive.setHex(0x38e8ff);
    } else if (s.drifting) {
      if (driftCharge >= 0.85) {
        exhaustGlowMat.emissiveIntensity = 3.0;
        exhaustGlowMat.emissive.setHex(0xe0f7ff);
      } else if (driftCharge >= 0.45) {
        exhaustGlowMat.emissiveIntensity = 2.4;
        exhaustGlowMat.emissive.setHex(0xfbbf24);
      } else {
        exhaustGlowMat.emissiveIntensity = 1.65;
        exhaustGlowMat.emissive.setHex(0x38e8ff);
      }
    } else {
      exhaustGlowMat.emissiveIntensity = 0.28 + absSpeed * 0.65;
      exhaustGlowMat.emissive.setHex(0x38e8ff);
    }

    // Crisp brake light flare
    taillightMat.emissiveIntensity = s.braking ? 3.4 : 1.15;

    // Turbo exhaust spark cubes while boosting
    if (s.boosting) {
      sparkSpawnAccum += s.dt * 52;
      while (sparkSpawnAccum >= 1) {
        sparkSpawnAccum -= 1;
        const p = sparks[sparkCursor];
        sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
        const side = sparkCursor % 2 === 0 ? -1 : 1;
        p.x = side * 3.85 + (Math.random() - 0.5) * 1.1;
        p.y = 2.6 + (Math.random() - 0.5) * 0.8;
        p.z = -14.0;
        p.vx = (Math.random() - 0.5) * 5;
        p.vy = 1.5 + Math.random() * 3.5;
        p.vz = -30 - Math.random() * 14;
        p.maxLife = 0.28;
        p.color.setHex(sparkCursor % 3 === 0 ? 0xffffff : 0x38e8ff);
        p.life = p.maxLife;
      }
    } else {
      sparkSpawnAccum = 0;
    }

    for (let i = 0; i < SPARK_COUNT; i++) {
      const p = sparks[i];
      if (p.life > 0) {
        p.life -= s.dt;
        p.x += p.vx * s.dt;
        p.y += p.vy * s.dt;
        p.z += p.vz * s.dt;
        p.vy -= 14 * s.dt;
        const sc = Math.max(0.01, (p.life / p.maxLife) * (s.boosting ? 1.45 : 1.0));
        _sparkPos.set(p.x, Math.max(0.35, p.y), p.z);
        _sparkScale.set(sc, sc, sc);
        _sparkMat4.compose(_sparkPos, _sparkQuat, _sparkScale);
        sparkMesh.setMatrixAt(i, _sparkMat4);
        sparkMesh.setColorAt(i, p.color);
      } else {
        _sparkMat4.makeScale(0, 0, 0);
        sparkMesh.setMatrixAt(i, _sparkMat4);
      }
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
  };

  const dispose = () => {
    shadowTex.dispose();
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  return {
    group,
    paintId: def.id,
    update,
    dispose,
  };
}
