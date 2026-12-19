const rear=/back|rear|traseir|environment|rück|arrière|trasera/i;
const front=/front|frontal|user|selfie|facetime/i;
const auxiliary=/ultra[\s_-]*wide|ultra[\s_-]*angle|ultrawide|fish|olho|0[.,][45678]\s*x|macro|depth|telephoto|teleobjetiva/i;
function score(device){
 const label=device.label||'';
 if(front.test(label))return -100;
 if(auxiliary.test(label))return -50;
 let n=rear.test(label)?20:0;
 if(/\bmain\b|principal|\bprimary\b|\b1[.,]0\s*x\b|\b1\s*x\b/i.test(label))n+=40;
 if(/(?:camera|câmera|camera2)\s*0\b/i.test(label))n+=5;
 return n;
}
export function preferredRearCamera(devices,currentId){
 const videos=devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
 const ranked=videos.filter(d=>score(d)>0).sort((a,b)=>score(b)-score(a));
 return ranked[0]?.deviceId||currentId;
}
export function createCameraSession({video,mediaDevices=globalThis.navigator?.mediaDevices,userAgent=globalThis.navigator?.userAgent||'',storage=globalThis.localStorage,onState=()=>{}}){
 const android=/Android/i.test(userAgent),preference='mellu:android-main-camera:v1';
 let generation=0,stream=null,devices=[],zoom=null;
 const tracks=s=>s?.getTracks()||[];
 const track=()=>stream?.getVideoTracks?.()[0]||tracks(stream)[0];
 const settings=()=>track()?.getSettings?.()||{};
 function emit(){onState({android,active:!!stream,deviceId:settings().deviceId||'',devices,zoom});}
 function stop(){generation++;tracks(stream).forEach(t=>t.stop());stream=null;zoom=null;video.srcObject=null;emit();}
 async function configure(){
  const t=track(),caps=t?.getCapabilities?.()||{};
  zoom=null;
  if(!android)return;
  // Each optional control is independent: unsupported focus must not break zoom or capture.
  if(caps.focusMode?.includes('continuous'))try{await t.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}
  if(caps.zoom&&Number.isFinite(caps.zoom.min)&&Number.isFinite(caps.zoom.max)){
   const min=Math.max(1,caps.zoom.min),max=Math.min(3,caps.zoom.max);
   if(max>min){try{await t.applyConstraints({advanced:[{zoom:min}]});}catch{}
    zoom={min,max,step:caps.zoom.step||0.1,value:Math.min(max,Math.max(min,settings().zoom||min))};}
  }
 }
 async function start({deviceId}={}){
  stop();const current=generation;
  if(!mediaDevices?.getUserMedia)throw Error('A câmera integrada não está disponível neste navegador.');
  const alive=()=>current===generation;
  const constraints=id=>({audio:false,video:{...(id?{deviceId:{exact:id}}:{facingMode:{ideal:'environment'}}),width:{ideal:1920},height:{ideal:1080}}});
  async function acquire(id){const next=await mediaDevices.getUserMedia(constraints(id));if(!alive()){tracks(next).forEach(t=>t.stop());return false;}stream=next;return true;}
  try{
   let saved='';if(android&&!deviceId)try{saved=storage?.getItem(preference)||'';}catch{}
   try{if(!await acquire(android?(deviceId||saved):null))return false;}
   catch(error){if(!alive())return false;if(!android||(!deviceId&&!saved))throw error;if(!await acquire())return false;}
   if(android){
    try{devices=(await mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput'&&!front.test(d.label||''));}catch{devices=[];}
    if(!alive())return false;
    const currentId=settings().deviceId;
    const manual=deviceId||saved;
    const chosen=devices.some(d=>d.deviceId===manual)?manual:preferredRearCamera(devices,currentId);
    if(chosen&&chosen!==currentId){
     tracks(stream).forEach(t=>t.stop());stream=null;
     try{if(!await acquire(chosen))return false;}
     catch{if(!alive())return false;if(!await acquire(currentId))return false;}
    }
    await configure();if(!alive())return false;
   }
   video.srcObject=stream;await video.play();if(!alive())return false;
   if(android&&deviceId)try{storage?.setItem(preference,settings().deviceId||deviceId);}catch{}
   emit();return true;
  }catch(error){if(alive())stop();throw error;}
 }
 async function setZoom(value){
  if(!android||!stream||!zoom)return;
  const current=generation,t=track(),range=zoom;
  const v=Math.min(range.max,Math.max(range.min,Number(value)));
  if(!Number.isFinite(v))return;
  try{await t.applyConstraints({advanced:[{zoom:v}]});if(current!==generation)return;zoom={...range,value:t.getSettings?.().zoom??v};emit();}catch{}
 }
 async function refocus(){
  if(!android||!stream)return;
  const t=track(),caps=t.getCapabilities?.()||{};
  if(caps.focusMode?.includes('continuous'))try{await t.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}
 }
 return {start,stop,setZoom,refocus};
}
