import { headAt } from '../press/transport.js';
import { contourFile, ticketText } from '../press/traveller.js';
import { MachinePanel } from './machine-panel.js';
import { action, button, dataGrid, details, download, field, format, group, line, tag } from './widgets.js';

function ticketTitle(entry) {
  return '#' + entry.number + '  /  ' + entry.title + '  /  r' + entry.revision;
}

export class PressPanel {
  constructor(session, board, notice) {
    this.session = session;
    this.board = board;
    this.guard = run => action(notice, run);
    this.machine = new MachinePanel(session, notice);
    this.animation = null;
    this.speed = 12;
    this.preview = false;
    this.release = button('Issue cutting ticket', this.guard(() => this.issue()), 'primary');
    this.release.id = 'issue-ticket';
    this.gate = tag('p', '', 'secondary');
    this.gate.id = 'cut-gate';
    this.tickets = tag('div', undefined, 'tickets');
    this.summary = tag('div');
    this.stage = tag('p', '', 'secondary');
    this.activeTicket = tag('div', undefined, 'cut-controls');
    this.play = button('Simulate cut', this.guard(() => this.toggleAnimation()));
    this.home = button('Return to start', this.guard(() => {
      this.stop();
      this.seek(0);
    }));
    this.skip = button('Go to end', this.guard(() => {
      this.stop();
      this.seek(session.queue.active().program.seconds);
    }));
    this.retire = button('Clear complete ticket', this.guard(() => {
      this.stop();
      session.queue.retire();
      this.paint();
    }));
    this.edit = button('Back to drawing', () => this.showDrawing());
    this.edit.disabled = true;
    this.slider = tag('input');
    this.slider.type = 'range';
    this.slider.step = 'any';
    this.slider.min = '0';
    this.slider.addEventListener('input', this.guard(() => {
      this.stop();
      this.seek(this.slider.valueAsNumber);
    }));
    this.traveller = button('Download traveller', this.guard(() => this.save(false)));
    this.contour = button('Download contours', this.guard(() => this.save(true)));
    this.activeTicket.append(
      field('Machine clock', this.slider),
      this.stage, line(this.play, this.home, this.skip, this.edit),
      line(this.traveller, this.contour, this.retire), details('Tool changes', this.summary),
    );
    this.root = group('Cutting queue', this.release, this.gate, this.tickets, this.activeTicket, this.machine.root);
    this.root.classList.add('press');
  }

  issue() {
    this.stop();
    this.preview = true;
    this.session.release();
    this.paint();
  }

  showDrawing() {
    this.stop();
    this.preview = false;
    this.board.ticket(null, null);
    this.edit.disabled = true;
  }

  switchTicket(number) {
    this.stop();
    this.session.queue.select(number);
    this.preview = true;
    this.paint();
  }

  save(contours) {
    const entry = this.session.queue.active();
    const name = 'workercurve-' + entry.number;
    if (contours) {
      download(name + '.json', JSON.stringify(contourFile(entry)), 'application/json');
    } else {
      download(name + '.txt', ticketText(entry), 'text/plain');
    }
  }

  seek(seconds) {
    this.preview = true;
    const head = this.session.queue.seek(seconds);
    this.paintClock(head);
    return head;
  }

  stop() {
    if (this.animation !== null) cancelAnimationFrame(this.animation);
    this.animation = null;
    this.play.textContent = 'Simulate cut';
  }

  toggleAnimation() {
    if (this.animation !== null) {
      this.stop();
      return;
    }
    const entry = this.session.queue.active();
    const from = entry.state === 'complete' ? 0 : entry.elapsed;
    const started = performance.now();
    const tick = now => {
      const position = this.seek(from + (now - started) / 1000 * this.speed);
      if (position.seconds >= entry.program.seconds) {
        this.stop();
        return;
      }
      this.animation = requestAnimationFrame(tick);
    };
    this.play.textContent = 'Pause simulation';
    this.animation = requestAnimationFrame(tick);
  }

  paintClock(head) {
    const entry = this.session.queue.active();
    this.slider.max = String(entry.program.seconds);
    this.slider.value = String(entry.elapsed);
    this.stage.textContent = format(entry.elapsed, 2) + ' / ' +
      format(entry.program.seconds, 2) + ' s · ' + head.event.kind +
      ' · ' + head.event.plate + ' · ' + entry.state;
    this.retire.disabled = entry.state !== 'complete';
    this.edit.disabled = !this.preview;
    const label = this.tickets.querySelector('button[aria-pressed="true"] small');
    if (label) label.textContent = entry.state;
    if (this.preview) this.board.ticket(entry, head);
  }

  paint() {
    this.machine.paint();
    const gate = this.session.decision();
    const { queue } = this.session;
    this.release.disabled = !gate.ok;
    this.gate.textContent = gate.reason;
    const selected = queue.active();
    const rows = queue.snapshot().map(entry => {
      const item = button(ticketTitle(entry), this.guard(() => this.switchTicket(entry.number)), 'plate');
      item.setAttribute('aria-pressed', String(entry.number === queue.selected));
      item.append(tag('small', entry.state));
      return item;
    });
    this.tickets.replaceChildren(...rows);
    this.activeTicket.hidden = !selected;
    if (!selected) {
      this.showDrawing();
      return;
    }
    this.summary.replaceChildren(dataGrid(['Plate', 'Paths', 'Cut mm', 'Rapid mm', 'Seconds'],
      selected.program.byPlate.map(item => [
        item.plate, item.strokes, format(item.cut), format(item.travel), format(item.seconds),
      ])));
    this.paintClock(headAt(selected.program, selected.elapsed));
  }
}
