import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {gzipSync,gunzipSync} from "node:zlib";
import {identifierForSave,expiryParts} from "../lib/recognition.mjs";
const analysisId="11111111-1111-4111-8111-111111111111";
const requestId="22222222-2222-4222-8222-222222222222";
async function setup(){
 const source=(await readFile(new URL("../cloudflare/functions/save-count.mjs",import.meta.url),"utf8"))
  .replace(/^import .*;\n/gm,"")
  .replace(/^import catalog from .*;\n/gm,"")
  .replace("export default async(req,context)=>","async function handler(req,context)")
  .replace("const stock=JSON.parse(gunzipSync(Buffer.from(catalog,\"base64\")).toString());",`const catalog=${JSON.stringify(gzipSync(Buffer.from("{}")).toString("base64"))};const stock=JSON.parse(gunzipSync(Buffer.from(catalog,"base64")).toString());`);
 const records=new Map([["analyses/"+analysisId,{product:{name:"Creme Esfoliante",barcode:"",validity:"05/2027"},photos:[],model:"gemini-3.5-flash-lite"}]]),posts=[];
 const context=vm.createContext({Response,Date,JSON,Number,String,Buffer,AbortSignal,process:{env:{}},console,
  gunzipSync,identifierForSave,expiryParts,json:(v,s=200)=>Response.json(v,{status:s}),originOK:()=>true,
  storeFor:()=>({get:async k=>records.get(k)||null,setJSON:async(k,v)=>records.set(k,v)}),
  fetch:async(url,options)=>{const d=JSON.parse(options.body);posts.push(d);return Response.json({ok:true,request_id:d.request_id,pagina1:true,historico:true});}});
 vm.runInContext(source+"\nthis.handler=handler;",context);
 return {records,posts,run:body=>context.handler({method:"POST",headers:new Headers(),json:async()=>body},{env:{}})};
}
test("saves internal-code inventory with an explicit pending marker and unchanged Sheets contract",async()=>{
 const s=await setup(),response=await s.run({request_id:requestId,analysis_id:analysisId,quantity:7,location:"Estoque 1 - C2",internal_code:"SKU-47",product_name:"Creme Esfoliante"});
 const result=await response.json();assert.equal(response.status,200);assert.equal(result.pagina1,true);assert.equal(result.historico,true);
 assert.equal(s.posts[0].codigo,"INTERNO: SKU-47");assert.equal(s.posts[0].estoque_real,7);assert.equal(s.posts[0].localizacao,"Estoque 1 - C2");
 const saved=[...s.records.entries()].find(([key])=>key.startsWith("products/"));assert.equal(saved[1].product.barcode_status,"pending");
});
test("saves valid UPC-A as a validated GTIN",async()=>{
 const s=await setup(),response=await s.run({request_id:requestId,analysis_id:analysisId,quantity:2,location:"Mostruário",barcode:"036 000-291452",internal_code:"SKU-47"});
 assert.equal(response.status,200);assert.equal(s.posts[0].codigo,"036000291452");assert.equal(s.posts[0].estoque_real,2);
});
test("blocks an unconfirmed invalid barcode even when a SKU exists",async()=>{
 const s=await setup(),response=await s.run({request_id:requestId,analysis_id:analysisId,quantity:1,location:"Estoque",barcode:"4006381333932",internal_code:"SKU-47"});
 assert.equal(response.status,422);assert.equal((await response.json()).code,"BARCODE_REQUIRED");assert.equal(s.posts.length,0);
});

test('an unresolved expiry cannot silently be saved, and manual correction preserves quantity',async()=>{
 const s=await setup();s.records.get('analyses/'+analysisId).product.requires_manual_validity=true;
 const payload={request_id:requestId,analysis_id:analysisId,quantity:9,location:'TESTE',barcode:'7891234567895',validity:''};
 const blocked=await s.run(payload);assert.equal(blocked.status,422);assert.equal(s.posts.length,0);
 const corrected=await s.run({...payload,validity:'12/2027'});assert.equal(corrected.status,200);assert.equal(s.posts[0].validade,'12/2027');assert.equal(s.posts[0].estoque_real,9);
});

test('confirmed retry is acknowledged before obsolete expiry validation and never writes again',async()=>{
 const s=await setup();s.records.get('analyses/'+analysisId).product.requires_manual_validity=true;
 const payload={request_id:requestId,analysis_id:analysisId,quantity:9,location:'TESTE',barcode:'7891234567895',validity:'12/2028'};
 assert.equal((await s.run(payload)).status,200);
 assert.equal((await s.run({...payload,validity:''})).status,200);assert.equal(s.posts.length,1);
});

test('manually confirmed barcode and SKU survive save and confirmed retry without duplication',async()=>{
 const s=await setup(),d={request_id:requestId,analysis_id:analysisId,quantity:0,location:'TESTE',barcode:'0042882983065',internal_code:'REF-47',barcode_confirmed_manually:true};
 assert.equal((await s.run(d)).status,200);assert.equal(s.posts[0].codigo,d.barcode);
 const saved=[...s.records.entries()].find(([k])=>k.startsWith('products/'))[1];
 assert.equal(saved.product.internal_code,d.internal_code);assert.equal(saved.product.barcode,d.barcode);assert.equal(saved.product.barcode_status,'manual');
 assert.equal((await s.run(d)).status,200);assert.equal(s.posts.length,1);
});
for(const value of ['Indeterminado','Indeterminada','Sem prazo de validade','Não se aplica','Conforme embalagem: indeterminada'])test('preserves entered validity text in Sheets and count record: '+value,async()=>{
 const s=await setup();s.records.get('analyses/'+analysisId).product.requires_manual_validity=true;
 const payload={request_id:requestId,analysis_id:analysisId,quantity:0,location:'TESTE',barcode:'7891234567895',internal_code:'7333',validity:value};
 assert.equal((await s.run(payload)).status,200);assert.equal(s.posts[0].validade,value);
 const saved=[...s.records.entries()].find(([k])=>k.startsWith('products/'))[1];assert.equal(saved.product.validity,value);assert.equal(saved.product.internal_code,'7333');
 assert.equal((await s.run(payload)).status,200);assert.equal(s.posts.length,1);
});
test('indefinite validity from the original reading is retained when an older client omits the field',async()=>{
 const s=await setup();s.records.get('analyses/'+analysisId).product.validity='Indeterminada';s.records.get('analyses/'+analysisId).product.requires_manual_validity=true;
 assert.equal((await s.run({request_id:requestId,analysis_id:analysisId,quantity:0,location:'TESTE',barcode:'7891234567895'})).status,200);assert.equal(s.posts[0].validade,'Indeterminada');
});
