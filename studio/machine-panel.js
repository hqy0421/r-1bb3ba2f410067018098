import { classifyMotion, MACHINES, MACHINE_FIELDS, machineProfile } from '../press/machine.js';
import { action, button, choice, dataGrid, details, field, format, line, numeric, tag } from './widgets.js';

export class MachinePanel {
  constructor(session, notice) {
    this.session = session;
    this.guard = run => action(notice, run);
    this.inputs = new Map();
    this.preset = choice([
      ['paper', 'Paper'],
      ['film', 'Film'],
      ['board', 'Board'],
      ['custom', 'Custom'],
    ], 'paper', id => this.usePreset(id));
    this.fields = MACHINE_FIELDS.map(({ key, label, min, max, step }) => {
      const input = numeric(session.machine[key], min, max, step);
      this.inputs.set(key, input);
      input.addEventListener('input', () => this.updatePreset());
      return field(label, input);
    });
    this.apply = button('Apply machine settings', this.guard(() => this.install()));
    this.revert = button('Revert fields', () => this.fill(session.machine));
    this.estimate = tag('div');
    this.state = tag('p', '', 'secondary');
    this.root = details(
      'Machine setup for the next ticket',
      field('Stock profile', this.preset),
      ...this.fields, line(this.apply, this.revert),
      this.state,
      this.estimate,
    );
    this.lastProgram = undefined;
  }

  read() {
    const row = {};
    for (const [key, input] of this.inputs) row[key] = input.valueAsNumber;
    return row;
  }

  updatePreset() {
    this.preset.value = machineProfile(this.read());
  }

  fill(settings) {
    for (const [key, input] of this.inputs) input.value = String(settings[key]);
    this.updatePreset();
  }

  usePreset(id) {
    if (id !== 'custom') this.fill(MACHINES[id]);
  }

  install() {
    for (const input of this.inputs.values()) {
      if (!input.reportValidity()) return;
    }
    this.session.configureMachine(this.read());
  }

  paint() {
    const profile = machineProfile(this.session.machine);
    const clock = this.session.getEstimate();
    this.state.textContent = 'Applied profile · ' + profile;
    if (clock === this.lastProgram) return;
    this.lastProgram = clock;
    if (!clock) {
      this.estimate.replaceChildren(tag('p', 'An approved proof is needed for a cycle estimate.'));
      return;
    }
    const phases = classifyMotion(clock);
    const labels = {
      mount: 'Mount',
      lift: 'Raise',
      lower: 'Lower',
      travel: 'Rapid',
      cut: 'Cut',
    };
    const rows = Object.entries(phases).map(([kind, phase]) => [
      labels[kind],
      phase.count,
      format(phase.seconds, 2),
    ]);
    this.estimate.replaceChildren(
      tag('p', format(clock.seconds, 2) + ' s estimated cycle'),
      dataGrid(['Action', 'Count', 'Seconds'], rows),
    );
  }
}
