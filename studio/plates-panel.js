import { findLayer, countDrawing } from '../artwork/document.js';
import { alignToTrim, knotExtent, registerPlate } from '../artwork/registration.js';
import { DrawingFiles } from './drawing-files.js';
import {
  action, button, choice, dataGrid, details, field, format, group, line, numeric, tag,
} from './widgets.js';

export class PlatesPanel {
  constructor(session, notice) {
    this.session = session;
    this.guard = run => action(notice, run);
    const { desk } = session;
    this.files = new DrawingFiles(desk, notice, () => {
      this.sample.value = 'local';
      this.resetRegistration();
    });
    this.sample = choice([
      ['wrapping', 'Rosette / wrapping stock'],
      ['engraving', 'Rosette / engraving stock'],
      ['register', 'Register / crossing strips'],
      ['local', 'Local drawing file'],
    ], 'wrapping', this.guard(key => {
      if (key === 'local') return;
      session.sample(key);
      this.files.openSample();
      this.resetRegistration();
    }));
    this.sample.id = 'drawing-sample';
    this.sample.lastElementChild.disabled = true;
    this.stock = tag('p', '', 'secondary');
    this.layerList = tag('div', undefined, 'plates');
    this.history = tag('p', '', 'secondary');
    this.undo = button('Undo', this.guard(() => desk.undo()));
    this.redo = button('Redo', this.guard(() => desk.redo()));
    this.layerName = tag('strong');
    this.layerInfo = tag('p', '', 'secondary');
    this.move = numeric(2, 0.1, 500, 0.1);
    const shift = (dx, dy) => this.guard(() => {
      const step = this.move.valueAsNumber;
      if (!Number.isFinite(step) || step <= 0 || step > 500) {
        throw new Error('Enter a movement in millimetres');
      }
      desk.move(dx * step, dy * step);
    });
    this.up = button('Raise plate', this.guard(() => desk.reorder(1)));
    this.down = button('Lower plate', this.guard(() => desk.reorder(-1)));
    this.visibility = button('Hide plate', this.guard(() => desk.toggle()));
    this.diameter = numeric(1, 0.1, 48, 0.05);
    this.diameter.addEventListener('change', this.guard(() => desk.setWidth(this.diameter.valueAsNumber)));
    this.offsetX = numeric(0, -8192, 8192, 0.1);
    this.offsetY = numeric(0, -8192, 8192, 0.1);
    this.rotation = numeric(0, -360, 360, 0.1);
    this.scale = numeric(1, 0.01, 16, 0.01);
    this.origin = choice([['plate', 'Plate centre'], ['sheet', 'Sheet centre']], 'plate', () => {});
    this.edge = choice([
      ['center', 'Centre on stock'],
      ['left', 'Left trim'],
      ['right', 'Right trim'],
      ['top', 'Top trim'],
      ['bottom', 'Bottom trim'],
    ], 'center', () => {});
    this.stats = tag('div');
    this.root = tag('aside', undefined, 'rail');
    this.root.append(
      group('Stock', field('Drawing sample', this.sample), this.stock, line(this.undo, this.redo), this.history,
        this.files.root),
      group('Plates', this.layerList),
      group(
        'Registration', this.layerName, this.layerInfo,
        field('Nudge step (mm)', this.move),
        line(
          button('←', shift(-1, 0)),
          button('↑', shift(0, -1)),
          button('↓', shift(0, 1)),
          button('→', shift(1, 0)),
        ),
        field('Cutter diameter (mm)', this.diameter),
        line(this.down, this.up, this.visibility),
        details(
          'Transform plate',
          field('Horizontal shift (mm)', this.offsetX),
          field('Vertical shift (mm)', this.offsetY),
          field('Rotation (°)', this.rotation),
          field('Scale', this.scale),
          field('About', this.origin),
          button('Apply transform', this.guard(() => this.applyRegistration())),
        ),
        details('Align knot extent', field('Target', this.edge),
          button('Align plate', this.guard(() => alignToTrim(desk, this.edge.value)))),
        details('Knot extent', this.stats),
      ),
    );
  }

  resetRegistration() {
    this.offsetX.value = '0';
    this.offsetY.value = '0';
    this.rotation.value = '0';
    this.scale.value = '1';
  }

  applyRegistration() {
    if (![this.offsetX, this.offsetY, this.rotation, this.scale].every(input => input.checkValidity())) {
      throw new Error('Check the transform entries');
    }
    registerPlate(this.session.desk, {
      x: this.offsetX.valueAsNumber,
      y: this.offsetY.valueAsNumber,
      degrees: this.rotation.valueAsNumber,
      scale: this.scale.valueAsNumber,
      anchor: this.origin.value,
    });
    this.resetRegistration();
  }

  paint() {
    const { desk } = this.session;
    const drawing = desk.document;
    const counts = countDrawing(drawing);
    const plate = findLayer(drawing, desk.selected);
    const index = drawing.layers.indexOf(plate);
    this.stock.textContent = [
      drawing.width + ' × ' + drawing.height + ' mm',
      drawing.margin + ' mm trim',
      counts.visible + ' visible · ' + counts.strokes + ' paths',
    ].join(' / ');
    const buttons = [...drawing.layers].reverse().map(layer => {
      const item = button(layer.label, () => desk.select(layer.id), 'plate');
      item.dataset.plateId = layer.id;
      item.setAttribute('aria-pressed', String(layer === plate));
      const chip = tag('span', undefined, 'swatch');
      chip.style.backgroundColor = layer.ink;
      item.prepend(chip);
      item.append(tag('small', layer.visible ? String(layer.strokes.length) : 'Hidden'));
      return item;
    });
    this.layerList.replaceChildren(...buttons);
    this.layerName.textContent = plate.label;
    this.layerInfo.textContent = (index + 1) + ' from bottom · ' +
      plate.strokes.length + ' paths' + (plate.visible ? '' : ' · Hidden');
    this.visibility.textContent = plate.visible ? 'Hide plate' : 'Show plate';
    this.up.disabled = index === drawing.layers.length - 1;
    this.down.disabled = index === 0;
    if (this.diameter !== document.activeElement) this.diameter.value = String(plate.strokes[0].width);
    this.undo.disabled = !desk.past.length;
    this.redo.disabled = !desk.future.length;
    this.undo.title = desk.past.at(-1)?.label ?? '';
    this.redo.title = desk.future.at(-1)?.label ?? '';
    this.history.textContent = 'Revision ' + desk.revision;
    const bounds = knotExtent(plate);
    this.stats.replaceChildren(dataGrid(['Side', 'mm'], [
      ['Left', format(bounds.left, 2)],
      ['Top', format(bounds.top, 2)],
      ['Right', format(bounds.right, 2)],
      ['Bottom', format(bounds.bottom, 2)],
    ]));
  }
}
