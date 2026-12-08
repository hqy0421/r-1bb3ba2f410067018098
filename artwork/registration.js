import { findLayer } from './document.js';

function rotatePoint(x, y, cos, sin) {
  return { x: cos * x - sin * y, y: sin * x + cos * y };
}

export function knotExtent(layer) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const path of layer.strokes) {
    for (const knot of path.knots) {
      left = Math.min(left, knot.x);
      top = Math.min(top, knot.y);
      right = Math.max(right, knot.x);
      bottom = Math.max(bottom, knot.y);
    }
  }
  return { left, top, right, bottom };
}

export function registerPlate(desk, settings) {
  const { x, y, degrees, scale, anchor } = settings;
  if (![x, y, degrees, scale].every(Number.isFinite) || scale <= 0 || scale > 16) {
    throw new RangeError('Use finite offsets and a scale above zero and at most 16');
  }
  const bounds = knotExtent(findLayer(desk.document, desk.selected));
  let center;
  if (anchor === 'sheet') {
    center = { x: desk.document.width / 2, y: desk.document.height / 2 };
  } else if (anchor === 'plate') {
    center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
  } else {
    throw new Error('Choose a registration origin');
  }
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians) * scale;
  const sin = Math.sin(radians) * scale;
  return desk.change('Register plate', draft => {
    const layer = findLayer(draft, desk.selected);
    for (const path of layer.strokes) {
      for (const knot of path.knots) {
        const p = rotatePoint(knot.x - center.x, knot.y - center.y, cos, sin);
        const incoming = rotatePoint(knot.inX, knot.inY, cos, sin);
        const outgoing = rotatePoint(knot.outX, knot.outY, cos, sin);
        knot.x = p.x + center.x + x;
        knot.y = p.y + center.y + y;
        knot.inX = incoming.x;
        knot.inY = incoming.y;
        knot.outX = outgoing.x;
        knot.outY = outgoing.y;
      }
    }
  });
}

export function alignToTrim(desk, edge) {
  const bounds = knotExtent(findLayer(desk.document, desk.selected));
  const { margin, width, height } = desk.document;
  switch (edge) {
    case 'left':
      return desk.move(margin - bounds.left, 0);
    case 'right':
      return desk.move(width - margin - bounds.right, 0);
    case 'top':
      return desk.move(0, margin - bounds.top);
    case 'bottom':
      return desk.move(0, height - margin - bounds.bottom);
    case 'center':
      return desk.move((width - bounds.left - bounds.right) / 2, (height - bounds.top - bounds.bottom) / 2);
    default:
      throw new Error('Unknown registration edge');
  }
}
