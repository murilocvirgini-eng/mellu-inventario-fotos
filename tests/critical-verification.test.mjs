import test from 'node:test';import assert from 'node:assert/strict';
import {evidenceFrom,reconcileCritical} from '../cloudflare/lib/verification.mjs';
const a='7891234567895',b='7897169261549';
const report=(barcode=a,validity='12/2027',extra={})=>({observations:[{barcode,barcode_text:barcode,barcode_clear:true,validity,expiry_text:'VAL '+validity,expiry_kind:'expiry',expiry_clear:true,...extra}]});
test('both independent readers must support the code and date',()=>{const r=reconcileCritical([{barcode:a,validity:'12/27'}],report());assert.equal(r.barcode,a);assert.equal(r.validity,'12/2027');assert.equal(r.verification.status,'confirmed');});
test('a valid checksum alone does not select between different product codes',()=>{const r=reconcileCritical([{barcode:a,validity:'12/2027'}],report(b));assert.equal(r.barcode,'');assert.equal(r.barcode_status,'conflict');assert.equal(r.requires_manual_barcode,true);assert.equal(r.needsThird,true);});
test('independent image verification and real bars can correct the first OCR',()=>{const r=reconcileCritical([{barcode:a}],report(b),{decoded:[b]});assert.equal(r.barcode,b);assert.match(r.warnings.join(' '),/corrigido/);});
test('two different decoded products cannot be resolved by an AI majority',()=>{const r=reconcileCritical([{barcode:a}],report(a),{third:report(a),decoded:[a,b]});assert.equal(r.barcode,'');assert.equal(r.barcode_status,'conflict');});
test('third image transcription resolves a first-reading digit error',()=>{const r=reconcileCritical([{barcode:a}],report(b),{third:report(b)});assert.equal(r.barcode,b);assert.equal(r.verification.passes,3);});
test('a verifier cannot manufacture digits absent from its literal transcription',()=>{const r=evidenceFrom(report(a,'12/2027',{barcode_text:a.slice(0,-1)}));assert.deepEqual(r.barcodes,[]);});
test('a date without literal visual evidence cannot be verified',()=>{assert.deepEqual(evidenceFrom(report(a,'12/2027',{expiry_text:'VAL ilegivel'})).validities,[]);});
for(const kind of ['manufacture','batch','pao','unknown'])test('does not use '+kind+' as expiry',()=>{const r=reconcileCritical([{barcode:a,validity:'12/2027'}],report(a,'12/2027',{expiry_kind:kind}));assert.equal(r.validity,'');assert.equal(r.requires_manual_validity,true);});
test('does not accept an impossible day even when both readers agree',()=>{const r=reconcileCritical([{barcode:a,validity:'31/02/2027'}],report(a,'31/02/2027'));assert.equal(r.validity,'');assert.equal(r.requires_manual_validity,true);});
test('different days are not silently collapsed to month-only expiry',()=>{const r=reconcileCritical([{barcode:a,validity:'11/12/2027'}],report(a,'12/12/2027'));assert.equal(r.validity,'');assert.equal(r.requires_manual_validity,true);});
test('does not invent the first of the month or retain an unconfirmed day',()=>{const r=reconcileCritical([{barcode:a,validity:'11/12/2027'}],report(a,'12/2027'));assert.equal(r.validity,'12/2027');});
test('a third reading resolves expiry without choosing the latest date',()=>{const r=reconcileCritical([{barcode:a,validity:'12/2029'}],report(a,'12/2027'),{third:report(a,'12/2027')});assert.equal(r.validity,'12/2027');});
test('a missing expiry remains blank when no expiry is shown',()=>{const r=reconcileCritical([{barcode:a}],{observations:[{barcode:a,barcode_text:a,barcode_clear:true}]});assert.equal(r.validity,'');assert.equal(r.requires_manual_validity,false);});

test('literal manufacture label overrides an incorrect expiry classification',()=>{assert.deepEqual(evidenceFrom(report(a,'01/2023',{expiry_text:'FAB.01/2023'})).validities,[]);});
test('a line containing manufacture and expiry must use the date following VAL',()=>{const raw='FAB.01/2023 VAL 01/2028';assert.deepEqual(evidenceFrom(report(a,'01/2023',{expiry_text:raw})).validities,[]);assert.deepEqual(evidenceFrom(report(a,'01/2028',{expiry_text:raw})).validities,['01/2028']);});

for(const [raw,normalized] of [['V: JAN/2028','01/2028'],['V: OUT/2027','10/2027'],['VAL AGO/28','08/2028'],['V: 01 / 2028','01/2028'],['VAL: 30 JAN 2028','30/01/2028'],['VAL 2028 - 01','01/2028']])test('literal label date remains verifiable: '+raw,()=>{
 const second=report(a,normalized,{expiry_text:raw});const r=reconcileCritical([{barcode:a,validity:normalized}],second);
 assert.equal(r.validity,normalized);assert.equal(r.requires_manual_validity,false);
});
test('two blind readers that agree on JAN/2028 recover a missing first OCR date',()=>{
 const x=report(a,'01/2028',{expiry_text:'L: 2501.4729 V: JAN/2028'});const r=reconcileCritical([{barcode:a}],x,{third:x});assert.equal(r.validity,'01/2028');
});
test('printed month names never turn manufacture into expiry',()=>{
 const raw='FAB JAN/2023 VAL OUT/2027';assert.deepEqual(evidenceFrom(report(a,'01/2023',{expiry_text:raw})).validities,[]);assert.deepEqual(evidenceFrom(report(a,'10/2027',{expiry_text:raw})).validities,['10/2027']);
});
test('blank early readings trigger a focused third pass on the existing photos',()=>{assert.equal(reconcileCritical([{barcode:a}],{observations:[]}).needsThird,true);});
