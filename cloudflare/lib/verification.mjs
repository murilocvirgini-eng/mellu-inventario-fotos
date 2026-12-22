import {validEAN,barcodeDigits,expiryParts,isIndefiniteValidity} from './recognition.mjs';
const unique=a=>[...new Set(a.filter(Boolean))];
const dateKey=value=>{if(isIndefiniteValidity(value))return 'indef';const d=expiryParts(value);return d?d.monthKey+(d.day===null?'':'-'+String(d.day).padStart(2,'0')):'';};
// Literal evidence must accept the formats printed on labels, not only numeric dates.
const sep=String.raw`[\s./\-]+`;
const month=String.raw`(?:\d{1,2}|[A-Za-zçÇ]{3,12})`;
const datePattern=String.raw`(?:\d{4}${sep}\d{1,2}(?:${sep}\d{1,2})?|\d{1,2}${sep}${month}${sep}\d{2,4}|${month}${sep}\d{2,4})`;
function printedDates(text){return [...String(text||'').matchAll(new RegExp(datePattern,'g'))].map(m=>dateKey(m[0])).filter(Boolean);}
function expiryEvidence(text){
 const raw=String(text||'').normalize('NFKC');
 if(isIndefiniteValidity(raw)||/\b(?:validade|val|vencimento|prazo)\s*[:.]?\s*indeterminad[oa]\b/i.test(raw))return ['indef'];
 const marked=[...raw.matchAll(new RegExp(String.raw`\b(?:VALIDADE|VALID|VAL|VENCIMENTO|VENC|EXPIRY|EXPIRES|EXP|BEST BEFORE|USE BY|V)\s*[:.\-]?\s*(${datePattern})`,'gi'))];
 if(marked.length)return marked.map(m=>dateKey(m[1])).filter(Boolean);
 if(/FAB|MFG|MANUF|LOTE?|BATCH|\b(?:6|12|24|36)\s*M\b/i.test(raw))return [];
 return printedDates(raw);
}
export function evidenceFrom(response){
 const rows=Array.isArray(response?.observations)?response.observations:[];
 const barcodes=[],validities=[];
 for(const row of rows){
  const code=barcodeDigits(row.barcode);
  if(row.barcode_clear===true&&validEAN(code)&&barcodeDigits(row.barcode_text)===code)barcodes.push(code);
  const key=dateKey(row.validity);
  if(row.expiry_clear===true&&row.expiry_kind==='expiry'&&key&&expiryEvidence(row.expiry_text).includes(key))validities.push(row.validity);
 }
 return {barcodes:unique(barcodes),validities:unique(validities)};
}
function primaryEvidence(readings){return {barcodes:unique(readings.flatMap(r=>[r.barcode,...(r.barcode_candidates||[])]).map(barcodeDigits).filter(validEAN)),validities:unique(readings.map(r=>r.validity).filter(v=>dateKey(v)))};}
function normalizeDate(key){if(key==='indef')return 'Indeterminada';const [y,m,d]=key.split('-');return d?`${d}/${m}/${y}`:`${m}/${y}`;}
function dateVote(pass){const keys=unique(pass.validities.map(dateKey));if(!keys.length)return '';const months=unique(keys.map(k=>k.slice(0,7))),days=unique(keys.filter(k=>k.length>7));return months.length===1&&days.length<=1?(days[0]||months[0]):'';}
export function reconcileCritical(readings,second,{third,decoded=[]}={}){
 const passes=[primaryEvidence(readings),evidenceFrom(second),...(third?[evidenceFrom(third)]:[])];
 const decodedCodes=unique(decoded.filter(validEAN));if(decodedCodes.length)passes.push({barcodes:decodedCodes,validities:[]});
 const candidates=unique(passes.flatMap(p=>p.barcodes));
 const winners=candidates.filter(c=>passes.filter(p=>p.barcodes.length===1&&p.barcodes[0]===c).length>=2);
 const barcode=winners.length===1&&decodedCodes.length<=1?winners[0]:'';
 const barcode_status=barcode?'validated':candidates.length>1?'conflict':candidates.length?'pending':'missing';
 const dates=passes.slice(0,third?3:2).map(dateVote).filter(Boolean);
 const full=unique(dates.filter(k=>k.length>7)).filter(k=>dates.filter(x=>x===k).length>=2);
 const months=unique(dates.map(k=>k.slice(0,7))).filter(k=>dates.filter(x=>x.slice(0,7)===k).length>=2);
 let agreedDate=full.length===1?full[0]:'';
 if(!agreedDate&&months.length===1){const specific=unique(dates.filter(k=>k.startsWith(months[0])&&k.length>7));if(specific.length<=1)agreedDate=months[0];}
 const validity=agreedDate?normalizeDate(agreedDate):'';
 const rawDates=unique(readings.map(r=>String(r.validity||'')).filter(Boolean));
 const hasDate=rawDates.length>0||passes.some(p=>p.validities.length);
 const warnings=[];
 if(!barcode&&candidates.length)warnings.push('O código não teve confirmação suficiente nas leituras. Confira os números na própria foto e preencha o EAN/UPC ou o código interno; não é necessário refotografar.');
 if(!validity&&hasDate)warnings.push('As leituras da validade não concordaram ou a data está incompleta. Confira a foto e digite a validade manualmente. Fabricação, lote e prazo após abertura não são usados como vencimento.');
 const first=passes[0];if(barcode&&first.barcodes.some(c=>c!==barcode))warnings.push('O código da primeira leitura foi corrigido na conferência das imagens.');
 if(validity&&first.validities.some(v=>dateKey(v).slice(0,7)!==agreedDate.slice(0,7)))warnings.push('A validade da primeira leitura foi corrigida na conferência das imagens.');
 return {barcode,barcode_status,barcode_candidates:candidates,validity,requires_manual_barcode:!barcode&&candidates.length>0,requires_manual_validity:!validity&&hasDate,
 verification:{status:barcode&&validity?'confirmed':'partial',barcode:barcode?'confirmed':barcode_status,validity:validity?'confirmed':hasDate?'conflict':'missing',passes:third?3:2},warnings,
 needsThird:(!barcode&&candidates.length>0)||!validity};
}
export const verificationPrompt='Você é um segundo leitor independente de rótulos. Examine SOMENTE as imagens; você não recebe a leitura anterior. Transcreva os números exatamente, caractere por caractere, antes de extrair os campos. Não complete dígitos por memória, padrão, consulta ou dígito verificador. Ignore MELLU e preços. Cada foto é um ângulo do mesmo produto. Para cada imagem retorne uma observação, inclusive se estiver ilegível. JSON {"observations":[{"image":1,"barcode_text":texto literal dos dígitos impressos junto às barras ou null,"barcode":mesmos dígitos sem espaços como string ou null,"barcode_clear":boolean,"expiry_text":transcrição literal da linha da data incluindo VAL/EXP/FAB/LOTE se houver ou null,"validity":uma data de VALIDADE em DD/MM/AAAA ou MM/AAAA, ou a expressão Indeterminada quando isso estiver explicitamente impresso, ou null,"expiry_kind":"expiry"|"manufacture"|"batch"|"pao"|"unknown","expiry_clear":boolean}]}. Não use data de fabricação (FAB/MFG), lote nem símbolos 6M/12M/24M após abertura como validade. Não assuma que um número sem contexto seja validade. Preserve dia, mês e ano; ano com 2 dígitos pode ser expandido para 20xx, mas não invente dia se só houver mês/ano. Data parcial, borrada ou com duas interpretações: clear=false e validity=null. Leia códigos laterais, girados e invertidos na orientação correta. Não escolha a data mais futura nem corrija números para torná-los válidos. A validade é o campo prioritário: procure também na tampa, fundo, bordas e carimbos laterais, girando mentalmente a foto. JAN/2028, OUT/27, AGO 28, 01 / 2028 e 30 JAN 2028 são datas válidas quando legíveis. Transcreva o mês como impresso em expiry_text e normalize apenas validity. Para prazo indeterminado, copie a expressão literal em expiry_text, use validity="Indeterminada", expiry_kind="expiry" e expiry_clear=true somente se estiver claramente impresso. Ausência de data não significa validade indeterminada. Não inclua nome nem propaganda na resposta.';
