import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getGlacierTrackMetadata,
  GLACIER_BOOST_PADS,
  GLACIER_GAP_JUMP,
  GLACIER_TRACK_WIDTH,
  sampleGlacierTrackArray,
  sampleGlacierTrackAt,
} from './glacierTrackMath';

test('glacier track length is approximately 3.5 km', () => {
  const meta = getGlacierTrackMetadata();
  console.log('GLACIER TRACK META:', JSON.stringify(meta, null, 2));
  assert.ok(
    meta.totalLengthMeters >= 3250 && meta.totalLengthMeters <= 3950,
    `Expected glacier track length ~3.5km (3250-3950m), got ${meta.totalLengthMeters.toFixed(1)}m`
  );
});

test('glacier track forms a seamless closed loop in position and tangent', () => {
  const start = sampleGlacierTrackAt(0);
  const end = sampleGlacierTrackAt(0.9999);
  const posGap = Math.hypot(
    start.position.x - end.position.x,
    start.position.y - end.position.y,
    start.position.z - end.position.z
  );
  assert.ok(posGap < 1.5, `Expected seam < 1.5m, got ${posGap.toFixed(3)}m`);
  const dot =
    start.tangent.x * end.tangent.x +
    start.tangent.y * end.tangent.y +
    start.tangent.z * end.tangent.z;
  assert.ok(dot > 0.99, `Expected tangent continuity dot > 0.99, got ${dot.toFixed(4)}`);
});

test('glacier track frames are orthonormal and safely above frozen lagoon', () => {
  const frames = sampleGlacierTrackArray(240);
  for (const f of frames) {
    assert.ok(f.position.y >= 15, `Expected road safely above y=0 ice lagoon, got y=${f.position.y.toFixed(1)}`);
    const tn = f.tangent.x * f.normal.x + f.tangent.y * f.normal.y + f.tangent.z * f.normal.z;
    const tb = f.tangent.x * f.binormal.x + f.tangent.y * f.binormal.y + f.tangent.z * f.binormal.z;
    const nb = f.normal.x * f.binormal.x + f.normal.y * f.binormal.y + f.normal.z * f.binormal.z;
    assert.ok(Math.abs(tn) < 1e-4);
    assert.ok(Math.abs(tb) < 1e-4);
    assert.ok(Math.abs(nb) < 1e-4);
  }
});

test('non-adjacent glacier track segments maintain safe vertical clearance at overpass', () => {
  const N = 400;
  const frames = sampleGlacierTrackArray(N);
  const minSafeHoriz = GLACIER_TRACK_WIDTH * 1.15;
  const minSafeVert = 18;

  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const idxDiff = Math.min(j - i, N - (j - i));
      if (idxDiff < 20) continue;
      const a = frames[i].position;
      const b = frames[j].position;
      const hDist = Math.hypot(a.x - b.x, a.z - b.z);
      const vDist = Math.abs(a.y - b.y);
      if (hDist < minSafeHoriz) {
        assert.ok(
          vDist >= minSafeVert,
          `Clearance violation i=${i} (${a.x.toFixed(0)},${a.y.toFixed(0)},${a.z.toFixed(0)}) vs j=${j} (${b.x.toFixed(0)},${b.y.toFixed(0)},${b.z.toFixed(0)}): h=${hDist.toFixed(1)}m v=${vDist.toFixed(1)}m`
        );
      }
    }
  }
});

test('glacier track has silky width transitions, zero pinched turns, and safe boost pad placement', () => {
  const N = 1080;
  const frames = sampleGlacierTrackArray(N);
  const outerShoulder = GLACIER_TRACK_WIDTH * 0.5 + 1.5;
  let minShoulderAlong = Infinity;
  let maxDwDs = 0;

  for (let i = 0; i < N; i++) {
    const f = frames[i];
    const next = frames[(i + 1) % N];
    const ds = Math.hypot(next.position.x - f.position.x, next.position.z - f.position.z);
    const dwDs = Math.abs(next.width - f.width) / Math.max(1e-4, ds);
    if (dwDs > maxDwDs) maxDwDs = dwDs;
    for (const side of [-1, 1]) {
      const dx =
        next.position.x + next.binormal.x * side * outerShoulder - (f.position.x + f.binormal.x * side * outerShoulder);
      const dy =
        next.position.y + next.binormal.y * side * outerShoulder - (f.position.y + f.binormal.y * side * outerShoulder);
      const dz =
        next.position.z + next.binormal.z * side * outerShoulder - (f.position.z + f.binormal.z * side * outerShoulder);
      const along = dx * f.tangent.x + dy * f.tangent.y + dz * f.tangent.z;
      if (along < minShoulderAlong) minShoulderAlong = along;
    }
  }
  assert.ok(minShoulderAlong > 0.8, `Pinched shoulder detected: minShoulderAlong=${minShoulderAlong.toFixed(2)}m`);
  assert.ok(maxDwDs <= 0.052, `Abrupt width transition detected: maxDwDs=${maxDwDs.toFixed(4)}`);

  for (const pad of GLACIER_BOOST_PADS) {
    const f = sampleGlacierTrackAt(pad.t);
    assert.ok(
      Math.abs(f.curvature) < 0.0085,
      `Boost pad ${pad.id} placed on sharp curve k=${f.curvature.toFixed(4)}`
    );
  }
  assert.ok(GLACIER_GAP_JUMP.gapEndT > GLACIER_GAP_JUMP.gapStartT);
});
