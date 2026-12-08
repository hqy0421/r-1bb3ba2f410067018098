import { inputTransfers } from '../geometry/packet.js';
import { assertReceipt, cancelled, checkSignal } from './plan.js';

export function browserStation() {
  return new Worker(new URL('./worker.js', import.meta.url), {
    type: 'module',
    name: 'plate-tracer',
  });
}

export class StationPool {
  constructor(size = 2, factory = browserStation) {
    if (!Number.isInteger(size) || size < 1 || size > 8) {
      throw new RangeError('Invalid station count');
    }
    this.factory = factory;
    this.waiting = [];
    this.closed = false;
    this.slots = Array.from({ length: size }, (_, index) => ({
      index,
      worker: null,
      active: null,
      completed: 0,
    }));
  }

  status() {
    return {
      queued: this.waiting.map(entry => entry.job.id),
      slots: this.slots.map(slot => ({
        number: slot.index + 1,
        occupied: slot.active?.job.id ?? null,
        completed: slot.completed,
        started: Boolean(slot.worker),
      })),
    };
  }

  submit(job, getPacket, signal, progress) {
    checkSignal(signal);
    if (this.closed) throw new Error('Stations are closed');
    return new Promise((resolve, reject) => {
      const entry = {
        job,
        getPacket,
        signal,
        progress,
        resolve,
        reject,
        queuedAt: performance.now(),
        slot: null,
        detached: false,
      };
      entry.abort = () => {
        if (entry.slot) {
          entry.slot.worker.postMessage({ kind: 'stop', id: job.id });
        } else {
          this.waiting = this.waiting.filter(other => other !== entry);
          this.settle(entry, null, cancelled(signal.reason));
        }
      };
      signal.addEventListener('abort', entry.abort, { once: true });
      this.waiting.push(entry);
      this.dispatch();
    });
  }

  settle(entry, value, error) {
    entry.signal.removeEventListener('abort', entry.abort);
    entry.slot = null;
    if (error) entry.reject(error);
    else entry.resolve(value);
  }

  connect(slot) {
    const worker = this.factory();
    slot.worker = worker;
    worker.onmessage = event => {
      if (slot.worker === worker) this.receive(slot, event.data);
    };
    worker.onerror = event => {
      event.preventDefault?.();
      if (slot.worker === worker) {
        this.breakSlot(slot, new Error(event.message || 'Station went offline'));
      }
    };
    worker.onmessageerror = () => {
      if (slot.worker === worker) this.breakSlot(slot, new Error('Unreadable station reply'));
    };
  }

  breakSlot(slot, error) {
    slot.worker?.terminate();
    slot.worker = null;
    const entry = slot.active;
    slot.active = null;
    if (entry) this.settle(entry, null, error);
    this.dispatch();
  }

  dispatch() {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (slot.active || !this.waiting.length) continue;
      const entry = this.waiting.shift();
      slot.active = entry;
      entry.slot = slot;
      try {
        if (!slot.worker) this.connect(slot);
        const packet = entry.getPacket();
        const buffers = inputTransfers(packet);
        entry.sentAt = performance.now();
        slot.worker.postMessage({ kind: 'work', job: entry.job, packet }, buffers);
        entry.detached = buffers.every(buffer => buffer.byteLength === 0);
      } catch (error) {
        this.breakSlot(slot, error);
      }
    }
  }

  receive(slot, message) {
    const entry = slot.active;
    if (!entry || message.id !== entry.job.id) return;
    try {
      assertReceipt(entry.job, message);
    } catch (error) {
      this.breakSlot(slot, error);
      return;
    }
    if (message.kind === 'progress') {
      if (!entry.signal.aborted) entry.progress(message.completed, message.total);
      return;
    }
    slot.active = null;
    if (entry.signal.aborted || message.kind === 'cancelled') {
      this.settle(entry, null, cancelled(entry.signal.reason));
    } else if (message.kind === 'done') {
      slot.completed++;
      this.settle(entry, {
        ...message,
        trace: {
          ...message.trace,
          mode: 'worker',
          slot: slot.index + 1,
          detached: entry.detached,
          queuedAt: entry.queuedAt,
          sentAt: entry.sentAt,
          returnedAt: performance.now(),
        },
      });
    } else {
      this.settle(entry, null, new Error(message.reason || 'Unexpected station reply'));
    }
    this.dispatch();
  }

  close() {
    this.closed = true;
    const error = cancelled('Desk closed');
    for (const entry of this.waiting.splice(0)) this.settle(entry, null, error);
    for (const slot of this.slots) this.breakSlot(slot, error);
  }
}
