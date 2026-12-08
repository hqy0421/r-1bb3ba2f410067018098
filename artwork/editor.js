import { LIMITS, findLayer, normalizeDocument } from './document.js';

function lockTree(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      lockTree(value);
    }
  }
  return Object.freeze(obj);
}

export class DrawingDesk {
  constructor(raw) {
    this.document = lockTree(normalizeDocument(raw));
    this.revision = 1;
    this.selected = this.document.layers[0].id;
    this.past = [];
    this.future = [];
    this.listeners = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(type, detail) {
    for (const listener of this.listeners) {
      listener({ type, detail, revision: this.revision });
    }
  }

  select(id) {
    findLayer(this.document, id);
    if (this.selected === id) return;
    this.selected = id;
    this.notify('selection', id);
  }

  install(next, label) {
    this.document = next;
    if (!next.layers.some(layer => layer.id === this.selected)) {
      this.selected = next.layers[0].id;
    }
    this.revision++;
    this.notify('revision', label);
    return this.revision;
  }

  change(label, edit) {
    const draft = structuredClone(this.document);
    edit(draft);
    const checked = lockTree(normalizeDocument(draft));
    this.past.push({ document: this.document, label });
    if (this.past.length > LIMITS.history) {
      this.past.shift();
    }
    this.future.length = 0;
    return this.install(checked, label);
  }

  move(dx, dy) {
    if (dx === 0 && dy === 0) return this.revision;
    return this.change('Translate plate', draft => {
      const layer = findLayer(draft, this.selected);
      for (const stroke of layer.strokes) {
        for (const knot of stroke.knots) {
          knot.x += dx;
          knot.y += dy;
        }
      }
    });
  }

  setWidth(width) {
    return this.change('Set cutter width', draft => {
      for (const stroke of findLayer(draft, this.selected).strokes) {
        stroke.width = width;
      }
    });
  }

  toggle() {
    return this.change('Toggle plate visibility', draft => {
      const layer = findLayer(draft, this.selected);
      layer.visible = !layer.visible;
    });
  }

  reorder(direction) {
    if (direction !== -1 && direction !== 1) {
      throw new RangeError('Plate order step must be one');
    }
    const at = this.document.layers.findIndex(layer => layer.id === this.selected);
    const to = at + direction;
    if (to < 0 || to >= this.document.layers.length) return this.revision;
    return this.change('Change stacking order', draft => {
      const [layer] = draft.layers.splice(at, 1);
      draft.layers.splice(to, 0, layer);
    });
  }

  replace(raw) {
    const next = lockTree(normalizeDocument(raw));
    this.past.length = 0;
    this.future.length = 0;
    this.selected = next.layers[0].id;
    return this.install(next, 'Open drawing');
  }

  travel(from, to, prefix) {
    const entry = from.pop();
    if (!entry) return false;
    to.push({ document: this.document, label: entry.label });
    this.install(entry.document, prefix + entry.label);
    return true;
  }

  undo() {
    return this.travel(this.past, this.future, 'Undo ');
  }

  redo() {
    return this.travel(this.future, this.past, 'Redo ');
  }
}
