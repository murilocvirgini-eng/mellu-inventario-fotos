import test from 'node:test';import assert from 'node:assert/strict';
import {mergeReadings,isIndefiniteValidity} from '../lib/recognition.mjs';
import {reconcileCritical} from '../cloudflare/lib/verification.mjs';
const report=text=>({observations:[{validity:text,expiry_text:'Validade: '+text,expiry_kind:'expiry',expiry_clear:true}]});
test('explicit indefinite labels agree without inventing an expiry date',()=>{
 assert.equal(isIndefiniteValidity('Validade: indeterminada'),true);assert.equal(isIndefiniteValidity('Não identificado'),false);
 const p=reconcileCritical([{validity:'Indeterminado'}],report('Indeterminada'));assert.equal(p.validity,'Indeterminada');assert.equal(p.verification.validity,'confirmed');assert.equal(p.requires_manual_validity,false);
 assert.doesNotThrow(()=>mergeReadings([{name:'Escova',validity:'Indeterminado'},{validity:'Indeterminada'}]));
});
test('an undated image or conflicting date never becomes indefinite automatically',()=>{
 assert.equal(reconcileCritical([],report('Indeterminada')).validity,'');
 assert.equal(reconcileCritical([{validity:'12/2028'}],report('Indeterminada')).validity,'');
 assert.equal(reconcileCritical([{validity:'Indeterminada'}],{observations:[]}).validity,'');
});
