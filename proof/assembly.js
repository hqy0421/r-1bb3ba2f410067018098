import { assertReceipt } from '../execution/plan.js';
import { SAMPLE_SIZE } from '../geometry/packet.js';
import { emptyBounds, unionBounds, trimSides } from '../geometry/measure.js';

function validatePlate(job, value) {
  if (value?.layerId !== job.layerId || value.paths.length !== job.paths) {
    throw new Error('Plate manifest differs from dispatch');
  }
  if (!(value.samples instanceof Float64Array) || !(value.offsets instanceof Uint32Array)) {
    throw new TypeError('Station returned an invalid proof format');
  }
  if (value.offsets.length !== job.paths + 1 || value.offsets[0] !== 0 ||
      value.offsets.at(-1) !== job.samples || value.samples.length !== job.samples * SAMPLE_SIZE) {
    throw new Error('Incomplete sample range for ' + job.layerId);
  }
  for (let i = 0; i < job.paths; i++) {
    const start = value.offsets[i];
    const end = value.offsets[i + 1];
    if (end - start < 2 || !Number.isFinite(value.paths[i].length)) {
      throw new Error('Incomplete stroke in ' + job.layerId);
    }
    if (value.samples[start * SAMPLE_SIZE + 3] !== 0 ||
        value.samples[(end - 1) * SAMPLE_SIZE + 3] !== value.paths[i].length) {
      throw new Error('Travel range differs from the stroke summary');
    }
  }
}

export class ProofAssembly {
  constructor(plan) {
    this.plan = plan;
    this.jobs = new Map(plan.jobs.map(job => [job.id, job]));
    this.plates = new Map();
    this.traces = new Map();
  }

  accept(job, receipt) {
    if (this.jobs.get(job.id) !== job) throw new Error('Unissued plate ticket');
    assertReceipt(job, receipt);
    if (this.plates.has(job.id)) throw new Error('Plate delivered twice');
    validatePlate(job, receipt.result);
    this.plates.set(job.id, receipt.result);
    this.traces.set(job.id, receipt.trace);
  }

  finish() {
    if (this.plates.size !== this.jobs.size) {
      throw new Error('Every visible plate needs a tracing');
    }
    const { plan } = this;
    const plates = plan.jobs.map(job => this.plates.get(job.id));
    const bounds = emptyBounds();
    let length = 0;
    let swept = 0;
    let samples = 0;
    const trim = [];
    for (const plate of plates) {
      unionBounds(bounds, plate.bounds);
      length += plate.length;
      swept += plate.swept;
      samples += plate.offsets.at(-1);
      for (const path of plate.paths) {
        const sides = trimSides(path.bounds, plan);
        if (sides.length) trim.push({ layerId: plate.layerId, stroke: path.id, sides });
      }
    }
    return {
      runId: plan.runId,
      drawingId: plan.drawingId,
      title: plan.title,
      revision: plan.revision,
      quality: plan.quality,
      width: plan.width,
      height: plan.height,
      margin: plan.margin,
      plates,
      bounds,
      trim,
      length,
      swept,
      samples,
      traces: plan.jobs.map(job => this.traces.get(job.id)),
    };
  }
}

export function currentProof(proof, desk, quality) {
  if (!proof) return false;
  return proof.drawingId === desk.document.id && proof.revision === desk.revision &&
    proof.quality === quality;
}
