import { pointAt } from '../proof/picking.js';
import { prepareProgram, releaseDecision } from './program.js';

export function headAt(program, seconds) {
  if (!Number.isFinite(seconds)) throw new RangeError('Invalid machine clock');
  const target = Math.min(program.seconds, Math.max(0, seconds));
  let lo = 0;
  let hi = program.events.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (program.events[mid].end <= target) lo = mid + 1;
    else hi = mid;
  }
  const event = program.events[lo];
  const span = event.end - event.start;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (target - event.start) / span)) : 1;
  let point;
  if (event.kind === 'cut') {
    const plate = program.proof.plates.find(item => item.layerId === event.plate);
    point = pointAt(plate, event.pathIndex, event.length * fraction);
  } else if (event.kind === 'travel') {
    point = {
      x: event.from.x + fraction * (event.to.x - event.from.x),
      y: event.from.y + fraction * (event.to.y - event.from.y),
    };
  } else {
    point = event.at;
  }
  return { ...point, seconds: target, fraction, event, index: lo };
}

export class CutQueue {
  constructor(capacity = 6) {
    this.capacity = capacity;
    this.entries = [];
    this.serial = 0;
    this.selected = null;
  }

  decision(proof, desk, quality) {
    const gate = releaseDecision(proof, desk, quality);
    if (!gate.ok) return gate;
    if (this.entries.some(entry => entry.program.runId === proof.runId)) {
      return { ok: false, reason: 'This tracing already has a cutting ticket' };
    }
    if (this.entries.length >= this.capacity) {
      return { ok: false, reason: 'Clear a completed ticket to free a station' };
    }
    return gate;
  }

  issue(proof, desk, quality, settings) {
    const gate = this.decision(proof, desk, quality);
    if (!gate.ok) throw new Error(gate.reason);
    const program = prepareProgram(proof, settings);
    const entry = {
      number: ++this.serial,
      program,
      elapsed: 0,
      state: 'waiting',
    };
    this.entries.push(entry);
    this.selected = entry.number;
    return entry;
  }

  active() {
    return this.entries.find(entry => entry.number === this.selected) ?? null;
  }

  select(number) {
    if (!this.entries.some(entry => entry.number === number)) throw new Error('Missing cut ticket');
    this.selected = number;
    return this.active();
  }

  seek(seconds) {
    const entry = this.active();
    if (!entry) throw new Error('Select a ticket');
    const head = headAt(entry.program, seconds);
    entry.elapsed = head.seconds;
    if (entry.elapsed === entry.program.seconds) entry.state = 'complete';
    else if (entry.elapsed === 0) entry.state = 'waiting';
    else entry.state = 'in progress';
    return head;
  }

  retire() {
    const entry = this.active();
    if (!entry || entry.state !== 'complete') throw new Error('Only complete tickets may be cleared');
    this.entries = this.entries.filter(item => item !== entry);
    this.selected = this.entries.at(-1)?.number ?? null;
  }

  snapshot() {
    return this.entries.map(({ number, state, elapsed, program }) => ({
      number,
      state,
      elapsed,
      title: program.title,
      revision: program.revision,
      seconds: program.seconds,
      plates: program.byPlate.length,
      length: program.cut,
    }));
  }
}
