"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { merge } = require("../../js/core/concurrency");

test("concilia inclusões simultâneas de registros diferentes", () => {
  const base = { abastecimentos: [] };
  const local = { abastecimentos: [{ id: "A", litros: 10 }] };
  const remoto = { abastecimentos: [{ id: "B", litros: 20 }] };
  const resultado = merge(base, local, remoto);
  assert.deepEqual(resultado.conflicts, []);
  assert.deepEqual(resultado.state.abastecimentos, [{ id: "B", litros: 20 }, { id: "A", litros: 10 }]);
});

test("concilia campos diferentes alterados no mesmo registro", () => {
  const base = { veiculos: [{ id: "V1", placa: "ABC1D23", modelo: "Caminhão", km: 100 }] };
  const local = { veiculos: [{ id: "V1", placa: "ABC1D23", modelo: "Caminhão Novo", km: 100 }] };
  const remoto = { veiculos: [{ id: "V1", placa: "ABC1D23", modelo: "Caminhão", km: 150 }] };
  const resultado = merge(base, local, remoto);
  assert.deepEqual(resultado.conflicts, []);
  assert.deepEqual(resultado.state.veiculos[0], { id: "V1", placa: "ABC1D23", modelo: "Caminhão Novo", km: 150 });
});

test("recusa sobrescrita quando duas pessoas alteram o mesmo campo", () => {
  const base = { pecas: [{ id: "P1", descricao: "Filtro", quantidade: 10 }] };
  const local = { pecas: [{ id: "P1", descricao: "Filtro novo", quantidade: 10 }] };
  const remoto = { pecas: [{ id: "P1", descricao: "Filtro alternativo", quantidade: 10 }] };
  const resultado = merge(base, local, remoto);
  assert.deepEqual(resultado.conflicts, ["pecas:P1.descricao"]);
  assert.equal(resultado.state.pecas[0].descricao, "Filtro alternativo");
});

test("preserva exclusões e detecta exclusão concorrente com edição", () => {
  const base = { veiculos: [{ id: "V1", placa: "ABC1D23" }] };
  const excluido = { veiculos: [] };
  const semMudanca = { veiculos: [{ id: "V1", placa: "ABC1D23" }] };
  assert.deepEqual(merge(base, excluido, semMudanca).state.veiculos, []);
  const editado = { veiculos: [{ id: "V1", placa: "XYZ9Z99" }] };
  assert.deepEqual(merge(base, excluido, editado).conflicts, ["veiculos:V1.placa"]);
});

test("concilia parâmetros independentes e detecta conflito no mesmo parâmetro", () => {
  const base = { configuracoes: { alertaTrocaOleoKm: 1000, alertaTrocaOleoDias: 30 } };
  const local = { configuracoes: { alertaTrocaOleoKm: 1500, alertaTrocaOleoDias: 30 } };
  const remoto = { configuracoes: { alertaTrocaOleoKm: 1000, alertaTrocaOleoDias: 45 } };
  assert.deepEqual(merge(base, local, remoto), {
    state: { configuracoes: { alertaTrocaOleoKm: 1500, alertaTrocaOleoDias: 45 } },
    conflicts: [],
  });
});
