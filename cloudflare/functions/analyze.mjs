import {reconcileCritical,verificationPrompt} from "../lib/verification.mjs";
import {aiClient,aiModel} from "../lib/ai.mjs";
import {randomUUID,createHash} from "node:crypto";
import {json,storeFor,originOK,imageData} from "../lib/common.mjs";
import {decodePhotoEAN,prepareLabelImages} from "../lib/barcode.mjs";
import {mergeReadings,validEAN,barcodeDigits} from "../lib/recognition.mjs";
const quotaMessage="A cota gratuita diária da IA foi esgotada. Preencha ou confira os dados manualmente para continuar; as fotos e a contagem podem ser salvas normalmente.";
const quotaError=e=>Number(e?.code)===4006||/4006:|daily free allocation|daily.*neuron|neuron.*daily/i.test(String(e?.message||""));
const uuid=/^[a-f0-9-]{36}$/i;
const prompt="A loja se chama MELLU e coloca etiquetas de preço próprias nas embalagens. Ignore a palavra MELLU, o logotipo MELLU COSMÉTICOS e os preços dessas etiquetas ao identificar o produto. MELLU nunca deve ser retornado como marca, nome, linha ou variante. Leia a marca e o nome originais impressos na embalagem pelo fabricante. Se a etiqueta esconder esses dados e eles não estiverem visíveis em outra foto, retorne null nos respectivos campos, sem usar o nome da loja nem inventar informações. Leia esta foto de UMA embalagem. Extraia somente informações claramente visíveis, sem completar letras ou números cortados. Responda JSON: {\"brand\":marca ou null,\"name\":nome comercial/tipo E linha do produto, copiando os dois textos, ou null,\"specifications\":TODAS as características que distinguem a versão: tonalidade e número da cor, tipo/cor de cabelo, indicação para grisalhos e brancos, fragrância ou modelo, ou null,\"content\":peso ou volume líquido com unidade, por exemplo 500 g ou 200 ml, ou null,\"barcode\":dígitos impressos abaixo das barras, como string, ou null,\"internal_code\":código interno/SKU claramente impresso que não seja o código de barras, como string, ou null,\"validity\":validade como impressa, inclusive Indeterminada quando explicitamente indicada, ou null}. O name deve conter o TIPO ESPECÍFICO impresso (ex.: condicionador tonalizante), além da linha. Não resuma a um cabeçalho genérico como Coloração Profissional quando houver um tipo mais específico visível. Em specifications preserve a indicação de tipo/cor de cabelo, tonalidade/número da cor e demais diferenças entre versões, mesmo em letras menores ou no verso. Exemplo SOMENTE se estiver impresso: Condicionador tonalizante · Para cabelos grisalhos e brancos. Essas indicações identificam a versão e não são propaganda. Nunca copie o exemplo se não estiver visível. A descrição será marca + nome + variante + peso/volume. Priorize o rótulo FRONTAL para marca, nome e variante; use outras faces para completar peso/volume. Não use fabricante/distribuidor/endereço como nome, não inclua propaganda, benefícios, ingredientes extensos, lote, composição, número de aplicações nem validade na descrição. Preserve todos os dígitos e zeros iniciais do código; se somente parte dos dígitos estiver legível, copie exatamente essa parte, sem completar. Não confunda fabricação ou lote com validade. Nunca classifique lote, fabricação ou validade como código interno. O código de barras pode estar de lado ou invertido: leia na orientação correta. Inclua o primeiro dígito separado à esquerda das barras e o último à direita; não confunda o código interno com EAN/UPC.";
const fastPrompt=prompt+" Prioridade máxima: a VALIDADE. Procure carimbos na tampa, no fundo e perto das barras, inclusive de lado. Transcreva meses impressos como JAN/2028 ou OUT/27 sem tratar como ilegíveis. Preserve o código interno/REF/SKU separadamente do EAN e do lote. "+" Inclua também brand_complete (booleano). Para brand, copie somente o logotipo inteiro: se o começo ou o fim da palavra estiver cortado, oculto pela curvatura ou sem leitura segura, use brand=null e brand_complete=false. Quando o logotipo estiver inteiro, brand_complete=true. Inclua sufixos do próprio logotipo, como PRO. Não complete a marca por semelhança ou memória.";
async function readLabelTogether(images,model,env){
 const direct=env.MELLU_GEMINI_API_KEY;
 const ai=aiClient(env);
 images=prepareLabelImages(images);
 const instruction="Todas as fotos são ângulos do MESMO produto. Combine as partes visíveis. A marca pode aparecer distorcida numa face e estar inteira em outra: use a face em que o logotipo aparece por inteiro. Para o nome, priorize o título comercial completo no painel frontal, preservando a linha. Não troque o nome do produto por slogan como EPILAÇÃO PROFISSIONAL. "+fastPrompt;
 const r=await ai.models.generateContent({model,contents:[{role:"user",parts:[{text:instruction},...images.map(img=>({inlineData:img}))]}],config:{responseMimeType:"application/json",temperature:0,thinkingConfig:{thinkingLevel:"minimal"},mediaResolution:"MEDIA_RESOLUTION_HIGH"}});
 const result=parseGeminiJSON(r.text);
 if(!result||typeof result!=="object"||Array.isArray(result))throw new SyntaxError("Leitura inválida");
 return result;
}
async function recoverBarcode(images,model,env){
 const direct=env.MELLU_GEMINI_API_KEY;
 const ai=aiClient(env);
 const r=await ai.models.generateContent({model,contents:[{role:"user",parts:[{text:"Leia SOMENTE os números impressos junto ao código de barras nestas fotos do MESMO produto. O código pode estar na vertical, de lado ou invertido: interprete a orientação da impressão antes de transcrever. Inclua o primeiro dígito, que pode ficar separado à esquerda das barras, e o último dígito à direita. Responda JSON {\"barcode\":string ou null}. Copie TODOS os dígitos claramente visíveis em ordem; não invente, não calcule nem complete dígitos ausentes. Não use CÓD., REF., SKU, lote ou o código interno como código de barras. Se não houver número completo legível, use null."},...images.map(inlineData=>({inlineData}))]}],config:{responseMimeType:"application/json",temperature:0,...((model.includes("flash-lite")||model.startsWith("gpt-"))?{thinkingConfig:{thinkingLevel:"minimal"},mediaResolution:"MEDIA_RESOLUTION_HIGH"}:{})}});
 const result=parseGeminiJSON(r.text);
 return barcodeDigits(result?.barcode);
}
function parseGeminiJSON(value){
 const text=String(value||"").trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/i,"");
 try{return JSON.parse(text);}catch{}
 const start=text.indexOf("{"),end=text.lastIndexOf("}");
 if(start>=0&&end>start)return JSON.parse(text.slice(start,end+1));
 throw new SyntaxError("A IA retornou uma resposta sem JSON válido.");
}
export default async(req,context)=>{
 if(req.method!=="POST")return json({error:"Método inválido."},405);
 if(!originOK(req))return json({error:"Origem inválida."},403);
 try{
 const env=context.env;
 if(!env.OPENAI_API_KEY&&!env.AI&&!env.MELLU_GEMINI_API_KEY)return json({error:"A leitura por IA aguarda configuração no servidor. Suas fotos continuam aqui.",retryable:false},503);
 const body=await req.json(),store=storeFor(context);
 const started=Date.now(),probe=body.stage==="compare";
 const quotaKey="ai/quota/"+new Date().toISOString().slice(0,10);
 let aiQuotaReached=!probe&&!env.OPENAI_API_KEY&&!env.MELLU_GEMINI_API_KEY&&!!(await store.get(quotaKey,{type:"json"}));
 async function markQuota(){aiQuotaReached=true;if(!probe)await store.setJSON(quotaKey,{exhausted:true});}
 let results=[],ids=[],model=env.OPENAI_API_KEY?aiModel(env):body.quality==="standard"?"gemini-3.8-flash":body.quality==="fast"?"gemini-3.5-flash-lite":env.MELLU_AI_MODEL||(env.AI?"cloudflare-vision-flash-lite":"gemini-3.5-flash-lite");
 if(Array.isArray(body.batch_ids)){
  if(!body.batch_ids.length||body.batch_ids.some(id=>!uuid.test(id)))throw Error("Leitura das fotos inválida. Analise novamente.");
  for(const id of new Set(body.batch_ids)){
   const batch=await store.get("batches/"+id,{type:"json"});
   if(!batch)throw Error("Leitura das fotos não encontrada. Analise novamente.");
   results.push(...batch.results);ids.push(...batch.photos);model=batch.model;
   if(batch.results.some(r=>r._ai_quota))aiQuotaReached=true;
  }
 }else{
  if(!Array.isArray(body.images)||!body.images.length)throw Error("Envie fotos da embalagem.");
  // Transport batches keep each request below platform payload and time limits.
  if(["extract","compare"].includes(body.stage)&&body.images.length>3)throw Error("Envio de fotos inválido. Atualize a página.");
  const images=body.images.map(imageData);
  if(images.some(x=>!x||x.data.length>400000))throw Error("Foto inválida ou muito grande.");
  const direct=env.MELLU_GEMINI_API_KEY;
  const ai=aiClient(env);
  if(probe&&body.joint===true){
   const result=await readLabelTogether(images,model,env);
   const decoded=[...new Set(images.map(img=>decodePhotoEAN(Buffer.from(img.data,"base64"),img.mimeType)).filter(Boolean))];
   if(decoded.length===1){const printed=String(result.barcode||"").replace(/\D/g,"");result.barcode=printed||decoded[0];result.barcode_candidates=[...new Set([printed,decoded[0]].filter(Boolean))];result.barcode_conflict=!!printed&&printed!==decoded[0];}
   return json({model,elapsed_ms:Date.now()-started,readings:[result]});
  }
  const extracted=await Promise.all(images.map(async (img,imageIndex)=>{
   const bytes=Buffer.from(img.data,"base64"),id=createHash("sha256").update(bytes).digest("hex");
   const cacheKey=((model.includes("flash-lite")||model.startsWith("gpt-"))?"ocr/v11-indefinite-validity/":"ocr/v4-store-label/")+model+"/"+id;
   let result=probe?null:await store.get(cacheKey,{type:"json"});
   const cached=!!result,ocrStart=Date.now();
   if(!probe)await store.set("images/"+id,bytes,{metadata:{contentType:img.mimeType},onlyIfNew:true});
   if(!result&&aiQuotaReached)result={_ai_quota:true};
   if(!result){
    try{
    const r=await ai.models.generateContent({model,contents:[{role:"user",parts:[{text:(model.includes("flash-lite")||model.startsWith("gpt-"))?fastPrompt:prompt},{inlineData:img}]}],config:{responseMimeType:"application/json",temperature:0,...((model.includes("flash-lite")||model.startsWith("gpt-"))?{thinkingConfig:{thinkingLevel:"minimal"},mediaResolution:"MEDIA_RESOLUTION_HIGH"}:{})}});
    result=parseGeminiJSON(r.text);
    if(!result||typeof result!=="object"||Array.isArray(result))throw new SyntaxError("Leitura inválida");
    if(!probe)await store.setJSON(cacheKey,result);
    }catch(e){if(!quotaError(e))throw e;await markQuota();result={_ai_quota:true};}
   }
   const localCode=Array.isArray(body.barcode_evidence)?body.barcode_evidence[imageIndex]:null;
   if(typeof localCode==="string"&&validEAN(localCode))result={...result,local_barcode:localCode};
   const decoded=decodePhotoEAN(bytes,img.mimeType);
   if(decoded){
    const printed=barcodeDigits(result.barcode);
    const candidates=[...new Set([...(result.barcode_candidates||[]),printed,decoded].filter(Boolean))];
    result={...result,barcode:decoded,barcode_candidates:candidates,barcode_conflict:candidates.filter(validEAN).some(code=>code!==decoded)};
   }
   console.info("vision_timing",JSON.stringify({model,cached,ms:Date.now()-ocrStart}));

   return {result,id};
  }));
  results=extracted.map(x=>x.result);ids=extracted.map(x=>x.id);
  if(probe)return json({model,elapsed_ms:Date.now()-started,readings:results});
  if(body.stage==="extract"){
   const batch_id=randomUUID();await store.setJSON("batches/"+batch_id,{results,photos:ids,model});
   return json({batch_id,photo_count:images.length,model});
  }
 }
 let product=env.OPENAI_API_KEY?mergeReadings(results.map(r=>({...r,barcode:"",barcode_candidates:[],barcode_conflict:false,validity:""}))):mergeReadings(results);
 let critical=null,verificationWarnings=[];
 if(env.OPENAI_API_KEY&&!aiQuotaReached){
  const photoIds=[...new Set(ids)],verifyModel=env.MELLU_OPENAI_VERIFY_MODEL||"gpt-6.1-terra";
  async function independentCheck(pass){
   const groups=[];for(let i=0;i<photoIds.length;i+=3)groups.push(photoIds.slice(i,i+3));
   const reports=await Promise.all(groups.map(async group=>{
    const key="verification/v3-indefinite-validity/"+verifyModel+"/"+pass+"/"+createHash("sha256").update(group.join("|")).digest("hex");
    const previous=await store.get(key,{type:"json"});if(previous)return previous;
    const images=await Promise.all(group.map(async id=>{const p=await store.getWithMetadata("images/"+id,{type:"arrayBuffer"});if(!p)throw Error("Foto não encontrada.");return {mimeType:p.metadata.contentType,data:Buffer.from(p.data).toString("base64")};}));
    const r=await aiClient(env).models.generateContent({purpose:"verify",contents:[{role:"user",parts:[{text:verificationPrompt+(pass===3?" Faça uma NOVA transcrição independente: confira cada dígito e o contexto da validade, sem usar valores de leituras anteriores.":"")},...images.map(inlineData=>({inlineData}))]}]});
    const report=parseGeminiJSON(r.text);if(!Array.isArray(report?.observations)||report.observations.length!==group.length)throw new SyntaxError("Conferência incompleta");
    await store.setJSON(key,report);return report;
   }));
   return {observations:reports.flatMap(r=>r.observations)};
  }
  const decoded=results.map(r=>r.local_barcode).filter(validEAN);
  try{
   const second=await independentCheck(2);critical=reconcileCritical(results,second,{decoded});
   if(critical.needsThird){const third=await independentCheck(3);critical=reconcileCritical(results,second,{third,decoded});}
  }catch(e){
   console.error("verification",e.message);
   // A failed verifier must never turn a tentative OCR value into a confirmed field.
   critical=critical||reconcileCritical(results,{observations:[]},{decoded});
   verificationWarnings.push("A conferência adicional não pôde concluir todos os campos. Os dados não confirmados ficaram para edição manual; suas fotos foram preservadas.");
  }
  const {verification,warnings,needsThird,...fields}=critical;Object.assign(product,fields);verificationWarnings.push(...warnings);
  product.verification=verification;
 }

 if(!env.OPENAI_API_KEY&&!aiQuotaReached&&product.barcode_status!=="validated"){
  const photoIds=[...new Set(ids)];
  const key="barcode-recovery/v1/"+model+"/"+createHash("sha256").update(photoIds.join("|")).digest("hex");
  let recovered=await store.get(key,{type:"json"});
  if(!recovered){
   recovered=[];
   for(let offset=0;offset<photoIds.length;offset+=3){
    const images=await Promise.all(photoIds.slice(offset,offset+3).map(async id=>{
     const photo=await store.getWithMetadata("images/"+id,{type:"arrayBuffer"});
     if(!photo)throw Error("Foto não encontrada. Analise novamente.");
     return {mimeType:photo.metadata.contentType,data:Buffer.from(photo.data).toString("base64")};
    }));
    const codes=await Promise.all(images.map(async(img,index)=>{
     const photoKey="barcode-photo/v1/"+model+"/"+photoIds[offset+index];
     const previous=await store.get(photoKey,{type:"json"});
     if(previous)return previous.code;
     let code=decodePhotoEAN(Buffer.from(img.data,"base64"),img.mimeType);
     if(!code&&!aiQuotaReached){try{code=await recoverBarcode([img],model,env);}catch(e){if(!quotaError(e))throw e;await markQuota();}}
     code=code||"";
     if(validEAN(code))await store.setJSON(photoKey,{code});return code;
    }));
    recovered.push(...codes.filter(Boolean));
   }
   if(recovered.some(validEAN))await store.setJSON(key,recovered);
  }
  // Reconcile evidence, including disagreements; never manufacture a check digit.
  product=mergeReadings([...results,...recovered.map(barcode=>({barcode}))]);
 }
 const analysis_id=randomUUID();
 if(!aiQuotaReached&&(model.includes("flash-lite")||model.startsWith("gpt-"))){
  const normalize=s=>String(s||"").toLowerCase().trim();
  const brands=new Set(results.filter(x=>x.brand_complete!==false&&x.brand).map(x=>normalize(x.brand)));
  const names=new Set(results.filter(x=>x.name).map(x=>normalize(x.name)));
  if(brands.size>1||names.size>1||results.some(r=>r.specifications)||/colora[çc][aã]o|profissional|professional|color/i.test(product.product_name||"")){
   const choices=[];const signatures=new Set();
   results.forEach((r,i)=>{if(r.name||r.brand||r.specifications){const sig=normalize(r.brand)+"|"+normalize(r.name)+"|"+normalize(r.specifications);if(!signatures.has(sig)){signatures.add(sig);choices.push(ids[i]);}}});
   const photoIds=[...new Set(choices)].slice(0,6);
   const key="descriptions/v3-product-identity/"+model+"/"+createHash("sha256").update(photoIds.join("|")).digest("hex");
   let corrected=await store.get(key,{type:"json"});
   if(!corrected){
    const images=await Promise.all(photoIds.map(async id=>{const photo=await store.getWithMetadata("images/"+id,{type:"arrayBuffer"});if(!photo)throw Error("Foto não encontrada. Analise novamente.");return {mimeType:photo.metadata.contentType,data:Buffer.from(photo.data).toString("base64")};}));
    try{corrected=await readLabelTogether(images,model,env);await store.setJSON(key,corrected);}
    catch(e){if(!quotaError(e))throw e;await markQuota();corrected={};}
   }
   const correctedProduct=mergeReadings([{...corrected,barcode:product.barcode,validity:product.validity,barcode_conflict:false}]);
   if(correctedProduct.name){
    product.name=correctedProduct.name;
    for(const field of ["brand","product_name","variation","content"])if(correctedProduct[field])product[field]=correctedProduct[field];
    product.requires_manual_name=false;
    product.partial_description="";
   }
  }
 }
 ids=[...new Set(ids)];
 await store.setJSON("analyses/"+analysis_id,{product,photos:ids,model,created_at:new Date().toISOString()});
 return json({analysis_id,model,product,verification:product.verification,ai_unavailable:aiQuotaReached?"quota":null,warnings:[...verificationWarnings,...(aiQuotaReached?[quotaMessage]:[]),...(product.requires_manual_name?["Nome não identificado. Digite o nome do produto para liberar o salvamento."]:[]),...(product.validity?[]:["Validade não confirmada. Você pode preencher o campo manualmente usando a foto já enviada."])]});
  }catch(e){
 console.error("analysis",e.message);
 if(e.code==="STORAGE_CAPACITY"||/exceeded maximum db size|SQLITE_FULL|database or disk is full/i.test(String(e.message)))return json({error:"O armazenamento do sistema atingiu o limite. Suas fotos e contagens neste aparelho foram preservadas. É necessário ampliar o armazenamento; tirar novas fotos não resolve esse erro.",code:"storage_capacity",retryable:false},507);
 let upstreamStatus=Number(e.status??e.statusCode??e.response?.status??e.code);
 if(!Number.isFinite(upstreamStatus)){
  try{const detail=JSON.parse(e.message);upstreamStatus=Number(detail.error?.code);}catch{}
 }
 if(e.provider==="openai"&&upstreamStatus===401)return json({error:"A chave da OpenAI não foi aceita. Verifique a chave cadastrada no servidor. Suas fotos continuam aqui.",code:"ai_authorization",retryable:false},502);
 if(e.code==="model_not_found")return json({error:"O modelo de leitura configurado não está disponível neste projeto OpenAI. Suas fotos continuam aqui.",code:"ai_model",retryable:false},503);
 if(upstreamStatus===401)return json({error:"A autorização temporária da IA falhou. A leitura será retomada automaticamente; suas fotos continuam aqui.",code:"ai_authorization",retryable:true},503);
 if(upstreamStatus===403)return json({error:"O serviço de IA recusou a autorização de acesso. É necessário verificar a configuração da IA no servidor. Suas fotos continuam na tela.",code:"ai_authorization",retryable:false},502);
 if(e.code==="insufficient_quota")return json({error:"O saldo ou limite de uso da OpenAI não está disponível para este projeto. Confira o faturamento da API. Suas fotos continuam aqui.",code:"ai_billing",retryable:false},503);
 const temporary=[408,425,429,500,502,503,504].includes(upstreamStatus)||["TimeoutError","AbortError","TypeError"].includes(e.name);
 if(temporary)return json({error:"Falha de conexão ou serviço de IA temporariamente indisponível. Suas fotos foram preservadas; tente novamente.",code:"connection",retryable:true},upstreamStatus===429?429:503);
 if(e instanceof SyntaxError)return json({error:"A IA respondeu, mas não foi possível interpretar a resposta. Suas fotos foram preservadas; tente novamente.",code:"recognition_response",retryable:true},502);
 return json({error:/foto|fotos|código|validades|nome/i.test(e.message)?e.message:"Não foi possível reconhecer as informações desta foto. As fotos continuam na tela; confira o foco e tente novamente.",code:"recognition"},422);}
};

