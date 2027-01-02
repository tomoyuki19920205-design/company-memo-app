import fs from "node:fs";
import path from "node:path";
import {build} from "esbuild";
const runtime=path.resolve("../ir-bulk/runtime");
fs.mkdirSync(runtime,{recursive:true});
const version="ir-"+Date.now()+".mjs";
for(const pkg of ["pdfjs-dist","@napi-rs/canvas","@napi-rs/canvas-win32-x64-msvc"]){
 const target=path.join(runtime,"node_modules",pkg);
 const src=path.resolve("node_modules",pkg);
 const v=JSON.parse(fs.readFileSync(path.join(src,"package.json"))).version;
 if(!["5.4.624","0.1.100"].includes(v))throw Error("dependency change "+pkg);
 if(pkg!=="pdfjs-dist")fs.cpSync(src,target,{recursive:true,force:false});
 else for(const p of ["package.json","LICENSE","legacy/build/pdf.mjs","legacy/build/pdf.worker.mjs","cmaps"])
  fs.cpSync(path.join(src,p),path.join(target,p),{recursive:true,force:false});
}
await build({entryPoints:["scripts/ir-bulk/main.ts"],platform:"node",format:"esm",target:"node24",outfile:path.join(runtime,version),bundle:true,external:["pdfjs-dist/*"],legalComments:"eof"});
fs.writeFileSync(path.join(runtime,"candidate.txt"),version);
if(!fs.existsSync(path.join(runtime,"launch.ps1")))fs.copyFileSync("scripts/ir-bulk/launch.ps1",path.join(runtime,"launch.ps1"));
console.log(version);
