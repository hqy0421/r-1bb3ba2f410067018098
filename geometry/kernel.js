import { KNOT_SIZE, SAMPLE_SIZE, sampleDirectory, resolution, validatePacket } from './packet.js';
import { PathMeter, unionBounds, emptyBounds } from './measure.js';

function bezier(a, b, c, d, u, t) {
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

function tracePath(packet, index, steps, samples, offset) {
  const { coords, stops, paths } = packet;
  const first = stops[index];
  const end = stops[index + 1];
  const path = paths[index];
  const segments = end - first - (path.closed ? 0 : 1);
  const meter = new PathMeter();
  let cursor = offset * SAMPLE_SIZE;
  const write = (x, y, radius) => {
    samples[cursor++] = x;
    samples[cursor++] = y;
    samples[cursor++] = radius;
    samples[cursor++] = meter.visit(x, y, radius);
  };
  const start = first * KNOT_SIZE;
  write(coords[start], coords[start + 1], coords[start + 6] * path.width / 2);
  for (let seg = 0; seg < segments; seg++) {
    const a = (first + seg) * KNOT_SIZE;
    const b = (first + (seg + 1) % (end - first)) * KNOT_SIZE;
    const ax = coords[a];
    const ay = coords[a + 1];
    const bx = coords[b];
    const by = coords[b + 1];
    for (let tick = 1; tick <= steps; tick++) {
      const t = tick / steps;
      const u = 1 - t;
      const x = bezier(ax, ax + coords[a + 4], bx + coords[b + 2], bx, u, t);
      const y = bezier(ay, ay + coords[a + 5], by + coords[b + 3], by, u, t);
      const pressure = u * coords[a + 6] + t * coords[b + 6];
      write(x, y, pressure * path.width / 2);
    }
  }
  return meter.finish(path);
}

export function createTracer(packet, grade) {
  validatePacket(packet);
  const steps = resolution(grade);
  const offsets = sampleDirectory(packet, steps);
  const samples = new Float64Array(offsets.at(-1) * SAMPLE_SIZE);
  const paths = [];
  const bounds = emptyBounds();
  let length = 0;
  let swept = 0;
  let signedArea = 0;
  return {
    get done() {
      return paths.length === packet.paths.length;
    },
    get completed() {
      return paths.length;
    },
    advance() {
      if (this.done) return;
      const index = paths.length;
      const row = tracePath(packet, index, steps, samples, offsets[index]);
      unionBounds(bounds, row.bounds);
      paths.push(row);
      length += row.length;
      swept += row.swept;
      signedArea += row.signedArea;
    },
    finish() {
      if (!this.done) throw new Error('The plate is still on the tracing table');
      return {
        layerId: packet.layerId,
        ink: packet.ink,
        samples,
        offsets,
        paths,
        bounds,
        length,
        swept,
        signedArea,
      };
    },
  };
}

export function tracePlate(packet, grade) {
  const tracer = createTracer(packet, grade);
  while (!tracer.done) {
    tracer.advance();
  }
  return tracer.finish();
}

export async function traceInSlices(packet, grade, controls) {
  const tracer = createTracer(packet, grade);
  while (!tracer.done) {
    controls.check();
    const sliceStart = performance.now();
    do {
      tracer.advance();
    } while (!tracer.done && performance.now() - sliceStart < 6);
    if (!tracer.done) {
      controls.progress(tracer.completed, packet.paths.length);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  controls.check();
  return tracer.finish();
}
