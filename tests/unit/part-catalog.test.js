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
  assert.equal(assignPartCodes(old,novo)[0].codigo,'FLT-1002');
  const after = {pecas:[{id:'other',codigo:'FLT-0001',categoria:'FLT',codigoAutomatico:true}]};
  assert.equal(assignPartCodes(novo,after)[0].codigo,'FLT-1003');
  const edited = copy(novo); edited.pecas[1].codigo='FLT-9999';
  assert.deepEqual(assignPartCodes(novo,edited), []);
  assert.equal(edited.pecas[1].codigo,'FLT-9999');
  assert.equal(edited.sequenciasPecas.FLT,9999);
  const following = { pecas:[...copy(edited.pecas),{id:'following',categoria:'FLT',codigoAutomatico:true}] };
  assert.equal(assignPartCodes(edited,following)[0].codigo,'FLT-10000');
  const invalid = {pecas:[{id:'bad',categoria:'INVALID',codigoAutomatico:true}]};
  assert.throws(()=>assignPartCodes(novo,invalid), /categoria/);
});
test('retorno da API informa códigos definitivos à persistência', async () => {
  const x = loadApp();
  x.sandbox.fetch = async () => ({ok:true,status:200,json:async()=>({data:{revision:2,codigosPecas:[{id:'p',codigo:'FLT-1002'}],sequenciasPecas:{FLT:1002}}})});
  const result = await x.api('Storage').save({},1);
  assert.equal(result.codigosPecas[0].codigo,'FLT-1002');
  assert.equal(result.sequenciasPecas.FLT,1002);
});


test('editar códigos de peças existentes, automáticas ou manuais, preserva IDs, saldo e histórico', () => {
  const base=app.fresh(), beforeCreation=copy(base);
  const created=W.createPart(base,data());
  assert.equal(created.ok,true);
  assignPartCodes(beforeCreation,base);
  const state=copy(base);
  const supplied = p=>({...p, valorUnitario:String(p.valorUnitario).replace('.',','), estoqueMinimo:String(p.estoqueMinimo)});
  const original=state.pecas.find(p=>p.id===created.value.id);
  const previousCode=original.codigo;
  const balance=W.balance(state,original.id);
  assert.equal(W.updatePart(state,original.id,{...supplied(original),codigo:'FRE-CUSTOM'}).ok,true);
  const legacy=state.pecas.find(p=>p.id==='PEC-001');
  assert.equal(W.updatePart(state,legacy.id,{...supplied(legacy),codigo:'FILTRO-EXT'}).ok,true);
  assert.equal(assignPartCodes(base,state).length,0);
  assert.equal(original.codigo,'FRE-CUSTOM');
  assert.equal(legacy.codigo,'FILTRO-EXT');
  assert.equal(W.balance(state,original.id),balance);
  assert.equal(W.balance(state,legacy.id),W.balance(base,legacy.id));
  assert.deepEqual(state.movimentacoes,copy(base.movimentacoes));
  assert.deepEqual(state.manutencoes,copy(base.manutencoes));
  assert.deepEqual(state.trocasOleo,copy(base.trocasOleo));
  assert.equal(Search.part(state,'FRE-CUSTOM').id,original.id);
  assert.equal(Search.part(state,previousCode).id,null);
  assert.deepEqual(validarInvariantes(state),[]);
});

test('edição de código rejeita vazio, excesso de caracteres e duplicidade no cliente e no servidor', () => {
  const base=app.fresh(), p=base.pecas[0], other=base.pecas[1];
  for(const code of ['', 'x'.repeat(101), other.codigo.toLowerCase()]){
    const state=copy(base);
    assert.equal(W.updatePart(state,p.id,{...p,codigo:code,valorUnitario:String(p.valorUnitario),estoqueMinimo:String(p.estoqueMinimo)}).ok,false);
    assert.deepEqual(state,base);
    state.pecas[0].codigo=code;
    assert.throws(()=>assignPartCodes(base,state),e=>e.status===422 && ['CODIGO_PECA_INVALIDO','CODIGO_PECA_DUPLICADO'].includes(e.code));
  }
});

test('edições simultâneas não podem atribuir o mesmo código a peças diferentes', () => {
  const base=app.fresh(), a=copy(base), b=copy(base);
  a.pecas[0].codigo='NOVO-123';
  b.pecas[1].codigo='novo-123';
  assignPartCodes(base,a);
  const remote=copy(a); delete remote.sequenciasPecas;
  const merged=merge(base,b,remote);
  assert.deepEqual(merged.conflicts,[]);
  assert.throws(()=>assignPartCodes(a,merged.state),e=>e.code==='CODIGO_PECA_DUPLICADO');
});


test('tela de edição permite digitar código e corrigir duplicidade antes de salvar', async () => {
  const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
  const x=loadApp(), state=x.fresh(), p=state.pecas[0], other=state.pecas[1];
  const control=(value='')=>({value,textContent:'',events:{},addEventListener(type,cb){this.events[type]=cb;}});
  const fields=Object.fromEntries(['descricao','categoria','palavrasChave','codigoFabricante','codigo'].map(k=>[k,control(p[k] || '')]));
  const warning=control(), errors=control(), deletion=control();
  const form={isConnected:true,events:{},addEventListener(type,cb){this.events[type]=cb;},querySelector(sel){
    return sel==='[data-part-duplicate-warning]'?warning:sel==='[data-part-code-preview]'?null:fields[sel.slice(7,-2)];
  }};
  let saves=0, route='', reject=true;
  const main={innerHTML:'',querySelector(sel){return {'#part-form':form,'#form-errors':errors,'#part-delete':deletion}[sel];}};
  x.sandbox.UI={esc:String,pageHeader:()=>'',option:(v,l)=>v,showErrors:(el,msg)=>el.textContent=msg.join(' '),readForm:()=>({...p,...Object.fromEntries(Object.entries(fields).map(([k,c])=>[k,c.value])),novaQuantidade:''})};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),x.sandbox);
  x.api('WarehouseScreens').partForm(main,{id:p.id},{state,user:null,save:async()=>{saves++;return !reject;},get lastSaveError(){return reject?{code:'CODIGO_PECA_DUPLICADO',message:'Código já cadastrado.'}:null;},toast(){},go:hash=>route=hash});
  assert.match(main.innerHTML,/name="codigo" maxlength="100" required value="/);
  assert.doesNotMatch(main.innerHTML,/name="codigo"[^>]*readonly/);
  fields.codigo.value=other.codigo.toLowerCase(); fields.codigo.events.input();
  assert.match(warning.textContent,/já está em uso/);
  await form.events.submit({preventDefault(){},currentTarget:form});
  assert.equal(saves,0); assert.match(errors.textContent,/Já existe uma peça/);
  fields.codigo.value='COD-EDITADO'; fields.codigo.events.input();
  await form.events.submit({preventDefault(){},currentTarget:form});
  assert.equal(saves,1); assert.notEqual(p.codigo,'COD-EDITADO'); assert.equal(fields.codigo.value,'COD-EDITADO'); assert.match(errors.textContent,/Altere o código/);
  reject=false; fields.codigo.value='COD-EDITADO-2'; fields.codigo.events.input();
  await form.events.submit({preventDefault(){},currentTarget:form});
  assert.equal(saves,2); assert.equal(p.codigo,'COD-EDITADO-2'); assert.equal(route,'#/almoxarifado/estoque');
});


test('estoque numérico legado continua uma sequência global independente da categoria', () => {
  const base={pecas:[{id:'a',codigo:'001'}, {id:'b',codigo:'1028'}, {id:'c',codigo:'FLT-9999'}], movimentacoes:[]};
  const state=copy(base);
  const result=W.createParts(state,[data('Filtro de óleo'),{...data('Pneu'),categoria:'PNE'}]);
  assert.equal(result.ok,true);
  assert.equal(result.value[0].codigo,'1029');
  assert.equal(result.value[1].codigo,'1030');
  assert.deepEqual(assignPartCodes(base,state).map(p=>p.codigo),['1029','1030']);
  assert.equal(state.sequenciasPecas.NUM,1030);
  assert.deepEqual(state.pecas.slice(0,3),base.pecas);
  assert.equal(C.nextCode('FLT',[{codigo:'009'}]),'010');
  const deleted={pecas:[{id:'new',codigoAutomatico:true,categoria:'OLE'}]};
  assert.equal(assignPartCodes(state,deleted)[0].codigo,'1031');
});

test('cadastro simultâneo na sequência numérica não repete códigos e reserva códigos manuais', () => {
  const base={pecas:[{id:'old',codigo:'1028'}],movimentacoes:[]};
  const a=copy(base), b=copy(base);
  assert.equal(W.createParts(a,[data('Filtro'),{...data('Outro'),codigo:'1035',codigoAutomatico:false}]).ok,true);
  assert.equal(W.createParts(b,[data('Óleo')]).ok,true);
  assert.equal(assignPartCodes(base,a)[0].codigo,'1036');
  const merged=merge(base,b,a);
  assert.deepEqual(merged.conflicts,[]);
  assert.equal(assignPartCodes(a,merged.state)[0].codigo,'1037');
  assert.equal(merged.state.sequenciasPecas.NUM,1037);
  assert.equal(C.nextCode('DIV',[{codigo:'1028'}],{NUM:1037}),'1029');
});

test('sequência numérica real prevalece sobre contador inflado e códigos corrigidos pelo ADM', () => {
  const base={pecas:[{id:'a',codigo:'1085'},{id:'b',codigo:'1087'},{id:'c',codigo:'1086'},{id:'d',codigo:'1087'}],movimentacoes:[],sequenciasPecas:{NUM:10475}};
  assert.equal(C.nextCode('DIV',base.pecas,base.sequenciasPecas),'1088');
  const state=copy(base);
  assert.equal(W.createParts(state,[data('Filtro'),{...data('Pneu'),categoria:'PNE'}]).ok,true);
  assert.deepEqual(state.pecas.slice(-2).map(p=>p.codigo),['1088','1089']);
  assert.deepEqual(assignPartCodes(base,state,true).map(p=>p.codigo),['1088','1089']);
  assert.equal(state.sequenciasPecas.NUM,1089);
  const wrong={pecas:[{id:'a',codigo:'10475'},{id:'b',codigo:'1087'}],sequenciasPecas:{NUM:10475}};
  const corrected={pecas:[{id:'a',codigo:'1086'},{id:'b',codigo:'1087'},{id:'new',codigoAutomatico:true,categoria:'FLT'}]};
  assert.deepEqual(assignPartCodes(wrong,corrected,true).map(p=>p.codigo),['1088']);
  assert.equal(corrected.sequenciasPecas.NUM,1088);
  const archived=[{codigo:'1087'},{codigo:'1090',exclusao:{motivo:'Arquivada'}}];
  assert.equal(C.nextCode('DIV',archived,{NUM:10475}),'1091');
});
