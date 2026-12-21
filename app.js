import {postAnalysis,readPhotoUploads} from "./analysis-recovery.mjs";
import {createCameraSession} from "./camera-session.mjs";
import {decodePhotoBarcode} from "./client-barcode.mjs";
import {identifierForSave,expiryParts} from "./lib/recognition.mjs";
const $=id=>document.getElementById(id);
const batchCache=new Map(),barcodeCache=new Map();
let photos=[],reading=null,processing=false,saving=false,syncPromise=null,retryTimer;
let entries=[],storageBroken=false,galleryRows=[],galleryOffset=0,galleryEAN="";
const storageKey="mellu_photos_events_v1";
try{entries=JSON.parse(localStorage.getItem(storageKey)||"[]");if(!Array.isArray(entries))throw Error();}catch{storageBroken=true;}
try{$("location").value=localStorage.getItem("mellu_photo_location")||"";}catch{storageBroken=true;}
function persist(){localStorage.setItem(storageKey,JSON.stringify(entries));}
function status(id,text,type=""){const el=$(id);el.textContent=text;el.className="status "+type;}
function productIdentifier(product){return product?.identifier||product?.barcode||(product?.internal_code?"INTERNO: "+product.internal_code:"Identificação pendente");}
function updateControls(){
 const nameMissing=!!reading&&!$("productName").value.trim();
 $("nameWarning").hidden=!nameMissing;
 $("nameWarning").textContent=nameMissing?"Nome não identificado ou vazio. Digite o nome do produto para liberar o salvamento."+(reading.product.partial_description?" Outros dados lidos: "+reading.product.partial_description+".":""):"";
 $("productName").setAttribute("aria-invalid",String(nameMissing));
 const codeCheck=identifierForSave({barcode:$("productEAN").value,internal_code:$("internalCode").value,barcode_confirmed_manually:$("manualBarcodeConfirm")?.checked});
 const codeMissing=!!reading&&!codeCheck.identifier;
 if($("manualBarcodeBox"))$("manualBarcodeBox").hidden=!["invalid","manual"].includes(codeCheck.barcode_status);
 $("productEAN").setAttribute("aria-invalid",String(codeCheck.barcode_status==="invalid"));
 const dateMissing=!!reading?.product.requires_manual_validity&&!expiryParts($("productValidity").value);
 $("productValidity").setAttribute("aria-invalid",String(dateMissing));
 $("analyze").disabled=!photos.length||processing;$("save").disabled=!reading||processing||saving||storageBroken||nameMissing||dateMissing||codeMissing;$("camera").disabled=processing;$("openCamera").disabled=processing;$("photos").disabled=processing;}
function invalidate(){reading=null;$("resultCard").hidden=true;updateControls();}
function compress(file){return new Promise((resolve,reject)=>{const image=new Image(),url=URL.createObjectURL(file);image.onload=()=>{try{let scale=Math.min(1,2200/Math.max(image.width,image.height)),canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);let quality=.9,data=canvas.toDataURL("image/jpeg",quality);while(data.length>400000&&quality>.65){quality-=.1;data=canvas.toDataURL("image/jpeg",quality);}while(data.length>400000&&canvas.width>640){const next=document.createElement("canvas");next.width=Math.round(canvas.width*.85);next.height=Math.round(canvas.height*.85);next.getContext("2d").drawImage(canvas,0,0,next.width,next.height);canvas=next;data=canvas.toDataURL("image/jpeg",.72);}if(data.length>400000)throw Error("Esta foto ficou muito grande. Fotografe apenas o detalhe da embalagem.");resolve(data);}catch(e){reject(e);}finally{URL.revokeObjectURL(url);}};image.onerror=()=>{URL.revokeObjectURL(url);reject(Error("Não foi possível abrir a imagem. Use JPEG, PNG ou uma foto da câmera."));};image.src=url;});}
async function addPhotos(event){const files=Array.from(event.target.files||[]);if(!files.length)return;processing=true;invalidate();status("analysisStatus","Preparando fotos…","busy");try{for(const file of files){if(!file.type.startsWith("image/"))throw Error("Selecione apenas imagens.");photos.push(await compress(file));}renderPhotos();status("analysisStatus",photos.length+" foto(s) prontas. Toque em Ler embalagem com IA.");}catch(e){status("analysisStatus",e.message,"error");renderPhotos();}finally{processing=false;event.target.value="";updateControls();}}
function renderPhotos(){$("previews").replaceChildren();photos.forEach((src,index)=>{const item=document.createElement("div");item.className="preview";const img=document.createElement("img");img.src=src;img.alt="Foto "+(index+1)+" da embalagem";const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Remover foto "+(index+1));remove.disabled=processing;remove.onclick=()=>{photos.splice(index,1);invalidate();renderPhotos();status("analysisStatus","Fotos alteradas. Leia novamente para atualizar os dados.");};item.append(img,remove);$("previews").append(item);});}
async function analyze(){if(processing||!photos.length)return;processing=true;invalidate();renderPhotos();status("analysisStatus","Lendo "+photos.length+" foto(s). Aguarde a identificação do produto…","busy");try{
 await Promise.all(photos.map(async photo=>{if(!barcodeCache.has(photo))barcodeCache.set(photo,await decodePhotoBarcode(photo));}));
 const send=(payload,options)=>postAnalysis(payload.stage==="extract"?{...payload,barcode_evidence:payload.images.map(photo=>barcodeCache.get(photo)||null)}:payload,{
 ...options,timeoutMs:55000,
 onRetry:({attempt,attempts,code})=>status("analysisStatus",code==="ai_authorization"?"Retomando o acesso à IA automaticamente ("+attempt+"/"+attempts+")…":"A leitura está demorando. Retomando automaticamente ("+attempt+"/"+attempts+")…","busy"),
 validate:result=>payload.stage==="extract"?typeof result.batch_id==="string":typeof result.analysis_id==="string"&&!!result.product
});
 const batch_ids=await readPhotoUploads(photos,{send,cache:batchCache,
 onReconnect:()=>status("analysisStatus","A conexão foi interrompida. Retomando as fotos pendentes uma por vez…","busy"),
 onProgress:({completed,total})=>status("analysisStatus","Fotos lidas: "+completed+" de "+total+"…","busy")});
 status("analysisStatus","Conferindo código e validade novamente nas mesmas fotos…","busy");
 const result=await send({batch_ids});
 if(result.ai_unavailable)batchCache.clear();
 reading=result;if($("manualBarcodeConfirm"))$("manualBarcodeConfirm").checked=false;$("productName").value=result.product.name||"";$("productEAN").value=result.product.barcode||(result.verification?"":result.product.barcode_candidates?.[0]||"");$("internalCode").value=result.product.internal_code||"";$("productValidity").value=result.product.validity||"";$("readWarning").textContent=(result.product.barcode_status==="validated"?(result.verification?.barcode==="confirmed"?"Código confirmado em duas verificações. Confira os demais campos.":"Código de barras validado. Confira os demais campos."):result.product.barcode_status==="conflict"?"As fotos mostram códigos diferentes. Confira o EAN/UPC e corrija o campo ou use o código interno.":result.product.barcode_status==="pending"?"Os números foram identificados, mas o dígito verificador não foi confirmado. Confira e corrija os números ou confirme manualmente o código impresso.":"Nenhum EAN/UPC foi confirmado. Informe o código interno para continuar o cadastro.")+(result.product.barcode_candidates?.length>1?" Códigos vistos: "+result.product.barcode_candidates.join(" · "):"")+(result.warnings?.length?" "+result.warnings.join(" "):"");$("resultCard").hidden=false;status("analysisStatus",result.ai_unavailable==="quota"?"A cota gratuita diária da IA foi esgotada. Preencha os dados manualmente para continuar. Suas fotos serão salvas com a contagem.":result.product.requires_manual_validity?"A validade precisa de conferência manual. Veja a foto que já está na tela e preencha o campo.":result.product.requires_manual_name?"Leitura parcial concluída. Confira os dados e digite o nome do produto para salvar.":result.product.barcode_status==="validated"?"Leitura concluída. Confira e edite os campos identificados.":"Produto identificado, mas o EAN/UPC ainda precisa de conferência. Confira os números na foto e preencha ou corrija o campo.",!result.product.requires_manual_name&&!result.product.requires_manual_validity&&result.product.barcode_status==="validated"?"success":"error");if(result.product.requires_manual_name)$("productName").focus();}catch(e){status("analysisStatus",e.name==="TimeoutError"?"A leitura demorou demais. As fotos continuam aqui; tente novamente.":e.message,"error");}finally{processing=false;renderPhotos();updateControls();}}
async function saveCount(){if(!reading||saving)return;
 if(reading.product.requires_manual_validity&&!expiryParts($("productValidity").value)){status("saveStatus","Confira a validade na foto e preencha uma data válida para continuar.","error");$("productValidity").focus();return;}const raw=$("quantity").value,quantity=Number(raw),location=$("location").value.trim();if(!raw.trim()||!Number.isInteger(quantity)||quantity<0){status("saveStatus","Informe uma quantidade inteira, igual ou maior que zero.","error");$("quantity").focus();return;}if(!location){status("saveStatus","Informe onde o produto está, por exemplo: Estoque 1 - C2.","error");$("location").focus();return;}const identifier=identifierForSave({barcode:$("productEAN").value,internal_code:$("internalCode").value,barcode_confirmed_manually:$("manualBarcodeConfirm")?.checked});if(!identifier.identifier){status("saveStatus",identifier.barcode_status==="invalid"?"O código não passou na validação. Corrija os números ou confirme o código impresso no aviso acima.":"Informe um EAN/UPC válido ou o código interno do produto.","error");$("productEAN").focus();return;}const product={...reading.product,...identifier,identifier:identifier.identifier,name:$("productName").value.trim().slice(0,300),validity:$("productValidity").value.trim()};if(!product.name){status("saveStatus","Informe o nome do produto.","error");$("productName").focus();return;}reading={...reading,product};saving=true;updateControls();try{const entry={request_id:crypto.randomUUID(),analysis_id:reading.analysis_id,quantity,location,product:reading.product,created_at:new Date().toISOString(),status:"pending"};entries.push(entry);try{persist();}catch(e){entries.pop();throw Error("Não foi possível guardar o envio neste aparelho. Libere espaço antes de salvar.");}try{localStorage.setItem("mellu_photo_location",location);}catch{}photos=[];batchCache.clear();barcodeCache.clear();reading=null;$("quantity").value="";$("resultCard").hidden=true;renderPhotos();status("analysisStatus","Contagem guardada. Adicione fotos do próximo produto.");status("saveStatus","Envio pendente. Aguarde a confirmação nas duas abas.","busy");renderEvents();sync();}catch(e){status("saveStatus",e.message,"error");}finally{saving=false;updateControls();}}
function renderEvents(){
 const pending=entries.filter(e=>e.status!=="confirmed");
 $("queueStatus").textContent=storageBroken?"Não foi possível ler os dados locais. Preserve os dados deste navegador.":pending.length?pending.length+" contagem(ns) aguardando confirmação.":"Nenhuma contagem pendente.";
 $("retry").disabled=!!syncPromise||!pending.length;$("events").replaceChildren();
 // Include every pending count, even if it predates the last 20 confirmed entries.
 const visible=entries.filter(e=>e.status!=="confirmed"||entries.indexOf(e)>=entries.length-20);
 visible.slice().reverse().forEach(e=>{
  const row=document.createElement("div");row.className="event";
  const title=document.createElement("strong");title.textContent=e.product.name;
  const text=document.createElement("small");text.textContent=e.quantity+" un. · "+e.location+" · "+productIdentifier(e.product);
  const state=document.createElement("small");state.className=e.status==="confirmed"?"":"pending";state.textContent=e.status==="confirmed"?"Confirmado na Página1 e no histórico":e.error||"Pendente de envio";
  row.append(title,text,state);
  if(e.status!=="confirmed"){
   const label=document.createElement("label");label.textContent="Conferir ou corrigir validade deste envio";
   const input=document.createElement("input");input.type="text";input.value=e.product.validity||"";input.placeholder="MM/AAAA ou DD/MM/AAAA";input.maxLength=120;
   input.setAttribute("aria-label","Validade do envio "+e.product.name);
   // Persist on input so a network refresh or retry never discards an in-progress correction.
   input.oninput=()=>{e.validity_draft=input.value;try{persist();}catch{}};
   if(typeof e.validity_draft==="string")input.value=e.validity_draft;
   const correct=document.createElement("button");correct.type="button";correct.className="textButton";correct.textContent="Atualizar validade e reenviar";correct.disabled=!!syncPromise;
   correct.onclick=()=>{
    if(!expiryParts(input.value)){state.textContent="Digite uma data válida, como 12/2028 ou 31/12/2028.";input.focus();return;}
    e.product.validity=input.value.trim();delete e.validity_draft;if(e.blocked!=="barcode")delete e.blocked;e.error="";
    try{persist();}catch{state.textContent="Não foi possível guardar a correção neste aparelho.";return;}
    sync();
   };
   label.append(input);row.append(label,correct);
   if(e.blocked==="barcode"){
    const codes=document.createElement("label");codes.textContent="Código de barras deste envio";
    const barcode=document.createElement("input");barcode.value=e.barcode_draft??e.product.barcode??"";barcode.inputMode="numeric";barcode.maxLength=20;
    barcode.oninput=()=>{e.barcode_draft=barcode.value;confirmation.checked=false;try{persist();}catch{}};
    codes.append(barcode);
    const manual=document.createElement("label");manual.className="barcodeConfirmation";
    const confirmation=document.createElement("input");confirmation.type="checkbox";
    manual.append(confirmation,document.createTextNode("Conferi todos os números na embalagem e confirmo este código sem validação automática."));
    const resend=document.createElement("button");resend.type="button";resend.className="textButton";resend.textContent="Corrigir código e reenviar";resend.disabled=!!syncPromise;
    resend.onclick=()=>{const chosen=identifierForSave({barcode:barcode.value,internal_code:e.product.internal_code,barcode_confirmed_manually:confirmation.checked});if(!chosen.identifier){state.textContent="Corrija os números ou confirme o código impresso (8 a 20 dígitos).";return;}Object.assign(e.product,chosen);delete e.barcode_draft;delete e.blocked;e.error="";try{persist();}catch{state.textContent="Não foi possível guardar a correção.";return;}sync();};
    row.append(codes,manual,resend);
   }
  }
  $("events").append(row);
 });
}
function sync(){
 if(syncPromise)return syncPromise;if(navigator.onLine===false)return Promise.resolve();clearTimeout(retryTimer);
 syncPromise=(async()=>{
  let retryNeeded=false;
  for(const entry of entries.filter(e=>e.status!=="confirmed"&&!e.blocked)){
   try{
    entry.error="Enviando e verificando as duas abas…";renderEvents();
    const response=await fetch("/.netlify/functions/save-count",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({request_id:entry.request_id,analysis_id:entry.analysis_id,quantity:entry.quantity,location:entry.location,barcode:entry.product.barcode,internal_code:entry.product.internal_code,barcode_confirmed_manually:entry.product.barcode_confirmed_manually===true,product_name:entry.product.name,...(typeof entry.product.validity==="string"?{validity:entry.product.validity}:{})}),signal:AbortSignal.timeout(56000)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||result.request_id!==entry.request_id||!result.pagina1||!result.historico){
     const error=Error(result.error||([502,503,504].includes(response.status)?"O servidor demorou para confirmar. A contagem está guardada e será reenviada automaticamente.":"A planilha ainda não confirmou este envio."));
     error.barcodeBlocked=result.code==="BARCODE_REQUIRED";
     error.blocked=result.code==="VALIDITY_REQUIRED"||/confira e preencha uma validade válida|validade inválida/i.test(result.error||"");
     throw error;
    }
    entry.status="confirmed";entry.rows=result;entry.error="";delete entry.blocked;persist();
    status("saveStatus","Confirmado nas duas abas: "+entry.product.name+" · "+entry.quantity+" un. · "+entry.location,"success");
   }catch(e){
    entry.error=e.name==="TimeoutError"?"O Google demorou para confirmar. O envio será repetido sem duplicar esta contagem.":e instanceof TypeError?"A conexão foi interrompida. A contagem está guardada e será reenviada automaticamente.":e.message;
    if(e.barcodeBlocked){entry.blocked="barcode";entry.error="Código de barras precisa de conferência. Corrija os códigos abaixo e reenvie. Os demais envios continuam.";}
    else if(e.blocked){entry.blocked="validity";entry.error="Validade precisa de correção. Preencha a data abaixo e toque em Atualizar validade e reenviar. Os demais envios continuam.";}
    else retryNeeded=true;
    try{persist();}catch{}status("saveStatus",entry.error,"error");
    // A bad date or one slow request must not strand all subsequent products.
   }finally{renderEvents();}
  }
  if(retryNeeded)retryTimer=setTimeout(sync,20000);
 })().finally(()=>{syncPromise=null;renderEvents();});renderEvents();return syncPromise;
}
function showView(gallery){$("countView").hidden=gallery;$("galleryView").hidden=!gallery;$("tabCount").classList.toggle("active",!gallery);$("tabGallery").classList.toggle("active",gallery);if(gallery)loadGallery(true);window.scrollTo({top:0,behavior:"smooth"});}
function viewPhoto(id,product){$("largePhoto").src="/.netlify/functions/photo?id="+encodeURIComponent(id);$("photoCaption").textContent=product.name+" · "+productIdentifier(product);$("photoDialog").showModal();}
async function loadGallery(reset){if(reset){galleryRows=[];galleryOffset=0;$("gallery").replaceChildren();}status("galleryStatus","Carregando fotos salvas…","busy");$("moreGallery").hidden=true;try{const query=new URLSearchParams({offset:String(galleryOffset)});if(galleryEAN)query.set("ean",galleryEAN);const response=await fetch("/.netlify/functions/catalog?"+query);const result=await response.json();if(!response.ok)throw Error(result.error||"Não foi possível carregar a galeria.");galleryRows.push(...result.records);galleryOffset=result.next_offset;renderGallery();$("moreGallery").hidden=result.next_offset===null;status("galleryStatus",galleryRows.length?"Fotos e contagens encontradas.":"Nenhum produto salvo para esta busca.");}catch(e){status("galleryStatus",e.message,"error");}}
function renderGallery(){const groups=new Map();for(const row of galleryRows){const productKey=productIdentifier(row.product);if(!groups.has(productKey))groups.set(productKey,{product:row.product,photos:new Set(),locations:new Set(),pending:0});const group=groups.get(productKey);row.photos.forEach(id=>group.photos.add(id));group.locations.add(row.location);if(row.status!=="confirmed")group.pending++;}$("gallery").replaceChildren();for(const group of groups.values()){const card=document.createElement("article");card.className="product";const ids=Array.from(group.photos);const cover=document.createElement("button"),img=document.createElement("img");img.src="/.netlify/functions/photo?id="+encodeURIComponent(ids[0]);img.alt=group.product.name;img.loading="lazy";cover.append(img);cover.onclick=()=>viewPhoto(ids[0],group.product);const meta=document.createElement("div");meta.className="meta";const title=document.createElement("h2");title.textContent=group.product.name;const code=document.createElement("p");code.textContent=productIdentifier(group.product);const loc=document.createElement("p");loc.textContent=Array.from(group.locations).join(" · ");const minis=document.createElement("div");minis.className="miniPhotos";for(const id of ids){const btn=document.createElement("button"),photo=document.createElement("img");photo.src="/.netlify/functions/photo?id="+encodeURIComponent(id);photo.alt="Outro ângulo da embalagem";photo.loading="lazy";btn.append(photo);btn.onclick=()=>viewPhoto(id,group.product);minis.append(btn);}meta.append(title,code,loc,minis);if(group.pending){const p=document.createElement("p");p.textContent=group.pending+" envio(s) ainda pendente(s)";meta.append(p);}card.append(cover,meta);$("gallery").append(card);}}
$("productName").addEventListener("input",updateControls);
$("productValidity").addEventListener("input",updateControls);
$("productEAN").addEventListener("input",()=>{if($("manualBarcodeConfirm"))$("manualBarcodeConfirm").checked=false;updateControls();});
$("manualBarcodeConfirm")?.addEventListener("change",updateControls);
$("internalCode").addEventListener("input",updateControls);
$("camera").addEventListener("change",addPhotos);$("photos").addEventListener("change",addPhotos);$("analyze").onclick=analyze;$("save").onclick=saveCount;$("retry").onclick=sync;$("tabCount").onclick=()=>showView(false);$("tabGallery").onclick=()=>showView(true);$("gallerySearch").onsubmit=e=>{e.preventDefault();galleryEAN=$("searchEAN").value.trim();loadGallery(true);};$("allPhotos").onclick=()=>{galleryEAN="";$("searchEAN").value="";loadGallery(true);};$("moreGallery").onclick=()=>loadGallery(false);$("closePhoto").onclick=()=>$("photoDialog").close();window.addEventListener("online",sync);renderEvents();updateControls();sync();

const cameraSession=createCameraSession({video:$("captureVideo"),onState:updateCameraOptions});
function updateCameraOptions(state){
 $("androidCameraControls").hidden=!state.android||!state.active;
 if(!state.android||!state.active)return;
 $("captureLens").replaceChildren();
 state.devices.forEach((device,index)=>{
  const option=document.createElement("option");option.value=device.deviceId;
  option.textContent=device.label||"Câmera traseira "+(index+1);
  option.selected=device.deviceId===state.deviceId;$("captureLens").append(option);
 });
 $("captureLens").disabled=state.devices.length<2;
 $("captureZoomLabel").hidden=!state.zoom;
 if(state.zoom){const control=$("captureZoom");control.min=state.zoom.min;control.max=state.zoom.max;control.step=state.zoom.step;control.value=state.zoom.value;$("captureZoomValue").textContent=Number(state.zoom.value).toFixed(1)+"×";}
}
let cameraDraft=[],takingPhoto=false;
function cameraMessage(text){$("captureStatus").textContent=text;}
function renderCameraDraft(){
 $("captureReview").replaceChildren();
 cameraDraft.forEach((src,index)=>{
  const item=document.createElement("div");item.className="captureThumb";
  const img=document.createElement("img");img.src=src;img.alt="Foto capturada "+(index+1);
  const remove=document.createElement("button");remove.type="button";remove.textContent="×";remove.setAttribute("aria-label","Excluir foto capturada "+(index+1));remove.disabled=takingPhoto;
  remove.onclick=()=>{cameraDraft.splice(index,1);renderCameraDraft();};
  item.append(img,remove);$("captureReview").append(item);
 });
 $("captureUse").textContent="Usar fotos ("+cameraDraft.length+")";
 $("captureUse").disabled=takingPhoto||!cameraDraft.length;
 $("captureShot").disabled=takingPhoto||!$("captureVideo").srcObject;
}
async function openCamera(){
 if(processing)return;
 $("captureDialog").showModal();renderCameraDraft();cameraMessage("Abrindo câmera…");
 try{const active=await cameraSession.start();if(!active||!$("captureDialog").open)return;renderCameraDraft();cameraMessage("Fotografe os ângulos do mesmo produto. Quando terminar, toque em Usar fotos.");}
 catch{if(!$("captureDialog").open)return;cameraMessage("Não foi possível abrir a câmera aqui. Confira a permissão do navegador ou use a câmera do aparelho abaixo.");renderCameraDraft();}
}
async function capturePhoto(){
 const video=$("captureVideo");
 if(takingPhoto||!video.srcObject)return;
 if(video.readyState<2||!video.videoWidth){cameraMessage("Aguarde a imagem da câmera aparecer.");return;}
 takingPhoto=true;renderCameraDraft();
 try{
  const canvas=document.createElement("canvas");canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  canvas.getContext("2d").drawImage(video,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.9));
  if(!blob)throw Error("Não foi possível capturar esta foto.");
  cameraDraft.push(await compress(blob));cameraMessage("Foto "+cameraDraft.length+" capturada. Você já pode tirar a próxima.");
 }catch(e){cameraMessage(e.message||"Não foi possível capturar esta foto. Tente novamente.");}
 finally{takingPhoto=false;renderCameraDraft();$("captureReview").scrollLeft=$("captureReview").scrollWidth;}
}
$("openCamera").onclick=openCamera;
$("captureShot").onclick=capturePhoto;
$("captureUse").onclick=()=>{
 if(takingPhoto||!cameraDraft.length)return;
 photos.push(...cameraDraft);cameraDraft=[];invalidate();renderPhotos();$("captureDialog").close();
 status("analysisStatus",photos.length+" foto(s) prontas. Toque em Ler embalagem com IA.");
};
$("captureClose").onclick=()=>$("captureDialog").close();
$("captureDialog").addEventListener("close",()=>{cameraSession.stop();renderCameraDraft();});
$("captureFallback").onclick=()=>{$("captureDialog").close();$("camera").click();};
document.addEventListener("visibilitychange",()=>{
 if(document.hidden&&$("captureDialog").open){$("captureDialog").close();cameraSession.stop();}
});
window.addEventListener("pagehide",()=>cameraSession.stop());



$("captureLens").onchange=async()=>{
 if(takingPhoto)return;
 const deviceId=$("captureLens").value;$("captureShot").disabled=true;$("captureLens").disabled=true;
 cameraMessage("Abrindo a câmera selecionada…");
 try{if(await cameraSession.start({deviceId}))cameraMessage("Câmera pronta. Ajuste a distância até os números ficarem nítidos.");}
 catch{cameraMessage("Não foi possível abrir essa lente. Tente outra câmera ou use a câmera do aparelho.");}
 finally{renderCameraDraft();}
};
$("captureZoom").onchange=()=>cameraSession.setZoom($("captureZoom").value);
$("captureVideo").onclick=()=>cameraSession.refocus();
