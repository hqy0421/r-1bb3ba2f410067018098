export const LIMITS = Object.freeze({
  layers: 48,
  strokes: 4096,
  knots: 65536,
  coordinate: 100000,
  history: 48,
});

function finite(value, label, low, high) {
  if (!Number.isFinite(value) || value < low || value > high) {
    throw new RangeError(label + ' is outside its supported range');
  }
  return value;
}

function name(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 96) {
    throw new TypeError('Invalid ' + label);
  }
  return value.trim();
}

function unique(value, seen, label) {
  const key = name(value, label);
  if (seen.has(key)) {
    throw new Error('Duplicate ' + label + ': ' + key);
  }
  seen.add(key);
  return key;
}

function list(value, min, max, label) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new RangeError('Invalid ' + label + ' count');
  }
  return value;
}

export function normalizeKnot(point) {
  const limit = LIMITS.coordinate;
  return {
    x: finite(point.x, 'x', -limit, limit),
    y: finite(point.y, 'y', -limit, limit),
    inX: finite(point.inX ?? 0, 'incoming handle x', -limit, limit),
    inY: finite(point.inY ?? 0, 'incoming handle y', -limit, limit),
    outX: finite(point.outX ?? 0, 'outgoing handle x', -limit, limit),
    outY: finite(point.outY ?? 0, 'outgoing handle y', -limit, limit),
    pressure: finite(point.pressure ?? 1, 'pressure', 0.05, 4),
  };
}

export function normalizeDocument(raw) {
  const layerIds = new Set();
  const strokeIds = new Set();
  let knotCount = 0;
  const layers = list(raw.layers, 1, LIMITS.layers, 'layer').map(layer => {
    if (typeof layer.visible !== 'boolean') {
      throw new TypeError('A plate must explicitly declare visibility');
    }
    if (!/^#[0-9a-f]{6}$/i.test(layer.ink)) {
      throw new TypeError('Expected an RGB ink swatch');
    }
    const id = unique(layer.id, layerIds, 'plate id');
    const strokes = list(layer.strokes, 1, LIMITS.strokes, 'stroke').map(stroke => {
      const sid = unique(stroke.id, strokeIds, 'stroke id');
      const knots = list(stroke.knots, 2, LIMITS.knots, 'knot');
      knotCount += knots.length;
      if (knotCount > LIMITS.knots || strokeIds.size > LIMITS.strokes) {
        throw new RangeError('Drawing exceeds the plate cutter capacity');
      }
      if (typeof stroke.closed !== 'boolean') {
        throw new TypeError('Missing path closure');
      }
      return {
        id: sid,
        closed: stroke.closed,
        width: finite(stroke.width, 'tool diameter', 0.1, 48),
        knots: knots.map(normalizeKnot),
      };
    });
    return {
      id,
      label: name(layer.label, 'plate name'),
      ink: layer.ink.toLowerCase(),
      visible: layer.visible,
      strokes,
    };
  });
  const width = finite(raw.width, 'sheet width', 16, 8192);
  const height = finite(raw.height, 'sheet height', 16, 8192);
  return {
    id: name(raw.id, 'drawing id'),
    title: name(raw.title, 'drawing title'),
    width,
    height,
    margin: finite(raw.margin ?? 0, 'trim margin', 0, Math.min(width, height) / 3),
    layers,
  };
}

export function findLayer(drawing, layerId) {
  const layer = drawing.layers.find(item => item.id === layerId);
  if (!layer) {
    throw new RangeError('Unknown plate: ' + layerId);
  }
  return layer;
}

export function countDrawing(drawing) {
  let strokes = 0;
  let segments = 0;
  let visible = 0;
  for (const layer of drawing.layers) {
    if (!layer.visible) continue;
    visible++;
    strokes += layer.strokes.length;
    for (const stroke of layer.strokes) {
      segments += stroke.knots.length - (stroke.closed ? 0 : 1);
    }
  }
  return { visible, strokes, segments };
}
