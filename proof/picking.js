import { SAMPLE_SIZE } from '../geometry/packet.js';
import { overlapsPoint, projectSegment } from '../geometry/measure.js';

function projectPath(plate, index, x, y, tolerance) {
  const row = plate.paths[index];
  if (!overlapsPoint(row.bounds, x, y, tolerance)) return null;
  const start = plate.offsets[index] * SAMPLE_SIZE;
  const end = plate.offsets[index + 1] * SAMPLE_SIZE;
  const data = plate.samples;
  let best;
  for (let i = start + SAMPLE_SIZE; i < end; i += SAMPLE_SIZE) {
    const before = i - SAMPLE_SIZE;
    const p = projectSegment(x, y, data[before], data[before + 1], data[i], data[i + 1]);
    const r = data[before + 2] * (1 - p.t) + data[i + 2] * p.t;
    if (p.distance > r + tolerance || (best && best.distance <= p.distance)) continue;
    best = {
      layerId: plate.layerId,
      strokeId: row.id,
      ink: plate.ink,
      x: p.x,
      y: p.y,
      distance: p.distance,
      radius: r,
      along: data[before + 3] + (data[i + 3] - data[before + 3]) * p.t,
      length: row.length,
      closed: row.closed,
    };
  }
  return best ?? null;
}

export function pickProof(proof, x, y, tolerance = 2) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new TypeError('Invalid probe coordinates');
  }
  for (let p = proof.plates.length - 1; p >= 0; p--) {
    const plate = proof.plates[p];
    if (!overlapsPoint(plate.bounds, x, y, tolerance)) continue;
    for (let index = plate.paths.length - 1; index >= 0; index--) {
      const candidate = projectPath(plate, index, x, y, tolerance);
      if (candidate) return candidate;
    }
  }
  return null;
}

export function pointAt(plate, pathIndex, distance) {
  const data = plate.samples;
  const start = plate.offsets[pathIndex];
  const end = plate.offsets[pathIndex + 1] - 1;
  const target = Math.max(0, Math.min(plate.paths[pathIndex].length, distance));
  let lo = start;
  let hi = end;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (data[mid * SAMPLE_SIZE + 3] < target) lo = mid + 1;
    else hi = mid;
  }
  const b = lo * SAMPLE_SIZE;
  const a = Math.max(start, lo - 1) * SAMPLE_SIZE;
  const span = data[b + 3] - data[a + 3];
  const t = span ? (target - data[a + 3]) / span : 0;
  return {
    x: data[a] + t * (data[b] - data[a]),
    y: data[a + 1] + t * (data[b + 1] - data[a + 1]),
    radius: data[a + 2] + t * (data[b + 2] - data[a + 2]),
  };
}
