const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { loadApp } = require('../helpers/load-app');
const { assignPartCodes } = require('../../lib/part-codes');
const { validarInvariantes, validarFormato } = require('../../lib/workspace');
const { merge } = require('../../js/core/concurrency');
const C = require('../../js/core/parts');
const app = loadApp();
app.sandbox.crypto = webcrypto;
const W = app.api('Warehouse'), Search = app.api('Search');
const copy = s => JSON.parse(JSON.stringify(s));
const data = (descricao = 'Pastilha de freio dianteiro') => ({
  codigoAutomatico: 'true', categoria: 'FRE', descricao, codigoFabricante: 'ABC-129',
  palavrasChave: 'pastilha, frenagem', valorUnitario: '10,90',
  estoqueMinimo: '2', quantidadeInicial: '3', dataEntrada: '2026-12-22',
});
test('busca independente da ordem, acento, palavras-chave e código do fabricante', () => {
  const p = { codigo:'FLT-1001', descricao:'Filtro de óleo do motor', palavrasChave:'lubrificação', codigoFabricante:'AB-321' };
  for (const q of ['motor filtro', 'OLEO filtros', 'lubrificacao motor','AB-321','FLT-1001','flt-100']) assert.ok(C.matches(p,q),q);
  assert.equal(C.matches(p,'filtro pneu'), false);
  assert.equal(C.matches(p,'AB-322'), false);
  assert.ok(C.matches({ descricao:'Parafuso da roda' }, 'parafusos roda'));
  const s = app.fresh();
  const rows = W.filterInventory(W.inventory(s), { termo:'motor filtro', categoria:'FLT' });
  assert.ok(rows.some(p => p.codigo === 'FLT-1001'));
  assert.equal(Search.part(s,'filtro').id,null);
  assert.equal(Search.part(s,'FLT-1001').id,'PEC-001');
});
test('sugestões de categoria e palavras-chave, aviso de duplicidade e categoria legada', () => {
  assert.equal(C.suggestCategory('Filtro de óleo'),'FLT');
  assert.equal(C.suggestCategory('Pastilhas de freio'),'FRE');
  assert.equal(C.suggestCategory('Ferragem especial'),'DIV');
  assert.match(C.keywords('Filtro do motor'),/filtros/);
  assert.equal(C.categoryFor({ codigo:'PNE-8001', descricao:'Item legado' }),'PNE');
  assert.equal(C.duplicates([{id:'x',descricao:'Pastilha de freio',codigoFabricante:'abc'}], {descricao:'freio pastilha', codigoFabricante:'ABC'}).length,1);
});
test('cadastro automático preserva estoque inicial, códigos legados e gera IDs independentes', () => {
  const original = app.fresh();
  delete original.usuarios;
  const a = copy(original), b = copy(original);
  const pa = W.createPart(a, data()), pb = W.createPart(b, data('Pastilha de freio traseiro'));
  assert.equal(pa.ok,true); assert.equal(pb.ok,true);
  assert.notEqual(pa.value.id,pb.value.id);
  assert.notEqual(a.movimentacoes.at(-1).id,b.movimentacoes.at(-1).id);
  assert.equal(W.balance(a,pa.value.id),3);
  const ca = assignPartCodes(original,a);
  assert.equal(ca.length,1);
  assert.equal(a.pecas.find(p=>p.id==='PEC-001').codigo,'FLT-1001');
  const remote = copy(a);
  delete remote.sequenciasPecas; // metadado reservado ao servidor
  const merged = merge(original,b,remote);
  assert.deepEqual(merged.conflicts,[]);
  const cb = assignPartCodes(a,merged.state);
  assert.equal(cb.length,1);
  assert.notEqual(ca[0].codigo,cb[0].codigo);
  assert.deepEqual(validarInvariantes(merged.state),[]);
  assert.deepEqual(validarFormato(merged.state),[]);
  assert.equal(W.balance(merged.state,pa.value.id),3);
  assert.equal(W.balance(merged.state,pb.value.id),3);
});
test('sequência considera códigos existentes, não reutiliza códigos removidos e resiste a contador enviado', () => {
  const old = { pecas:[{id:'old',codigo:'FLT-1001'}], sequenciasPecas:{FLT:1005} };
  const novo = { pecas:[...copy(old.pecas),{id:'new',codigo:'FLT-0001',categoria:'FLT',codigoAutomatico:true}], sequenciasPecas:{FLT:0} };
  assert.equal(assignPartCodes(old,novo)[0].codigo,'FLT-1006');
  const after = {pecas:[{id:'other',codigo:'FLT-0001',categoria:'FLT',codigoAutomatico:true}]};
  assert.equal(assignPartCodes(novo,after)[0].codigo,'FLT-1007');
  const edited = copy(novo); edited.pecas[1].codigo='FLT-9999';
  assert.throws(()=>assignPartCodes(novo,edited), /não pode ser alterado/);
  const invalid = {pecas:[{id:'bad',categoria:'INVALID',codigoAutomatico:true}]};
  assert.throws(()=>assignPartCodes(novo,invalid), /categoria/);
});
test('retorno da API informa códigos definitivos à persistência', async () => {
  const x = loadApp();
  x.sandbox.fetch = async () => ({ok:true,status:200,json:async()=>({data:{revision:2,codigosPecas:[{id:'p',codigo:'FLT-1002'}]}})});
  const result = await x.api('Storage').save({},1);
  assert.equal(result.codigosPecas[0].codigo,'FLT-1002');
});
