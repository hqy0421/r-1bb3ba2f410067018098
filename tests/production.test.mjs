import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DrawingDesk } from '../artwork/editor.js';
import { registerSheet } from '../artwork/samples.js';
import { assertReceipt, planRun } from '../execution/plan.js';
import { executePlan } from '../execution/runner.js';
import { StationPool } from '../execution/pool.js';
import { encodePlate } from '../geometry/packet.js';
import { tracePlate } from '../geometry/kernel.js';
import { prepareProgram, releaseDecision } from '../press/program.js';
import { MACHINES, classifyMotion } from '../press/machine.js';
import { CutQueue, headAt } from '../press/transport.js';
import { contourFile, ticketText } from '../press/traveller.js';
import { ProofAssembly } from '../proof/assembly.js';
import { pickProof } from '../proof/picking.js';
import { inspectPlates, inspectStroke } from '../proof/inspection.js';
import { compareProofs } from '../proof/parity.js';

function example(quality = 'press') {
  const desk = new DrawingDesk(registerSheet());
  const plan = planRun(desk.document, desk.revision, quality, 1);
  const make = job => ({
    id: job.id,
    runId: job.runId,
    layerId: job.layerId,
    result: tracePlate(encodePlate(desk.document.layers[job.order]), job.quality),
    trace: {},
  });
  return { desk, plan, make };
}

function assembled({ plan, make }) {
  const assembly = new ProofAssembly(plan);
  for (const job of [...plan.jobs].reverse()) assembly.accept(job, make(job));
  return assembly.finish();
}

test('out-of-order results preserve upper plate priority at the crossing', () => {
  const exampleRun = example();
  const proof = assembled(exampleRun);
  assert.deepEqual(proof.plates.map(plate => plate.layerId), ['ochre', 'lake']);
  assert.equal(pickProof(proof, 80, 50)?.strokeId, 'upright');
  assert.ok(Math.abs(pickProof(proof, 80, 49)?.along - 33) < 1e-9);
  assert.equal(pickProof(proof, 9, 9), null);
  assert.equal(inspectPlates(proof).length, 2);
  assert.equal(inspectStroke(proof, 'ochre', 'horizontal', 2).marks[1].x, 80);
});

test('lane parity compares the actual transferred coordinates and path directory', () => {
  const base = example();
  const first = assembled(base);
  const second = assembled(base);
  const parity = compareProofs(first, second);
  assert.equal(parity.ok, true);
  assert.equal(parity.samples, first.samples);
  second.plates[0].samples[0] += 0.2;
  const difference = compareProofs(first, second);
  assert.equal(difference.ok, false);
  assert.match(difference.reason, /Sample 0 differs/);
  assert.equal(difference.plates[1].reason, null);
  assert.equal(compareProofs(first, { ...first, revision: 20 }).ok, false);
});

test('incomplete, duplicate and foreign proofs are refused before cutting', () => {
  const { plan, make } = example();
  const [first, second] = plan.jobs;
  const assembly = new ProofAssembly(plan);
  assert.throws(() => assembly.accept(first, make(second)), /different drawing/);
  assembly.accept(first, make(first));
  assert.throws(() => assembly.accept(first, make(first)), /twice/);
  assert.throws(() => assembly.finish(), /Every visible plate/);
  assert.throws(() => assertReceipt(second, { ...make(second), runId: 'obsolete' }), /different drawing/);
});

test('draft, stale and trim-unsafe results fail independently', () => {
  const draft = example('draft');
  assert.match(releaseDecision(assembled(draft), draft.desk, 'draft').reason, /grade/);
  const base = example();
  const proof = assembled(base);
  base.desk.move(0, -45);
  assert.equal(releaseDecision(proof, base.desk, 'press').ok, false);
  const plan = planRun(base.desk.document, base.desk.revision, 'press', 2);
  const assembly = new ProofAssembly(plan);
  for (const job of plan.jobs) {
    const result = tracePlate(encodePlate(base.desk.document.layers[job.order]), 'press');
    assembly.accept(job, { ...job, result, trace: {} });
  }
  assert.match(releaseDecision(assembly.finish(), base.desk, 'press').reason, /top trim/);
});

test('cutting captures grade and machine settings and drives the simulated head', () => {
  const base = example();
  const proof = assembled(base);
  const q = new CutQueue(2);
  const entry = q.issue(proof, base.desk, 'press', MACHINES.film);
  assert.equal(q.decision(proof, base.desk, 'press').ok, false);
  const firstCut = entry.program.events.find(event => event.kind === 'cut');
  const mid = (firstCut.start + firstCut.end) / 2;
  const head = q.seek(mid);
  assert.equal(head.event.stroke, 'horizontal');
  assert.ok(Math.abs(head.x - 80) < 1e-9);
  base.desk.move(2, 0);
  assert.equal(headAt(entry.program, mid).x, head.x);
  assert.equal(entry.program.settings.cutSpeed, 65);
  assert.equal(classifyMotion(entry.program).cut.count, 2);
  assert.equal(contourFile(entry).cuts[0].points[0][0], 18);
  assert.match(ticketText(entry), /Feed 65 mm\/s/);
  assert.throws(() => q.retire(), /Only complete/);
  q.seek(entry.program.seconds + 1);
  q.retire();
  assert.equal(q.active(), null);
  assert.throws(() => prepareProgram(proof, { cutSpeed: 80, travelSpeed: 40 }), /Rapid feed/);
});

test('main lane imports the kernel and builds the same ordered proof', async () => {
  const { desk, plan } = example();
  const progress = new Map();
  const assembly = new ProofAssembly(plan);
  await executePlan({
    document: desk.document, plan, mode: 'main', signal: new AbortController().signal,
    onProgress: () => assert.fail(),
    onReceipt(job, receipt) { assembly.accept(job, receipt); progress.set(job.id, receipt.trace); },
  });
  const proof = assembly.finish();
  assert.equal(proof.length, 192);
  assert.deepEqual([...progress.values()].map(trace => trace.cold), [true, false]);
});

class LocalStation {
  messages = [];
  postMessage(message, transfers = []) {
    this.messages.push(structuredClone(message, { transfer: transfers }));
  }
  deliver(message) {
    this.onmessage({ data: message });
  }
  terminate() {
    this.closed = true;
  }
}

test('queued cancellation skips transfer and active cancellation releases the station', async () => {
  const { desk, plan, make } = example();
  const endpoint = new LocalStation();
  const pool = new StationPool(1, () => endpoint);
  const submit = (job, signal, get = () => encodePlate(desk.document.layers[job.order])) =>
    pool.submit(job, get, signal, () => {});
  const [a, b] = plan.jobs;
  const active = new AbortController();
  const waiting = new AbortController();
  const aDone = submit(a, active.signal);
  const bDone = submit(b, waiting.signal, () => assert.fail('Queued work was encoded'));
  waiting.abort();
  await assert.rejects(bDone, { name: 'AbortError' });
  assert.deepEqual(pool.status().queued, []);
  active.abort();
  assert.deepEqual(endpoint.messages.map(message => message.kind), ['work', 'stop']);
  endpoint.deliver({ ...make(a), kind: 'done' });
  await assert.rejects(aDone, { name: 'AbortError' });
  const newJob = submit(b, new AbortController().signal);
  endpoint.deliver({ ...make(a), kind: 'done' });
  endpoint.deliver({ ...make(b), kind: 'done' });
  assert.equal((await newJob).trace.detached, true);
  pool.close();
  assert.equal(endpoint.closed, true);
});
