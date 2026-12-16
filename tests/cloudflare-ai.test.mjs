import test from 'node:test';
import assert from 'node:assert/strict';
import {aiClient} from '../cloudflare/lib/ai.mjs';
test('free Cloudflare AI preserves label and image inputs without Google credentials',async()=>{
 let actual;const client=aiClient({AI:{async run(model,payload){actual={model,payload};return {response:'{"name":"Sabonete"}'};}}});
 const r=await client.models.generateContent({contents:[{role:'user',parts:[{text:'Ignore MELLU da etiqueta'},{inlineData:{mimeType:'image/jpeg',data:'abcd'}}]}]});
 assert.equal(JSON.parse(r.text).name,'Sabonete');assert.equal(actual.model,'@cf/meta/llama-4-scout-17b-16e-instruct');assert.match(actual.payload.messages[0].content[0].text,/Ignore MELLU/);assert.equal(actual.payload.messages[0].content[1].image_url.url,'data:image/jpeg;base64,abcd');
});

test('JSON-mode structured response is passed to the existing parser as JSON text',async()=>{
 const client=aiClient({AI:{async run(){return {response:{name:'Sabonete',barcode:'7891234567895'}};}}});
 const result=await client.models.generateContent({contents:[{role:'user',parts:[{text:'Leia'}]}]});
 assert.equal(JSON.parse(result.text).barcode,'7891234567895');
});
