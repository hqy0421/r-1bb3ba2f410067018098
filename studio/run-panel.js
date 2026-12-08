import { planRun } from '../execution/plan.js';
import { inspectPlates, inspectStroke } from '../proof/inspection.js';
import { compareProofs } from '../proof/parity.js';
import { action, button, choice, dataGrid, details, download, field, format, group, line, numeric, tag } from './widgets.js';

function sampleRows(stations) {
  return stations.slots.map(slot => [
    slot.slot === 0 ? 'Page' : 'Worker ' + slot.slot,
    slot.plates,
    format(slot.computeMs),
    format(slot.bytes / 1024),
  ]);
}

function resourceRows(timing, stations) {
  return [
    ...timing.resources.map(row => ['Page', row]),
    ...stations.resources.map(row => ['Worker ' + row.slot, row]),
  ].map(([owner, row]) => [
    owner,
    row.path.split('/').at(-1),
    format(row.duration),
    row.bytes,
  ]);
}

function workloadProgress(progress) {
  let done = 0;
  let total = 0;
  for (const plate of progress.values()) {
    done += Math.min(plate.total, plate.copies * plate.paths + plate.active);
    total += plate.total;
  }
  return { done, total };
}

function keyOptions(document) {
  return [
    ['none', 'None · single station'],
    ...document.layers.filter(layer => layer.visible).map(layer => [layer.id, layer.label]),
  ];
}

export class RunPanel {
  constructor(session, notice, beforeStart) {
    this.session = session;
    this.beforeStart = beforeStart;
    this.guard = run => action(notice, run);
    this.mode = choice([
      ['worker', 'Module workers'],
      ['main', 'Main thread'],
      ['auto', 'Measured selection'],
    ], session.mode, this.guard(value => session.setMode(value)));
    this.mode.id = 'lane';
    this.quality = choice([
      ['draft', 'Draft / 4 samples per span'],
      ['press', 'Press / 16 samples per span'],
      ['loupe', 'Loupe / 40 samples per span'],
    ], session.quality, this.guard(value => session.setQuality(value)));
    this.quality.id = 'grade';
    this.key = choice(keyOptions(session.desk.document), session.keyPlate ?? 'none',
      this.guard(value => session.setKeyPlate(value === 'none' ? null : value)));
    this.key.id = 'key-plate';
    this.trace = button('Trace drawing', this.guard(async () => {
      this.beforeStart();
      await session.run();
    }), 'primary');
    this.trace.id = 'trace-drawing';
    this.cancel = button('Cancel tracing', () => session.cancel());
    this.cancel.id = 'cancel-trace';
    this.metricRows = tag('div');
    this.stations = tag('div');
    this.resources = tag('div');
    this.longTasks = tag('div');
    this.comparison = tag('div');
    this.parity = tag('div');
    this.parityRecord = null;
    this.traceState = tag('p', '', 'secondary');
    this.traceProgress = tag('progress');
    this.traceProgress.setAttribute('aria-label', 'Paths traced');
    this.compare = button('Trace both lanes', this.guard(() => this.traceBoth()));
    this.sequence = null;
    this.batchLabel = tag('p', '', 'secondary');
    this.export = button('Save timing record', this.guard(() => {
      const row = session.ledger.latest();
      if (!row) throw new Error('Trace a sample first');
      download('workercurve-timing.json', JSON.stringify(row, null, 2), 'application/json');
    }));
    this.verifyRows = tag('div');
    this.verifyState = tag('p', '', 'secondary');
    this.verifyState.id = 'key-check';
    this.proofRows = tag('div');
    this.probeRows = tag('div');
    this.markCount = numeric(12, 1, 100);
    this.markCount.addEventListener('change', this.guard(() => this.paintProof()));
    this.lastRow = null;
    this.root = tag('aside', undefined, 'rail');
    this.root.append(
      group(
        'Tracing bench', field('Execution lane', this.mode), field('Sampling grade', this.quality),
        field('Key plate', this.key), line(this.trace, this.cancel), this.traceProgress, this.traceState,
      ),
      group(
        'Lane comparison', line(this.compare, this.export), this.batchLabel,
        this.comparison, this.parity, this.metricRows,
        details('Stations', this.stations),
        details('Resources', this.resources),
        details('Long-task events', this.longTasks),
      ),
      group('Proof inspection', this.proofRows, field('Probe intervals', this.markCount), this.probeRows),
      group('Key plate check', this.verifyState, this.verifyRows),
    );
  }

  async traceBoth() {
    if (this.sequence) return;
    const revision = this.session.desk.revision;
    const quality = this.session.quality;
    const keyPlate = this.session.keyPlate;
    this.beforeStart();
    this.parityRecord = null;
    try {
      this.sequence = 'Tracing the main-thread lane';
      const main = await this.session.run('main');
      if (this.session.desk.revision !== revision || this.session.quality !== quality ||
          this.session.keyPlate !== keyPlate) return;
      this.sequence = 'Tracing the module-worker lane';
      const worker = await this.session.run('worker');
      this.parityRecord = { revision, quality, value: compareProofs(main, worker) };
    } finally {
      this.sequence = null;
      this.paint('finish');
    }
  }

  paintOptions() {
    const options = keyOptions(this.session.desk.document);
    const current = this.session.keyPlate ?? 'none';
    const shown = [...this.key.options].map(option => option.value);
    if (options.length !== shown.length || options.some(([value], i) => value !== shown[i])) {
      this.key.replaceChildren(...options.map(([value, label]) => {
        const option = tag('option', label);
        option.value = value;
        return option;
      }));
    }
    this.key.value = current;
  }

  paintStatus() {
    const state = this.session.active;
    const { queued, slots } = this.session.pool.status();
    this.paintOptions();
    this.trace.disabled = Boolean(state) || Boolean(this.sequence);
    this.cancel.disabled = !state;
    this.compare.disabled = Boolean(state) || Boolean(this.sequence);
    this.batchLabel.textContent = this.sequence ?? '';
    this.export.disabled = !this.session.ledger.latest();
    if (!state) {
      this.traceProgress.hidden = true;
      this.traceState.textContent = slots.filter(slot => slot.started).length + ' workers available';
      return;
    }
    const { done, total } = workloadProgress(state.progress);
    this.traceProgress.hidden = false;
    this.traceProgress.max = total;
    this.traceProgress.value = done;
    const employed = slots.filter(slot => slot.occupied).length;
    const text = done + ' / ' + total + ' paths';
    this.traceState.textContent = state.mode === 'worker'
      ? text + ' · ' + employed + ' working · ' + queued.length + ' queued'
      : text + ' · Main thread';
  }

  paintLatest() {
    const row = this.session.ledger.latest();
    if (row === this.lastRow) return;
    this.lastRow = row;
    if (!row) return;
    const { measurement: m, stations: s } = row;
    this.metricRows.replaceChildren(
      tag('h3', 'Latest · ' + row.mode + ' · r' + row.revision),
      dataGrid(['Measurement', 'Value'], [
        ['Wall time', format(m.wallMs) + ' ms'],
        ['95th percentile frame gap', format(m.p95FrameMs) + ' ms'],
        ['Estimated missed frames (60 Hz)', m.missedFrames],
        ['Long-task overlap', m.longTaskSupported ? format(m.longMs) + ' ms' : 'Unavailable'],
        ['Buffer traffic', format(s.transferred / 1024) + ' KiB'],
        ['Detached Worker inputs', s.detachedInputs + ' / ' + s.workerReplies],
        ['Sum of station time', format(s.computeMs) + ' ms'],
        ['Sum of queue waits', format(s.queueMs) + ' ms'],
      ]),
    );
    this.stations.replaceChildren(
      dataGrid(['Station', 'Plates', 'Compute ms', 'Traffic KiB'], sampleRows(s)),
    );
    this.resources.replaceChildren(
      dataGrid(['Scope', 'Module', 'ms', 'Bytes'], resourceRows(m, s)),
    );
    this.longTasks.replaceChildren(
      dataGrid(['From window start (ms)', 'Duration (ms)', 'Inside (ms)'],
        m.longTasks.map(event => [format(event.start - m.start), format(event.duration), format(event.inside)])),
    );
  }

  paintComparison() {
    const { desk, quality, ledger } = this.session;
    if (!desk.document.layers.some(layer => layer.visible)) {
      this.comparison.replaceChildren(tag('p', 'Show a plate before comparing execution lanes.'));
      return;
    }
    const plan = planRun(desk.document, desk.revision, quality, 'estimate');
    const { mode, lanes, reason } = ledger.choose(plan);
    this.comparison.replaceChildren(
      tag('p', mode === 'main' ? 'Main thread' : 'Module workers', 'recommendation'),
      tag('p', reason, 'secondary'),
      dataGrid(['Lane', 'Runs', 'Wall ms', 'Cost'], ['main', 'worker'].map(key => [
        key, lanes[key].runs, format(lanes[key].medianWall), format(lanes[key].medianCost),
      ])),
    );
  }

  paintParity() {
    const entry = this.parityRecord;
    if (!entry || entry.revision !== this.session.desk.revision || entry.quality !== this.session.quality) {
      this.parity.replaceChildren();
      return;
    }
    const result = entry.value;
    this.parity.replaceChildren(
      tag('p', result.reason, result.ok ? 'secondary' : 'notice'),
      details('Lane parity · ' + format(result.samples, 0) + ' matched samples',
        dataGrid(['Plate', 'Samples', 'Check'], result.plates.map(plate => [
          plate.id,
          format(plate.samples, 0),
          plate.reason ?? 'Matched',
        ]))),
    );
  }

  paintProof() {
    const { proof, pick } = this.session;
    if (!proof) {
      this.proofRows.replaceChildren(tag('p', 'Trace the drawing to inspect its toolpath.'));
      this.probeRows.replaceChildren();
      this.markCount.disabled = true;
      return;
    }
    const plates = inspectPlates(proof);
    this.proofRows.replaceChildren(dataGrid(['Plate', 'Stock mm²*', 'Trim clearance', 'Paths'], plates.map(plate => [
      plate.id,
      format(plate.stock),
      format(plate.clearance, 2) + ' mm',
      plate.open + ' open · ' + plate.closed + ' closed',
    ])), tag('p', '* Swept-area estimate includes overlaps.', 'secondary'));
    this.markCount.disabled = !pick;
    if (!pick) {
      this.probeRows.replaceChildren(tag('p', 'Select a cut on the proof with the pointer.'));
      return;
    }
    const count = this.markCount.checkValidity() ? this.markCount.valueAsNumber : 12;
    const stroke = inspectStroke(proof, pick.layerId, pick.strokeId, Number.isFinite(count) ? count : 12);
    this.probeRows.replaceChildren(
      tag('h3', stroke.strokeId),
      tag('p', format(pick.along, 2) + ' mm from the start / ' + format(stroke.length, 2) + ' mm'),
      details('Checkpoints', dataGrid(['Along', 'X', 'Y', 'Diameter'],
        stroke.marks.map(mark => [mark.along, mark.x, mark.y, mark.width].map(value => format(value, 2))))),
    );
  }

  paint(topic) {
    this.paintStatus();
    if (topic === 'progress') return;
    this.paintLatest();
    this.paintComparison();
    this.paintParity();
    this.paintKeyCheck();
    this.paintProof();
  }

  paintKeyCheck() {
    const { proof, keyPlate } = this.session;
    if (!keyPlate) {
      this.verifyState.textContent = 'No key plate selected; each plate is traced once.';
      this.verifyRows.replaceChildren();
      return;
    }
    const check = proof?.verification;
    if (!check) {
      this.verifyState.textContent = 'Key plate ' + keyPlate + ' will be traced by two stations.';
      this.verifyRows.replaceChildren();
      return;
    }
    this.verifyState.textContent = check.reason;
    this.verifyRows.replaceChildren(dataGrid(
      ['Plate', 'Stations', 'Matched samples', 'Check'],
      [[
        check.layerId,
        check.stations?.length ? check.stations.map(slot => 'Worker ' + slot).join(' / ') : 'Pending',
        check.ok ? format(check.samples, 0) : '—',
        check.ok ? 'Matched' : check.reason,
      ]],
    ));
  }
}
