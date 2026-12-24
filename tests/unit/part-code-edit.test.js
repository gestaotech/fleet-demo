const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadApp}=require('../helpers/load-app');
const {assignPartCodes}=require('../../lib/part-codes');
const {validarInvariantes}=require('../../lib/workspace');
const app=loadApp(), W=app.api('Warehouse'), R=app.api('Router');
const copy=x=>JSON.parse(JSON.stringify(x));

test('alterar apenas o código preserva todos os outros campos, saldo e movimentações',()=>{
  const state=app.fresh(), before=copy(state), p=state.pecas[0], id=p.id;
  const saldo=W.balance(state,id);
  assert.equal(W.updatePartCode(state,id,'  FLT-98765  ').ok,true);
  assignPartCodes(before,state);
  assert.deepEqual(p,{...before.pecas[0],codigo:'FLT-98765'});
  assert.deepEqual(state.movimentacoes,before.movimentacoes);
  assert.equal(W.balance(state,id),saldo);
  assert.deepEqual(validarInvariantes(state),[]);
  assert.equal(state.sequenciasPecas.FLT,98765);
  assert.equal(app.api('Search').part(state,'FLT-98765').id,id);
});
test('recusa vazio, repetido ou peça arquivada sem alterar os dados',()=>{
  const s=app.fresh(), p=s.pecas[0], other=s.pecas[1];
  for(const code of ['',other.codigo.toLowerCase(),'x'.repeat(101)]){
    const before=JSON.stringify(s);
    assert.equal(W.updatePartCode(s,p.id,code).ok,false);
    assert.equal(JSON.stringify(s),before);
  }
  p.exclusao={motivo:'Arquivada'};
  assert.equal(W.updatePartCode(s,p.id,'NOVA-01').ok,false);
  assert.equal(W.updatePartCode(s,'inexistente','NOVA-02').ok,false);
});
test('rota de edição exclusiva exige permissão de almoxarifado',()=>{
  const link='#/almoxarifado/estoque/PEC-001/codigo';
  assert.equal(R.resolve(link,null).kind,'login');
  assert.equal(R.resolve(link,{ativo:true,permissoes:['veiculos']}).kind,'denied');
  assert.equal(R.resolve(link,{ativo:true,permissoes:['almoxarifado']}).page,'partCodeForm');
});
test('formulário exclusivo permite corrigir duplicidade e salvar com confirmação',async()=>{
  const x=loadApp(), s=x.fresh(), p=s.pecas[0], original=p.codigo;
  const control=()=>({value:'',disabled:false,textContent:'',events:{},addEventListener(e,h){this.events[e]=h;},focus(){},select(){}});
  const input=control(), submit=control(), errors=control();
  const form={isConnected:true,events:{},querySelector:a=>a==='#part-code'?input:submit,addEventListener(e,h){this.events[e]=h;}};
  const main={innerHTML:'',querySelector:a=>a==='#part-code-form'?form:errors};
  x.sandbox.UI={esc:String,pageHeader:()=>'',showErrors:(el,err)=>el.textContent=err.join(' ')};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),x.sandbox);
  let reject=true,saves=0,route='';
  const ctx={state:s,save:async()=>{saves++;return !reject;},get lastSaveError(){return reject?{code:'CODIGO_PECA_DUPLICADO',message:'Código em uso.'}:null;},toast(){},go:r=>route=r};
  x.api('WarehouseScreens').partCodeForm(main,{id:p.id},ctx);
  assert.match(main.innerHTML,/Novo código/);
  assert.doesNotMatch(main.innerHTML,/name="codigo"[^>]*readonly/);
  input.value=s.pecas[1].codigo;
  input.events.input();assert.match(errors.textContent,/Já existe/);
  const e={preventDefault(){}};
  await form.events.submit(e);assert.equal(saves,0);
  input.value='NOVO-001';await form.events.submit(e);
  assert.equal(saves,1);assert.equal(p.codigo,original);assert.equal(input.disabled,false);
  assert.equal(input.value,'NOVO-001');assert.match(errors.textContent,/Código em uso/);
  reject=false;input.value='NOVO-002';await form.events.submit(e);
  assert.equal(saves,2);assert.equal(p.codigo,'NOVO-002');
  assert.equal(route,'#/almoxarifado/estoque');
});
