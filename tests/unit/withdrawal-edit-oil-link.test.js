const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadApp}=require('../helpers/load-app');
const {validarRetiradasVinculadas,validarNovosVinculosPecas}=require('../../lib/workspace');
const copy=x=>JSON.parse(JSON.stringify(x));
const load=(a,f)=>vm.runInContext(fs.readFileSync(path.join(__dirname,'../..',f),'utf8'),a.sandbox);
function control(){return {value:'',textContent:'',innerHTML:'',disabled:false,dataset:{},events:{},addEventListener(k,fn){(this.events[k] ||= []).push(fn);},dispatchEvent(e){for(const fn of this.events[e.type]||[])fn(e);},hasAttribute(){return true;}};}

test('botão editar junto de excluir, correção salva uma única retirada e atualiza saldo',async()=>{
 const a=loadApp(),s=a.fresh(),r=s.movimentacoes.find(m=>m.id==='MOV-024'),W=a.api('Warehouse');
 let data={...r,quantidade:'2',valorUnitario:'19,90'},calls=0,done=0;
 const errs=control(),submit=control(),cancel=control(),form={...control(),querySelector:k=>({'.form-errors':errs,'[type="submit"]':submit,'[data-cancel-withdrawal-edit]':cancel}[k]),querySelectorAll:()=>[]};
 const editor={innerHTML:'',hidden:true,querySelector:()=>form};
 a.sandbox.UI={esc:String,readForm:()=>data,showErrors:(el,m)=>{el.textContent=m.join(' ');}};
 load(a,'js/modules/warehouse.js');const screen=a.api('WarehouseScreens');
 const ctx={state:s,user:{permissoes:['almoxarifado','admin']},save:async()=>{calls++;return true;},toast(){}};
 assert.match(screen.withdrawalActions(ctx,r),/data-edit-withdrawal[\s\S]*>Editar<\/button>[\s\S]*data-delete-withdrawal/);
 ctx.user.permissoes=['almoxarifado'];
 assert.doesNotMatch(screen.withdrawalActions(ctx,r),/data-delete-withdrawal/);
 screen.openWithdrawalEditor(editor,ctx,r.id,()=>done++);
 assert.equal(editor.hidden,false);assert.match(editor.innerHTML,/Salvar alterações/);
 const saldo=W.balance(s,r.pecaId),qty=r.quantidade,count=s.movimentacoes.length;
 data={...data,quantidade:'999999'};
 await form.events.submit[0]({preventDefault(){}});assert.equal(calls,0);assert.match(errs.textContent,/Saldo insuficiente/);
 data={...data,quantidade:'2'};
 await form.events.submit[0]({preventDefault(){}});
 assert.equal(calls,1);assert.equal(done,1);assert.equal(editor.hidden,true);
 assert.equal(s.movimentacoes.length,count);assert.equal(r.quantidade,2);assert.equal(r.valorUnitario,19.9);
 assert.equal(W.balance(s,r.pecaId),saldo+qty-2);
});

test('server protege retirada vinculada a óleo e aceita exclusão atômica; novo vínculo de óleo exige manutenção aberta',()=>{
 const a=loadApp(),s=a.fresh(),record=s.trocasOleo[0],r=s.movimentacoes.find(m=>m.tipo==='Saida');
 record.movimentacaoId=r.id;
 const n=copy(s);n.movimentacoes.find(x=>x.id===r.id).quantidade++;
 assert.deepEqual(validarRetiradasVinculadas(s,n),[r.id]);
 n.trocasOleo=n.trocasOleo.filter(t=>t.id!==record.id);n.movimentacoes=n.movimentacoes.filter(m=>m.id!==r.id);
 assert.deepEqual(validarRetiradasVinculadas(s,n),[]);
 const newOil=copy(s);newOil.trocasOleo.push({...record,id:'NEW-OIL',veiculoId:'VEI-002',manutencaoId:'MNT-0001'});
 assert.equal(validarNovosVinculosPecas(s,newOil).length,1);
 newOil.trocasOleo.at(-1).veiculoId='VEI-001';newOil.trocasOleo.at(-1).manutencaoId='MNT-0005';
 assert.deepEqual(validarNovosVinculosPecas(s,newOil),[]);
});

for(const external of [false,true]) test('troca '+(external?'externa':'do estoque')+' seleciona manutenção ao digitar placa',()=>{
 const a=loadApp(),s=a.fresh();a.sandbox.Event=class{constructor(type){this.type=type;}};
 for(const f of ['js/ui.js','js/modules/warehouse.js','js/modules/oil.js'])load(a,f);
 const screen=a.api('OilScreens'),input=control(),vehicle=control(),maintenance=control(),hint=control(),searchHint=control();
 input.dataset={search:'vehicle',searchFor:'veiculoId'};
 const map={'[name="veiculoId"]':vehicle,'input[type="hidden"][name="veiculoId"]':vehicle,'[name="manutencaoId"]':maintenance,'[data-maintenance-status]':hint,'[data-search-hint="veiculoId"]':searchHint,'[data-km-hint]':control()};
 const form={...control(),querySelector:k=>map[k]||null,querySelectorAll:()=>[input]};
 const slot={...control(),querySelector:()=>form};
 const main={...control(),querySelector:k=>k==='#oil-form'?form:k==='#oil-external-form-slot'?slot:control(),querySelectorAll:()=>[]};
 const ctx={state:s,user:{permissoes:['manutencao','almoxarifado']},save:async()=>true,go(){},toast(){}};
 if(external) screen.external(main,{},ctx);else screen.form(main,{},ctx);
 assert.match(external?slot.innerHTML:main.innerHTML,/data-maintenance-status/);
 input.value='DEM1A01';input.dispatchEvent({type:'input'});
 assert.equal(maintenance.value,'MNT-0005');assert.match(hint.textContent,/Vinculada automaticamente/);
 input.value='DEM2B02';input.dispatchEvent({type:'input'});
 assert.equal(maintenance.value,'');assert.match(hint.textContent,/Nenhuma manutenção aberta/);
});
