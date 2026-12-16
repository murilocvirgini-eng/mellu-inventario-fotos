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
