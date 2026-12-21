import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {storeFor} from '../cloudflare/lib/common.mjs';
test('D1 adapter preserves quantities, binary photos, metadata and exact identifier prefixes',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../cloudflare/migrations/0001_objects.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...args){const st=sql.prepare(query);return {first:async()=>st.get(...args),run:async()=>st.run(...args),all:async()=>({results:st.all(...args)})};}};}};
 const store=storeFor({env:{DB}});await store.setJSON('products/789/one',{quantity:7});await store.setJSON('products/7890/two',{quantity:2});
 assert.equal((await store.get('products/789/one',{type:'json'})).quantity,7);
 assert.deepEqual((await store.list({prefix:'products/789/'})).blobs.map(x=>x.key),['products/789/one']);
 const bytes=Buffer.from([0,255,3,0]);await store.set('images/one',bytes,{metadata:{contentType:'image/jpeg'},onlyIfNew:true});await store.set('images/one',Buffer.from([1]),{onlyIfNew:true});
 const photo=await store.getWithMetadata('images/one',{type:'arrayBuffer'});assert.deepEqual(Buffer.from(photo.data),bytes);assert.equal(photo.metadata.contentType,'image/jpeg');assert.equal(await store.get('missing'),null);
 sql.close();
});
function database(){
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../cloudflare/migrations/0001_objects.sql',import.meta.url),'utf8'));
 const state={sql,queries:0,full:false,broken:false};
 state.binding={prepare(query){return {bind(...args){const st=sql.prepare(query);return {
 first:async()=>{state.queries++;return st.get(...args);},
 run:async()=>{state.queries++;if(state.broken)throw Error('D1_ERROR: connection interrupted');if(state.full)throw Error('D1_ERROR: Exceeded maximum DB size');return st.run(...args);},
 all:async()=>{state.queries++;return {results:st.all(...args)};}
 };}};}};return state;
}
test('full legacy database remains readable; counts and new photos use separate stores',async()=>{
 const legacy=database(),data=database(),photos=database(),reserve=database();
 const before=storeFor({env:{DB:legacy.binding}});
 await before.setJSON('products/789/old',{quantity:7,status:'pending'});
 await before.set('images/old',Buffer.from([1,2,3]),{metadata:{contentType:'image/jpeg'},onlyIfNew:true});legacy.full=true;
 const env={DB:legacy.binding,DB_DATA:data.binding,DB_PHOTOS_2:photos.binding,DB_PHOTOS_3:reserve.binding};
 const store=storeFor({env});assert.equal((await store.get('products/789/old',{type:'json'})).quantity,7);
 await store.setJSON('products/789/old',{quantity:7,status:'confirmed'});
 await store.setJSON('products/789/new',{quantity:9});
 await store.set('images/new',Buffer.from([4,5,6]),{metadata:{contentType:'image/jpeg'},onlyIfNew:true});
 await store.set('images/old',Buffer.from([99]),{onlyIfNew:true});
 const fresh=storeFor({env});assert.equal((await fresh.get('products/789/old',{type:'json'})).status,'confirmed');
 assert.deepEqual((await fresh.list({prefix:'products/789/'})).blobs.map(x=>x.key),['products/789/new','products/789/old']);
 assert.deepEqual(Buffer.from((await fresh.getWithMetadata('images/old',{type:'arrayBuffer'})).data),Buffer.from([1,2,3]));
 assert.deepEqual(Buffer.from(await fresh.get('images/new',{type:'arrayBuffer'})),Buffer.from([4,5,6]));
 assert.equal(photos.sql.prepare('SELECT count(*) AS n FROM inventory_objects').get().n,1,'old photos must not be copied or deleted');
 assert.equal(legacy.sql.prepare("SELECT json_extract(value,'$.status') AS status FROM inventory_objects WHERE key='products/789/old'").get().status,'pending','legacy data stays untouched');
 for(const db of [legacy,data,photos,reserve])db.sql.close();
});
test('photo capacity spills to reserve, while exhaustion is explicit and metadata stays writable',async()=>{
 const legacy=database(),data=database(),photos=database(),reserve=database();legacy.full=true;photos.full=true;
 const env={DB:legacy.binding,DB_DATA:data.binding,DB_PHOTOS_2:photos.binding,DB_PHOTOS_3:reserve.binding};
 const store=storeFor({env});await store.set('images/reserve',Buffer.from([8]),{onlyIfNew:true});
 assert.deepEqual(Buffer.from(await storeFor({env}).get('images/reserve',{type:'arrayBuffer'})),Buffer.from([8]));
 reserve.full=true;await assert.rejects(store.set('images/full',Buffer.from([9]),{onlyIfNew:true}),e=>e.code==='STORAGE_CAPACITY');
 await store.setJSON('products/still-writable',{quantity:999});assert.equal((await store.get('products/still-writable',{type:'json'})).quantity,999);
 for(const db of [legacy,data,photos,reserve])db.sql.close();
});
test('unrelated storage errors do not silently redirect writes',async()=>{
 const legacy=database(),data=database(),photos=database(),reserve=database();photos.broken=true;
 const env={DB:legacy.binding,DB_DATA:data.binding,DB_PHOTOS_2:photos.binding,DB_PHOTOS_3:reserve.binding};
 await assert.rejects(storeFor({env}).set('images/broken',Buffer.from([1])),/connection interrupted/);
 assert.equal(reserve.sql.prepare('SELECT count(*) AS n FROM inventory_objects').get().n,0);
 for(const db of [legacy,data,photos,reserve])db.sql.close();
});
test('gallery merges old and new counts without exceeding the Free plan query budget',async()=>{
 const legacy=database(),data=database(),photos=database(),reserve=database();
 for(let i=0;i<30;i++)await storeFor({env:{DB:(i<15?legacy:data).binding}}).setJSON('products/'+i,{quantity:i});
 for(const db of [legacy,data,photos,reserve])db.queries=0;
 const store=storeFor({env:{DB:legacy.binding,DB_DATA:data.binding,DB_PHOTOS_2:photos.binding,DB_PHOTOS_3:reserve.binding}});
 const {blobs}=await store.list({prefix:'products/'});const rows=await Promise.all(blobs.map(x=>store.get(x.key,{type:'json'})));
 assert.equal(rows.length,30);assert.equal(legacy.queries+data.queries+photos.queries+reserve.queries,32);
 for(const db of [legacy,data,photos,reserve])db.sql.close();
});
