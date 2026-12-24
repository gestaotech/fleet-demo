const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadApp}=require('../helpers/load-app');
const {processarExclusoesPecas,validarEstado}=require('../../lib/workspace');
const {merge}=require('../../js/core/concurrency');
const app=loadApp(), W=app.api('Warehouse'), R=app.api('Reports'), S=app.api('Search');
const copy=x=>JSON.parse(JSON.stringify(x));
const admin={id:'user1',nome:'Admin real',permissoes:['admin','almoxarifado']};
const sessao={usuario:admin,permissoes:admin.permissoes};
const now=new Date('2026-12-24T15:30:00Z');
const part=s=>s.pecas.find(p=>s.movimentacoes.some(m=>m.pecaId===p.id && m.tipo==='Saida'));
test('exclusão mantém movimentos e custos mas remove o cadastro do estoque ativo',()=>{
 const base=app.fresh(), state=copy(base), p=part(state);
 const balance=W.balance(base,p.id), costs=R.fullReport(base).custos.total;
 assert.equal(W.deletePart(state,p.id,'Cadastro obsoleto',admin).ok,true);
 const result=processarExclusoesPecas(base,state,sessao,now);
 assert.equal(result[0].exclusao.saldo,balance);
 assert.equal(result[0].exclusao.responsavel,'Admin real');
 assert.equal(result[0].exclusao.data,'2026-12-24');
 assert.deepEqual(state.movimentacoes,base.movimentacoes);
 const persisted=copy(state); delete persisted.usuarios; assert.deepEqual(validarEstado(persisted),[]);
 assert.equal(W.inventory(state).some(r=>r.id===p.id),false);
 assert.equal(S.part(state,p.codigo).id,null);
 assert.equal(S.partFilter(state,p.codigo),p.id);
 assert.equal(W.addEntry(state,{pecaId:p.id,quantidade:'1',valorUnitario:'10',data:'2026-12-24',responsavel:'Admin'}).ok,false);
 assert.equal(R.fullReport(state).custos.total,costs);
 assert.equal(R.fullReport(state).almoxarifado.pecas,R.fullReport(base).almoxarifado.pecas-1);
 assert.equal(R.fullReport(state).almoxarifado.retiradas,R.fullReport(base).almoxarifado.retiradas);
 assert.equal('exclusoes' in R.fullReport(state),false);
 const rows=R.deletedPartsReport(state,{from:'2026-12-24',to:'2026-12-24',termo:p.codigo});
 assert.equal(rows.length,1);
 assert.equal(rows[0].movimentos.length,base.movimentacoes.filter(m=>m.pecaId===p.id).length);
 assert.equal(R.deletedPartsReport(state,{to:'2026-12-23'}).length,0);
});
test('servidor impede exclusão física, falsificação de autor e exclusão sem permissão',()=>{
 const base=app.fresh(), p=part(base), state=copy(base);
 assert.equal(W.deletePart(state,p.id,'',admin).ok,false);
 assert.equal(W.deletePart(state,p.id,'motivo',{permissoes:['almoxarifado']}).ok,false);
 state.pecas=state.pecas.filter(x=>x.id!==p.id);
 assert.throws(()=>processarExclusoesPecas(base,state,sessao,now),/Exclusão física/);
 const next=copy(base);
 W.deletePart(next,p.id,'motivo',admin);
 next.pecas.find(x=>x.id===p.id).exclusao.responsavel='Falsificado';
 assert.throws(()=>processarExclusoesPecas(base,next,{...sessao,permissoes:['almoxarifado']},now),/Somente administradores/);
 processarExclusoesPecas(base,next,sessao,now);
 assert.equal(next.pecas.find(x=>x.id===p.id).exclusao.responsavel,'Admin real');
});
test('arquivo é imutável e impede novos movimentos, alterações e remoção de histórico',()=>{
 const base=app.fresh(), p=part(base), archived=copy(base);
 W.deletePart(archived,p.id,'motivo',admin);
 processarExclusoesPecas(base,archived,sessao,now);
 for(const mutate of [
  s=>delete s.pecas.find(x=>x.id===p.id).exclusao,
  s=>{s.pecas.find(x=>x.id===p.id).descricao='Forjado';},
  s=>{s.movimentacoes.find(x=>x.pecaId===p.id).quantidade+=1;},
  s=>{s.movimentacoes=s.movimentacoes.filter(x=>x.pecaId!==p.id);},
  s=>{s.movimentacoes.push({...s.movimentacoes.find(x=>x.pecaId===p.id),id:'novo'});}
 ]){const next=copy(archived); mutate(next); assert.throws(()=>processarExclusoesPecas(archived,next,sessao,now),/histórico/);}
 assert.deepEqual(processarExclusoesPecas(archived,copy(archived),sessao,now),[]);
});
test('exclusão simultânea com mudança de outra peça mantém as duas alterações',()=>{
 const base=app.fresh(), p=part(base), a=copy(base), b=copy(base);
 W.deletePart(a,p.id,'motivo',admin);
 b.pecas.find(v=>v.id!==p.id).observacao='Outra alteração';
 const merged=merge(base,a,b);
 assert.deepEqual(merged.conflicts,[]);
 assert.equal(processarExclusoesPecas(b,merged.state,sessao,now).length,1);
 assert.equal(merged.state.pecas.find(v=>v.id!==p.id).observacao,'Outra alteração');
});
