import { drawingName, drawingText, readDrawing } from '../artwork/interchange.js';
import { action, button, download, field, line, tag } from './widgets.js';

export class DrawingFiles {
  constructor(desk, notice, opened) {
    this.desk = desk;
    this.opened = opened;
    this.input = tag('input');
    this.input.type = 'file';
    this.input.accept = '.json,application/json';
    this.open = button('Open drawing file', action(notice, () => this.load()));
    this.save = button('Save drawing file', action(notice, () => this.export()));
    this.choose = field('Local drawing file', this.input);
    this.label = tag('p', '', 'secondary');
    this.root = tag('details');
    this.root.append(tag('summary', 'Drawing files'), this.choose, line(this.open, this.save), this.label);
  }

  export() {
    const { document } = this.desk;
    download(drawingName(document), drawingText(document), 'application/json');
  }

  async load() {
    const file = this.input.files[0];
    if (!file) throw new Error('Choose a drawing file before opening');
    const revision = this.desk.revision;
    this.open.disabled = true;
    this.input.disabled = true;
    try {
      const drawing = await readDrawing(file);
      if (revision !== this.desk.revision) {
        throw new Error('Drawing changed while the file was being read. Select Open again.');
      }
      this.desk.replace(drawing);
      this.label.textContent = file.name;
      this.input.value = '';
      this.opened();
    } finally {
      this.open.disabled = false;
      this.input.disabled = false;
    }
  }

  openSample() {
    this.input.value = '';
    this.label.textContent = '';
  }
}
