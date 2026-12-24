"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../../js/core/oil.js"), "utf8");

function setup() {
  let sequence = 0;
  const Utils = {
    normalizeText: value => String(value ?? "").trim(),
    parseDecimal(value) { const n = Number(String(value ?? "").trim().replace(",", ".")); return value === "" || value == null || !Number.isFinite(n) ? NaN : n; },
    parseQuantidade(value) { return this.parseDecimal(value); },
    parseInteger(value) { const n = this.parseDecimal(value); return Number.isInteger(n) ? n : NaN; },
    parseMoney(value) { return this.parseDecimal(value); },
    round2(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; },
    formatQuantity: value => String(value),
    isValidDate: value => String(value).length === 10 && String(value)[4] === "-" && String(value)[7] === "-",
    todayIso: () => "2026-12-08",
    addMonths: value => value,
    daysBetween: () => 100,
    nextId(prefix) { sequence += 1; return prefix + String(sequence).padStart(4, "0"); },
    sum(items, selector) { return items.reduce((total, item) => total + selector(item), 0); },
  };
  const Vehicles = {
    find: (state, id) => state.veiculos.find(item => item.id === id) || null,
    isActive: vehicle => Boolean(vehicle && vehicle.situacao === "Ativo"),
    currentKm: () => 1000,
  };
  const Warehouse = {
    findPart: (state, id) => state.pecas.find(item => item.id === id) || null,
    activePart(state, id) { const p = this.findPart(state,id); return p && !p.exclusao ? p : null; },
    balance(state, id) {
      return Utils.round2(state.movimentacoes.reduce((total, movement) => movement.pecaId !== id ? total : total + (movement.tipo === "Entrada" ? movement.quantidade : movement.tipo === "Saida" ? -movement.quantidade : movement.quantidade), 0));
    },
    registerWithdrawal(state, data) {
      const part = this.findPart(state, data.pecaId);
      if (!part || data.quantidade > this.balance(state, data.pecaId)) return { ok: false, errors: ["Saldo insuficiente."] };
      const movement = { id: "MOV" + (state.movimentacoes.length + 1), tipo: "Saida", pecaId: part.id, quantidade: data.quantidade, valorUnitario: part.valorUnitario, data: data.data, veiculoId: data.veiculoId, manutencaoId: data.manutencaoId || null, responsavel: data.responsavel, observacao: data.observacao };
      state.movimentacoes.push(movement);
      return { ok: true, value: movement };
    },
  };
  const Maintenance = { find: (state, id) => state.manutencoes.find(item => item.id === id) || null };
  const state = {
    trocasOleo: [],
    veiculos: [{ id: "V1", placa: "ABC1D23", situacao: "Ativo" }],
    manutencoes: [{ id: "MAN001", veiculoId: "V1", status: "Aberta" }],
    pecas: [
      { id: "OLEO1", codigo: "OL-01", descricao: "Óleo 15W40", valorUnitario: 10 },
      { id: "FILTRO1", codigo: "FL-01", descricao: "Filtro", valorUnitario: 15 },
      { id: "ANEL1", codigo: "AN-01", descricao: "Anel", valorUnitario: 5 },
    ],
    movimentacoes: [
      { id: "ENT1", tipo: "Entrada", pecaId: "OLEO1", quantidade: 20, valorUnitario: 10 },
      { id: "ENT2", tipo: "Entrada", pecaId: "FILTRO1", quantidade: 10, valorUnitario: 15 },
      { id: "ENT3", tipo: "Entrada", pecaId: "ANEL1", quantidade: 10, valorUnitario: 5 },
    ],
    configuracoes: {},
  };
  const context = { Utils, Vehicles, Warehouse, Maintenance };
  vm.runInNewContext(source + String.fromCharCode(10) + "globalThis.__Oil = Oil;", context);
  return { Oil: context.__Oil, state, Warehouse };
}
function externalData(overrides = {}) {
  return {
    veiculoId: "V1", data: "2026-12-08", dataCompra: "2026-12-08",
    quilometragem: "1500", especificacao: "Óleo comprado externamente",
    quantidade: "5", valorTotalCompra: "200", fornecedor: "Fornecedor",
    responsavel: "Administrador", manutencaoId: "MAN001",
    pecasEstoque: [], pecasExtras: [], ...overrides,
  };
}

test("registra várias peças do almoxarifado e várias externas na mesma troca", () => {
  const { Oil, state, Warehouse } = setup();
  const result = Oil.createExternal(state, externalData({
    pecasEstoque: [{ pecaId: "FILTRO1", quantidade: "2" }, { pecaId: "ANEL1", quantidade: "3" }],
    pecasExtras: [{ descricao: "Abraçadeira", quantidade: "2", valorUnitario: "4" }, { descricao: "Parafuso", quantidade: "4", valorUnitario: "1" }],
  }));
  assert.equal(result.ok, true);
  assert.equal(state.movimentacoes.filter(item => item.tipo === "Saida").length, 2);
  assert.equal(Warehouse.balance(state, "FILTRO1"), 8);
  assert.equal(Warehouse.balance(state, "ANEL1"), 7);
  assert.equal(result.value.pecasExtras.length, 2);
  assert.equal(result.value.pecasEstoque.length, 2);
  assert.equal(result.value.extraMovimentacaoIds.length, 2);
  assert.equal(state.pecas.length, 3);
});

test("peças exclusivamente externas não geram retirada nem baixa de estoque", () => {
  const { Oil, state, Warehouse } = setup();
  const before = state.movimentacoes.length;
  const saldo = Warehouse.balance(state, "FILTRO1");
  const result = Oil.createExternal(state, externalData({
    pecasExtras: [{ descricao: "Mangueira externa", quantidade: "1", valorUnitario: "30" }, { descricao: "Conector externo", quantidade: "2", valorUnitario: "8" }],
  }));
  assert.equal(result.ok, true);
  assert.equal(state.movimentacoes.length, before);
  assert.equal(Warehouse.balance(state, "FILTRO1"), saldo);
  assert.equal(result.value.extraMovimentacaoIds.length, 0);
  assert.equal(result.value.pecasExtras.length, 2);
});

test("soma quantidades de linhas repetidas antes de validar o saldo", () => {
  const { Oil, state } = setup();
  const result = Oil.createExternal(state, externalData({
    pecasEstoque: [{ pecaId: "FILTRO1", quantidade: "6" }, { pecaId: "FILTRO1", quantidade: "5" }],
  }));
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(message => message.includes("considerando todas as linhas")));
  assert.equal(state.movimentacoes.filter(item => item.tipo === "Saida").length, 0);
  assert.equal(state.trocasOleo.length, 0);
});

test("óleo do estoque e peças adicionais geram retiradas separadas", () => {
  const { Oil, state, Warehouse } = setup();
  const result = Oil.create(state, {
    veiculoId: "V1", data: "2026-12-08", quilometragem: "1500",
    pecaId: "OLEO1", quantidade: "4", valorUnitario: "10",
    responsavel: "Administrador", manutencaoId: "MAN001",
    pecasEstoque: [{ pecaId: "FILTRO1", quantidade: "1" }],
    pecasExtras: [{ descricao: "Presilha externa", quantidade: "2", valorUnitario: "3" }],
  });
  assert.equal(result.ok, true);
  assert.ok(result.value.movimentacaoId);
  assert.equal(result.value.extraMovimentacaoIds.length, 1);
  assert.equal(Warehouse.balance(state, "OLEO1"), 16);
  assert.equal(Warehouse.balance(state, "FILTRO1"), 9);
  assert.equal(result.value.pecasExtras.length, 1);
});
