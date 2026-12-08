import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DrawingDesk } from '../artwork/editor.js';
import { drawingText, parseDrawing } from '../artwork/interchange.js';
import { alignToTrim, registerPlate } from '../artwork/registration.js';
import { registerSheet, rosetteSheet } from '../artwork/samples.js';
import { traceInSlices, tracePlate } from '../geometry/kernel.js';
import { encodePlate, inputTransfers, outputTransfers } from '../geometry/packet.js';
import { cancelled } from '../execution/plan.js';

test('local drawing goes through the interchange contract and normalizes missing pressure', () => {
  const source = registerSheet();
  const drawing = parseDrawing(drawingText(source));
  assert.equal(drawing.layers[0].strokes[0].knots[0].pressure, 1);
  assert.deepEqual(parseDrawing(drawingText(drawing)), drawing);
  assert.throws(() => parseDrawing('[]'), /millimetres/);
  const duplicate = registerSheet();
  duplicate.layers[1].id = duplicate.layers[0].id;
  assert.throws(() => parseDrawing(drawingText(duplicate)), /Duplicate plate/);
});

test('registration transforms handle vectors and undo restores a frozen drawing', () => {
  const desk = new DrawingDesk(registerSheet());
  const prior = desk.document;
  registerPlate(desk, { x: 2, y: -3, degrees: 90, scale: 2, anchor: 'plate' });
  const knot = desk.document.layers[0].strokes[0].knots[0];
  assert.ok(Math.abs(knot.x - 82) < 1e-9);
  assert.equal(knot.y, -77);
  assert.ok(Math.abs(knot.outX) < 1e-9);
  assert.ok(Math.abs(knot.outY - 248 / 3) < 1e-9);
  assert.equal(desk.undo(), true);
  assert.equal(desk.document, prior);
  assert.equal(desk.redo(), true);
  assert.equal(desk.revision, 4);
  alignToTrim(desk, 'left');
  assert.equal(desk.document.layers[0].strokes[0].knots[0].x, 5);
});

test('transfer ownership leaves source drawing intact, result buffers move once', async () => {
  const desk = new DrawingDesk(registerSheet());
  const source = desk.document.layers[0];
  const original = encodePlate(source);
  const buffers = inputTransfers(original);
  const packet = structuredClone(original, { transfer: buffers });
  assert.deepEqual(buffers.map(buffer => buffer.byteLength), [0, 0]);
  const sync = tracePlate(encodePlate(source), 'press');
  const asyncRun = await traceInSlices(packet, 'press', { check() {}, progress() {} });
  const outputs = outputTransfers(asyncRun);
  const received = structuredClone(asyncRun, { transfer: outputs });
  assert.deepEqual(outputs.map(buffer => buffer.byteLength), [0, 0]);
  assert.deepEqual(received, sync);
  assert.equal(sync.paths[0].length, 124);
  assert.deepEqual(sync.paths[0].bounds, { left: 16.5, top: 48.5, right: 143.5, bottom: 51.5 });
  assert.equal(source.strokes[0].knots[0].x, 18);
});

test('closed sampling repeats the initial point and records area per path', () => {
  const desk = new DrawingDesk(rosetteSheet());
  const packet = encodePlate(desk.document.layers[0]);
  const plate = tracePlate(packet, 'draft');
  const end = (plate.offsets[1] - 1) * 4;
  assert.equal(plate.offsets[1], 65);
  assert.equal(plate.samples[0], plate.samples[end]);
  assert.equal(plate.samples[1], plate.samples[end + 1]);
  assert.ok(plate.paths[0].signedArea > 0);
  assert.equal(plate.samples[plate.offsets[1] * 4 + 3], 0);
});

test('worker kernel observes a cancellation check before returning samples', async () => {
  const desk = new DrawingDesk(registerSheet());
  let checked = 0;
  await assert.rejects(traceInSlices(encodePlate(desk.document.layers[0]), 'press', {
    check() {
      checked++;
      if (checked === 2) throw cancelled();
    },
    progress() {},
  }), { name: 'AbortError' });
});
