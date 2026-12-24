const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {loadApp}=require('../helpers/load-app');

test('estoque encontra palavras parciais e referências em qualquer ordem, como peças externas',()=>{
  const app=loadApp(), W=app.api('Warehouse'), U=app.api('Utils'), state=app.fresh();
  Object.assign(state.pecas[0],{palavrasChave:'lubrificação',codigoFabricante:'MANN-W940/25',observacao:'Fornecedor São José',dataEntrada:'2026-12-10'});
  Object.assign(state.pecas[1],{dataEntrada:'2026-12-20'});
  const rows=W.inventory(state);
  const ids=f=>W.filterInventory(rows,f).map(p=>p.id).join(',');
  for (const termo of ['940/25 motor','JOSE filtr','brifica MANN','motor 1001', '  ÓLEO    W940 ', 'lubrificante jose']) {
    assert.equal(ids({termo}), 'PEC-001',termo);
  }
  assert.ok(U.matchesSearchWords(['Filtro de óleo','São José','MANN-W940/25'],'940/25 JOSE filtr'));
  assert.equal(ids({termo:'motor 001'}),'PEC-001,PEC-006'); // sufixo comum a dois códigos
  assert.equal(ids({termo:'pneu jose'}),'');
  assert.equal(ids({termo:'filtro',from:'2026-12-01',to:'2026-12-15',categoria:'FLT'}),'PEC-001');
  assert.equal(ids({termo:'filtro',from:'2026-12-20',to:'2026-12-20'}),'PEC-002');
  assert.equal(ids({from:'2026-12-21'}),'');
  assert.equal(ids({from:'2026-12-21',to:'2026-12-01'}),'');
  state.pecas[0].exclusao={motivo:'Arquivo'};
  assert.equal(W.filterInventory(W.inventory(state),{termo:'940/25'}).length,0);
});

test('tela do estoque atualiza ao digitar, filtra por datas e limpa todos os filtros',()=>{
  const app=loadApp(), state=app.fresh();
  state.pecas[0].dataEntrada='2026-12-10';
  state.pecas[1].dataEntrada='2026-12-20';
  const controls={};
  for(const [id,value] of Object.entries({'stock-term':'','stock-from':'','stock-to':'','stock-categoria':'Todas','stock-situacao':'Todas','stock-uso':'Todos','stock-order':'recent','stock-clear':'','stock-summary':'','stock-table':''})){
    controls['#'+id]={value,textContent:'',innerHTML:'',events:{},addEventListener(e,h){this.events[e]=h;},focus(){this.focused=true;}};
  }
  const main={innerHTML:'',querySelector:s=>controls[s]};
  app.sandbox.UI={esc:v=>String(v??''),pageHeader:()=>'',kpi:()=>'',option:(v,l)=>v,table:(_cols,rows)=>JSON.stringify(rows),badge:v=>v};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../js/modules/warehouse.js'),'utf8'),app.sandbox);
  app.api('WarehouseScreens').stock(main,{}, {state});
  assert.match(main.innerHTML,/Pesquisar peças/);
  assert.match(main.innerHTML,/id="stock-from"/);
  controls['#stock-term'].value='iltro';
  controls['#stock-term'].events.input();
  assert.match(controls['#stock-table'].innerHTML,/FLT-1001/);
  assert.doesNotMatch(controls['#stock-table'].innerHTML,/PNE-8001/);
  controls['#stock-from'].value='2026-12-20';
  controls['#stock-from'].events.change();
  assert.match(controls['#stock-table'].innerHTML,/FLT-1002/);
  assert.doesNotMatch(controls['#stock-table'].innerHTML,/FLT-1001/);
  controls['#stock-clear'].events.click();
  for(const id of ['stock-term','stock-from','stock-to']) assert.equal(controls['#'+id].value,'');
  assert.match(controls['#stock-table'].innerHTML,/FLT-1001/);
  assert.match(controls['#stock-table'].innerHTML,/PNE-8001/);
  assert.equal(controls['#stock-term'].focused,true);
});
