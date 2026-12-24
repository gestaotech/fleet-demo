const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadApp}=require('../helpers/load-app');
const app=loadApp(), R=app.api('Reports');
const v='VEI-002', other='VEI-001';
function fixture(){
  const s=app.fresh();
  const m=s.manutencoes.find(m=>m.veiculoId===v);
  const base={tipo:'Saida',veiculoId:v,manutencaoId:m.id,responsavel:'João Mecânico',data:'2026-12-15',observacao:'Revisão geral',quantidade:2,valorUnitario:20};
  Object.assign(s.pecas[0],{codigo:'FLT-TEST-940',palavrasChave:'lubrificação',codigoFabricante:'REF-940/25'});
  s.movimentacoes.push({...base,id:'MOV-SEARCH-1',pecaId:'PEC-001'}, {...base,id:'MOV-SEARCH-2',pecaId:'PEC-002'}, {...base,id:'MOV-OTHER-1',veiculoId:other,pecaId:'PEC-001',manutencaoId:null});
  s.pecasExternas.push({id:'EXT-SEARCH',veiculoId:v,manutencaoId:m.id,data:'2026-12-16',descricao:'Correia auxiliar específica',quantidade:2,valorUnitario:30,responsavel:'João Mecânico',motivo:'Fornecedor especial'},
    {id:'EXT-OTHER',veiculoId:other,data:'2026-12-16',descricao:'Correia auxiliar de outro veículo',quantidade:1,valorUnitario:30});
  s.trocasOleo.push({id:'OLE-SEARCH',veiculoId:v,manutencaoId:m.id,data:'2026-12-17',origem:'Externo',especificacao:'Óleo sintético 5W30 especial',quantidade:4,valorUnitario:40,responsavel:'João Mecânico',movimentacaoId:null,extraMovimentacaoIds:['MOV-SEARCH-2'],pecasEstoque:[{pecaId:'PEC-002',descricao:'Filtro de ar',quantidade:2,valorUnitario:20}],pecasExtras:[{descricao:'Anel vedação especial',quantidade:3,valorUnitario:5}]});
  s.trocasOleo.push({id:'OLE-OTHER',veiculoId:other,data:'2026-12-17',origem:'Externo',especificacao:'Óleo de outro veículo',quantidade:2,valorUnitario:50,pecasExtras:[{descricao:'Anel vedação de outro veículo',quantidade:1,valorUnitario:10}]});
  return {s,m};
}
test('pesquisa peças internas, externas e das trocas, sem misturar veículos nem duplicar saídas',()=>{
  const {s,m}=fixture(), before=JSON.stringify(s);
  const all=R.vehiclePartsHistory(s,v,{from:'2026-12-15'});
  assert.equal(all.length,5);
  assert.equal(all.filter(r=>r.id==='MOV-SEARCH-2').length,1);
  assert.equal(all.find(r=>r.id==='MOV-SEARCH-2').trocaId,'OLE-SEARCH');
  assert.ok(all.every(r=>r.manutencaoId===m.id));
  for(const [termo,id] of [
    ['940/25 motor','MOV-SEARCH-1'],['joao correia auxiliar','EXT-SEARCH'],['vedacao anel','OLE-SEARCH-externa-1'],['5w30 sintetico','OLE-SEARCH']
  ]){
    const rows=R.vehiclePartsHistory(s,v,{termo,from:'2026-12-15'});
    assert.equal(rows.length,1,termo);
    assert.equal(rows[0].id,id);
  }
  const rows=R.vehiclePartsHistory(s,v,{termo:'oleo-SEARCH',from:'2026-12-17',to:'2026-12-17'});
  // A referência de registro é OLE-SEARCH (e não OLEO-SEARCH).
  assert.equal(rows.length,0);
  assert.equal(R.vehiclePartsHistory(s,v,{termo:'OLE-SEARCH',from:'2026-12-17',to:'2026-12-17'}).length,2);
  assert.equal(R.vehiclePartsHistory(s,v,{termo:'outro veículo',from:'2026-12-15'}).length,0);
  assert.equal(R.vehiclePartsHistory(s,v,{termo:'anel',from:'2026-12-15',to:'2026-12-16'}).length,0);
  assert.equal(JSON.stringify(s),before);
});
test('peças excluídas continuam localizáveis pelo histórico e preservam o preço da retirada',()=>{
  const {s}=fixture();
  s.pecas[0].exclusao={motivo:'Arquivo'};
  s.pecas[0].valorUnitario=999;
  const rows=R.vehiclePartsHistory(s,v,{termo:'940/25',from:'2026-12-15'});
  assert.equal(rows.length,1);
  assert.equal(rows[0].valorUnitario,20);
  assert.equal(rows[0].valorTotal,40);
  assert.equal(R.vehiclePartsHistory(s,'veiculo-inexistente').length,0);
});
test('detalhe do veículo pesquisa durante digitação e limpa filtros sem alterar os demais históricos',()=>{
  const x=loadApp(), {s}=fixture(), controls=new Map();
  x.sandbox.UI={esc:String,kpi:()=>'',pageHeader:()=>'',table:(headers,rows)=>{assert.ok(rows.every(r=>r.length===headers.length));return rows.map(r=>r.join(' ')).join(' ');},option:()=>'',monthSelect:()=>'',readForm:()=>{},situacaoBadge:String,operacionalBadge:String,manutencaoBadge:String,badge:String};
  x.sandbox.OilScreens={situacaoBadge:String};
  x.sandbox.fetch=async()=>({ok:true,status:200,json:async()=>({data:{documento:null}})});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/vehicles.js'),'utf8'),x.sandbox);
  const main={innerHTML:'',querySelector(sel){if(!controls.has(sel))controls.set(sel,{innerHTML:'',textContent:'',value:'',events:{},addEventListener(e,h){this.events[e]=h;},focus(){this.focused=true;}});return controls.get(sel);}};
  const ctx={state:s,user:{permissoes:['veiculos','manutencao','almoxarifado','admin','combustivel']},toast(){}};
  x.api('VehicleScreens').detail(main,{id:v},ctx);
  assert.match(main.innerHTML,/id="v-parts-search"/);
  const parts=controls.get('#v-parts-table'), search=controls.get('#v-parts-search');
  const history=controls.get('#v-historico-tabela').innerHTML;
  assert.match(parts.innerHTML,/Correia auxiliar específica/);
  assert.match(parts.innerHTML,/Anel vedação especial/);
  assert.doesNotMatch(parts.innerHTML,/de outro veículo/);
  search.value='940/25 motor';search.events.input();
  assert.match(parts.innerHTML,/FLT-TEST-940/);
  assert.doesNotMatch(parts.innerHTML,/Correia auxiliar específica/);
  const from=controls.get('#v-parts-from');from.value='2026-12-16';from.events.change();
  assert.equal(parts.innerHTML,'');
  controls.get('#v-parts-clear').events.click();
  assert.equal(search.value,'');assert.equal(from.value,'');
  assert.equal(search.focused,true);
  assert.match(parts.innerHTML,/Correia auxiliar específica/);
  assert.equal(controls.get('#v-historico-tabela').innerHTML,history);
});
