import { normalizeDocument } from './document.js';

const FORMAT = 'workercurve.drawing/1';
export const FILE_LIMIT = 18 * 1024 * 1024;

export function parseDrawing(text) {
  if (typeof text !== 'string' || text.length > FILE_LIMIT) {
    throw new RangeError('Drawing file is too large');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Drawing file must contain valid JSON');
  }
  if (!data || data.format !== FORMAT || data.units !== 'mm' || !data.drawing) {
    throw new Error('Use a WorkerCurve drawing in millimetres');
  }
  return normalizeDocument(data.drawing);
}

export function drawingText(document) {
  return JSON.stringify({
    format: FORMAT,
    units: 'mm',
    drawing: document,
  });
}

export async function readDrawing(file) {
  if (!file || file.size > FILE_LIMIT) {
    throw new RangeError('Choose a drawing file smaller than 18 MiB');
  }
  return parseDrawing(await file.text());
}

export function drawingName(document) {
  const name = document.id.replaceAll(/[^a-z0-9-]+/gi, '-').replaceAll(/^-+|-+$/g, '');
  return (name.toLowerCase().slice(0, 80) || 'drawing') + '.workercurve.json';
}
