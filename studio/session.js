import { DrawingDesk } from '../artwork/editor.js';
import { loadSample } from '../artwork/samples.js';
import { planRun, cancelled, checkSignal } from '../execution/plan.js';
import { executePlan } from '../execution/runner.js';
import { StationPool } from '../execution/pool.js';
import { ProofAssembly, currentProof } from '../proof/assembly.js';
import { pickProof } from '../proof/picking.js';
import { CutQueue } from '../press/transport.js';
import { prepareProgram, releaseDecision } from '../press/program.js';
import { MACHINES, sameMachine, validateMachine } from '../press/machine.js';
import { PageClock, settleFrame } from '../timing/window.js';
import { RunLedger } from '../timing/ledger.js';

export class StudioSession extends EventTarget {
  constructor() {
    super();
    this.desk = new DrawingDesk(loadSample('wrapping'));
    this.pool = new StationPool();
    this.clock = new PageClock();
    this.ledger = new RunLedger();
    this.queue = new CutQueue();
    this.machine = MACHINES.paper;
    this.estimate = null;
    this.quality = 'press';
    this.mode = 'worker';
    this.proof = null;
    this.pick = null;
    this.keyPlate = null;
    this.active = null;
    this.lastMessage = 'Ready to trace';
    this.serial = 0;
    this.desk.subscribe(event => {
      if (event.type === 'revision') {
        this.cancel(event.detail);
        this.proof = null;
        this.pick = null;
        if (this.keyPlate && !this.desk.document.layers.some(layer =>
          layer.id === this.keyPlate && layer.visible)) {
          this.keyPlate = null;
        }
        this.lastMessage = event.detail;
      }
      this.emit(event.type);
    });
  }

  emit(topic) {
    this.dispatchEvent(new CustomEvent('change', { detail: topic }));
  }

  sample(key) {
    this.desk.replace(loadSample(key));
  }

  setQuality(value) {
    if (value === this.quality) return;
    if (!['draft', 'press', 'loupe'].includes(value)) throw new Error('Unknown grade');
    this.cancel('Changed grade');
    this.quality = value;
    this.proof = null;
    this.pick = null;
    this.lastMessage = 'Trace the new sampling grade';
    this.emit('grade');
  }

  setMode(value) {
    if (!['auto', 'worker', 'main'].includes(value)) throw new Error('Unknown lane');
    this.mode = value;
    this.emit('mode');
  }

  cancel(reason = 'Stopped at the bench') {
    if (!this.active) return false;
    const { controller, windowStart } = this.active;
    this.active = null;
    controller.abort(reason);
    this.clock.discard(windowStart);
    this.lastMessage = reason;
    this.emit('cancel');
    return true;
  }

  setKeyPlate(value) {
    if (value !== null && !(typeof value === 'string' && this.desk.document.layers.some(layer =>
      layer.id === value && layer.visible))) {
      throw new Error('Choose a visible plate as the key plate');
    }
    if (value === this.keyPlate) return;
    this.cancel('Changed key plate');
    this.keyPlate = value;
    this.proof = null;
    this.pick = null;
    this.lastMessage = value ? 'Key plate ' + value + ' needs a paired check' : 'No key plate checked';
    this.emit('key');
  }

  publishPreview(assembly, plan) {
    if (!plan.keyPlateId) return;
    const preview = assembly.preview();
    if (!preview || !preview.pending || !currentProof(preview, this.desk, this.quality)) return;
    this.proof = preview;
    this.pick = null;
    const waiting = assembly.delivered();
    this.lastMessage = waiting.keyCopies < 2
      ? 'Key plate ' + plan.keyPlateId + ' has one station result; ticket held for the second'
      : 'Partial proof; ticket held until every plate returns';
    this.emit('preview');
  }

  async run(requested = this.mode) {
    this.cancel('Superseded by a new tracing');
    const { desk, quality } = this;
    const document = desk.document;
    const plan = planRun(document, desk.revision, quality, ++this.serial, this.keyPlate);
    const choice = this.ledger.choose(plan);
    // A paired key check is only meaningful across two real Worker stations.
    const picked = requested === 'auto' ? choice.mode : requested;
    const mode = plan.keyPlateId ? 'worker' : picked;
    const held = plan.keyPlateId && picked !== 'worker' ? ' · key plate needs two stations' : '';
    const assembly = new ProofAssembly(plan, { requireDistinct: true });
    const controller = new AbortController();
    const { signal } = controller;
    const state = {
      controller,
      plan,
      mode,
      assembly,
      progress: new Map(plan.jobs.map(job => [job.id, {
        copies: 0,
        active: 0,
        total: job.paths * (job.key ? 2 : 1),
        paths: job.paths,
      }])),
      windowStart: this.clock.open(),
    };
    this.active = state;
    this.proof = null;
    this.pick = null;
    this.lastMessage = (requested === 'auto' ? choice.reason : 'Tracing on ' + mode) + held;
    this.emit('start');
    const onProgress = (job, done) => {
      if (this.active !== state) return;
      const entry = state.progress.get(job.id);
      if (!entry) return;
      entry.active = done;
      this.emit('progress');
    };
    try {
      await executePlan({
        document, plan, pool: this.pool, mode, signal,
        onProgress,
        onReceipt: (job, receipt) => {
          assembly.accept(job, receipt);
          const entry = state.progress.get(job.id);
          entry.copies++;
          entry.active = 0;
          this.publishPreview(assembly, plan);
          this.emit('progress');
        },
      });
      await settleFrame();
      checkSignal(signal);
      if (this.active !== state) throw cancelled();
      const proof = assembly.finish();
      if (!currentProof(proof, desk, this.quality)) throw cancelled('Drawing changed');
      const measurement = this.clock.close(state.windowStart);
      this.ledger.append(plan, mode, proof, measurement);
      this.proof = proof;
      this.lastMessage = !plan.keyPlateId
        ? 'Tracing complete'
        : proof.verification?.ok
          ? 'Tracing complete · key plate ' + plan.keyPlateId + ' verified by two stations'
          : 'Tracing complete · key plate ' + plan.keyPlateId + ' failed the paired check';
      return proof;
    } catch (error) {
      controller.abort(error.message);
      this.clock.discard(state.windowStart);
      if (this.active === state) this.lastMessage = error.message;
      throw error;
    } finally {
      if (this.active === state) {
        this.active = null;
        this.emit('finish');
      }
    }
  }

  probe(x, y, tolerance) {
    if (!currentProof(this.proof, this.desk, this.quality)) {
      throw new Error('Trace this revision before using the probe');
    }
    this.pick = pickProof(this.proof, x, y, tolerance);
    if (this.pick) this.desk.select(this.pick.layerId);
    this.emit('probe');
    return this.pick;
  }

  decision() {
    return this.queue.decision(this.proof, this.desk, this.quality);
  }

  configureMachine(settings) {
    const next = validateMachine(settings);
    if (sameMachine(this.machine, next)) return;
    this.machine = next;
    this.lastMessage = 'Applied machine settings for the next ticket';
    this.emit('machine');
  }

  getEstimate() {
    const { proof, desk, quality, machine } = this;
    if (!releaseDecision(proof, desk, quality).ok) {
      this.estimate = null;
      return null;
    }
    if (this.estimate?.proof !== proof || this.estimate.machine !== machine) {
      this.estimate = { proof, machine, program: prepareProgram(proof, machine) };
    }
    return this.estimate.program;
  }

  release() {
    const entry = this.queue.issue(this.proof, this.desk, this.quality, this.machine);
    this.lastMessage = 'Issued cutting ticket ' + entry.number;
    this.emit('ticket');
    return entry;
  }

  dispose() {
    this.cancel('Bench closed');
    this.pool.close();
    this.clock.dispose();
  }
}
