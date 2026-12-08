function petal(cx, cy, rx, ry, lobes, amplitude, phase, count) {
  const knots = [];
  const step = 2 * Math.PI / count;
  for (let i = 0; i < count; i++) {
    const angle = i * step;
    const wave = lobes * angle + phase;
    const radius = 1 + amplitude * Math.cos(wave);
    const derivative = -amplitude * lobes * Math.sin(wave);
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const tx = rx * (derivative * cos - radius * sin) * step / 3;
    const ty = ry * (derivative * sin + radius * cos) * step / 3;
    knots.push({
      x: cx + rx * radius * cos,
      y: cy + ry * radius * sin,
      inX: -tx,
      inY: -ty,
      outX: tx,
      outY: ty,
      pressure: 0.85 + 0.15 * Math.cos(angle * 2),
    });
  }
  return knots;
}

const inks = [
  { id: 'ochre', label: 'Ochre • contour', ink: '#bd663a' },
  { id: 'lake', label: 'Lake • overprint', ink: '#396778' },
  { id: 'moss', label: 'Moss • register', ink: '#638062' },
  { id: 'carbon', label: 'Carbon • keyline', ink: '#30393a' },
];

export function rosetteSheet(dense = false) {
  const layers = inks.map((ink, plate) => {
    const strokes = [];
    const repeats = dense ? 60 : 5;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        for (let ring = 0; ring < repeats; ring++) {
          const scale = (6 + plate + ring / repeats * 4) / 12;
          const phase = plate * Math.PI / 7 + row * 0.4;
          strokes.push({
            id: [ink.id, row, col, ring].join('-'),
            closed: true,
            width: dense ? 0.32 : 0.95,
            knots: petal(
              104 + col * 155, 83 + row * 136,
              59 * scale, 48 * scale,
              5 + col, 0.13, phase, dense ? 36 : 16,
            ),
          });
        }
      }
    }
    return { ...ink, visible: true, strokes };
  });
  return {
    id: dense ? 'loom-dense' : 'loom',
    title: dense ? 'Rosette / engraving stock' : 'Rosette / wrapping stock',
    width: 520,
    height: 304,
    margin: 8,
    layers,
  };
}

export function registerSheet() {
  const makeLine = (id, a, b, width) => ({
    id,
    closed: false,
    width,
    knots: [
      { x: a[0], y: a[1], outX: (b[0] - a[0]) / 3, outY: (b[1] - a[1]) / 3 },
      { x: b[0], y: b[1], inX: (a[0] - b[0]) / 3, inY: (a[1] - b[1]) / 3 },
    ],
  });
  return {
    id: 'register',
    title: 'Register / crossing strips',
    width: 160,
    height: 100,
    margin: 5,
    layers: [
      {
        ...inks[0], visible: true,
        strokes: [makeLine('horizontal', [18, 50], [142, 50], 3)],
      },
      {
        ...inks[1], visible: true,
        strokes: [makeLine('upright', [80, 16], [80, 84], 2)],
      },
    ],
  };
}

export function loadSample(key) {
  if (key === 'register') return registerSheet();
  if (key === 'engraving') return rosetteSheet(true);
  if (key === 'wrapping') return rosetteSheet();
  throw new RangeError('Unknown drawing sample: ' + key);
}
