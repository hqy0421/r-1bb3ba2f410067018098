export function quantile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lo = Math.floor(position);
  const weight = position - lo;
  return sorted[lo] * (1 - weight) + sorted[Math.ceil(position)] * weight;
}

export function summarizeWindow(start, end, frames, tasks, supported) {
  const samples = [];
  for (let i = 1; i < frames.length; i++) {
    const left = frames[i - 1];
    const right = frames[i];
    if (right <= start || left >= end) continue;
    samples.push(right - left);
  }
  const occupied = [];
  for (const task of tasks) {
    const lo = Math.max(start, task.start);
    const hi = Math.min(end, task.start + task.duration);
    if (lo < hi) {
      occupied.push({ start: task.start, duration: task.duration, inside: hi - lo });
    }
  }
  return {
    start,
    end,
    wallMs: end - start,
    frameCount: samples.length,
    frameIntervals: samples,
    p50FrameMs: quantile(samples, 0.5),
    p95FrameMs: quantile(samples, 0.95),
    maxFrameMs: samples.length ? Math.max(...samples) : null,
    missedFrames: samples.reduce((n, ms) => n + Math.max(0, Math.round(ms / (1000 / 60)) - 1), 0),
    longTaskSupported: supported,
    longTasks: occupied,
    longMs: supported ? occupied.reduce((n, task) => n + task.inside, 0) : null,
  };
}

function resourceRow(entry) {
  return {
    path: new URL(entry.name).pathname,
    initiator: entry.initiatorType,
    start: entry.startTime,
    duration: entry.duration,
    bytes: entry.transferSize,
    decoded: entry.decodedBodySize,
  };
}

export class PageClock {
  constructor() {
    this.frames = [];
    this.tasks = [];
    this.handles = new Set();
    this.frameTicket = null;
    this.observer = null;
    this.supported = globalThis.PerformanceObserver?.supportedEntryTypes.includes('longtask') ?? false;
    if (this.supported) {
      this.observer = new PerformanceObserver(list => this.record(list.getEntries()));
      this.observer.observe({ type: 'longtask', buffered: true });
    }
    this.tick = time => {
      this.frames.push(time);
      this.trim();
      this.frameTicket = requestAnimationFrame(this.tick);
    };
    this.frameTicket = requestAnimationFrame(this.tick);
  }

  record(entries) {
    for (const entry of entries) {
      this.tasks.push({ start: entry.startTime, duration: entry.duration });
    }
    this.trim();
  }

  trim() {
    const floor = Math.min(performance.now() - 1500, ...this.handles);
    while (this.frames.length > 2 && this.frames[1] < floor) this.frames.shift();
    while (this.tasks.length && this.tasks[0].start + this.tasks[0].duration < floor) {
      this.tasks.shift();
    }
  }

  open() {
    const start = performance.now();
    this.handles.add(start);
    return start;
  }

  discard(start) {
    this.handles.delete(start);
    this.trim();
  }

  close(start) {
    if (!this.handles.has(start)) throw new Error('Timing window has already closed');
    const end = performance.now();
    if (this.observer) this.record(this.observer.takeRecords());
    const summary = summarizeWindow(start, end, this.frames, this.tasks, this.supported);
    summary.resources = performance.getEntriesByType('resource')
      .filter(entry => entry.startTime >= start && entry.startTime < end)
      .map(resourceRow);
    summary.timeOrigin = performance.timeOrigin;
    summary.visible = document.visibilityState === 'visible';
    this.discard(start);
    return summary;
  }

  dispose() {
    cancelAnimationFrame(this.frameTicket);
    this.observer?.disconnect();
    this.handles.clear();
    this.frames.length = 0;
    this.tasks.length = 0;
  }
}

export function settleFrame() {
  return new Promise(resolve => {
    let settled = false;
    let id;
    let timer;
    const finish = () => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(id);
      clearTimeout(timer);
      resolve();
    };
    id = requestAnimationFrame(() => {
      id = requestAnimationFrame(finish);
    });
    timer = setTimeout(finish, 160);
  });
}
