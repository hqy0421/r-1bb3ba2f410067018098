export class SheetCamera {
  constructor() {
    this.factor = 1;
    this.dx = 0;
    this.dy = 0;
    this.width = 640;
    this.height = 430;
    this.sheetWidth = 520;
    this.sheetHeight = 304;
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.constrain();
  }

  paper(width, height) {
    if (this.sheetWidth === width && this.sheetHeight === height) return;
    this.sheetWidth = width;
    this.sheetHeight = height;
    this.reset();
  }

  reset() {
    this.dx = 0;
    this.dy = 0;
    this.factor = 1;
  }

  get baseScale() {
    const gutter = Math.min(32, this.width / 10, this.height / 10);
    return Math.min(
      (this.width - 2 * gutter) / this.sheetWidth,
      (this.height - 2 * gutter) / this.sheetHeight,
    );
  }

  get scale() {
    return this.baseScale * this.factor;
  }

  get origin() {
    return {
      x: (this.width - this.scale * this.sheetWidth) / 2 + this.dx,
      y: (this.height - this.scale * this.sheetHeight) / 2 + this.dy,
    };
  }

  constrain() {
    const limitX = Math.max(0, (this.width + this.sheetWidth * this.scale) / 2 - 24);
    const limitY = Math.max(0, (this.height + this.sheetHeight * this.scale) / 2 - 24);
    this.dx = Math.max(-limitX, Math.min(limitX, this.dx));
    this.dy = Math.max(-limitY, Math.min(limitY, this.dy));
  }

  map(x, y) {
    const origin = this.origin;
    return {
      x: origin.x + x * this.scale,
      y: origin.y + y * this.scale,
    };
  }

  unmap(x, y) {
    const origin = this.origin;
    return {
      x: (x - origin.x) / this.scale,
      y: (y - origin.y) / this.scale,
    };
  }

  zoom(factor, x = this.width / 2, y = this.height / 2) {
    const focus = this.unmap(x, y);
    this.factor = Math.max(0.5, Math.min(12, this.factor * factor));
    const next = this.map(focus.x, focus.y);
    this.pan(x - next.x, y - next.y);
  }

  pan(dx, dy) {
    this.dx += dx;
    this.dy += dy;
    this.constrain();
  }

  grid() {
    const target = 56 / this.scale;
    const unit = 10 ** Math.floor(Math.log10(target));
    if (target < 2 * unit) return 2 * unit;
    if (target < 5 * unit) return 5 * unit;
    return 10 * unit;
  }
}
