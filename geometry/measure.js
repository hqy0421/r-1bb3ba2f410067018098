export function emptyBounds() {
  return {
    left: Infinity,
    top: Infinity,
    right: -Infinity,
    bottom: -Infinity,
  };
}

export function includeDisc(bounds, x, y, radius) {
  bounds.left = Math.min(bounds.left, x - radius);
  bounds.right = Math.max(bounds.right, x + radius);
  bounds.top = Math.min(bounds.top, y - radius);
  bounds.bottom = Math.max(bounds.bottom, y + radius);
}

export function unionBounds(target, source) {
  target.left = Math.min(target.left, source.left);
  target.top = Math.min(target.top, source.top);
  target.right = Math.max(target.right, source.right);
  target.bottom = Math.max(target.bottom, source.bottom);
  return target;
}

export function trimSides(bounds, sheet) {
  const violations = [];
  if (bounds.left < sheet.margin) violations.push('left');
  if (bounds.top < sheet.margin) violations.push('top');
  if (bounds.right > sheet.width - sheet.margin) violations.push('right');
  if (bounds.bottom > sheet.height - sheet.margin) violations.push('bottom');
  return violations;
}

export function overlapsPoint(bounds, x, y, pad) {
  return x >= bounds.left - pad && x <= bounds.right + pad &&
    y >= bounds.top - pad && y <= bounds.bottom + pad;
}

export function projectSegment(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const raw = lengthSq === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / lengthSq;
  const t = Math.max(0, Math.min(1, raw));
  const hitX = ax + dx * t;
  const hitY = ay + dy * t;
  return {
    t,
    x: hitX,
    y: hitY,
    distance: Math.hypot(x - hitX, y - hitY),
  };
}

export class PathMeter {
  constructor() {
    this.bounds = emptyBounds();
    this.previous = null;
    this.length = 0;
    this.swept = 0;
    this.crossSum = 0;
    this.minimumRadius = Infinity;
    this.maximumRadius = 0;
  }

  visit(x, y, radius) {
    includeDisc(this.bounds, x, y, radius);
    this.minimumRadius = Math.min(this.minimumRadius, radius);
    this.maximumRadius = Math.max(this.maximumRadius, radius);
    if (this.previous) {
      const last = this.previous;
      const step = Math.hypot(x - last.x, y - last.y);
      this.length += step;
      this.swept += step * (last.radius + radius);
      this.crossSum += last.x * y - x * last.y;
    }
    this.previous = { x, y, radius };
    return this.length;
  }

  finish(path) {
    return {
      ...path,
      bounds: this.bounds,
      length: this.length,
      swept: this.swept,
      signedArea: path.closed ? this.crossSum / 2 : 0,
      minimumRadius: this.minimumRadius,
      maximumRadius: this.maximumRadius,
    };
  }
}
