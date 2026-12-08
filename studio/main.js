import { StudioSession } from './session.js';
import { SheetBoard } from './board.js';
import { PlatesPanel } from './plates-panel.js';
import { RunPanel } from './run-panel.js';
import { PressPanel } from './press-panel.js';
import { button, group, line, tag } from './widgets.js';

export function mountStudio(root) {
  const session = new StudioSession();
  const status = tag('p', '', 'notice');
  status.id = 'studio-notice';
  status.setAttribute('role', 'status');
  const notice = message => { status.textContent = message; };
  const canvas = tag('canvas');
  canvas.setAttribute('aria-label', 'Drawing sheet, click a cut to inspect it');
  const board = new SheetBoard(canvas, session, notice);
  const press = new PressPanel(session, board, notice);
  const plates = new PlatesPanel(session, notice);
  const runs = new RunPanel(session, notice, () => press.showDrawing());
  const sheetLabel = tag('strong');
  const controls = line(
    sheetLabel,
    button('Zoom in', () => { board.camera.zoom(1.25); board.invalidate(); }),
    button('Zoom out', () => { board.camera.zoom(0.8); board.invalidate(); }),
    button('Fit sheet', () => { board.camera.reset(); board.invalidate(); }),
    button('Grid', event => {
      board.gridVisible = !board.gridVisible;
      event.currentTarget.setAttribute('aria-pressed', String(board.gridVisible));
      board.invalidate();
    }),
  );
  controls.lastElementChild.setAttribute('aria-pressed', 'true');
  controls.classList.add('sheet-controls');
  const sheet = group('Drawing sheet', controls, canvas, status);
  sheet.classList.add('sheet');
  const center = tag('div', undefined, 'bench');
  center.append(sheet, press.root);
  root.append(plates.root, center, runs.root);
  const title = document.getElementById('drawing-title');

  function render(topic) {
    if (topic !== 'progress') {
      notice(session.lastMessage);
      title.textContent = session.desk.document.title;
      sheetLabel.textContent = session.desk.document.width + ' × ' + session.desk.document.height + ' mm';
    }
    if (topic === 'revision' || topic === 'selection' || topic === 'initial') {
      plates.paint();
    }
    if (['start', 'finish', 'revision', 'cancel', 'grade', 'key', 'initial', 'ticket',
      'machine', 'preview'].includes(topic)) {
      press.paint();
    }
    if (topic !== 'progress' && topic !== 'mode') board.invalidate();
    runs.paint(topic);
  }

  const onChange = event => render(event.detail);
  session.addEventListener('change', onChange);
  render('initial');
  window.addEventListener('pagehide', event => {
    if (!event.persisted) session.dispose();
  });
  return session;
}

mountStudio(document.getElementById('studio'));
