import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import analyze from '../cloudflare/functions/analyze.mjs';
import {storeFor} from '../cloudflare/lib/common.mjs';
const image=n=>'data:image/jpeg;base64,'+Buffer.from('test photo '+n).toString('base64');
const exhausted=()=>new Error("4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage.");
function setup(answer,extraEnv={}){
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../cloudflare/migrations/0001_objects.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...args){const st=sql.prepare(query);return {first:async()=>st.get(...args),run:async()=>st.run(...args),all:async()=>({results:st.all(...args)})};}};}};
 let calls=0;const env={DB,AI:{async run(){return {response:await answer(++calls)};}},...extraEnv};const store=storeFor({env});
 return {sql,store,get calls(){return calls;},async run(body){const r=await analyze(new Request('https://test.local/.netlify/functions/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),{env});return {status:r.status,...await r.json()};}};
}
test('exhausted quota preserves images, opens required manual fields and stops repeated AI calls',async()=>{
 const s=setup(()=>{throw exhausted();});try{
 const batch=await s.run({stage:'extract',images:[image(1)]});assert.equal(batch.status,200);assert.ok(batch.batch_id);
 const result=await s.run({batch_ids:[batch.batch_id]});assert.equal(result.status,200);assert.equal(result.ai_unavailable,'quota');assert.equal(result.product.requires_manual_name,true);assert.equal(result.product.name,'');assert.match(result.warnings.join(' '),/cota gratuita diária.*esgotada/);
 const stored=await s.store.get('analyses/'+result.analysis_id,{type:'json'});assert.equal(stored.photos.length,1);assert.ok(await s.store.getWithMetadata('images/'+stored.photos[0],{type:'arrayBuffer'}));
 assert.equal((await s.run({stage:'extract',images:[image(2)]})).status,200);assert.equal(s.calls,1);
 assert.equal((await s.store.list({prefix:'ocr/'})).blobs.length,0);
 }finally{s.sql.close();}
});
test('quota in one photo preserves fields successfully read from other photos',async()=>{
 const s=setup(n=>{if(n>1)throw exhausted();return {name:'Sabonete',barcode:'7891234567895',validity:'12/2027'};});try{
 const b=await s.run({stage:'extract',images:[image(1),image(2)]});const r=await s.run({batch_ids:[b.batch_id]});assert.equal(r.status,200);assert.equal(r.product.name,'Sabonete');assert.equal(r.product.barcode,'7891234567895');assert.equal(r.product.validity,'12/2027');assert.equal(r.ai_unavailable,'quota');
 }finally{s.sql.close();}
});
test('quota during barcode recovery keeps the original name and expiry editable',async()=>{
 const s=setup(n=>{if(n>1)throw exhausted();return {name:'Creme',validity:'05/2027'};});try{
 const b=await s.run({stage:'extract',images:[image(1)]});const r=await s.run({batch_ids:[b.batch_id]});assert.equal(r.status,200);assert.equal(r.product.name,'Creme');assert.equal(r.product.validity,'05/2027');assert.equal(r.ai_unavailable,'quota');assert.equal(s.calls,2);
 }finally{s.sql.close();}
});
test('quota during description reconciliation keeps the successful readings',async()=>{
 const s=setup(n=>{if(n>2)throw exhausted();return {name:n===1?'Creme':'Creme corporal',barcode:'7891234567895',validity:'12/2027'};});try{
 const b=await s.run({stage:'extract',images:[image(1),image(2)]});const r=await s.run({batch_ids:[b.batch_id]});assert.equal(r.status,200);assert.equal(r.product.name,'Creme corporal');assert.equal(r.ai_unavailable,'quota');assert.equal(s.calls,3);
 }finally{s.sql.close();}
});
test('quota marker from a previous UTC day does not disable new AI readings',async()=>{
 const s=setup(()=>({name:'Produto',barcode:'7891234567895'}));try{
 await s.store.setJSON('ai/quota/2020-01-01',{exhausted:true});const r=await s.run({images:[image(1)]});assert.equal(r.status,200);assert.equal(r.ai_unavailable,null);assert.equal(s.calls,1);
 }finally{s.sql.close();}
});

test('an OpenAI connection bypasses exhausted Cloudflare quota and keeps its own model identifier',async t=>{
 let calls=0;
 t.mock.method(globalThis,'fetch',async(_url,options)=>{calls++;const requested=JSON.parse(options.body).model;if(requested==='gpt-6.1-terra')return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({observations:[{barcode:'7891234567895',barcode_text:'7891234567895',barcode_clear:true,validity:'12/2027',expiry_text:'VAL 12/2027',expiry_kind:'expiry',expiry_clear:true}]})}]}]});assert.equal(requested,'gpt-6-luna');return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({name:'Creme',brand:'Marca',brand_complete:true,barcode:'7891234567895',validity:'12/2027'})}]}]});});
 const s=setup(()=>{throw Error('Old provider must not run');},{OPENAI_API_KEY:'unit-test-key'});try{
 await s.store.setJSON('ai/quota/'+new Date().toISOString().slice(0,10),{exhausted:true});
 const r=await s.run({images:[image(1)],quality:'standard'});assert.equal(r.status,200);assert.equal(r.model,'gpt-6-luna');assert.equal(r.ai_unavailable,null);assert.equal(r.product.name,'Marca · Creme');assert.equal(r.product.barcode,'7891234567895');assert.equal(calls,2);assert.equal(s.calls,0);
 }finally{s.sql.close();}
});
