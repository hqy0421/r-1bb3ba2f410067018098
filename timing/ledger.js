import { quantile } from './window.js';

function workKey(plan) {
  return JSON.stringify([plan.drawingId, plan.revision, plan.quality]);
}

export function laneCost(measurement) {
  const frame = measurement.p95FrameMs ?? 0;
  const blocking = measurement.longMs ?? 0;
  return measurement.wallMs + blocking + Math.max(0, frame - 20) * 2;
}

export function stationTotals(traces) {
  const slots = new Map();
  let transferred = 0;
  let computeMs = 0;
  let queueMs = 0;
  let importMs = 0;
  let detachedInputs = 0;
  let workerReplies = 0;
  const chunks = new Map();
  for (const trace of traces) {
    const duration = trace.finished - trace.ready;
    const wait = trace.sentAt - trace.queuedAt;
    computeMs += duration;
    queueMs += wait;
    importMs += trace.ready - trace.received;
    const bytes = trace.mode === 'worker' ? trace.bytesIn + trace.bytesOut : 0;
    transferred += bytes;
    if (trace.mode === 'worker') {
      workerReplies++;
      if (trace.detached) detachedInputs++;
    }
    let slot = slots.get(trace.slot);
    if (!slot) {
      slot = { slot: trace.slot, plates: 0, computeMs: 0, bytes: 0 };
      slots.set(trace.slot, slot);
    }
    slot.plates++;
    slot.computeMs += duration;
    slot.bytes += bytes;
    for (const resource of trace.resources) {
      const key = [trace.timeOrigin, resource.path, resource.start].join('/');
      if (!chunks.has(key)) chunks.set(key, { ...resource, slot: trace.slot });
    }
  }
  return {
    transferred,
    computeMs,
    queueMs,
    importMs,
    detachedInputs,
    workerReplies,
    slots: [...slots.values()].sort((a, b) => a.slot - b.slot),
    resources: [...chunks.values()],
  };
}

export class RunLedger {
  constructor(capacity = 24) {
    this.capacity = capacity;
    this.rows = [];
  }

  append(plan, mode, proof, measurement) {
    if (plan.runId !== proof.runId) throw new Error('Timing belongs to a different run');
    const row = {
      runId: plan.runId,
      key: workKey(plan),
      revision: plan.revision,
      drawingId: plan.drawingId,
      quality: plan.quality,
      mode,
      samples: proof.samples,
      measurement,
      cost: laneCost(measurement),
      stations: stationTotals(proof.traces),
    };
    this.rows.unshift(row);
    if (this.rows.length > this.capacity) this.rows.pop();
    return row;
  }

  cohort(plan, mode) {
    const key = workKey(plan);
    return this.rows.filter(row =>
      row.key === key && row.mode === mode && row.measurement.visible &&
      row.measurement.frameCount > 0,
    ).slice(0, 5);
  }

  describe(plan) {
    const lanes = {};
    for (const mode of ['main', 'worker']) {
      const rows = this.cohort(plan, mode);
      lanes[mode] = {
        runs: rows.length,
        medianCost: quantile(rows.map(row => row.cost), 0.5),
        medianWall: quantile(rows.map(row => row.measurement.wallMs), 0.5),
        medianBlocking: quantile(rows.map(row => row.measurement.longMs ?? 0), 0.5),
      };
    }
    return lanes;
  }

  choose(plan) {
    const lanes = this.describe(plan);
    if (lanes.main.runs && lanes.worker.runs) {
      const mode = lanes.main.medianCost < lanes.worker.medianCost ? 'main' : 'worker';
      return { mode, reason: 'Lower measured editing cost', lanes };
    }
    const samples = plan.jobs.reduce((total, job) => total + job.samples, 0);
    return {
      mode: samples > 20000 ? 'worker' : 'main',
      reason: 'Drawing size estimate until both lanes have a visible run',
      lanes,
    };
  }

  latest() {
    return this.rows[0] ?? null;
  }
}
