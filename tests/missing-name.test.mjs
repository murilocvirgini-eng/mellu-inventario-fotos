import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {mergeReadings,identifierForSave} from '../lib/recognition.mjs';

test('partial extraction keeps identifiers, expiry and other text while requiring a manual name',()=>{
 const p=mergeReadings([{brand:'PAYOT',content:'6 ml'},{barcode:'7908832601576',internal_code:'REF-20',validity:'12/2027'}]);
 assert.equal(p.name,'');
 assert.equal(p.requires_manual_name,true);
 assert.equal(p.partial_description,'PAYOT · 6 ml');
 assert.equal(p.barcode,'7908832601576');
 assert.equal(p.internal_code,'REF-20');
 assert.equal(p.validity,'12/2027');
});

test('the form blocks saving until the empty name is edited and blocks again if it is cleared',async()=>{
 const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
 const fields=new Map();
 const $=id=>{
  if(!fields.has(id))fields.set(id,{value:'',attributes:{},listeners:{},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,v){this.listeners[k]=v;}});
  return fields.get(id);
 };
 const ctx=vm.createContext({$,identifierForSave,reading:{product:{name:'',requires_manual_name:true,partial_description:'PAYOT · 6 ml'}},processing:false,saving:false,storageBroken:false,photos:['photo']});
 vm.runInContext(app.slice(app.indexOf('function updateControls()'),app.indexOf('function invalidate()')),ctx);
 vm.runInContext(app.split('\n').find(line=>line.startsWith('$("productName").addEventListener')),ctx);
 $('productEAN').value='7891234567895';
 ctx.updateControls();
 assert.equal($('save').disabled,true);
 assert.equal($('nameWarning').hidden,false);
 assert.match($('nameWarning').textContent,/PAYOT · 6 ml/);
 $('productName').value='Payot · Gloss Labial · 6 ml';
 $('productName').listeners.input();
 assert.equal($('save').disabled,false);
 assert.equal($('nameWarning').hidden,true);
 $('productName').value='   ';
 $('productName').listeners.input();
 assert.equal($('save').disabled,true);
 assert.equal($('productName').attributes['aria-invalid'],'true');
});

test('barcode review blocks silent SKU fallback and editing resets manual confirmation',async()=>{
 const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
 const fields=new Map();const $=id=>{if(!fields.has(id))fields.set(id,{value:'',checked:false,setAttribute(){},addEventListener(k,v){this[k]=v;}});return fields.get(id);};
 const ctx=vm.createContext({$,identifierForSave,reading:{product:{}},processing:false,saving:false,storageBroken:false,photos:['photo']});
 vm.runInContext(app.slice(app.indexOf('function updateControls()'),app.indexOf('function invalidate()')),ctx);
 vm.runInContext(app.split('\n').find(line=>line.startsWith('$("productEAN").addEventListener')),ctx);
 $('productName').value='Produto';$('productEAN').value='0042882983065';$('internalCode').value='REF-47';
 ctx.updateControls();assert.equal($('save').disabled,true);assert.equal($('manualBarcodeBox').hidden,false);
 $('manualBarcodeConfirm').checked=true;ctx.updateControls();assert.equal($('save').disabled,false);
 $('productEAN').value='0042882983066';$('productEAN').input();assert.equal($('manualBarcodeConfirm').checked,false);assert.equal($('save').disabled,true);
});
test('manual validity text unlocks the form, and clearing a required validity blocks it again',async()=>{
 const app=await readFile(new URL('../app.js',import.meta.url),'utf8');const fields=new Map();
 const $=id=>{if(!fields.has(id))fields.set(id,{value:'',setAttribute(){}});return fields.get(id);};
 const ctx=vm.createContext({$,identifierForSave,reading:{product:{requires_manual_validity:true}},processing:false,saving:false,storageBroken:false,photos:['photo']});
 $('productName').value='MARCO BONI · Escova profissional';$('productEAN').value='7896025525009';$('internalCode').value='7333';
 vm.runInContext(app.slice(app.indexOf('function updateControls()'),app.indexOf('function invalidate()')),ctx);
 ctx.updateControls();assert.equal($('save').disabled,true);
 for(const value of ['Indeterminado','Indeterminada','Não se aplica','Texto conferido na embalagem']){$('productValidity').value=value;ctx.updateControls();assert.equal($('save').disabled,false);}
 $('productValidity').value='  ';ctx.updateControls();assert.equal($('save').disabled,true);
});
