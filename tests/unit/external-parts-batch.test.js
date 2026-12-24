const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadApp } = require('../helpers/load-app');
const { merge } = require('../../js/core/concurrency');
const { validarInvariantes } = require('../../lib/workspace');
const app = loadApp();
app.sandbox.crypto = webcrypto;
const W = app.api('Warehouse'), M = app.api('Maintenance'), V = app.api('Vehicles');
const copy = v => JSON.parse(JSON.stringify(v));
const batch = state => ({
  veiculoId: state.veiculos.find(v => V.isActive(v)).id,
  data: '2026-12-24', responsavel: 'Recebimento',
  itens: [
    {descricao:'Filtro de óleo', quantidade:'2', valorUnitario:'12,50', motivo:'Troca'},
    {descricao:'Correia', quantidade:'1', valorUnitario:'45,00', motivo:'Desgaste'},
  ],
});
test('peças externas em lote preservam estoque e registram valores individuais', () => {
  const state = app.fresh(), before = copy(state);
  const r = W.registerExternalParts(state, batch(state));
  assert.equal(r.ok,true);
  assert.equal(r.value.length,2);
  assert.equal(r.value[0].valorUnitario,12.5);
  assert.equal(r.value[1].valorUnitario,45);
  assert.notEqual(r.value[0].id,r.value[1].id);
  assert.equal(state.pecasExternas.length,before.pecasExternas.length+2);
  assert.deepEqual(state.pecas,before.pecas);
  assert.deepEqual(state.movimentacoes,before.movimentacoes);
  assert.deepEqual(validarInvariantes(state),[]);
});
test('lote vazio ou com uma peça inválida não grava nenhuma peça', () => {
  const state = app.fresh(), before = JSON.stringify(state), data = batch(state);
  data.itens[1].quantidade = '0';
  const r = W.registerExternalParts(state,data);
  assert.equal(r.ok,false);
  assert.match(r.errors[0],/Peça 2:/);
  assert.equal(W.registerExternalParts(state,{...data,itens:[]}).ok,false);
  assert.equal(JSON.stringify(state),before);
});
test('manutenção recebe as peças e o histórico de cada uma', () => {
  const state = app.fresh(), m = state.manutencoes.find(m => M.isOpen(m) && V.isActive(V.find(state,m.veiculoId)));
  const count = m.historico.length;
  const r = M.registerExternalParts(state,m.id,{...batch(state),veiculoId:'errado'});
  assert.equal(r.ok,true);
  assert.equal(m.historico.length,count+2);
  for (const p of r.value) { assert.equal(p.veiculoId,m.veiculoId); assert.equal(p.manutencaoId,m.id); }
});
test('lotes simultâneos são conciliados sem colisões', () => {
  const base=app.fresh(), a=copy(base), b=copy(base);
  assert.equal(W.registerExternalParts(a,batch(a)).ok,true);
  assert.equal(W.registerExternalParts(b,batch(b)).ok,true);
  const merged=merge(base,a,b);
  assert.deepEqual(merged.conflicts,[]);
  assert.equal(merged.state.pecasExternas.length,base.pecasExternas.length+4);
  assert.deepEqual(validarInvariantes(merged.state),[]);
});
test('formulário mantém as peças digitadas, permite remover e reenvia sem duplicar', async () => {
  const state=app.fresh(), data=batch(state), rows=[];
  const control = () => ({value:'',textContent:'',disabled:false,events:{},addEventListener(k,fn){this.events[k]=fn;}});
  const add=control(), submit=control(), errors=control(), cancel=control();
  const items={appendChild:r=>rows.push(r),querySelectorAll:()=>rows.slice()};
  const form={isConnected:true,events:{},addEventListener(k,f){this.events[k]=f;},querySelector(s){return {'[data-external-items]':items,'[data-add-external-item]':add,'button[type="submit"]':submit,'.form-errors':errors,'[data-cancel-external]':cancel}[s];},querySelectorAll(){return [add,cancel,...rows.flatMap(r=>Object.values(r.fields))];}};
  app.sandbox.document={createElement(){const wrapper={};Object.defineProperty(wrapper,'innerHTML',{set(html){
    assert.match(html,/data-remove-external-item data-local-action/);
    const fields=Object.fromEntries(['descricao','quantidade','valorUnitario','motivo'].map(k=>[k,control()]));
    const remove=control(), num=control();
    wrapper.firstElementChild={fields,removeButton:remove,num,remove(){rows.splice(rows.indexOf(this),1);},querySelector(s){return s==='[data-remove-external-item]'?remove:s==='[data-external-number]'?num:fields[s.slice(7,-2)];}};
  }});return wrapper;}};
  app.sandbox.UI={esc:String,option:(v)=>v,searchField:()=>'',bindSearchFields:()=>()=>{},readForm:()=>({...data}),showErrors:(el,errs)=>{el.textContent=errs.join(' ');}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),app.sandbox);
  const screens=app.api('WarehouseScreens');
  const html=screens.externalFormHtml(state);
  assert.match(html,/data-add-external-item data-local-action>\+ Adicionar outra peça<\/button>\s*<button class="btn btn-primary" type="submit">Registrar peças externas/);
  let calls=0, done=null;
  screens.bindExternalForm(form,{state,save:async()=>++calls>1,toast(){}},{},value=>done=value);
  assert.equal(rows.length,1);
  const fill=(r,d)=>Object.keys(r.fields).forEach(k=>r.fields[k].value=d[k]);
  fill(rows[0],data.itens[0]);
  add.events.click(); add.events.click();
  rows[2].removeButton.events.click();
  assert.equal(rows.length,2);
  assert.equal(rows[0].fields.descricao.value,data.itens[0].descricao);
  const e={preventDefault(){}}, before=state.pecasExternas.length;
  await form.events.submit(e); assert.equal(calls,0);
  fill(rows[1],data.itens[1]);
  await form.events.submit(e); assert.equal(calls,1);
  assert.equal(state.pecasExternas.length,before+2);
  await form.events.submit(e); assert.equal(calls,2);
  assert.equal(state.pecasExternas.length,before+2);
  assert.equal(done.length,2);
});
