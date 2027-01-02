import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {spawnSync} from "node:child_process";
import {buildSync} from "esbuild";
import {hash,MAX} from "../scripts/ir-bulk/rules";

test("Collector: offline restart, expired lock, immutable versions, corrections and cache damage",async()=>{
 const dir=fs.mkdtempSync(path.resolve("node_modules/.cv-bulk-test-"));
 const script=path.join(dir,"worker.mjs");
 // Minimal generated test PDF with an ASCII issuer. No network and no production sources.
 const fixture=`
 import {openDB,record,add,one,all} from "./scripts/ir-bulk/store";
 import {report,lookup} from "./scripts/ir-bulk/report";
 import assert from "node:assert/strict";
 import fs from "node:fs";
 const db=openDB();
 db.prepare("insert into firms(t,name) values(?,?)").run("101A","Example");
 function pdf(text){
  let doc="%PDF-1.4\\n", offsets=[];
  const body="BT /F1 16 Tf 20 200 Td ("+text+") Tj ET";
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> >>","<< /Length "+body.length+" >>\\nstream\\n"+body+"\\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for(const [i,s] of objects.entries()){offsets.push(doc.length);doc+=(i+1)+" 0 obj\\n"+s+"\\nendobj\\n"}
  const pos=doc.length;
  doc+="xref\\n0 6\\n0000000000 65535 f \\n"+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \\n").join("")+"trailer\\n<< /Root 1 0 R /Size 6 >>\\nstartxref\\n"+pos+"\\n%%EOF";
  return Buffer.from(doc);
 }
 const url="https://example.co.jp/ir/test.pdf";
 add(db,"101A","2025年3月期決算説明資料",url,"2025-05-01","https://example.co.jp/ir/","",2);
 db.exec("update work set lease='test' where t='101A'");
 const row=()=>one(db,"select w.*,f.name from work w join firms f using(t) where url=?",url);
 const a=pdf("Example Presentation A"),b=pdf("Example Presentation B");
 await assert.rejects(record(db,row(),Buffer.alloc(${MAX+1}),"test"),/pdf/);
 await assert.rejects(record(db,row(),Buffer.from("html"),"test"),/pdf/);
 await record(db,row(),a,"test");
 db.exec("update work set lease='test' where t='101A'");
 assert.equal((await record(db,row(),a,"test")).duplicate,true);
 db.exec("update work set lease='test' where t='101A'");
 await record(db,row(),b,"test");
 assert.equal(all(db,"select * from versions").length,2);
 assert.equal(lookup(db,"101A","briefing","2025-03",2).length,1);
 add(db,"101A","訂正 2025年3月期決算説明資料",url+"x","2025-05-02","tdnet","",6);
 assert.equal(one(db,"select rank from work where kind='correction'").rank,-5);
 db.exec("insert into locks values('runner','old',1)");
 db.close();
 const next=openDB();
 assert.equal(one(next,"select count(*) n from versions").n,2);
 assert.equal(report(next,false,true).bad.length,0);
 const old=one(next,"select file from versions where previous is null");
 fs.writeFileSync(old.file,"damaged");
 assert.equal(report(next,false,true).bad.length,1);
 next.close();
 `;
 try{

  buildSync({stdin:{contents:fixture,resolveDir:process.cwd()},format:"esm",platform:"node",target:"node24",bundle:true,external:["pdfjs-dist/*"],outfile:script});

  const proc=spawnSync(process.execPath,[script],{cwd:dir,encoding:"utf8"});
  assert.equal(proc.status,0,proc.stderr.slice(-1300));
  const db=new DatabaseSync(path.join(dir,"catalog.sqlite"));
  const original=hash(fs.readFileSync(path.join(dir,"worker.mjs")));
  assert.equal(original.length,64);
  assert.equal(db.prepare("select token from locks where expires<1+?").get(Date.now())?.token,"old");
  db.close();
 }finally{

  fs.rmSync(dir,{recursive:true,force:true});
 }
});
