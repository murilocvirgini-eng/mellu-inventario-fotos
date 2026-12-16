import {Buffer} from 'node:buffer';
export const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export function originOK(req){const o=req.headers.get('origin');return !o||o===new URL(req.url).origin;}
export function imageData(value){const m=typeof value==='string'&&value.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);return m?{mimeType:'image/'+m[1],data:m[2]}:null;}
export function storeFor(context){
 const db=context.env.DB;
 async function row(key){return db.prepare('SELECT value,kind,metadata FROM inventory_objects WHERE key=?').bind(key).first();}
 async function put(key,value,kind,metadata={},onlyIfNew=false){return db.prepare(onlyIfNew?'INSERT OR IGNORE INTO inventory_objects (key,value,kind,metadata) VALUES (?,?,?,?)':'INSERT INTO inventory_objects (key,value,kind,metadata) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,kind=excluded.kind,metadata=excluded.metadata').bind(key,value,kind,JSON.stringify(metadata)).run();}
 return {
 async get(key,{type='text'}={}){const r=await row(key);if(!r)return null;if(type==='json')return JSON.parse(r.value);if(type==='arrayBuffer'){const b=Buffer.from(r.value,'base64');return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}return r.value;},
 async getWithMetadata(key,{type}={}){const r=await row(key);if(!r)return null;const b=Buffer.from(r.value,'base64');return {data:type==='arrayBuffer'?b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength):r.value,metadata:JSON.parse(r.metadata)};},
 setJSON:(key,value)=>put(key,JSON.stringify(value),'json'),
 set:(key,bytes,{metadata,onlyIfNew}={})=>put(key,Buffer.from(bytes).toString('base64'),'binary',metadata,onlyIfNew),
 async list({prefix=''}){const r=await db.prepare('SELECT key FROM inventory_objects WHERE key>=? AND key<? ORDER BY key').bind(prefix,prefix+'\uffff').all();return {blobs:r.results};}
 };
}
