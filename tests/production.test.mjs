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

function keyExample(keyId = 'lake', quality = 'press') {
  const desk = new DrawingDesk(registerSheet());
  const plan = planRun(desk.document, desk.revision, quality, 1, keyId);
  const make = (job, slot = 1) => ({
    id: job.id,
    runId: job.runId,
    layerId: job.layerId,
    result: tracePlate(encodePlate(desk.document.layers[job.order]), job.quality),
    trace: { mode: 'worker', slot },
  });
  return { desk, plan, make };
}

test('key plate is dispatched twice while every other plate stays single', async () => {
  const { desk, plan } = keyExample();
  assert.equal(plan.keyPlateId, 'lake');
  assert.deepEqual(plan.jobs.map(job => [job.layerId, job.key]).sort(),
    [['lake', true], ['ochre', false]].sort());
  const printed = [];
  await executePlan({
    document: desk.document, plan, mode: 'main', signal: new AbortController().signal,
    onProgress: () => {},
    onReceipt: (job, receipt) => printed.push([job.layerId, receipt.trace.slot]),
  });
  assert.deepEqual(printed.map(([id]) => id).sort(), ['lake', 'lake', 'ochre']);
});

test('the first key result previews, but a ticket waits for the matching second result', () => {
  const { desk, plan, make } = keyExample();
  const assembly = new ProofAssembly(plan, { requireDistinct: true });
  const key = plan.jobs.find(job => job.key);
  const other = plan.jobs.find(job => !job.key);
  assembly.accept(other, make(other, 2));
  assembly.accept(key, make(key, 1));
  const preview = assembly.preview();
  assert.equal(preview.pending, true);
  assert.equal(releaseDecision(preview, desk, 'press').ok, false);
  assert.match(releaseDecision(preview, desk, 'press').reason, /second station|second result/i);
  assert.equal(preview.verification.ok, false);
  assembly.accept(key, make(key, 2));
  const proof = assembly.finish();
  assert.equal(proof.pending, false);
  assert.equal(proof.verification.ok, true);
  assert.equal(proof.verification.samples, key.samples);
  assert.equal(proof.plates.length, 2);
  assert.equal(releaseDecision(proof, desk, 'press').ok, true);
});

test('paired key results from the same station and mismatched coordinates are refused', () => {
  const { desk, plan, make } = keyExample();
  const key = plan.jobs.find(job => job.key);
  const other = plan.jobs.find(job => !job.key);
  const same = new ProofAssembly(plan, { requireDistinct: true });
  same.accept(other, make(other, 2));
  same.accept(key, make(key, 1));
  same.accept(key, make(key, 1));
  assert.equal(same.finish().verification.ok, false);

  const different = new ProofAssembly(plan, { requireDistinct: true });
  different.accept(other, make(other, 2));
  const a = make(key, 1);
  const b = make(key, 2);
  b.result.samples[0] += 0.2;
  b.result.length = a.result.length;
  different.accept(key, a);
  different.accept(key, b);
  const proof = different.finish();
  assert.equal(proof.verification.ok, false);
  assert.match(proof.verification.reason, /Sample 0 differs/);
  assert.equal(releaseDecision(proof, desk, 'press').ok, false);
});

test('a key tool-width difference is refused even when both total lengths agree', () => {
  const { desk, plan, make } = keyExample();
  const key = plan.jobs.find(job => job.key);
  const other = plan.jobs.find(job => !job.key);
  const assembly = new ProofAssembly(plan, { requireDistinct: true });
  assembly.accept(other, make(other, 2));
  const a = make(key, 1);
  const b = make(key, 2);
  b.result = structuredClone(b.result);
  for (const row of b.result.paths) row.width = a.result.paths[0].width + 0.001;
  b.result.length = a.result.length;
  assembly.accept(key, a);
  assembly.accept(key, b);
  const proof = assembly.finish();
  assert.equal(proof.verification.ok, false);
  assert.match(proof.verification.reason, /width/i);
  assert.equal(releaseDecision(proof, desk, 'press').ok, false);
});

test('a verified key plate is cut once in the released program', () => {
  const { desk, plan, make } = keyExample();
  const key = plan.jobs.find(job => job.key);
  const other = plan.jobs.find(job => !job.key);
  const assembly = new ProofAssembly(plan, { requireDistinct: true });
  assembly.accept(other, make(other, 2));
  assembly.accept(key, make(key, 1));
  assembly.accept(key, make(key, 2));
  const proof = assembly.finish();
  const program = prepareProgram(proof, MACHINES.paper);
  assert.deepEqual(program.byPlate.map(plate => plate.plate), ['ochre', 'lake']);
  assert.equal(program.events.filter(event => event.kind === 'mount').length, 2);
  assert.equal(program.proof.plates.length, 2);
});

test('two real stations split the key plate and agree', async () => {
  const { desk, plan } = keyExample();
  const endpoints = [new LocalStation(), new LocalStation()];
  let made = 0;
  const pool = new StationPool(2, () => endpoints[made++]);
  const receipts = [];
  const assembly = new ProofAssembly(plan, { requireDistinct: true });
  const signal = new AbortController().signal;
  const run = executePlan({
    document: desk.document, plan, pool, mode: 'worker', signal,
    onProgress: () => {},
    onReceipt: (job, receipt) => {
      assembly.accept(job, receipt);
      receipts.push(receipt);
    },
  });
  const deliver = (endpoint, message) => endpoint.deliver({
    kind: 'done', id: message.job.id, runId: message.job.runId, layerId: message.job.layerId,
    result: tracePlate(encodePlate(desk.document.layers[message.job.order]), message.job.quality),
    trace: { received: 1, ready: 2, finished: 3 },
  });
  const pending = () => endpoints.flatMap(endpoint =>
    endpoint.messages.filter(message => message.kind === 'work' && !message.served));
  while (true) {
    await new Promise(resolve => setTimeout(resolve, 0));
    const open = pending();
    if (!open.length) break;
    for (const message of open) {
      message.served = true;
      deliver(endpoints.find(endpoint => endpoint.messages.includes(message)), message);
    }
  }
  await run;
  const served = endpoints.flatMap(endpoint =>
    endpoint.messages.filter(message => message.kind === 'work'));
  assert.equal(served.length, 3);
  const lakeWork = served.filter(message => message.job.key);
  assert.equal(lakeWork.length, 2);
  const proof = assembly.finish();
  assert.equal(proof.verification.ok, true);
  assert.equal(new Set(proof.verification.stations).size, 2);
  assert.equal(receipts.filter(receipt => receipt.trace.slot === 2).length >= 1, true);
  assert.equal(proof.plates.length, 2);
  pool.close();
});
