import {MultiFormatOneDReader,RGBLuminanceSource,BinaryBitmap,HybridBinarizer,BarcodeFormat,DecodeHintType} from '@zxing/library';
import {validEAN} from './recognition.mjs';
export function decodeGray(gray,width,height){
 const hints=new Map([[DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.UPC_A]],[DecodeHintType.TRY_HARDER,true]]);
 for(let turn=0;turn<2;turn++){
  try{const code=new MultiFormatOneDReader(hints).decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray,width,height))),hints).getText();if(validEAN(code))return code;}catch{}
  if(!turn){const rotated=new Uint8ClampedArray(gray.length);for(let y=0;y<height;y++)for(let x=0;x<width;x++)rotated[x*height+height-1-y]=gray[y*width+x];gray=rotated;[width,height]=[height,width];}
 }
 return '';
}
export async function decodePhotoBarcode(src){
 try{
  const image=new Image();image.src=src;await image.decode();
  if(typeof BarcodeDetector!=='undefined')try{const found=await new BarcodeDetector({formats:['ean_13','ean_8','upc_a']}).detect(image);const codes=[...new Set(found.map(x=>x.rawValue).filter(validEAN))];if(codes.length===1)return codes[0];}catch{}
  const scale=Math.min(1,2000/Math.max(image.width,image.height));const canvas=document.createElement('canvas');canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0,canvas.width,canvas.height);
  const {data}=context.getImageData(0,0,canvas.width,canvas.height),gray=new Uint8ClampedArray(canvas.width*canvas.height);for(let p=0,i=0;p<gray.length;p++,i+=4)gray[p]=(data[i]+2*data[i+1]+data[i+2])>>2;
  return decodeGray(gray,canvas.width,canvas.height);
 }catch{return '';}
}
