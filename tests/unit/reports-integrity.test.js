"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("consumo médio considera somente ciclos tanque cheio concluídos no período", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../js/core/fuel.js"), "utf8");
  const Utils = {
    round3: v => Math.round(v*1000)/1000,
    round2: value => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
    inPeriod(value, from, to) {
      const day = String(value || "").slice(0, 10);
      return Boolean(day) && (!from || day >= from) && (!to || day <= to);
    },
  };
  const Vehicles = { currentKm: () => 400 };
  const context = { Utils, Vehicles };
  vm.runInNewContext(source + "\nglobalThis.__Fuel = Fuel;", context);
  const state = {
    abastecimentos: [
      { id: "A1", veiculoId: "V1", dataHora: "2026-01-01T08:00", quilometragem: 100, litros: 10, tanqueCheio: true },
      { id: "A2", veiculoId: "V1", dataHora: "2026-01-10T08:00", quilometragem: 150, litros: 5, tanqueCheio: false },
      { id: "A3", veiculoId: "V1", dataHora: "2026-02-01T08:00", quilometragem: 250, litros: 10, tanqueCheio: true },
      { id: "A4", veiculoId: "V1", dataHora: "2026-03-01T08:00", quilometragem: 400, litros: 10, tanqueCheio: true },
    ],
  };
  const Fuel = context.__Fuel;
  assert.equal(Fuel.consumption(state, "V1").media, 12);
  assert.equal(Fuel.consumption(state, "V1", { from: "2026-02-01", to: "2026-02-28" }).media, 10);
  assert.equal(Fuel.consumption(state, "V1", { from: "2026-02-02", to: "2026-02-28" }).media, null);
  assert.equal(Fuel.consumption(state, "V1", { from: "2026-03-01", to: "2026-03-31" }).media, 15);
});

test("relatório completo inclui peças externas das trocas e gastos externos sem somá-los duas vezes ao custo da frota", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../js/core/reports.js"), "utf8");
  const Utils = {
    round3: v => Math.round(v*1000)/1000,
    round2: value => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
    sum: (items, selector) => items.reduce((sum, item) => sum + Number(selector(item) || 0), 0),
    inPeriod(value, from, to) {
      const day = String(value || "").slice(0, 10);
      return Boolean(day) && (!from || day >= from) && (!to || day <= to);
    },
  };
  const vehicle = { id: "V1", placa: "ABC1D23", marca: "Marca", situacao: "Ativo" };
  const maintenance = { id: "M1", veiculoId: "V1", status: "Aberta", dataEntrada: "2026-12-01", descricaoProblema: "Teste" };
  const costs = {
    pecasAlmoxarifado: 10,
    pecasExternas: 26,
    pecasExternasDaTroca: 6,
    pecas: 36,
    outrasDespesas: 5,
    trocasOleoProprias: 15,
    total: 56,
    retiradas: [],
    externas: [],
    despesas: [],
    trocasOleo: [{ pecasExtras: [{ descricao: "Mangueira externa", quantidade: 2, valorUnitario: 3 }] }],
  };
  const Vehicles = {
    summary: () => ({ total: 1, ativos: 1, inativos: 0, emManutencao: 1 }),
    filter: () => [vehicle],
    find: () => vehicle,
    currentKm: () => 1000,
    operationalStatus: () => "Em manutenção",
  };
  const Maintenance = {
    list: () => [maintenance],
    isOpen: item => item.status !== "Concluída",
  };
  const Costs = {
    fleetCosts: () => ({ ...costs, combustivel: { registros: 1, litros: 10, total: 40 }, totalGeral: 96 }),
    vehicleCosts: () => ({ ...costs, combustivel: { registros: 1, litros: 10, total: 40 }, totalGeral: 96 }),
    maintenanceCosts: () => costs,
  };
  const fuelRecord = { id: "A1", veiculoId: "V1", veiculoPlaca: "ABC1D23", dataHora: "2026-12-02T08:00", litros: 10, valorTotal: 40, precoLitro: 4, posto: "Posto", responsavel: "Admin", tanqueCheio: true, quilometragem: 1000 };
  const Fuel = {
    list: () => [fuelRecord],
    consumption: () => ({ media: null, suficiente: false, segmentos: [] }),
    summary: () => ({ registros: 1, litros: 10, valor: 40, precoMedio: 4 }),
  };
  const Oil = {
    SITUACOES: ["Em dia", "Próxima da troca", "Vencida", "Pendente de dados"],
    summary: () => ({ total: 1, vencidas: 0, proximas: 0, pendentes: 0, porSituacao: { "Em dia": 1 } }),
    list: () => [],
    statusByVehicle: () => [],
    configuracoes: () => ({ alertaTrocaOleoKm: 1000, alertaTrocaOleoDias: 30 }),
  };
  const directExternal = [{ data: "2026-12-02", quantidade: 1, valorTotal: 20 }];
  const Warehouse = {
    filterInventory: rows => rows,
    inventory: () => [],
    withdrawals: () => [],
    externalParts: () => directExternal,
  };
  const externalSpendingRows = [{
    id: "G1", data: "2026-12-03", tipo: "Peça", descricao: "Compra avulsa",
    quantidade: 1, valorUnitario: 12, valorTotal: 12, fornecedor: "Fornecedor",
    responsavel: "Admin", retiradaEstoque: false, observacao: "NF 1",
  }];
  const ExternalSpending = {
    list: () => externalSpendingRows,
    summary: rows => ({
      registros: rows.length,
      valorTotal: rows.reduce((sum, row) => sum + row.valorTotal, 0),
      porTipo: { "Peça": 12, Insumo: 0 },
    }),
  };
  const context = { Utils, Vehicles, Maintenance, Costs, Fuel, Oil, Warehouse, ExternalSpending };
  vm.runInNewContext(source + "\nglobalThis.__Reports = Reports;", context);
  const result = context.__Reports.fullReport({
    veiculos: [vehicle],
    manutencoes: [maintenance],
    movimentacoes: [],
    pecasExternas: directExternal,
    despesas: [],
    abastecimentos: [],
    trocasOleo: [{ id: "T1", data: "2026-12-02", pecasExtras: [{ descricao: "Mangueira externa", quantidade: 2, valorUnitario: 3 }] }],
    pecas: [],
    gastosExternos: externalSpendingRows,
  }, { from: "2026-12-01", to: "2026-12-31" });
  assert.equal(result.externas.registrosDiretos, 1);
  assert.equal(result.externas.registrosEmTrocas, 1);
  assert.equal(result.externas.quantidade, 3);
  assert.equal(result.externas.valor, 26);
  assert.equal(result.gastosExternos.registros, 1);
  assert.equal(result.gastosExternos.valorTotal, 12);
  assert.equal(result.gastosExternos.rows[0].id, "G1");
  assert.equal(result.totalGeral, 96);
});
