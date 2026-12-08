const TOLERANCE = 0.000001;

function comparePath(left, right) {
  if (left.id !== right.id || left.closed !== right.closed) return 'Path directory differs';
  if (!Number.isFinite(left.width) || Math.abs(left.width - right.width) > TOLERANCE) {
    return 'Path tool width differs';
  }
  for (const key of ['length', 'swept', 'signedArea', 'minimumRadius', 'maximumRadius']) {
    if (!Number.isFinite(left[key]) || Math.abs(left[key] - right[key]) > TOLERANCE) {
      return 'Path measurement differs (' + key + ')';
    }
  }
  return null;
}

export function comparePlateResult(left, right) {
  if (left.layerId !== right.layerId || left.ink !== right.ink) {
    return 'Plate identity differs';
  }
  if (left.samples.length !== right.samples.length || left.paths.length !== right.paths.length ||
      left.offsets.length !== right.offsets.length) {
    return 'Sample directory size differs';
  }
  for (let i = 0; i < left.offsets.length; i++) {
    if (left.offsets[i] !== right.offsets[i]) return 'Path boundaries differ';
  }
  for (let i = 0; i < left.paths.length; i++) {
    const problem = comparePath(left.paths[i], right.paths[i]);
    if (problem) return left.paths[i].id + ': ' + problem;
  }
  for (let i = 0; i < left.samples.length; i++) {
    const difference = Math.abs(left.samples[i] - right.samples[i]);
    if (!Number.isFinite(difference) || difference > TOLERANCE) {
      return 'Sample ' + Math.floor(i / 4) + ' differs';
    }
  }
  return null;
}

export function compareProofs(left, right) {
  if (left.drawingId !== right.drawingId || left.revision !== right.revision ||
      left.quality !== right.quality || left.plates.length !== right.plates.length) {
    return {
      ok: false,
      reason: 'Tracings describe different drawing revisions, grades or plate sets',
      samples: 0,
      plates: [],
    };
  }
  let samples = 0;
  const plates = [];
  for (let index = 0; index < left.plates.length; index++) {
    const a = left.plates[index];
    const b = right.plates[index];
    const reason = comparePlateResult(a, b);
    const count = a.offsets.at(-1);
    if (!reason) samples += count;
    plates.push({ id: a.layerId, samples: count, reason });
  }
  const failure = plates.find(plate => plate.reason);
  return {
    ok: !failure,
    reason: failure
      ? failure.id + ': ' + failure.reason
      : 'Both lanes agree on the sampled toolpath',
    samples,
    plates,
  };
}
