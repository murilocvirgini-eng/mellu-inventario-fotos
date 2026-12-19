import test from "node:test";
import assert from "node:assert/strict";
import {createCameraSession} from "../camera-session.mjs";
function stream(){const track={stopped:0,stop(){this.stopped++;}};return {track,getTracks:()=>[track]};}
test("keeps one live stream until sequence is closed",async()=>{const s=stream();let calls=0;const video={srcObject:null,play:async()=>{}};const camera=createCameraSession({video,mediaDevices:{getUserMedia:async c=>{calls++;assert.equal(c.audio,false);assert.equal(c.video.facingMode.ideal,"environment");return s;}}});assert.equal(await camera.start(),true);assert.equal(calls,1);assert.equal(s.track.stopped,0);assert.equal(video.srcObject,s);camera.stop();assert.equal(s.track.stopped,1);assert.equal(video.srcObject,null);camera.stop();assert.equal(s.track.stopped,1);});
test("closes stream arriving after dialog was already closed",async()=>{const s=stream();let resolve;const video={srcObject:null,play:async()=>{}};const camera=createCameraSession({video,mediaDevices:{getUserMedia:()=>new Promise(r=>resolve=r)}});const pending=camera.start();camera.stop();resolve(s);assert.equal(await pending,false);assert.equal(s.track.stopped,1);assert.equal(video.srcObject,null);});
test("starting a new session releases previous camera",async()=>{const a=stream(),b=stream();let i=0;const video={srcObject:null,play:async()=>{}};const camera=createCameraSession({video,mediaDevices:{getUserMedia:async()=>i++?b:a}});await camera.start();await camera.start();assert.equal(a.track.stopped,1);assert.equal(b.track.stopped,0);camera.stop();assert.equal(b.track.stopped,1);});
test("cleans up if video playback fails",async()=>{const s=stream(),video={srcObject:null,play:async()=>{throw Error("play failed");}};const camera=createCameraSession({video,mediaDevices:{getUserMedia:async()=>s}});await assert.rejects(camera.start(),/play failed/);assert.equal(s.track.stopped,1);assert.equal(video.srcObject,null);});
test("unsupported camera gives a controlled fallback error",async()=>{const camera=createCameraSession({video:{},mediaDevices:{}});await assert.rejects(camera.start(),/não está disponível/);});

function androidHarness({labels=['camera2 2, facing back ultra wide','camera2 0, facing back','camera2 1, facing front'],initial=0,failDevice,failFocus=false,storage}={}){
 const devices=labels.map((label,i)=>({kind:'videoinput',label,deviceId:'id'+i}));
 const opened=[],states=[];let last;
 const mediaDevices={enumerateDevices:async()=>devices,getUserMedia:async c=>{
  const id=c.video.deviceId?.exact||devices[initial].deviceId;if(id===failDevice)throw Error('lens unavailable');
  const settings={deviceId:id,zoom:0.5};const track={stopped:0,stop(){this.stopped++;},getSettings:()=>settings,getCapabilities:()=>({focusMode:['continuous'],zoom:{min:0.5,max:8,step:0.1}}),applied:[],async applyConstraints(c){this.applied.push(c);if(failFocus&&c.advanced[0].focusMode)throw Error('focus unsupported');Object.assign(settings,c.advanced[0]);}};
  last={track,getTracks:()=>[track],getVideoTracks:()=>[track]};opened.push(last);return last;
 }};
 const video={srcObject:null,play:async()=>{}};
 const camera=createCameraSession({video,mediaDevices,userAgent:'Mozilla Android 15',storage,onState:s=>states.push(s)});
 return {camera,opened,states,video,mediaDevices,devices};
}
test('Android replaces ultrawide with explicitly selected main rear camera and continuous focus',async()=>{
 const h=androidHarness();await h.camera.start();assert.equal(h.opened.length,2);assert.equal(h.opened[0].track.stopped,1);assert.equal(h.video.srcObject.track.getSettings().deviceId,'id1');assert.equal(h.video.srcObject.track.getSettings().focusMode,'continuous');assert.equal(h.states.at(-1).devices.length,2);assert.equal(h.states.at(-1).zoom.value,1);h.camera.stop();
});
test('Android zoom is constrained to supported range and 3x, and refocus uses current track',async()=>{
 const h=androidHarness();await h.camera.start();await h.camera.setZoom(10);assert.equal(h.states.at(-1).zoom.value,3);await h.camera.setZoom(0.5);assert.equal(h.states.at(-1).zoom.value,1);await h.camera.refocus();assert.equal(h.video.srcObject.track.applied.at(-1).advanced[0].focusMode,'continuous');h.camera.stop();
});
test('Android manual lens choice persists and is reused without automatic replacement',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};const h=androidHarness({storage});await h.camera.start({deviceId:'id0'});assert.equal(h.video.srcObject.track.getSettings().deviceId,'id0');await h.camera.start();assert.equal(h.video.srcObject.track.getSettings().deviceId,'id0');assert.equal(h.opened.length,2);h.camera.stop();
});
test('Android unavailable preferred camera falls back to working camera',async()=>{
 const h=androidHarness({failDevice:'id1'});assert.equal(await h.camera.start(),true);assert.equal(h.video.srcObject.track.getSettings().deviceId,'id0');h.camera.stop();
});
test('focus and device enumeration failures never block capture',async()=>{
 const h=androidHarness({failFocus:true});h.mediaDevices.enumerateDevices=async()=>{throw Error('not exposed');};assert.equal(await h.camera.start(),true);assert.ok(h.video.srcObject);await h.camera.setZoom(2);assert.equal(h.states.at(-1).zoom.value,2);h.camera.stop();
});
test('iPhone keeps original stream without enumeration, autofocus or zoom changes',async()=>{
 const h=androidHarness();let enumerated=false;h.mediaDevices.enumerateDevices=async()=>{enumerated=true;return h.devices;};const camera=createCameraSession({video:h.video,mediaDevices:h.mediaDevices,userAgent:'iPhone OS 18_0'});await camera.start();await camera.setZoom(2);await camera.refocus();assert.equal(enumerated,false);assert.equal(h.opened.length,1);assert.equal(h.opened[0].track.applied.length,0);camera.stop();
});
test('closing Android session during enumeration releases camera and never reopens another lens',async()=>{
 const h=androidHarness();let release;h.mediaDevices.enumerateDevices=()=>new Promise(r=>release=r);const pending=h.camera.start();await new Promise(r=>setImmediate(r));h.camera.stop();release(h.devices);assert.equal(await pending,false);assert.equal(h.opened.length,1);assert.equal(h.opened[0].track.stopped,1);assert.equal(h.video.srcObject,null);
});
