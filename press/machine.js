export const MACHINE_FIELDS = Object.freeze([
  { key: 'cutSpeed', label: 'Cut feed (mm/s)', min: 2, max: 160, step: 1 },
  { key: 'travelSpeed', label: 'Rapid feed (mm/s)', min: 2, max: 300, step: 1 },
  { key: 'liftTime', label: 'Raise or lower (s)', min: 0.02, max: 4, step: 0.01 },
  { key: 'toolTime', label: 'Mount plate (s)', min: 0.1, max: 60, step: 0.1 },
]);

export const MACHINES = Object.freeze({
  paper: Object.freeze({ cutSpeed: 42, travelSpeed: 125, liftTime: 0.12, toolTime: 2.5 }),
  film: Object.freeze({ cutSpeed: 65, travelSpeed: 160, liftTime: 0.08, toolTime: 1.8 }),
  board: Object.freeze({ cutSpeed: 24, travelSpeed: 90, liftTime: 0.25, toolTime: 4.2 }),
});

export function validateMachine(raw) {
  const settings = {};
  for (const { key, label, min, max } of MACHINE_FIELDS) {
    const value = raw[key] ?? MACHINES.paper[key];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(label + ' must be between ' + min + ' and ' + max);
    }
    settings[key] = value;
  }
  if (settings.travelSpeed < settings.cutSpeed) {
    throw new RangeError('Rapid feed cannot be slower than cut feed');
  }
  return Object.freeze(settings);
}

export function sameMachine(a, b) {
  return MACHINE_FIELDS.every(({ key }) => a[key] === b[key]);
}

export function machineProfile(raw) {
  for (const [id, settings] of Object.entries(MACHINES)) {
    if (sameMachine(settings, raw)) return id;
  }
  return 'custom';
}

export function classifyMotion(program) {
  const phases = {
    mount: { count: 0, seconds: 0 },
    lift: { count: 0, seconds: 0 },
    lower: { count: 0, seconds: 0 },
    travel: { count: 0, seconds: 0 },
    cut: { count: 0, seconds: 0 },
  };
  for (const event of program.events) {
    const phase = phases[event.kind];
    phase.count++;
    phase.seconds += event.end - event.start;
  }
  return phases;
}
