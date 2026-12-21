import test from 'node:test';
import assert from 'node:assert/strict';
import analyze from '../cloudflare/functions/analyze.mjs';
import {postAnalysis} from '../analysis-recovery.mjs';
test('full storage is reported as capacity, without blaming focus or calling the AI',async()=>{
 let calls=0;
 const DB={prepare(){return {bind(){return {first:async()=>null,run:async()=>{throw Error('D1_ERROR: Exceeded maximum DB size');}};}};}};
 const request=new Request('https://inventory.test/.netlify/functions/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({stage:'extract',images:['data:image/jpeg;base64,YQ==']})});
 const response=await analyze(request,{env:{DB,AI:{run:async()=>{calls++;}}}});
 const body=await response.json();assert.equal(response.status,507);assert.equal(body.code,'storage_capacity');assert.equal(body.retryable,false);assert.match(body.error,/armazenamento/);assert.doesNotMatch(body.error,/foco/);assert.equal(calls,0);
 let retries=0;
 await assert.rejects(postAnalysis({}, {fetchImpl:async()=>{retries++;return Response.json(body,{status:507});},wait:async()=>{}}),/armazenamento/);
 assert.equal(retries,1);
});
