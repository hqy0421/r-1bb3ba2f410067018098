import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RunLedger, stationTotals } from '../timing/ledger.js';
import { summarizeWindow } from '../timing/window.js';

test('timing clips long-task overlap and cares about gaps that intersect the run', () => {
  const window = summarizeWindow(20, 80, [10, 30, 85, 100], [
    { start: 0, duration: 25 },
    { start: 50, duration: 60 },
    { start: 110, duration: 10 },
  ], true);
  assert.deepEqual(window.frameIntervals, [20, 55]);
  assert.deepEqual(window.longTasks.map(task => task.inside), [5, 30]);
  assert.equal(window.longMs, 35);
  assert.equal(window.missedFrames, 2);
  assert.equal(summarizeWindow(0, 80, [], [], false).longMs, null);
});

test('automatic lane picks the lower cost in the valid current cohort', () => {
  const ledger = new RunLedger();
  const base = { drawingId: 'drawing', revision: 2, quality: 'press', jobs: [{ samples: 21000 }] };
  const append = (mode, runId, wallMs, longMs, visible = true, plan = base) => ledger.append(
    { ...plan, runId }, mode, { runId, samples: 21000, traces: [] },
    { wallMs, p95FrameMs: 20, longMs, visible, frameCount: 4 },
  );
  assert.equal(ledger.choose(base).mode, 'worker');
  append('main', 'fast-hidden', 1, 0, false);
  append('main', 'busy', 50, 46);
  append('worker', 'responsive', 65, 0);
  append('main', 'older', 20, 0, true, { ...base, revision: 1 });
  assert.equal(ledger.choose(base).mode, 'worker');
  assert.equal(ledger.describe(base).main.runs, 1);
  append('main', 'main-2', 16, 0);
  append('main', 'main-3', 21, 0);
  assert.equal(ledger.choose(base).mode, 'main');
});

test('metrics deduplicate repeated worker realm resources and include transfers', () => {
  const trace = {
    ready: 5, received: 3, finished: 15, queuedAt: 0, sentAt: 4,
    mode: 'worker', slot: 1, bytesIn: 3, bytesOut: 12, detached: true,
    timeOrigin: 100, resources: [{ path: '/chunk.js', start: 2, duration: 3, bytes: 9 }],
  };
  const totals = stationTotals([trace, trace, { ...trace, slot: 2, timeOrigin: 200 }]);
  assert.equal(totals.resources.length, 2);
  assert.equal(totals.transferred, 45);
  assert.equal(totals.detachedInputs, 3);
  assert.equal(totals.computeMs, 30);
});
