import fs from "node:fs";
import {gunzipSync,gzipSync} from "node:zlib";
export function hasPages(file:string){return fs.existsSync(file)||fs.existsSync(file+".gz")}
export function readPages(file:string){
 if(fs.existsSync(file)){
  if(fs.statSync(file).size>10*1024**2)throw Error("text-size");
  return fs.readFileSync(file,"utf8");
 }
 if(fs.statSync(file+".gz").size>11*1024**2)throw Error("compressed-size");
 return gunzipSync(fs.readFileSync(file+".gz"),{maxOutputLength:10*1024**2}).toString("utf8");
}
export function compressPages(raw:string){
 if(Buffer.byteLength(raw)>10*1024**2)throw Error("text-size");
 const b=gzipSync(raw,{level:6});
 if(gunzipSync(b).toString("utf8")!==raw)throw Error("archive");
 return b;
}
