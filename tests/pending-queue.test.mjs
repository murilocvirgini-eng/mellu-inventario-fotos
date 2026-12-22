import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {expiryParts,identifierForSave} from '../lib/recognition.mjs';
const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
function setup(failure=422){
 const elements=new Map();
 function element(){return {children:[],disabled:false,value:'',textContent:'',append(...xs){this.children.push(...xs);},replaceChildren(){this.children=[];},setAttribute(){},focus(){}};}
 const $=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
 const entries=[1,2].map(n=>({request_id:'request-'+n,analysis_id:'analysis-'+n,quantity:n,location:'C'+n,status:'pending',product:{name:'Produto '+n,barcode:'7891234567895',validity:n===1?'':'12/2028'}}));
 const sent=[],persisted=[];let retries=0;
 const ctx=vm.createContext({$,document:{createElement:element,createTextNode:text=>({textContent:text})},entries,storageBroken:false,syncPromise:null,retryTimer:null,navigator:{onLine:true},AbortSignal,expiryParts,identifierForSave,
  productIdentifier:p=>p.barcode,status(){},persist:()=>persisted.push(JSON.parse(JSON.stringify(entries))),setTimeout:()=>{retries++;return 1;},clearTimeout(){},
  fetch:async(url,options)=>{const d=JSON.parse(options.body);sent.push(d);if(d.request_id==='request-1'&&!d.validity)return Response.json({error:failure===422?'Confira e preencha uma validade válida antes de salvar.':'Google lento',...(failure===422?{code:'VALIDITY_REQUIRED'}:{})},{status:failure});return Response.json({request_id:d.request_id,pagina1:true,historico:true});}});
 vm.runInContext(app.slice(app.indexOf('function renderEvents()'),app.indexOf('function showView(')),ctx);
 return {ctx,$,entries,sent,persisted,retries:()=>retries};
}
test('invalid expiry blocks only its own entry and later counts reach Sheets',async()=>{
 const s=setup();await s.ctx.sync();assert.equal(s.entries[0].blocked,'validity');assert.equal(s.entries[1].status,'confirmed');assert.equal(s.sent.length,2);assert.equal(s.retries(),0);
 const row=s.$('events').children.find(r=>r.children[0].textContent==='Produto 1');const input=row.children[3].children[0],button=row.children[4];
 input.value='31/12/2028';input.oninput();assert.equal(s.persisted.at(-1)[0].validity_draft,'31/12/2028');button.onclick();await s.ctx.sync();
 assert.equal(s.entries[0].status,'confirmed');assert.equal(s.sent.at(-1).validity,'31/12/2028');assert.equal(s.sent.at(-1).request_id,'request-1');assert.equal(s.sent.filter(x=>x.request_id==='request-2').length,1);assert.equal(s.entries[0].quantity,1);
});
test('one transient failure does not strand subsequent counts and is scheduled for retry',async()=>{
 const s=setup(503);await s.ctx.sync();assert.equal(s.entries[0].status,'pending');assert.equal(s.entries[1].status,'confirmed');assert.equal(s.retries(),1);
});
test('legacy server expiry errors are classified even without a structured error code',async()=>{
 const s=setup();const old=s.ctx.fetch;s.ctx.fetch=async(...args)=>{const r=await old(...args);if(r.status===422)return Response.json({error:'Confira e preencha uma validade válida antes de salvar.'},{status:503});return r;};await s.ctx.sync();assert.equal(s.entries[0].blocked,'validity');assert.equal(s.entries[1].status,'confirmed');
});

test('unconfirmed barcode correction survives queue and does not block other counts',async()=>{
 const s=setup();s.entries[0].product.barcode='0042882983065';s.entries[0].product.internal_code='REF-47';s.entries[0].product.validity='12/2028';
 s.ctx.fetch=async(url,init)=>{const d=JSON.parse(init.body);s.sent.push(d);if(d.request_id==='request-1'&&!d.barcode_confirmed_manually)return Response.json({code:'BARCODE_REQUIRED',error:'Confira o código'},{status:422});return Response.json({request_id:d.request_id,pagina1:true,historico:true});};
 await s.ctx.sync();assert.equal(s.entries[0].blocked,'barcode');assert.equal(s.entries[1].status,'confirmed');assert.equal(s.retries(),0);
 const row=s.$('events').children.find(r=>r.children[0].textContent==='Produto 1');
 row.children[6].children[0].checked=true;row.children[7].onclick();await s.ctx.sync();
 assert.equal(s.entries[0].status,'confirmed');assert.equal(s.sent.at(-1).barcode,'0042882983065');assert.equal(s.sent.at(-1).internal_code,'REF-47');assert.equal(s.sent.at(-1).barcode_confirmed_manually,true);assert.equal(s.sent.at(-1).request_id,'request-1');
});
test('a queued count accepts Indeterminado without changing quantity, codes or request id',async()=>{
 const s=setup();await s.ctx.sync();const row=s.$('events').children.find(r=>r.children[0].textContent==='Produto 1');
 row.children[3].children[0].value='Indeterminado';row.children[4].onclick();await s.ctx.sync();
 assert.equal(s.entries[0].status,'confirmed');assert.equal(s.sent.at(-1).validity,'Indeterminado');assert.equal(s.sent.at(-1).quantity,1);assert.equal(s.sent.at(-1).request_id,'request-1');
});
