import { pointAt } from './picking.js';
import { trimSides } from '../geometry/measure.js';

function summarizeInk(plate) {
  let sealed = 0;
  let perimeter = 0;
  let area = 0;
  let maxRadius = 0;
  let minRadius = Infinity;
  for (const path of plate.paths) {
    if (path.closed) {
      sealed++;
      area += Math.abs(path.signedArea);
      perimeter += path.length;
    }
    maxRadius = Math.max(maxRadius, path.maximumRadius);
    minRadius = Math.min(minRadius, path.minimumRadius);
  }
  return {
    id: plate.layerId,
    ink: plate.ink,
    closed: sealed,
    open: plate.paths.length - sealed,
    perimeter,
    area,
    widest: maxRadius * 2,
    narrowest: minRadius * 2,
    stock: plate.swept,
  };
}

export function inspectPlates(proof) {
  return proof.plates.map(plate => {
    const margin = Math.min(
      plate.bounds.left,
      plate.bounds.top,
      proof.width - plate.bounds.right,
      proof.height - plate.bounds.bottom,
    );
    return {
      ...summarizeInk(plate),
      samples: plate.offsets.at(-1),
      margin,
      clearance: margin - proof.margin,
      trim: trimSides(plate.bounds, proof),
    };
  });
}

export function inspectStroke(proof, layerId, strokeId, divisions = 12) {
  if (!Number.isInteger(divisions) || divisions < 1 || divisions > 100) {
    throw new RangeError('Inspection divisions must be between 1 and 100');
  }
  const plate = proof.plates.find(layer => layer.layerId === layerId);
  const index = plate?.paths.findIndex(path => path.id === strokeId) ?? -1;
  if (index < 0) throw new Error('Selected stroke is absent from the current proof');
  const path = plate.paths[index];
  const marks = [];
  for (let i = 0; i <= divisions; i++) {
    const along = path.length * i / divisions;
    const point = pointAt(plate, index, along);
    marks.push({
      along,
      x: point.x,
      y: point.y,
      width: point.radius * 2,
    });
  }
  return {
    ink: plate.ink,
    layerId,
    strokeId,
    length: path.length,
    closed: path.closed,
    enclosedArea: Math.abs(path.signedArea),
    trim: trimSides(path.bounds, proof),
    marks,
  };
}
