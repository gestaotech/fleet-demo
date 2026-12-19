const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('adicionar e remover peças preserva os botões, os campos preenchidos e o foco', () => {

  const globalEvents = {};
  const microtasks = [];
  const control = (textContent = '', local = false) => ({
    textContent, disabled: false, value: '', events: {}, isConnected: true,
    tagName: 'BUTTON', type: 'button', attrs: new Map(local ? [['data-local-action', '']] : []),
    addEventListener(type, handler) { this.events[type] = handler; },
    closest() { return this; },
    hasAttribute(name) { return this.attrs.has(name); },
    getAttribute(name) { return this.attrs.get(name) ?? null; },
    setAttribute(name, value) { this.attrs.set(name, value); },
    removeAttribute(name) { this.attrs.delete(name); },
    click() {
      if (this.disabled) return;
      let stopped = false;
      globalEvents.click?.({ target: this, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
      if (!stopped) this.events.click?.();
      while (microtasks.length) microtasks.shift()();
    },
  });
  const add = control('+ Adicionar outra peça');
  const submit = control('Registrar entrada');
  const errors = control();
  const rows = [];
  const items = {
    children: rows,
    appendChild(row) { rows.push(row); },
    querySelectorAll(selector) {
      assert.equal(selector, '.entry-item-row');
      return rows.slice();
    },
  };
  const form = {
    querySelector(selector) {
      return { '#entry-items': items, '#add-entry-item': add,
        'button[type="submit"]': submit, '#form-errors': errors }[selector];
    },
    addEventListener() {},
  };
  const main = { innerHTML: '', querySelector: () => form };
  const document = {
    addEventListener(type, handler) { globalEvents[type] = handler; },
    createElement() {
      const wrapper = {};
      Object.defineProperty(wrapper, 'innerHTML', {
        set(html) {
          const number = control();
          const remove = control('Remover peça', /<button[^>]*data-remove-entry[^>]*data-local-action/.test(html));
          const select = control();
          const price = control();
          const row = {
            html, number, removeButton: remove, select, price,
            remove() { rows.splice(rows.indexOf(row), 1); },
            querySelector(selector) {
              if (selector === 'input[data-search-for]') {
                throw new Error('A inclusão não deve transferir o foco para outro campo.');
              }
              return { '[data-entry-number]': number, '[data-remove-entry]': remove,
                'input[type="hidden"]': select, '[name="valorUnitario"]': price }[selector];
            },
          };
          wrapper.firstElementChild = row;
        },
      });
      return wrapper;
    },
  };
  const sandbox = { document, queueMicrotask: fn => microtasks.push(fn), Utils: { todayIso: () => '2026-12-19' },
    UI: { pageHeader: () => '', searchField: (_kind, _state, opts) => opts.id,
      bindSearchFields: () => () => {} } };
  vm.createContext(sandbox);
  const source = fs.readFileSync(path.join(__dirname, '../../js/modules/warehouse.js'), 'utf8');
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js/api.js'), 'utf8'), sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext('WarehouseScreens', sandbox).entryForm(main, {}, { state: {} });
  // Use o atributo presente no HTML real, como faria o navegador.
  assert.match(main.innerHTML, /<button[^>]*id="add-entry-item"[^>]*data-local-action/);
  add.attrs.set('data-local-action', '');
  const addHandler = add.events.click;
  add.events.click = () => {
    assert.equal(add.textContent, '+ Adicionar outra peça');
    assert.equal(add.disabled, false);
    assert.equal(add.getAttribute('aria-busy'), null);
    addHandler();
  };
  // A ação fica antes dos itens, de modo que a inclusão não a desloque.
  assert.ok(main.innerHTML.indexOf('id="add-entry-item"') < main.innerHTML.indexOf('id="entry-items"'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].removeButton.disabled, true);
  const first = rows[0];
  first.select.value = 'PEC-001';
  first.price.value = '12,50';
  add.click();
  add.click();
  assert.equal(rows.length, 3);
  assert.equal(rows[0], first);
  assert.equal(first.select.value, 'PEC-001');
  assert.equal(first.price.value, '12,50');
  assert.equal(add.textContent, '+ Adicionar outra peça');
  assert.equal(submit.textContent, 'Registrar entrada');
  assert.equal(rows[2].number.textContent, 3);
  assert.match(rows[2].html, /entry-peca-2/);
  const remove = rows[1].removeButton;
  assert.equal(remove.hasAttribute('data-local-action'), true);
  remove.click();
  assert.equal(remove.textContent, 'Remover peça');
  assert.equal(add.textContent, '+ Adicionar outra peça');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].number.textContent, 2);
  assert.equal(submit.textContent, 'Registrar entrada');
});
