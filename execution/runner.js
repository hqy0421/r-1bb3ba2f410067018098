import { findLayer } from '../artwork/document.js';
import { encodePlate } from '../geometry/packet.js';
import { identity, checkSignal } from './plan.js';

let mainKernel;

async function onPage(job, layer, signal) {
  const queuedAt = performance.now();
  const cold = !mainKernel;
  if (!mainKernel) {
    mainKernel = import('../geometry/kernel.js').catch(error => {
      mainKernel = null;
      throw error;
    });
  }
  const kernel = await mainKernel;
  checkSignal(signal);
  const packet = encodePlate(layer);
  const ready = performance.now();
  const result = kernel.tracePlate(packet, job.quality);
  const finished = performance.now();
  return {
    ...identity(job),
    result,
    trace: {
      mode: 'main',
      slot: 0,
      cold,
      detached: false,
      queuedAt,
      sentAt: ready,
      received: ready,
      ready,
      finished,
      returnedAt: finished,
      bytesIn: packet.coords.byteLength + packet.stops.byteLength,
      bytesOut: result.samples.byteLength + result.offsets.byteLength,
      timeOrigin: performance.timeOrigin,
      resources: [],
    },
  };
}

function keyJobs(plan) {
  return plan.jobs.flatMap(job => job.key ? [job, job] : [job]);
}

export async function executePlan(options) {
  const { document, plan, pool, mode, signal, onProgress, onReceipt } = options;
  checkSignal(signal);
  if (mode === 'worker') {
    await Promise.all(keyJobs(plan).map(async job => {
      const layer = findLayer(document, job.layerId);
      const receipt = await pool.submit(
        job,
        () => encodePlate(layer),
        signal,
        (done, total) => onProgress(job, done, total),
      );
      checkSignal(signal);
      onReceipt(job, receipt);
    }));
    return;
  }
  if (mode !== 'main') throw new RangeError('Unknown execution lane');
  for (const job of keyJobs(plan)) {
    await new Promise(resolve => setTimeout(resolve, 0));
    checkSignal(signal);
    const receipt = await onPage(job, findLayer(document, job.layerId), signal);
    checkSignal(signal);
    onReceipt(job, receipt);
  }
}
