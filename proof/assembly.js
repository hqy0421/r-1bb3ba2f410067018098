import { assertReceipt } from '../execution/plan.js';
import { SAMPLE_SIZE } from '../geometry/packet.js';
import { emptyBounds, unionBounds, trimSides } from '../geometry/measure.js';
import { comparePlateResult } from './parity.js';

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
  constructor(plan, options = {}) {
    this.plan = plan;
    this.jobs = new Map(plan.jobs.map(job => [job.id, job]));
    this.plates = new Map();
    this.traces = new Map();
    this.results = new Map();
    this.requireDistinct = Boolean(options.requireDistinct);
    this.verification = plan.keyPlateId
      ? this.verificationState(plan.keyPlateId, 'Waiting for the second station result', 0, [])
      : null;
  }

  copies(job) {
    return job.key ? 2 : 1;
  }

  verificationState(layerId, reason, samples, stations) {
    return {
      layerId,
      ok: false,
      reason,
      samples,
      stations,
    };
  }

  accept(job, receipt) {
    if (this.jobs.get(job.id) !== job) throw new Error('Unissued plate ticket');
    assertReceipt(job, receipt);
    const copies = this.results.get(job.id) ?? [];
    if (copies.length >= this.copies(job)) {
      throw new Error(job.key ? 'Key plate returned more than twice' : 'Plate delivered twice');
    }
    validatePlate(job, receipt.result);
    copies.push({ result: receipt.result, trace: receipt.trace });
    this.results.set(job.id, copies);
    if (!this.plates.has(job.id)) {
      this.plates.set(job.id, receipt.result);
      this.traces.set(job.id, receipt.trace);
    }
    if (job.key) this.verifyKey(job, copies);
  }

  verifyKey(job, copies) {
    if (copies.length < 2) {
      this.verification = this.verificationState(
        job.layerId, 'The second station has not returned the key plate', 0, []);
      return;
    }
    const first = copies[0];
    const second = copies[1];
    const difference = comparePlateResult(first.result, second.result);
    let stationReason = null;
    if (this.requireDistinct) {
      const a = first.trace?.slot;
      const b = second.trace?.slot;
      if (first.trace?.mode !== 'worker' || second.trace?.mode !== 'worker') {
        stationReason = 'The key plate was not traced by two module workers';
      } else if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) {
        stationReason = 'Both key plate results came from one station';
      }
    }
    const reason = difference ?? stationReason;
    this.verification = {
      layerId: job.layerId,
      ok: !reason,
      reason: reason ?? 'Both stations agree on the key plate toolpath',
      samples: first.result.offsets.at(-1),
      stations: this.requireDistinct ? [first.trace?.slot, second.trace?.slot] : [],
    };
  }

  delivered() {
    const key = this.plan.jobs.find(job => job.key);
    const keyCopies = key ? (this.results.get(key.id)?.length ?? 0) : 0;
    return {
      plates: this.plates.size,
      keyCopies,
      complete: this.plates.size === this.jobs.size && (!key || keyCopies >= 2),
    };
  }

  assemble(pending) {
    const { plan } = this;
    const plates = [];
    const traces = [];
    const bounds = emptyBounds();
    let length = 0;
    let swept = 0;
    let samples = 0;
    const trim = [];
    for (const job of plan.jobs) {
      const plate = this.plates.get(job.id);
      if (!plate) continue;
      plates.push(plate);
      for (const copy of this.results.get(job.id)) traces.push(copy.trace);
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
      keyPlateId: plan.keyPlateId ?? null,
      verification: this.verification,
      pending,
      plates,
      bounds,
      trim,
      length,
      swept,
      samples,
      traces,
    };
  }

  preview() {
    const state = this.delivered();
    if (!state.plates) return null;
    return this.assemble(!state.complete);
  }

  finish() {
    if (this.plates.size !== this.jobs.size) {
      throw new Error('Every visible plate needs a tracing');
    }
    const key = this.plan.jobs.find(job => job.key);
    if (key && (this.results.get(key.id)?.length ?? 0) < 2) {
      throw new Error('The key plate needs a second station result');
    }
    return this.assemble(false);
  }
}

export function currentProof(proof, desk, quality) {
  if (!proof) return false;
  return proof.drawingId === desk.document.id && proof.revision === desk.revision &&
    proof.quality === quality;
}
