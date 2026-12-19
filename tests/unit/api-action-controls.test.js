const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function apiHarness(fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: {} }) })) {
  const handlers = {}, queue = [];
  const document = { cookie: '', addEventListener: (type, fn) => { handlers[type] = fn; } };
  const sandbox = { document, queueMicrotask: fn => queue.push(fn), fetch };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js/api.js'), 'utf8'), sandbox);
  const click = control => {
    let blocked = false;
    handlers.click({ target: control, preventDefault() {}, stopImmediatePropagation() { blocked = true; } });
    return blocked;
  };
  return { api: vm.runInContext('Api', sandbox), click, flush() { while (queue.length) queue.shift()(); } };
}

function control(tagName, text, value, local = false) {
  const attrs = new Map(local ? [['data-local-action', '']] : []);
  return {
    tagName, type: 'button', textContent: text, value, isConnected: true, disabled: false,
    closest() { return this; },
    hasAttribute(name) { return attrs.has(name); },
    getAttribute(name) { return attrs.get(name) ?? null; },
    setAttribute(name, value) { attrs.set(name, value); },
    removeAttribute(name) { attrs.delete(name); },
  };
}

test('a API restaura o texto visível de BUTTON mesmo quando value está vazio ou é diferente', () => {
  const h = apiHarness();
  for (const value of ['', 'acao-interna']) {
    const btn = control('BUTTON', '+ Adicionar outra peça', value);
    assert.equal(h.click(btn), false);
    assert.equal(btn.textContent, 'Aguarde...');
    h.flush();
    assert.equal(btn.textContent, '+ Adicionar outra peça');
    assert.equal(btn.value, value);
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), null);
  }
  const input = control('INPUT', '', 'Salvar');
  h.click(input);
  assert.equal(input.value, 'Aguarde...');
  h.flush();
  assert.equal(input.value, 'Salvar');
});

test('ações locais não ficam ocupadas, mas continuam bloqueadas durante gravações da API', async () => {
  let done;
  const h = apiHarness(() => new Promise(resolve => { done = resolve; }));
  const btn = control('BUTTON', '+ Adicionar outra peça', '', true);
  for (let i = 0; i < 3; i++) {
    assert.equal(h.click(btn), false);
    assert.equal(btn.textContent, '+ Adicionar outra peça');
    assert.equal(btn.disabled, false);
    assert.equal(btn.getAttribute('aria-busy'), null);
    h.flush();
    assert.equal(btn.textContent, '+ Adicionar outra peça');
  }
  const save = h.api.put('/workspace', {});
  assert.equal(h.click(btn), true);
  done({ ok: true, status: 200, json: async () => ({ data: {} }) });
  assert.equal((await save).ok, true);
  assert.equal(h.click(btn), false);
  assert.equal(btn.textContent, '+ Adicionar outra peça');
});
