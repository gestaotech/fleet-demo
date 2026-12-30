const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadApp}=require('../helpers/load-app');
const app=loadApp(),W=app.api('Warehouse'),R=app.api('Reports');
const ids=rows=>Array.from(rows,r=>r.id);

test('histórico de retiradas exibe datas decrescentes e os últimos registros do mesmo dia primeiro',()=>{
 const state=app.fresh();
 const base={tipo:'Saida',pecaId:'PEC-001',veiculoId:'VEI-001',quantidade:1,valorUnitario:10};
 state.movimentacoes=[
  {...base,id:'Z-PRIMEIRA',data:'2026-12-29'},
  {...base,id:'A-MAIS-RECENTE',data:'2026-12-30'},
  {...base,id:'B-SEGUNDA',data:'2026-12-29'},
  {...base,id:'X-RETROATIVA',data:'2026-12-28'},
  {...base,id:'Y-TERCEIRA',data:'2026-12-29'},
  {...base,id:'ENTRADA',tipo:'Entrada',data:'2026-12-30'},
 ];
 const before=JSON.stringify(state.movimentacoes);
 const expected=['A-MAIS-RECENTE','Y-TERCEIRA','B-SEGUNDA','Z-PRIMEIRA','X-RETROATIVA'];
 assert.deepEqual(ids(W.withdrawals(state)),expected);
 const report=R.withdrawalsReport(state);
 assert.deepEqual(ids(report.rows),expected);
 assert.equal(report.totals.quantidade,5);
 assert.equal(report.totals.valor,50);
 assert.deepEqual(ids(R.withdrawalsReport(state,{from:'2026-12-29',to:'2026-12-29',veiculoId:'VEI-001',pecaId:'PEC-001'}).rows),expected.slice(1,4));
 assert.equal(JSON.stringify(state.movimentacoes),before);
});
