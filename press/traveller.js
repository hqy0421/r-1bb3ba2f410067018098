export function ticketText(entry) {
  const { program } = entry;
  const lines = [
    'WORKERCURVE / CUT TRAVELLER',
    'Ticket ' + entry.number,
    program.title,
    'Drawing ' + program.drawingId + '   revision ' + program.revision,
    'Grade ' + program.quality,
    'Ticket state ' + entry.state,
    '',
    'Station setup',
    'Feed ' + program.settings.cutSpeed + ' mm/s',
    'Rapid ' + program.settings.travelSpeed + ' mm/s',
    'Tool change ' + program.settings.toolTime + ' s',
    'Z movement ' + program.settings.liftTime + ' s',
    '',
    'Plate sequence',
  ];
  for (const [i, plate] of program.byPlate.entries()) {
    lines.push([
      String(i + 1).padStart(2, '0'),
      plate.plate,
      plate.strokes + ' paths',
      plate.cut.toFixed(2) + ' mm cut',
      plate.travel.toFixed(2) + ' mm travel',
      plate.seconds.toFixed(2) + ' s',
    ].join('  '));
  }
  lines.push(
    '',
    'Total cut ' + program.cut.toFixed(3) + ' mm',
    'Rapid travel ' + program.travel.toFixed(3) + ' mm',
    'Machine time ' + program.seconds.toFixed(2) + ' s',
  );
  return lines.join('\n') + '\n';
}

export function contourFile(entry) {
  const { program } = entry;
  const segments = [];
  for (const event of program.events) {
    if (event.kind !== 'cut') continue;
    const plate = program.proof.plates.find(layer => layer.layerId === event.plate);
    const begin = plate.offsets[event.pathIndex];
    const end = plate.offsets[event.pathIndex + 1];
    const points = [];
    for (let i = begin; i < end; i++) {
      const offset = i * 4;
      points.push([
        Number(plate.samples[offset].toFixed(4)),
        Number(plate.samples[offset + 1].toFixed(4)),
        Number((2 * plate.samples[offset + 2]).toFixed(4)),
      ]);
    }
    segments.push({
      plate: event.plate,
      ink: event.ink,
      stroke: event.stroke,
      closed: plate.paths[event.pathIndex].closed,
      points,
    });
  }
  return {
    format: 'workercurve.cut/1',
    units: 'mm',
    ticket: entry.number,
    drawing: program.drawingId,
    revision: program.revision,
    grade: program.quality,
    width: program.proof.width,
    height: program.proof.height,
    columns: ['x', 'y', 'width'],
    cuts: segments,
  };
}
