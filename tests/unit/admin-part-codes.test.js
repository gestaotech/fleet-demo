const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadApp}=require('../helpers/load-app');
const {assignPartCodes}=require('../../lib/part-codes');
const {validarInvariantes,alteracoesExclusivasCodigoPecas,podeEditarCodigosSemAlmoxarifado}=require('../../lib/workspace');
const app=loadApp(), W=app.api('Warehouse'), R=app.api('Router');
const copy=x=>JSON.parse(JSON.stringify(x));

test('ADM pode trocar códigos simultaneamente sem alterar o histórico ou a numeração futura',()=>{
  const s=app.fresh(), old=copy(s), [a,b,c]=s.pecas;
  const edits=[{id:a.id,codigo:b.codigo},{id:b.id,codigo:a.codigo},{id:c.id,codigo:'FLT-98765'}];
  assert.equal(W.updatePartCodes(s,edits).ok,true);
  assert.deepEqual(s.pecas,old.pecas.map(p=>({...p,codigo:edits.find(e=>e.id===p.id)?.codigo??p.codigo})));
  assert.deepEqual(s.movimentacoes,old.movimentacoes);
  assert.equal(podeEditarCodigosSemAlmoxarifado(old,s,['admin'],['pecas']),true);
  assert.equal(alteracoesExclusivasCodigoPecas(old,s).length,3);
  assignPartCodes(old,s);
  assert.deepEqual(validarInvariantes(s),[]);
  assert.equal(s.sequenciasPecas.FLT,98765);
});

test('lote é atômico e rejeita códigos vazios, duplicados e peças excluídas',()=>{
  const s=app.fresh(),[a,b,c]=s.pecas;
  for(const codigo of ['',c.codigo.toLowerCase(),'x'.repeat(101)]){
    const old=JSON.stringify(s);
    assert.equal(W.updatePartCodes(s,[{id:a.id,codigo:'TESTE-001'},{id:b.id,codigo}]).ok,false);
    assert.equal(JSON.stringify(s),old);
  }
  b.exclusao={motivo:'Arquivada'};
  const old=JSON.stringify(s);
  assert.equal(W.updatePartCodes(s,[{id:a.id,codigo:'TESTE-001'},{id:b.id,codigo:'TESTE-002'}]).ok,false);
  assert.equal(JSON.stringify(s),old);
});

test('exceção do ADM não libera alterações de outras propriedades nem de outras coleções',()=>{
  const old=app.fresh(), s=copy(old);
  s.pecas[0].codigo='TESTE-001';
  const check=(next,permissions=['admin'],collections=['pecas'])=>podeEditarCodigosSemAlmoxarifado(old,next,permissions,collections);
  assert.equal(check(s),true);
  assert.equal(check(s,['relatorios']),false);
  assert.equal(check(s,['admin'],['pecas','movimentacoes']),false);
  const altered=copy(s); altered.pecas[0].descricao='Outra descrição';
  assert.equal(check(altered),false);
  const removed=copy(s); removed.pecas.pop();
  assert.equal(check(removed),false);
  const archived=copy(old);archived.pecas[0].exclusao={motivo:'Excluída'};
  const after=copy(archived);after.pecas[0].codigo='TESTE-001';
  assert.equal(podeEditarCodigosSemAlmoxarifado(archived,after,['admin'],['pecas']),false);
});

test('tela de códigos é exclusiva do administrador e mantém rascunhos ao pesquisar',async()=>{
  const route='#/admin/codigos-pecas';
  assert.equal(R.resolve(route,null).kind,'login');
  assert.equal(R.resolve(route,{ativo:true,permissoes:['almoxarifado']}).kind,'denied');
  assert.equal(R.resolve(route,{ativo:true,permissoes:['admin']}).page,'adminPartCodes');
  const x=loadApp(),s=x.fresh(),[a,b]=s.pecas,first=a.codigo,second=b.codigo;
  const elements=new Map();
  const main={innerHTML:'',querySelector(id){
    if(!elements.has(id))elements.set(id,{value:'',disabled:false,textContent:'',innerHTML:'',events:{},addEventListener(e,h){this.events[e]=h;},focus(){}});
    return elements.get(id);
  }};
  x.sandbox.UI={esc:String,pageHeader:()=>'',table:(_,rows)=>rows.flat().join(' '),showErrors:(el,err)=>el.textContent=err.join(' ')};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),x.sandbox);
  let saves=0;
  const ctx={state:s,user:{permissoes:['admin']},save:async()=>{saves++;return true;},toast(){}};
  x.api('WarehouseScreens').adminPartCodes(main,{},ctx);
  const elem=id=>main.querySelector('#admin-code-'+id);
  const input=(id,value)=>elem('table').events.input({target:{closest:()=>({dataset:{adminPartCode:id},value})}});
  input(a.id,second);
  elem('search').value=b.descricao;elem('search').events.input();
  input(b.id,first);
  assert.match(elem('count').textContent,/2 alterações/);
  await elem('save').events.click();
  assert.equal(saves,1);
  assert.equal(a.codigo,second);assert.equal(b.codigo,first);
  assert.equal(elem('save').disabled,true);
});
