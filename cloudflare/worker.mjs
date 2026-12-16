import analyze from './functions/analyze.mjs';
import save from './functions/save-count.mjs';
import catalog from './functions/catalog.mjs';
import photo from './functions/photo.mjs';
const handlers={analyze,'save-count':save,catalog,photo};
export default {async fetch(request,env){try{const path=new URL(request.url).pathname;const handler=handlers[path.replace('/.netlify/functions/','')];if(handler)return await handler(request,{env});return await env.ASSETS.fetch(request);}catch(e){console.error(e.name);return Response.json({error:'Falha temporária no armazenamento. Sua contagem deve permanecer pendente.'},{status:503});}}};
