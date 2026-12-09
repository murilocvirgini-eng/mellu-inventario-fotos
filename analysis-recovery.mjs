const transient=new Set([408,425,429,500,502,503,504]);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export class AnalysisConnectionError extends Error {
 constructor(cause){
  super("A conexão foi interrompida durante a leitura. As fotos continuam aqui. Verifique a conexão e toque em Ler embalagem com IA novamente.",{cause});
 }
}
export async function postAnalysis(payload,{fetchImpl=fetch,wait=sleep,onRetry=()=>{},attempts=3,timeoutMs=35000,validate=()=>true,retryConnection=true}={}){
 const body=JSON.stringify(payload);
 for(let attempt=1;attempt<=attempts;attempt++){
  try{
   const response=await fetchImpl("/.netlify/functions/analyze",{method:"POST",headers:{"Content-Type":"application/json"},body,signal:AbortSignal.timeout(timeoutMs)}).catch(error=>{
    if(error instanceof TypeError)throw new AnalysisConnectionError(error);
    throw error;
   });
   let result;
   try{result=await response.json();}catch(error){
    if(error instanceof TypeError)throw new AnalysisConnectionError(error);
    if(["TimeoutError","AbortError"].includes(error.name))throw error;
    result=null;
   }
   if(!response.ok){
    const error=new Error(result?.error||(transient.has(response.status)?"O serviço demorou para responder. Suas fotos foram preservadas.":"Não foi possível concluir esta leitura."));
    error.retryable=result?.retryable===false?false:transient.has(response.status)||result?.retryable===true;
    error.code=result?.code;
    const after=Number(response.headers?.get("Retry-After"));error.delay=Number.isFinite(after)&&after>0?Math.min(after*1000,10000):null;
    throw error;
   }
   if(!result||!validate(result)){const error=new Error("O serviço retornou uma resposta incompleta. Suas fotos foram preservadas.");error.retryable=true;throw error;}
   return result;
  }catch(error){
   const retryable=error.retryable===true||(retryConnection&&error instanceof AnalysisConnectionError)||["TimeoutError","AbortError"].includes(error.name);
   if(!retryable||attempt===attempts)throw error;
   onRetry({attempt:attempt+1,attempts,code:error.code});
   await wait(error.delay??attempt*1000+Math.floor(Math.random()*300));
  }
 }
}
export async function readPhotoBatches(photos,{send,cache=new Map(),onProgress=()=>{},keyOf=async photo=>{
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(photo));
 return "photo:"+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
},concurrency=3,batchSize=1}){
 const ids=new Array(photos.length),inflight=new Map(),errors=[];
 let next=0,completed=0;
 async function worker(){
  while(next<photos.length){
   const start=next;
   next+=batchSize;
   const indexes=Array.from({length:Math.min(batchSize,photos.length-start)},(_,i)=>start+i);
   try{
    const keys=await Promise.all(indexes.map(index=>keyOf(photos[index])));
    const uniquePhotos=new Map(keys.map((key,i)=>[key,photos[indexes[i]]]));
    const groupKeys=[...uniquePhotos.keys()].sort();
    const cacheKey=groupKeys.length===1?groupKeys[0]:"group:"+JSON.stringify(groupKeys);
    let id=cache.get(cacheKey);
    if(!id){
     if(!inflight.has(cacheKey)){
      const pending=send({stage:"extract",images:[...uniquePhotos.values()]}).then(batch=>{
       if(typeof batch.batch_id!=="string")throw Error("Leitura incompleta das fotos.");
       cache.set(cacheKey,batch.batch_id);
       return batch.batch_id;
      });
      inflight.set(cacheKey,pending);
     }
     id=await inflight.get(cacheKey);
    }
    indexes.forEach(index=>{ids[index]=id;});
    completed+=indexes.length;
    onProgress({completed,total:photos.length});
   }catch(error){errors.push(error);}
  }
 }
 await Promise.all(Array.from({length:Math.min(concurrency,Math.ceil(photos.length/batchSize))},worker));
 if(errors.length)throw errors[0];
 return ids;
}

export async function readPhotoUploads(photos,{send,cache=new Map(),onProgress,onReconnect,keyOf}){
 const options={cache,onProgress,keyOf,concurrency:1,batchSize:3};
 try{
  return await readPhotoBatches(photos,{...options,send:payload=>send(payload,{retryConnection:false})});
 }catch(error){
  if(!(error instanceof AnalysisConnectionError))throw error;
  onReconnect?.();
  return readPhotoBatches(photos,{...options,send,concurrency:1,batchSize:1});
 }
}
