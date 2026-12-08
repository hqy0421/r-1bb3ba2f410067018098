import { inputTransfers, outputTransfers } from '../geometry/packet.js';
import { cancelled, identity } from './plan.js';

let active = null;
let engine;
const endpoint = globalThis;

function loadKernel() {
  if (!engine) {
    engine = import('../geometry/kernel.js').catch(error => {
      engine = null;
      throw error;
    });
  }
  return engine;
}

function resources() {
  return performance.getEntriesByType('resource').map(entry => ({
    path: new URL(entry.name).pathname,
    start: entry.startTime,
    duration: entry.duration,
    bytes: entry.transferSize,
  }));
}

async function handleWork(request) {
  const { job, packet } = request;
  const tag = identity(job);
  if (active) {
    endpoint.postMessage({ kind: 'failed', ...tag, reason: 'Workstation occupied' });
    return;
  }
  const state = { id: job.id, stopped: false };
  active = state;
  const received = performance.now();
  const cold = !engine;
  const check = () => {
    if (state.stopped) throw cancelled();
  };
  try {
    const kernel = await loadKernel();
    const ready = performance.now();
    check();
    const result = await kernel.traceInSlices(packet, job.quality, {
      check,
      progress(completed, total) {
        endpoint.postMessage({ kind: 'progress', ...tag, completed, total });
      },
    });
    const finished = performance.now();
    const bytesIn = inputTransfers(packet).reduce((n, b) => n + b.byteLength, 0);
    const transfers = outputTransfers(result);
    const bytesOut = transfers.reduce((n, b) => n + b.byteLength, 0);
    endpoint.postMessage({
      kind: 'done',
      ...tag,
      result,
      trace: {
        cold,
        timeOrigin: performance.timeOrigin,
        received,
        ready,
        finished,
        bytesIn,
        bytesOut,
        resources: resources(),
      },
    }, transfers);
  } catch (error) {
    endpoint.postMessage({
      kind: state.stopped ? 'cancelled' : 'failed',
      ...tag,
      reason: error.message,
    });
  } finally {
    active = null;
  }
}

endpoint.onmessage = event => {
  const request = event.data;
  if (request.kind === 'stop') {
    if (active && active.id === request.id) active.stopped = true;
    return;
  }
  if (request.kind === 'work') {
    void handleWork(request);
  }
};
