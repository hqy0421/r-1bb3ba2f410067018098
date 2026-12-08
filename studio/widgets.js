export function tag(type, text, className) {
  const node = document.createElement(type);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label, handle, className) {
  const item = tag('button', label, className);
  item.type = 'button';
  item.addEventListener('click', handle);
  return item;
}

export function choice(options, current, handle) {
  const select = tag('select');
  for (const [value, label] of options) {
    const option = tag('option', label);
    option.value = value;
    select.append(option);
  }
  select.value = current;
  select.addEventListener('change', () => handle(select.value));
  return select;
}

export function numeric(value, min, max, step = 1) {
  const input = tag('input');
  input.type = 'number';
  input.value = String(value);
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  return input;
}

export function field(label, input) {
  const wrap = tag('label', undefined, 'field');
  wrap.append(tag('span', label), input);
  return wrap;
}

export function line(...items) {
  const row = tag('div', undefined, 'row');
  row.append(...items);
  return row;
}

export function group(title, ...items) {
  const wrap = tag('section', undefined, 'group');
  wrap.append(tag('h2', title), ...items);
  return wrap;
}

export function details(title, ...items) {
  const wrap = tag('details');
  wrap.append(tag('summary', title), ...items);
  return wrap;
}

export function dataGrid(headings, rows) {
  const grid = tag('table');
  const header = grid.createTHead().insertRow();
  for (const title of headings) header.append(tag('th', title));
  const body = grid.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const val of row) {
      const cell = tr.insertCell();
      if (val instanceof Node) cell.append(val);
      else cell.textContent = String(val);
    }
  }
  const scroll = tag('div', undefined, 'scroll');
  scroll.append(grid);
  return scroll;
}

export function format(value, digits = 1) {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

export function download(name, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = tag('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function action(notice, run) {
  return async (...args) => {
    try {
      await run(...args);
    } catch (error) {
      if (error.name !== 'AbortError') notice(error.message);
    }
  };
}
