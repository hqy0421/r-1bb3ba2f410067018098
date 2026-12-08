import { SheetCamera } from './camera.js';

function draftPath(ctx, stroke) {
  const knots = stroke.knots;
  ctx.beginPath();
  ctx.moveTo(knots[0].x, knots[0].y);
  const count = knots.length - (stroke.closed ? 0 : 1);
  for (let i = 0; i < count; i++) {
    const a = knots[i];
    const b = knots[(i + 1) % knots.length];
    ctx.bezierCurveTo(
      a.x + a.outX, a.y + a.outY,
      b.x + b.inX, b.y + b.inY,
      b.x, b.y,
    );
  }
  ctx.lineWidth = stroke.width;
  ctx.stroke();
}

function tracedPath(ctx, plate, index, camera) {
  const data = plate.samples;
  const from = plate.offsets[index] * 4;
  const end = plate.offsets[index + 1] * 4;
  const stride = Math.max(1, Math.floor((end - from) / (4 * 1800 * camera.factor))) * 4;
  ctx.beginPath();
  ctx.moveTo(data[from], data[from + 1]);
  for (let i = from + stride; i < end; i += stride) {
    ctx.lineTo(data[i], data[i + 1]);
  }
  ctx.lineTo(data[end - 4], data[end - 3]);
  ctx.lineWidth = plate.paths[index].width;
  ctx.stroke();
}

function drawGrid(ctx, sheet, camera) {
  const grid = camera.grid();
  const a = camera.unmap(0, 0);
  const b = camera.unmap(camera.width, camera.height);
  const right = Math.min(sheet.width, b.x);
  const bottom = Math.min(sheet.height, b.y);
  ctx.strokeStyle = '#dbdcd5';
  ctx.beginPath();
  for (let x = Math.ceil(Math.max(0, a.x) / grid) * grid; x <= right; x += grid) {
    ctx.moveTo(x, Math.max(0, a.y));
    ctx.lineTo(x, bottom);
  }
  for (let y = Math.ceil(Math.max(0, a.y) / grid) * grid; y <= bottom; y += grid) {
    ctx.moveTo(Math.max(0, a.x), y);
    ctx.lineTo(right, y);
  }
  ctx.lineWidth = 0.65 / camera.scale;
  ctx.stroke();
}

function drawTrim(ctx, sheet, scale) {
  const m = sheet.margin;
  ctx.strokeStyle = '#ba8f78';
  ctx.lineWidth = 1 / scale;
  ctx.setLineDash([4 / scale, 3 / scale]);
  ctx.strokeRect(m, m, sheet.width - 2 * m, sheet.height - 2 * m);
  ctx.setLineDash([]);
}

function crosshair(ctx, x, y, scale, color) {
  const arm = 9 / scale;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4 / scale;
  ctx.beginPath();
  ctx.arc(x, y, arm / 2, 0, Math.PI * 2);
  ctx.moveTo(x - arm, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x, y - arm);
  ctx.lineTo(x, y + arm);
  ctx.stroke();
}

export class SheetBoard {
  constructor(canvas, session, notice) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.session = session;
    this.notice = notice;
    this.camera = new SheetCamera();
    this.gridVisible = true;
    this.drag = null;
    this.queued = false;
    this.mode = 'edit';
    this.head = null;
    this.resize = new ResizeObserver(() => this.invalidate());
    this.resize.observe(canvas);
    canvas.addEventListener('pointerdown', event => this.down(event));
    canvas.addEventListener('pointermove', event => this.move(event));
    canvas.addEventListener('pointerup', event => this.up(event));
    canvas.addEventListener('pointercancel', () => { this.drag = null; });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const point = this.local(event);
      this.camera.zoom(Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) / 400), point.x, point.y);
      this.invalidate();
    }, { passive: false });
  }

  local(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  down(event) {
    if (event.button !== 0) return;
    const start = this.local(event);
    this.drag = { start, last: start, moved: false, pointer: event.pointerId };
    this.canvas.setPointerCapture(event.pointerId);
  }

  move(event) {
    if (this.drag?.pointer !== event.pointerId) return;
    const point = this.local(event);
    const { last, start } = this.drag;
    if (!this.drag.moved && Math.hypot(point.x - start.x, point.y - start.y) < 3) return;
    this.drag.moved = true;
    this.camera.pan(point.x - last.x, point.y - last.y);
    this.drag.last = point;
    this.invalidate();
  }

  up(event) {
    if (this.drag?.pointer !== event.pointerId) return;
    const moved = this.drag.moved;
    this.drag = null;
    if (moved || this.mode === 'ticket') return;
    const local = this.local(event);
    const point = this.camera.unmap(local.x, local.y);
    try {
      this.session.probe(point.x, point.y, 3 / this.camera.scale);
    } catch (error) {
      this.notice(error.message);
    }
  }

  ticket(entry, head) {
    this.mode = entry ? 'ticket' : 'edit';
    this.ticketProof = entry?.program.proof ?? null;
    this.head = head;
    this.invalidate();
  }

  invalidate() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.paint();
    });
  }

  paint() {
    const { canvas, camera, ctx, session } = this;
    const proof = this.mode === 'ticket' ? this.ticketProof : session.proof;
    const sheet = proof ?? session.desk.document;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const density = Math.min(devicePixelRatio || 1, 3);
    camera.paper(sheet.width, sheet.height);
    camera.resize(width, height);
    const px = Math.round(width * density);
    const py = Math.round(height * density);
    if (canvas.width !== px || canvas.height !== py) {
      canvas.width = px;
      canvas.height = py;
    }
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.fillStyle = '#e6e7e0';
    ctx.fillRect(0, 0, width, height);
    const origin = camera.origin;
    ctx.translate(origin.x, origin.y);
    ctx.scale(camera.scale, camera.scale);
    ctx.fillStyle = '#fbfaf5';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    if (this.gridVisible) drawGrid(ctx, sheet, camera);
    drawTrim(ctx, sheet, camera.scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (proof) {
      for (const plate of proof.plates) {
        ctx.strokeStyle = plate.ink;
        for (let i = 0; i < plate.paths.length; i++) tracedPath(ctx, plate, i, camera);
      }
    } else {
      for (const layer of sheet.layers) {
        if (!layer.visible) continue;
        ctx.strokeStyle = layer.ink;
        for (const stroke of layer.strokes) draftPath(ctx, stroke);
      }
    }
    const marker = this.mode === 'ticket' ? this.head : session.pick;
    if (marker) crosshair(ctx, marker.x, marker.y, camera.scale, '#a12929');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
