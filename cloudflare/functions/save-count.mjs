import {json,storeFor,originOK} from "../lib/common.mjs";
import {identifierForSave,expiryParts} from "../lib/recognition.mjs";
import catalog from "../../data/catalog.mjs";
import {gunzipSync} from "node:zlib";
const stock=JSON.parse(gunzipSync(Buffer.from(catalog,"base64")).toString());
const uuid=/^[a-f0-9-]{36}$/i;
export default async(req,context)=>{
 if(req.method!=="POST")return json({error:"Método inválido."},405);
 if(!originOK(req))return json({error:"Origem inválida."},403);
 try{
 const d=await req.json();
 if(!uuid.test(d.request_id)||!uuid.test(d.analysis_id)||!Number.isSafeInteger(d.quantity)||d.quantity<0||typeof d.location!=="string"||!d.location.trim()||d.location.length>120)throw Error("Quantidade ou localização inválida.");
 const store=storeFor(context),analysis=await store.get("analyses/"+d.analysis_id,{type:"json"});
 if(!analysis)throw Error("Leitura não encontrada. Analise as fotos novamente.");
 const chosen=identifierForSave({barcode:d.barcode,internal_code:d.internal_code,barcode_confirmed_manually:d.barcode_confirmed_manually});
 if(!chosen.identifier)return json({error:"Confira o código de barras digitado. Corrija os números ou confirme manualmente o código impresso; ele não será substituído pelo código interno.",code:"BARCODE_REQUIRED",field:"barcode",retryable:false},422);
 const key="products/"+encodeURIComponent(chosen.identifier)+"/"+d.request_id;
 const old=await store.get(key,{type:"json"});
 if(old&&(old.analysis_id!==d.analysis_id||old.quantity!==d.quantity||old.location!==d.location.trim()))return json({error:"Identificador já utilizado com outros dados."},409);
 if(old?.status==="confirmed")return json({request_id:d.request_id,pagina1:true,historico:true});
 if(Object.hasOwn(d,"validity")&&(typeof d.validity!=="string"||d.validity.length>120))throw Error("Validade inválida.");
 const validity=Object.hasOwn(d,"validity")?d.validity.trim():String(analysis.product.validity||"");
 if(analysis.product.requires_manual_validity&&!expiryParts(validity))return json({error:"Confira e preencha uma validade válida antes de salvar.",code:"VALIDITY_REQUIRED",field:"validity",retryable:false},422);
 if(analysis.product.requires_manual_name&&(typeof d.product_name!=="string"||!d.product_name.trim()))throw Error("Digite o nome do produto manualmente antes de salvar.");
 const product={...analysis.product,...chosen,requires_manual_name:false,requires_manual_validity:false,validity,name:String(d.product_name||analysis.product.name||"").trim().slice(0,300)};
 if(!product.name)throw Error("Informe o nome do produto antes de salvar.");
 const record=old?(Object.hasOwn(d,"validity")?{...old,product:{...old.product,validity}}:old):{...analysis,product,request_id:d.request_id,analysis_id:d.analysis_id,quantity:d.quantity,location:d.location.trim(),status:"pending",created_at:new Date().toISOString()};
 await store.setJSON(key,record);
 const sheetsURL=context.env.MELLU_SHEETS_URL||"https://script.google.com/macros/s/AKfycbz6104ODjZ88oS9FD0Sb_9CIh2qtzz3vLCbDqCTPvQM3-ZTMHrimfM1XnRDAEUqUjSK/exec";
 const response=await fetch(sheetsURL,{method:"POST",headers:{"Content-Type":"text/plain"},body:JSON.stringify({request_id:d.request_id,codigo:record.product.barcode||"INTERNO: "+record.product.internal_code,nome:record.product.name,validade:record.product.validity,estoque_real:d.quantity,estoque_sistema:stock[record.product.barcode]?.stock??"",localizacao:record.location}),signal:AbortSignal.timeout(45000)});
 const r=await response.json();
 if(!r.ok||r.request_id!==d.request_id||!r.pagina1||!r.historico)throw Error(r.message||"A planilha ainda não confirmou as duas abas. Tente reenviar.");
 await store.setJSON(key,{...record,status:"confirmed",confirmed_at:new Date().toISOString()});
 return json({request_id:d.request_id,pagina1:true,historico:true,quantidade:d.quantity,linha:r.linha,historico_linha:r.historico_linha});
 }catch(e){
 console.error("save_count_error",e.name,e.message);
 if(e.code==="STORAGE_CAPACITY"||/exceeded maximum db size|SQLITE_FULL|database or disk is full/i.test(String(e.message)))return json({error:"O armazenamento do sistema atingiu o limite. Suas fotos e contagens neste aparelho foram preservadas. É necessário ampliar o armazenamento; tirar novas fotos não resolve esse erro.",code:"storage_capacity",retryable:false},507);
 const message=["TimeoutError","AbortError"].includes(e.name)?"O Google demorou para confirmar. A contagem está guardada e será reenviada automaticamente.":e instanceof TypeError?"A conexão com a planilha foi interrompida. A contagem está guardada e será reenviada automaticamente.":e instanceof SyntaxError?"O Google retornou uma resposta incompleta. A contagem está guardada e será reenviada automaticamente.":e.message||"Não foi possível confirmar. Tente reenviar.";
 return json({error:message},503);
 }
};

