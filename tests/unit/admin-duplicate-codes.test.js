const {test}=require('node:test');
const assert=require('node:assert/strict');
const {loadApp}=require('../helpers/load-app');
const {assignPartCodes}=require('../../lib/part-codes');
const {validarInvariantes}=require('../../lib/workspace');
const copy=x=>JSON.parse(JSON.stringify(x));

test('ADM pode corrigir código para outro já usado, sem alterar saldo, histórico ou ID',()=>{
 const app=loadApp(),W=app.api('Warehouse'),s=app.fresh(),old=copy(s),[a,b]=s.pecas;
 const code=b.codigo;
 assert.equal(W.updatePartCode(s,a.id,code,true).ok,true);
 assert.equal(a.codigo,code);
 assert.equal(a.id,old.pecas[0].id);
 assert.equal(W.balance(s,a.id),W.balance(old,a.id));
 assert.equal(W.balance(s,b.id),W.balance(old,b.id));
 assert.deepEqual(s.movimentacoes,old.movimentacoes);
 assert.throws(()=>assignPartCodes(old,s),e=>e.code==='CODIGO_PECA_DUPLICADO');
 assert.deepEqual(assignPartCodes(old,s,true),[]);
 assert.deepEqual(validarInvariantes(s),[]);
 const next=copy(s);next.pecas[0].descricao='Descrição corrigida';
 assert.deepEqual(assignPartCodes(s,next),[]);
 const added=copy(next);added.pecas.push({...b,id:'PEC-NOVA'});
 assert.throws(()=>assignPartCodes(next,added,true),e=>e.code==='CODIGO_PECA_DUPLICADO');
 const newAuto=copy(next);newAuto.pecas.push({...b,id:'PEC-AUTO',codigoAutomatico:true,categoria:'FLT'});
 const result=assignPartCodes(next,newAuto,true);
 assert.equal(result.length,1);
 assert.ok(!next.pecas.some(p=>p.codigo===result[0].codigo));
});

test('edição em lote pelo ADM aceita códigos iguais, mantém validação e pesquisa não escolhe peça errada',()=>{
 const app=loadApp(),W=app.api('Warehouse'),S=app.api('Search'),s=app.fresh(),[a,b,c]=s.pecas;
 const desired=b.codigo;
 assert.equal(W.updatePartCodes(s,[{id:a.id,codigo:desired},{id:c.id,codigo:desired}],true).ok,true);
 assert.equal(S.part(s,desired).id,null);
 assert.equal(S.part(s,desired).count,3);
 for(const p of [a,b,c]) assert.equal(S.part(s,S.partLabel(p,s.pecas)).id,p.id);
 assert.deepEqual(copy(S.partFilter(s,desired)),[a.id,b.id,c.id]);
 const old=copy(s);
 assert.equal(W.updatePartCodes(s,[{id:a.id,codigo:'TEST-001'},{id:c.id,codigo:''}],true).ok,false);
 assert.deepEqual(s,old);
 assert.equal(W.updatePartCode(s,a.id,desired).ok,true,'código inalterado não bloqueia edição');
 assert.equal(W.updatePartCode(s,a.id,'NOVO-001').ok,true);
});

test('ADM pode corrigir pelo formulário completo; cadastro novo não pode repetir código',()=>{
 const app=loadApp(),W=app.api('Warehouse'),s=app.fresh(),[a,b]=s.pecas;
 const data={...a,codigo:b.codigo,valorUnitario:String(a.valorUnitario),estoqueMinimo:String(a.estoqueMinimo)};
 assert.equal(W.updatePart(s,a.id,data,true).ok,true);
 assert.equal(W.createPart(s,data).ok,false);
});
