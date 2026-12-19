import {GoogleGenAI} from '@google/genai';
export function aiModel(env){
 if(env.OPENAI_API_KEY)return env.MELLU_OPENAI_MODEL||'gpt-6-luna';
 return env.MELLU_AI_MODEL||(env.MELLU_GEMINI_API_KEY?'gemini-3.5-flash-lite':'cloudflare-vision-flash-lite');
}
export function aiClient(env,{fetchImpl=fetch}={}){
 if(env.OPENAI_API_KEY)return {models:{async generateContent({contents,purpose}){
  const verifying=purpose==='verify';
  const model=verifying?(env.MELLU_OPENAI_VERIFY_MODEL||'gpt-6.1-terra'):aiModel(env),started=Date.now();
  const input=contents.map(item=>({role:item.role==='model'?'assistant':item.role,content:item.parts.map(part=>part.text?{type:'input_text',text:part.text+' Responda somente um objeto JSON válido, sem comentários.'}:{type:'input_image',image_url:'data:'+part.inlineData.mimeType+';base64,'+part.inlineData.data,detail:verifying?'original':'high'})}));
  const response=await fetchImpl('https://api.openai.com/v1/responses',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.OPENAI_API_KEY},
   body:JSON.stringify({model,input,reasoning:{effort:'none'},text:{format:{type:'json_object'}},max_output_tokens:verifying?1500:700,store:false}),signal:AbortSignal.timeout(20000)
  });
  const result=await response.json();
  if(!response.ok){
   const error=new Error('OpenAI: '+String(result.error?.message||'Falha no serviço de leitura.').replaceAll(env.OPENAI_API_KEY,'[segredo]'));
   error.status=response.status;error.code=result.error?.code;error.provider="openai";throw error;
  }
  const text=result.output_text??result.output?.flatMap(item=>item.content||[]).filter(part=>part.type==='output_text').map(part=>part.text).join('');
  if(result.status==='incomplete'||typeof text!=='string'||!text.trim())throw new SyntaxError('A OpenAI retornou uma leitura incompleta. Suas fotos continuam aqui.');
  console.info('openai_vision_timing',JSON.stringify({model,ms:Date.now()-started,input_tokens:result.usage?.input_tokens,output_tokens:result.usage?.output_tokens}));
  return {text};
 }}};
 if(env.MELLU_GEMINI_API_KEY)return new GoogleGenAI({apiKey:env.MELLU_GEMINI_API_KEY,httpOptions:{baseUrl:'https://generativelanguage.googleapis.com',timeout:20000}});
 return {models:{async generateContent({contents}){
 const messages=contents.map(item=>({role:item.role==='model'?'assistant':item.role,content:item.parts.map(part=>part.text?{type:'text',text:part.text+' Responda apenas um objeto JSON válido, sem comentários.'}:{type:'image_url',image_url:{url:'data:'+part.inlineData.mimeType+';base64,'+part.inlineData.data}})}));
 const result=await env.AI.run('@cf/meta/llama-4-scout-17b-16e-instruct',{messages,temperature:0,max_tokens:700,response_format:{type:'json_object'}});
 const raw=typeof result==='string'?result:result.response??result.choices?.[0]?.message?.content;
 const text=raw&&typeof raw==='object'?JSON.stringify(raw):raw;
 if(typeof text!=='string')throw new SyntaxError('A IA retornou uma leitura incompleta. Suas fotos continuam aqui.');
 return {text};
 }}};
}
