// Revalidate an already captured PDF against the hash and page count fixed at the initial read.
// No network, credentials, catalyst files, database writes or mutable sidecar trust.
import {readPages} from "../lib/discovery/archive";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { documentUrls } from "../lib/tdnet-alerts/monthly-source";

async function verify([ticker,url,digest,count,...extra]:string[]) {
  const total=Number(count);
  if(extra.length || !Number.isInteger(total) || !(total>=1&&total<=80) ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    !documentUrls({ticker,pdf_url:url,source_url:null,headline:"",disclosed_at:""}).length)throw Error();
  const root=path.join(process.cwd(),"scratch","discovery","reading");
  const bytes=await readFile(path.join(root,digest+".pdf"));
  if(bytes.length>12582912 || bytes.subarray(0,5).toString()!=="%PDF-" ||
    createHash("sha256").update(bytes).digest("hex")!==digest)throw Error();
  const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,disableFontFace:true,
    useSystemFonts:false,verbosity:0,cMapPacked:true,cMapUrl:path.join(process.cwd(),"node_modules","pdfjs-dist","cmaps")+"/"});
  try {
    const pdf=await task.promise;
    if(pdf.numPages!==total)throw Error();
    const json=JSON.parse(readPages(path.join(root,digest+".json")));
    if(json.pages?.length!==total)throw Error();
    const needsVisual=[];
    for(let i=1;i<=total;i++){
      const page=await pdf.getPage(i);
      const content=await page.getTextContent();
      const text=content.items.flatMap(p=>"str" in p?[p.str+(p.hasEOL?"\n":" ")]:[])
        .join("").replace(/[ \t]+/g," ").replace(/\n +/g,"\n").trim();
      if(json.pages[i-1].page!==i||json.pages[i-1].text!==text)throw Error();
      if(text.length<40||text.includes("�"))needsVisual.push(i);
      page.cleanup();
    }
    console.log(JSON.stringify({ticker,url,digest,total,needsVisual,version:"旧版照合済み"}));
  } finally { await task.destroy(); }
}
verify(process.argv.slice(2)).catch(()=>{console.error("旧版の照合を保留");process.exitCode=1;});
