import {Buffer} from 'node:buffer';
export const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export function originOK(req){const o=req.headers.get('origin');return !o||o===new URL(req.url).origin;}
export function imageData(value){const m=typeof value==='string'&&value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);return m?{mimeType:'image/'+m[1],data:m[2]}:null;}
// Photos are immutable; keep old data readable while new writes use separate free D1 stores.
export function storeFor(context){
 const {DB,DB_DATA,DB_PHOTOS_2,DB_PHOTOS_3}=context.env;
 const distinct=dbs=>[...new Set(dbs.filter(Boolean))];
 const photos=distinct([DB_PHOTOS_2,DB_PHOTOS_3]);
 const metadata=distinct([DB_DATA,DB]);
 const all=distinct([...metadata,...photos]);
 const cache=new Map(),sources=new Map();
 const capacityError=e=>/exceeded maximum db size|SQLITE_FULL|database or disk is full/i.test(String(e?.message||e));
 function readers(key){return key.startsWith('images/')?distinct([...photos,DB]):metadata;}
 async function row(key){
  if(!cache.has(key))cache.set(key,(async()=>{
   for(const db of distinct([sources.get(key),...readers(key)])){const result=await db.prepare('SELECT value,kind,metadata FROM inventory_objects WHERE key=?').bind(key).first();if(result)return result;}
   return null;
  })());
  return cache.get(key);
 }
 async function put(key,value,kind,meta={},onlyIfNew=false){
  if(onlyIfNew&&await row(key))return;
  const targets=kind==='binary'&&key.startsWith('images/')?(photos.length?photos:[DB]):[DB_DATA||DB];
  const encoded=JSON.stringify(meta);
  for(const db of targets){
   try{
    const result=await db.prepare(onlyIfNew?'INSERT OR IGNORE INTO inventory_objects (key,value,kind,metadata) VALUES (?,?,?,?)':'INSERT INTO inventory_objects (key,value,kind,metadata) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,kind=excluded.kind,metadata=excluded.metadata').bind(key,value,kind,encoded).run();
    cache.set(key,Promise.resolve({value,kind,metadata:encoded}));return result;
   }catch(e){if(!capacityError(e))throw e;}
  }
  const error=new Error('O armazenamento de fotos e contagens atingiu o limite. Suas fotos continuam neste aparelho; é necessário ampliar o armazenamento do sistema.');
  error.code='STORAGE_CAPACITY';throw error;
 }
 return {
 async get(key,{type='text'}={}){const r=await row(key);if(!r)return null;if(type==='json')return JSON.parse(r.value);if(type==='arrayBuffer'){const b=Buffer.from(r.value,'base64');return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}return r.value;},
 async getWithMetadata(key,{type}={}){const r=await row(key);if(!r)return null;const b=Buffer.from(r.value,'base64');return {data:type==='arrayBuffer'?b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength):r.value,metadata:JSON.parse(r.metadata)};},
 setJSON:(key,value)=>put(key,JSON.stringify(value),'json'),
 set:(key,bytes,{metadata,onlyIfNew}={})=>put(key,Buffer.from(bytes).toString('base64'),'binary',metadata,onlyIfNew),
 async list({prefix=''}){
  const dbs=prefix.startsWith('products/')||prefix.startsWith('analyses/')?metadata:all;
  const results=await Promise.all(dbs.map(db=>db.prepare('SELECT key FROM inventory_objects WHERE key>=? AND key<? ORDER BY key').bind(prefix,prefix+'\uffff').all()));
  results.forEach((r,i)=>r.results.forEach(({key})=>{if(!sources.has(key))sources.set(key,dbs[i]);}));
  return {blobs:[...new Set(results.flatMap(r=>r.results.map(x=>x.key)))].sort().map(key=>({key}))};
 }
 };
}
