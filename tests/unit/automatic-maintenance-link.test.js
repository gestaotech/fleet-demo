const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {loadApp}=require('../helpers/load-app');
const {dadosApoioAlmoxarifado,validarNovosVinculosPecas}=require('../../lib/workspace');
const copy=x=>JSON.parse(JSON.stringify(x));

function setup(record=null) {
  const app=loadApp(),state=app.fresh();
  app.sandbox.crypto=webcrypto;
  app.sandbox.Event=class{constructor(type){this.type=type;}};
  for(const file of ['js/ui.js','js/modules/warehouse.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../..',file),'utf8'),app.sandbox);
  const UI=app.api('UI'), screens=app.api('WarehouseScreens');
  const control=()=>({value:'',textContent:'',innerHTML:'',disabled:false,dataset:{},events:{},addEventListener(type,fn){this.events[type]=fn;},dispatchEvent(e){this.events[e.type]?.(e);},hasAttribute(){return true;}});
  const input=control(),vehicle=control(),maintenance=control(),hint=control(),searchHint=control();
  input.dataset={search:'vehicle',searchFor:'veiculoId'};
  if(record) {vehicle.value=record.veiculoId;input.value=state.veiculos.find(v=>v.id===record.veiculoId).placa;}
  const form={querySelectorAll:()=>[input],querySelector:s=>({'[name="veiculoId"]':vehicle,'input[type="hidden"][name="veiculoId"]':vehicle,'[name="manutencaoId"]':maintenance,'[data-maintenance-status]':hint,'[data-search-hint="veiculoId"]':searchHint}[s])};
  const sync=UI.bindSearchFields(form,state);
  screens.bindVehicleMaintenanceFilter(form,state,record);
  const type=placa=>{input.value=placa;input.events.input();};
  return {app,state,screens,vehicle,maintenance,hint,sync,type};
}

test('digitar placa seleciona única manutenção aberta; outros veículos e concluídas não aparecem',()=>{
  const x=setup();
  assert.equal(x.maintenance.disabled,true);
  x.type('DEM1A01');
  assert.equal(x.vehicle.value,'VEI-001');
  assert.equal(x.maintenance.value,'MNT-0005');
  assert.match(x.hint.textContent,/Vinculada automaticamente: MNT-0005/);
  assert.doesNotMatch(x.maintenance.innerHTML,/MNT-0001|MNT-0006/);
  x.maintenance.value='';x.maintenance.events.change();
  x.sync();assert.equal(x.maintenance.value,'');
  x.type('DEM2B02');
  assert.equal(x.maintenance.value,'');
  assert.match(x.hint.textContent,/Nenhuma manutenção aberta/);
  x.type('DEM3C03');
  assert.equal(x.maintenance.value,'MNT-0006');
  x.type('');assert.equal(x.maintenance.value,'');assert.equal(x.maintenance.disabled,true);
});

test('múltiplas manutenções abertas permitem escolher a correta sem vínculo arbitrário',()=>{
 const x=setup();x.state.manutencoes.push({...x.state.manutencoes.find(m=>m.id==='MNT-0005'),id:'MNT-OUTRA',descricaoProblema:'Outra manutenção'});
 x.type('DEM1A01');
 assert.equal(x.maintenance.value,'');
 assert.match(x.hint.textContent,/2 manutenções abertas/);
 assert.match(x.maintenance.innerHTML,/MNT-0005/);assert.match(x.maintenance.innerHTML,/MNT-OUTRA/);
 x.maintenance.value='MNT-OUTRA';x.maintenance.events.change();x.sync();
 assert.equal(x.maintenance.value,'MNT-OUTRA');
 assert.match(x.hint.textContent,/Manutenção vinculada: MNT-OUTRA/);
 const W=x.app.api('Warehouse');
 const data={veiculoId:x.vehicle.value,manutencaoId:x.maintenance.value,data:'2026-10-19',responsavel:'Teste'};
 const retirada=W.registerWithdrawals(x.state,{...data,itens:[{pecaId:'PEC-001',quantidade:'1'}]});
 assert.equal(retirada.ok,true);assert.equal(retirada.value[0].manutencaoId,'MNT-OUTRA');
 const externa=W.registerExternalParts(x.state,{...data,itens:[{descricao:'Peça externa',quantidade:'1',valorUnitario:'10'}]});
 assert.equal(externa.ok,true);assert.equal(externa.value[0].manutencaoId,'MNT-OUTRA');
});

test('os dois formulários compartilham o indicador; edição mantém vínculo histórico concluído',()=>{
 const base=setup(),record=base.state.pecasExternas.find(p=>p.manutencaoId==='MNT-0004');
 const x=setup(record);
 assert.match(x.screens.withdrawalFormHtml(x.state),/data-maintenance-status/);
 assert.match(x.screens.externalFormHtml(x.state),/data-maintenance-status/);
 assert.equal(x.maintenance.value,record.manutencaoId);
 const W=x.app.api('Warehouse');
 assert.equal(W.updateExternalPart(x.state,record.id,{...record,valorUnitario:'245,00',quantidade:'1'}).ok,true);
});

test('referências para almoxarifado têm apenas campos necessários e servidor recusa vínculo novo fechado ou incorreto',()=>{
 const x=setup(), s=x.state;
 const refs=dadosApoioAlmoxarifado(s,'veiculos');
 assert.equal(refs[0].placa,'DEM1A01');
 assert.equal(Object.hasOwn(refs[0],'dataEntrada'),false);
 const maint=dadosApoioAlmoxarifado(s,'manutencoes');
 assert.equal(maint[0].id,'MNT-0001');assert.equal(Object.hasOwn(maint[0],'historico'),false);
 assert.deepEqual(dadosApoioAlmoxarifado(s,'despesas'),[]);
 const n=copy(s);
 n.movimentacoes.push({id:'NEW-MOV',tipo:'Saida',manutencaoId:'MNT-0001',veiculoId:'VEI-002'});
 assert.equal(validarNovosVinculosPecas(s,n).length,1);
 n.movimentacoes.at(-1).manutencaoId='MNT-0005';
 assert.equal(validarNovosVinculosPecas(s,n).length,1);
 n.movimentacoes.at(-1).veiculoId='VEI-001';
 assert.deepEqual(validarNovosVinculosPecas(s,n),[]);
 assert.deepEqual(validarNovosVinculosPecas(s,s),[]);
});

test('API devolve apoio de leitura ao perfil almoxarife, salva saída e bloqueia mudanças no veículo/manutenção',async()=>{
 const x=setup(), original=x.state;
 delete original.usuarios;
 let state=copy(original),revision=1,session={empresa:{id:'company'},usuario:{id:'user'},permissoes:['almoxarifado']};
 const {createRequire}=require('node:module');
 const filename=path.resolve(__dirname,'../../api/v1/workspace.js');
 const nativeRequire=createRequire(filename);
 const mockHttp={
  comErros:fn=>fn,exigirMetodo(){},protegerAlteracao(){},
  lerCorpoJson:async req=>req.body,
  enviarDados:(res,status,data)=>{res.status=status;res.data=data;},
  hashIp(){return 'ip';},userAgent(){return 'test';}
 };
 const db={consultar:async (sql,args)=>{
  if(sql.startsWith('SELECT revision, state'))return [{revision,state:copy(state)}];
  if(sql.includes('WITH atualizado AS')){state=JSON.parse(args[1]);revision++;return [{revision}];}
  throw new Error('SQL inesperado');
 }};
 const module={exports:{}};
 const req=key=>key.endsWith('/db')?db:key.endsWith('/auth')?{exigirSessao:async()=>session,exigirAlgumaPermissao(){}}:key.endsWith('/http')?mockHttp:key.endsWith('/audit')?{registrarAuditoria:async()=>{}}:nativeRequire(key);
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{require:req,module,console,Date,JSON});
 const handler=module.exports;
 const get=async()=>{const res={};await handler({method:'GET'},res);return res.data;};
 const put=async(body)=>{const res={};await handler({method:'PUT',body},res);return res;};
 let current=await get();
 assert.equal(current.state.veiculos[0].placa,'DEM1A01');
 assert.equal(current.state.manutencoes.find(m=>m.id==='MNT-0005').status,'Aberta');
 assert.equal(Object.hasOwn(current.state.manutencoes[0],'historico'),false);
 const changed=copy(current.state);changed.manutencoes[0].status='Aberta';
 await assert.rejects(()=>put({baseRevision:current.revision,state:changed}),e=>e.code==='SEM_PERMISSAO');
 const changedVehicle=copy(current.state);changedVehicle.veiculos[0].placa='ABC1D23';
 await assert.rejects(()=>put({baseRevision:current.revision,state:changedVehicle}),e=>e.code==='SEM_PERMISSAO');
 const valid=copy(current.state);
 const W=x.app.api('Warehouse');
 assert.equal(W.registerWithdrawals(valid,{veiculoId:'VEI-001',manutencaoId:'MNT-0005',data:'2026-10-19',responsavel:'Teste',itens:[{pecaId:'PEC-001',quantidade:'1'}]}).ok,true);
 assert.equal((await put({baseRevision:current.revision,state:valid})).status,200);
 assert.deepEqual(state.veiculos,original.veiculos);assert.deepEqual(state.manutencoes,original.manutencoes);
 assert.equal(state.movimentacoes.at(-1).manutencaoId,'MNT-0005');
});
