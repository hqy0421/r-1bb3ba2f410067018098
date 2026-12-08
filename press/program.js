import { currentProof } from '../proof/assembly.js';
import { SAMPLE_SIZE } from '../geometry/packet.js';
import { validateMachine } from './machine.js';

export function releaseDecision(proof, desk, quality) {
  if (!currentProof(proof, desk, quality)) {
    return { ok: false, reason: 'Trace the current drawing at the selected grade' };
  }
  if (quality === 'draft') {
    return { ok: false, reason: 'Use press or loupe grade for a cutting run' };
  }
  if (proof.pending) {
    return {
      ok: false,
      reason: proof.verification && !proof.verification.ok
        ? proof.verification.reason
        : 'The proof is still collecting station results',
    };
  }
  const required = desk.document.layers.filter(layer => layer.visible);
  if (required.length !== proof.plates.length ||
      required.some((layer, i) => layer.id !== proof.plates[i].layerId)) {
    return { ok: false, reason: 'The proof does not cover the plate stack' };
  }
  if (proof.keyPlateId) {
    const check = proof.verification;
    if (!check || !check.ok) {
      return {
        ok: false,
        reason: 'Key plate ' + proof.keyPlateId + ': ' +
          (check?.reason ?? 'the paired check has not passed'),
      };
    }
  }
  if (proof.trim.length) {
    const first = proof.trim[0];
    return {
      ok: false,
      reason: first.stroke + ' crosses the ' + first.sides.join('/') + ' trim boundary',
    };
  }
  return { ok: true, reason: 'Ready to cut' };
}

export function prepareProgram(proof, options = {}) {
  const settings = validateMachine(options);
  const events = [];
  const byPlate = [];
  let time = 0;
  let travel = 0;
  let cut = 0;
  let previous = { x: proof.margin, y: proof.margin };
  const add = (event, seconds) => {
    events.push({ ...event, start: time, end: time + seconds });
    time += seconds;
  };
  for (const plate of proof.plates) {
    const startTime = time;
    const startTravel = travel;
    add({
      kind: 'mount',
      plate: plate.layerId,
      ink: plate.ink,
      at: previous,
    }, settings.toolTime);
    for (let pathIndex = 0; pathIndex < plate.paths.length; pathIndex++) {
      const path = plate.paths[pathIndex];
      const from = plate.offsets[pathIndex] * SAMPLE_SIZE;
      const to = (plate.offsets[pathIndex + 1] - 1) * SAMPLE_SIZE;
      const first = { x: plate.samples[from], y: plate.samples[from + 1] };
      const last = { x: plate.samples[to], y: plate.samples[to + 1] };
      const move = Math.hypot(first.x - previous.x, first.y - previous.y);
      travel += move;
      cut += path.length;
      const common = { plate: plate.layerId, ink: plate.ink, stroke: path.id };
      if (move > 0) {
        add({ ...common, kind: 'travel', from: previous, to: first }, move / settings.travelSpeed);
      }
      add({ ...common, kind: 'lower', at: first }, settings.liftTime);
      add({
        ...common,
        kind: 'cut',
        pathIndex,
        length: path.length,
      }, path.length / settings.cutSpeed);
      add({ ...common, kind: 'lift', at: last }, settings.liftTime);
      previous = last;
    }
    byPlate.push({
      plate: plate.layerId,
      strokes: plate.paths.length,
      cut: plate.length,
      travel: travel - startTravel,
      seconds: time - startTime,
    });
  }
  return {
    runId: proof.runId,
    drawingId: proof.drawingId,
    revision: proof.revision,
    quality: proof.quality,
    title: proof.title,
    seconds: time,
    cut,
    travel,
    settings,
    byPlate,
    events,
    proof,
  };
}
