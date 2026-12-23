const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadApp } = require('../helpers/load-app');
const { assignPartCodes } = require('../../lib/part-codes');
const { validarInvariantes } = require('../../lib/workspace');
const { merge } = require('../../js/core/concurrency');
const app = loadApp();
app.sandbox.crypto = webcrypto;
const W = app.api('Warehouse');
const copy = value => JSON.parse(JSON.stringify(value));
const item = (overrides = {}) => ({
  descricao:'Pastilha de freio', categoria:'FRE', palavrasChave:'pastilha, freio',
  codigoFabricante:'REF-1', valorUnitario:'12,50', estoqueMinimo:'2',
  quantidadeInicial:'3', dataEntrada:'2026-12-22', observacao:'Fornecedor A', ...overrides,
});

test('lote cria peças distintas, saldos individuais e códigos definitivos sem alterar peças existentes', () => {
  const base = app.fresh(), state = copy(base);
  const result = W.createParts(state,[item(),item({descricao:'Lona de freio',valorUnitario:'19,90',quantidadeInicial:'4'}),item({descricao:'Filtro de ar',categoria:'FLT',quantidadeInicial:'0'})]);
  assert.equal(result.ok,true);
  assert.equal(result.value.length,3);
  assert.equal(state.pecas.length,base.pecas.length+3);
  assert.equal(state.movimentacoes.length,base.movimentacoes.length+2);
  const assigned = assignPartCodes(base,state);
  assert.equal(assigned.length,3);
  assert.equal(new Set(assigned.map(p=>p.codigo)).size,3);
  assert.equal(W.balance(state,result.value[0].id),3);
  assert.equal(W.balance(state,result.value[1].id),4);
  assert.equal(W.balance(state,result.value[2].id),0);
  assert.equal(result.value[1].valorUnitario,19.9);
  assert.deepEqual(state.pecas.slice(0,base.pecas.length),base.pecas);
  assert.deepEqual(validarInvariantes(state),[]);
});

test('lote vazio ou com item inválido não cria peças nem movimentações', () => {
  for (const items of [[],[item(),item({descricao:''})],[item(),item({categoria:'INV'})],[item(),item({quantidadeInicial:'-2'})],[item({valorUnitario:'abc'}),item()]]) {
    const state = app.fresh(), before = JSON.stringify(state);
    const result = W.createParts(state,items);
    assert.equal(result.ok,false);
    if(items.length>1 && items[0].valorUnitario!=='abc') assert.match(result.errors[0],/Peça 2:/);
    assert.equal(JSON.stringify(state),before);
  }
});

test('cadastros em lote simultâneos são mesclados com códigos e IDs independentes', () => {
  const base = app.fresh(), a=copy(base), b=copy(base);
  W.createParts(a,[item(),item({descricao:'Freio dianteiro'})]);
  W.createParts(b,[item({descricao:'Freio traseiro'}),item({descricao:'Lona'})]);
  const assignedA=assignPartCodes(base,a);
  const remote=copy(a); delete remote.sequenciasPecas;
  const merged=merge(base,b,remote);
  assert.deepEqual(merged.conflicts,[]);
  const assignedB=assignPartCodes(a,merged.state);
  assert.equal(new Set([...assignedA,...assignedB].map(p=>p.codigo)).size,4);
  assert.equal(merged.state.pecas.length,base.pecas.length+4);
  assert.equal(merged.state.movimentacoes.length,base.movimentacoes.length+4);
  assert.deepEqual(validarInvariantes(merged.state),[]);
});

for (const numeric of [false,true]) test('formulário permite adicionar e remover sem limpar dados; valida e reenvia o mesmo lote ('+(numeric?'numérico':'por categoria')+')', async () => {
  const app=loadApp(); app.sandbox.crypto=webcrypto;
  const state=app.fresh();
  if(numeric) {
    state.pecas[0].codigo='1028';
    state.sequenciasPecas={NUM:1030};
  }
  const controls=()=>({value:'',textContent:'',disabled:false,events:{},addEventListener(type,fn){this.events[type]=fn;}});
  const add=controls(), submit=controls(), errors=controls(), rows=[];
  let stored=0, route='', fail=true, rejected=false;
  const items={querySelectorAll:()=>rows.slice(),appendChild:row=>rows.push(row)};
  const form={isConnected:true,events:{},querySelector(sel){return {'#part-items':items,'#add-part-item':add,'button[type="submit"]':submit,'#form-errors':errors}[sel];},
    querySelectorAll(){return [add,...rows.flatMap(row=>[...row.controls,row.removeButton])];},addEventListener(type,fn){this.events[type]=fn;}};
  const main={innerHTML:'',querySelector:()=>form};
  app.sandbox.document={createElement(){
    const wrapper={};
    Object.defineProperty(wrapper,'innerHTML',{set(html){
      assert.match(html,/data-remove-part data-local-action/);
      const fields=Object.entries(item({descricao:'',categoria:'DIV',codigoFabricante:'',valorUnitario:'',quantidadeInicial:'0',estoqueMinimo:'0',codigo:'',codigoAutomatico:'true'})).map(([name,value])=>Object.assign(controls(),{name,value}));
      assert.match(html, /data-part-code-preview name="codigo" maxlength="100" required/);
      const number=controls(), preview=fields.find(f=>f.name==='codigo'), warning=controls(), removeButton=controls();
      const row={ controls:fields,number,preview,warning,removeButton,remove(){rows.splice(rows.indexOf(row),1);},querySelectorAll(){return fields;},
        querySelector(sel){return {'[data-part-number]':number,'[data-part-code-preview]':preview,'[data-part-duplicate-warning]':warning,'[data-remove-part]':removeButton}[sel]||fields.find(f=>sel==='[name="'+f.name+'"]');}};
      wrapper.firstElementChild=row;
    }});
    return wrapper;
  }};
  app.sandbox.UI={esc:String,pageHeader:()=>'',option:(v,l)=>v,showErrors:(el,errs)=>el.textContent=errs.join(' '),readForm:()=>{}};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),app.sandbox);
  const ctx={state,save:async()=>{stored++; if(fail || rejected)return false; assignPartCodes(base,state);return true;},get lastSaveError(){return rejected?{code:'CODIGO_PECA_DUPLICADO',message:'Código já cadastrado.'}:null;},toast(){},go:hash=>route=hash};
  const base=copy(state);
  app.api('WarehouseScreens').partForm(main,{},ctx);
  assert.match(main.innerHTML,/id="add-part-item"[^>]*data-local-action/);
  assert.ok(main.innerHTML.indexOf('id="part-items"') < main.innerHTML.indexOf('id="add-part-item"'));
  assert.match(main.innerHTML, /<div class="form-actions full">[\s\S]*?id="add-part-item"[^>]*>\+ Adicionar outra peça<\/button>\s*<button class="btn btn-primary" type="submit">Cadastrar peças<\/button>/);
  assert.equal(rows.length,1); const first=rows[0];
  const fill=(row, data)=>{for(const control of row.controls) if(data[control.name]!==undefined)control.value=data[control.name];};
  fill(first,item()); first.controls.find(c=>c.name==='descricao').events.input();
  const suggested=first.preview.value;
  if(numeric) assert.equal(suggested,'1031');
  first.preview.value='CUSTOM-123'; first.preview.events.input();
  first.controls.find(c=>c.name==='categoria').value='FLT';
  first.controls.find(c=>c.name==='categoria').events.change();
  assert.equal(first.preview.value,'CUSTOM-123');
  first.preview.value=''; first.preview.events.input(); first.preview.events.blur();
  if(numeric) assert.equal(first.preview.value,suggested);
  else { assert.match(first.preview.value,/^FLT-/); assert.notEqual(first.preview.value,suggested); }
  first.preview.value='CUSTOM-123'; first.preview.events.input();
  add.events.click(); add.events.click(); assert.equal(rows.length,3);
  if(numeric) assert.deepEqual(rows.slice(1).map(row=>row.preview.value),['1031','1032']);
  rows[1].removeButton.events.click(); assert.equal(rows.length,2);
  assert.equal(rows[0],first); assert.equal(first.controls.find(c=>c.name==='descricao').value,'Pastilha de freio');
  const before=state.pecas.length;
  const send=()=>form.events.submit({preventDefault(){}});
  await send(); assert.equal(stored,0); assert.equal(state.pecas.length,before); assert.match(errors.textContent,/Peça 2/);
  fill(rows[1],item({descricao:'Freio dianteiro',codigoFabricante:'REF-2'})); rows[1].controls.find(c=>c.name==='categoria').events.change();
  assert.notEqual(rows[0].preview.value,rows[1].preview.value);
  await send(); assert.equal(stored,1); assert.equal(state.pecas.length,before+2); assert.equal(add.disabled,true);
  fail=false; rejected=true; await send(); assert.equal(stored,2);
  assert.equal(state.pecas.length,before); assert.equal(add.disabled,false);
  assert.equal(first.preview.value,'CUSTOM-123'); assert.match(errors.textContent,/Altere o código/);
  first.preview.value='CUSTOM-456'; first.preview.events.input();
  rejected=false; await send(); assert.equal(stored,3); assert.equal(state.pecas.length,before+2);
  assert.equal(route,'#/almoxarifado/estoque');
  assert.equal(state.pecas.at(-2).codigo,'CUSTOM-456');
});


test('código personalizado é reservado antes dos automáticos e preservado pelo servidor', () => {
  const base=app.fresh(), state=copy(base);
  const result=W.createParts(state,[item(),item({codigo:'FRE-9000',codigoAutomatico:'false'})]);
  assert.equal(result.ok,true);
  assert.equal(result.value[0].codigo,'FRE-9001');
  assert.equal(result.value[1].codigo,'FRE-9000');
  assert.match(result.value[1].id,/^PEC-[0-9a-f-]{36}$/);
  const assigned=assignPartCodes(base,state);
  assert.equal(assigned.length,1);
  assert.equal(assigned[0].codigo,'FRE-9001');
  assert.equal(result.value[1].codigo,'FRE-9000');
  assert.deepEqual(validarInvariantes(state),[]);
  assert.equal(state.sequenciasPecas.FRE,9001);
});

test('código personalizado duplicado rejeita o lote inteiro, inclusive em cadastros simultâneos', () => {
  const base=app.fresh(), a=copy(base), b=copy(base);
  const manual=code=>item({codigo:code,codigoAutomatico:false});
  assert.equal(W.createParts(a,[manual('FLT-1001')]).ok,false);
  assert.equal(W.createParts(a,[manual('REF-CUSTOM'),manual('ref-custom')]).ok,false);
  assert.equal(JSON.stringify(a),JSON.stringify(base));
  assert.equal(W.createParts(a,[manual('REF-CUSTOM')]).ok,true);
  assert.equal(W.createParts(b,[manual('ref-custom')]).ok,true);
  assignPartCodes(base,a);
  const remote=copy(a); delete remote.sequenciasPecas;
  const merged=merge(base,b,remote);
  assert.deepEqual(merged.conflicts,[]);
  assert.throws(()=>assignPartCodes(a,merged.state),e=>e.code==='CODIGO_PECA_DUPLICADO' && e.status===422);
});
