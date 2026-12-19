const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { loadApp } = require('../helpers/load-app');
const { merge } = require('../../js/core/concurrency');

const app = loadApp();
app.sandbox.crypto = webcrypto;
const W = app.api('Warehouse');
const batch = (overrides = {}) => ({
  data: '2026-12-19',
  responsavel: 'Recebimento',
  observacao: 'NF 123',
  itens: [
    { pecaId: 'PEC-001', quantidade: '2', valorUnitario: '15,90' },
    { pecaId: 'PEC-010', quantidade: '3', valorUnitario: '1.450,00' },
  ],
  ...overrides,
});

test('registra várias entradas com valores, quantidades e histórico individuais', () => {
  const state = app.fresh();
  const balances = ['PEC-001', 'PEC-010'].map(id => W.balance(state, id));
  const catalog = JSON.stringify(state.pecas);
  const count = state.movimentacoes.length;
  const result = W.addEntries(state, batch());
  assert.equal(result.ok, true);
  assert.equal(state.movimentacoes.length, count + 2);
  assert.equal(W.balance(state, 'PEC-001'), balances[0] + 2);
  assert.equal(W.balance(state, 'PEC-010'), balances[1] + 3);
  assert.equal(JSON.stringify(state.pecas), catalog);
  assert.equal(result.value[0].valorUnitario, 15.9);
  assert.equal(result.value[1].valorUnitario, 1450);
  assert.notEqual(result.value[0].id, result.value[1].id);
  for (const movement of result.value) {
    assert.equal(movement.tipo, 'Entrada');
    assert.equal(movement.data, '2026-12-19');
    assert.equal(movement.responsavel, 'Recebimento');
    assert.equal(movement.observacao, 'NF 123');
    assert.ok(W.movementsOf(state, movement.pecaId).some(m => m.id === movement.id));
  }
});

test('lote com peça, quantidade, preço ou dados comuns inválidos não altera nada', () => {
  for (const invalid of [
    batch({ itens: [] }),
    batch({ responsavel: '' }),
    batch({ data: '2026-02-30' }),
    ...[{ pecaId: 'inexistente' }, { quantidade: '0' }, { quantidade: '1.5' }, { valorUnitario: '-1' }, { valorUnitario: '' }].map(change => {
      const data = batch();
      data.itens[1] = { ...data.itens[1], ...change };
      return data;
    }),
  ]) {
    const state = app.fresh();
    const before = JSON.stringify(state);
    const result = W.addEntries(state, invalid);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length);
    assert.equal(JSON.stringify(state), before);
  }
});

test('permite uma única entrada e entradas repetidas da mesma peça com preços diferentes', () => {
  const state = app.fresh();
  const before = W.balance(state, 'PEC-001');
  const item = batch().itens[0];
  assert.equal(W.addEntries(state, batch({ itens: [item] })).ok, true);
  const result = W.addEntries(state, batch({ itens: [item, { ...item, quantidade: '1', valorUnitario: '20' }] }));
  assert.equal(result.ok, true);
  assert.equal(W.balance(state, 'PEC-001'), before + 5);
  assert.equal(result.value[1].valorUnitario, 20);
});

test('entradas de usuários simultâneos são conciliadas sem colisão de IDs', () => {
  const base = app.fresh();
  const local = JSON.parse(JSON.stringify(base));
  const remote = JSON.parse(JSON.stringify(base));
  assert.equal(W.addEntries(local, batch()).ok, true);
  assert.equal(W.addEntries(remote, batch()).ok, true);
  const merged = merge(base, local, remote);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.state.movimentacoes.length, base.movimentacoes.length + 4);
  assert.equal(W.balance(merged.state, 'PEC-001'), W.balance(base, 'PEC-001') + 4);
  assert.equal(W.balance(merged.state, 'PEC-010'), W.balance(base, 'PEC-010') + 6);
});
