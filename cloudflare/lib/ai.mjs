import {GoogleGenAI} from '@google/genai';
export function aiClient(env){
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
