import test from "node:test";
import assert from "node:assert/strict";
import {postAnalysis,readPhotoBatches,readPhotoUploads} from "../analysis-recovery.mjs";
const ok=id=>Response.json({batch_id:id});
const opts={wait:async()=>{},validate:x=>typeof x.batch_id==="string"};
test("recovers non-JSON 504 without another user click",async()=>{let calls=0,retries=0;const r=await postAnalysis({}, {...opts,fetchImpl:async()=>++calls===1?new Response("Gateway timeout",{status:504}):ok("read"),onRetry:()=>retries++});assert.equal(r.batch_id,"read");assert.equal(calls,2);assert.equal(retries,1);});
test("retries timeout and transient provider failure",async()=>{let calls=0;await postAnalysis({}, {...opts,fetchImpl:async()=>{calls++;if(calls===1)throw new DOMException("timeout","TimeoutError");if(calls===2)return Response.json({retryable:true},{status:503});return ok("read");}});assert.equal(calls,3);});
test("does not retry unreadable codes or conflicting expiry dates",async()=>{let calls=0;await assert.rejects(postAnalysis({}, {...opts,fetchImpl:async()=>{calls++;return Response.json({error:"As fotos mostram validades diferentes."},{status:422});}}),/validades diferentes/);assert.equal(calls,1);});
test("stops after bounded automatic attempts",async()=>{let calls=0;await assert.rejects(postAnalysis({}, {...opts,fetchImpl:async()=>{calls++;return new Response("timeout",{status:504});}}));assert.equal(calls,3);});
test("rejects incomplete successful response and recovers",async()=>{let calls=0;const r=await postAnalysis({}, {...opts,fetchImpl:async()=>++calls===1?Response.json({}):ok("complete")});assert.equal(calls,2);assert.equal(r.batch_id,"complete");});
test("retains successful photos and only resends failed photo on another attempt",async()=>{const cache=new Map(),calls=[],keyOf=async x=>x;let fail=true;const send=async p=>{const photo=p.images[0];calls.push(photo);if(photo==="back"&&fail)throw Error("temporary");return {batch_id:"id-"+photo};};await assert.rejects(readPhotoBatches(["front","back","date"],{send,cache,keyOf}));assert.equal(cache.size,2);fail=false;assert.deepEqual(await readPhotoBatches(["front","back","date"],{send,cache,keyOf}),["id-front","id-back","id-date"]);assert.deepEqual(calls.sort(),["back","back","date","front"]);});
test("deduplicates identical photos while preserving input order",async()=>{let calls=0;const ids=await readPhotoBatches(["a","a","b","a"],{send:async p=>{calls++;return {batch_id:p.images[0]};},keyOf:async x=>x});assert.deepEqual(ids,["a","a","b","a"]);assert.equal(calls,2);});
test("bounds active requests for ten photos",async()=>{let active=0,peak=0;const ids=await readPhotoBatches(Array.from({length:10},(_,i)=>String(i)),{keyOf:async x=>x,send:async p=>{peak=Math.max(peak,++active);await new Promise(r=>setTimeout(r,1));active--;return {batch_id:p.images[0]};}});assert.equal(ids.length,10);assert.equal(peak,3);});

test("a grouped upload with a browser load error recovers as individual photos",async()=>{
 const calls=[],cache=new Map();
 let recovering=false,active=0,peak=0;
 const send=(payload,options)=>postAnalysis(payload,{...opts,...options,fetchImpl:async()=>{
  calls.push(payload.images.join(","));
  if(!recovering)throw new TypeError("Load failed");
  active++;
  peak=Math.max(peak,active);
  await new Promise(resolve=>setImmediate(resolve));
  active--;
  return ok(payload.images[0]);
 }});
 const ids=await readPhotoUploads(["front","back","date"],{send,cache,keyOf:async x=>x,onReconnect:()=>{recovering=true;}});
 assert.deepEqual(ids,["front","back","date"]);
 assert.equal(peak,1);
 assert.deepEqual(calls,["front,back,date","front","back","date"]);
});
test("describes a persistent browser load error and keeps retries bounded",async()=>{
 let calls=0;
 await assert.rejects(postAnalysis({}, {...opts,fetchImpl:async()=>{
  calls++;
  throw new TypeError("Load Error");
 }}),/A conexão foi interrompida.*As fotos continuam aqui/);
 assert.equal(calls,3);
});

test("does not retry provider authorization errors even on a gateway response",async()=>{
 let calls=0;
 await assert.rejects(postAnalysis({}, {...opts,fetchImpl:async()=>{
  calls++;
  return Response.json({error:"O serviço de IA recusou a autorização de acesso.",retryable:false,code:"ai_authorization"},{status:502});
 }}),/autorização/);
 assert.equal(calls,1);
});

test("three users send nine photos in three grouped requests and recover a temporary authorization refusal",async()=>{
 let active=0,peak=0,calls=0,retries=0;
 const jobs=Array.from({length:3},(_,user)=>{
  let refused=false;
  const send=(payload,options)=>postAnalysis(payload,{...opts,...options,onRetry:info=>{
   assert.equal(info.code,"ai_authorization");
   retries++;
  },fetchImpl:async()=>{
   calls++;
   if(user===0&&!refused){
    refused=true;
    return Response.json({code:"ai_authorization",retryable:true},{status:503});
   }
   active++;
   peak=Math.max(peak,active);
   assert.equal(payload.images.length,3);
   await new Promise(resolve=>setImmediate(resolve));
   active--;
   return ok("batch-"+user);
  }});
  return readPhotoUploads(["front","back","date"],{send,keyOf:async x=>x});
 });
 const results=await Promise.all(jobs);
 assert.equal(calls,4);
 assert.equal(retries,1);
 assert.equal(peak,3);
 results.forEach((ids,user)=>assert.deepEqual(ids,Array(3).fill("batch-"+user)));
});
test("ten photos use four bounded groups and successful groups are reused after failure",async()=>{
 const cache=new Map(),calls=[];
 let fail=true;
 const send=async payload=>{
  calls.push(payload.images.join(","));
  if(payload.images.includes("3")&&fail)throw Error("temporary");
  return {batch_id:"batch-"+payload.images.join("-")};
 };
 const photos=Array.from({length:10},(_,i)=>String(i));
 await assert.rejects(readPhotoUploads(photos,{send,cache,keyOf:async x=>x}));
 assert.equal(cache.size,3);
 fail=false;
 const ids=await readPhotoUploads(photos,{send,cache,keyOf:async x=>x});
 assert.equal(ids.length,10);
 assert.deepEqual(calls,["0,1,2","3,4,5","6,7,8","9","3,4,5"]);
});

test("removing a photo never reuses a group receipt that still contains it",async()=>{
 const cache=new Map(),calls=[];
 const send=async payload=>{calls.push(payload.images);return {batch_id:"group-"+calls.length};};
 const first=await readPhotoUploads(["front","back","date"],{send,cache,keyOf:async x=>x});
 const second=await readPhotoUploads(["front","date"],{send,cache,keyOf:async x=>x});
 assert.deepEqual(first,["group-1","group-1","group-1"]);
 assert.deepEqual(second,["group-2","group-2"]);
 assert.deepEqual(calls,[["front","back","date"],["front","date"]]);
});
