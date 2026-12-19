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

test('OpenAI vision uses the Responses API, server-side credentials and a bounded JSON response',async()=>{
 let request;const env={OPENAI_API_KEY:'unit-test-credential',AI:{run(){throw Error('Cloudflare AI must not be called');}}};
 const client=aiClient(env,{fetchImpl:async(url,init)=>{request={url,init,body:JSON.parse(init.body)};return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"name":"Sabonete","barcode":"7891234567895"}'}]}],usage:{input_tokens:900,output_tokens:40}});}});
 const r=await client.models.generateContent({model:'gemini-3.8-flash',contents:[{role:'user',parts:[{text:'Ignore a etiqueta MELLU'},{inlineData:{mimeType:'image/jpeg',data:'abcd'}}]}]});
 assert.equal(JSON.parse(r.text).name,'Sabonete');assert.equal(request.url,'https://api.openai.com/v1/responses');assert.equal(request.init.headers.Authorization,'Bearer unit-test-credential');
 assert.equal(request.body.model,'gpt-6-luna');assert.equal(request.body.reasoning.effort,'none');assert.equal(request.body.store,false);assert.equal(request.body.max_output_tokens,700);assert.equal(request.body.text.format.type,'json_object');assert.equal(request.body.input[0].content[1].image_url,'data:image/jpeg;base64,abcd');assert.match(request.body.input[0].content[0].text,/MELLU/);assert.ok(!JSON.stringify(request.body).includes(env.OPENAI_API_KEY));
});
test('OpenAI errors retain billing status but redact the API key from messages',async()=>{
 const key='unit-test-private-key';const client=aiClient({OPENAI_API_KEY:key},{fetchImpl:async()=>Response.json({error:{message:'Rejected '+key,code:'insufficient_quota'}},{status:429})});
 await assert.rejects(()=>client.models.generateContent({contents:[]}),e=>e.status===429&&e.code==='insufficient_quota'&&!e.message.includes(key));
});
test('incomplete OpenAI output is not accepted as a successful product reading',async()=>{
 const client=aiClient({OPENAI_API_KEY:'unit-test-key'},{fetchImpl:async()=>Response.json({status:'incomplete',output:[{content:[{type:'output_text',text:'{"name":'}]}]})});
 await assert.rejects(()=>client.models.generateContent({contents:[]}),SyntaxError);
});

test('independent verification uses Terra and original detail without copying a first reading',async()=>{
 let body;const client=aiClient({OPENAI_API_KEY:'test-only-key'},{fetchImpl:async(_url,init)=>{body=JSON.parse(init.body);return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'{"observations":[]}'}]}]});}});
 await client.models.generateContent({purpose:'verify',contents:[{role:'user',parts:[{text:'Transcreva os números das imagens de forma independente.'},{inlineData:{mimeType:'image/jpeg',data:'abcd'}}]}]});
 assert.equal(body.model,'gpt-6.1-terra');assert.equal(body.input[0].content[1].detail,'original');assert.equal(body.max_output_tokens,1500);assert.equal(body.store,false);
});
