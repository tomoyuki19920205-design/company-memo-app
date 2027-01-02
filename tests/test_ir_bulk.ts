import {test} from "node:test";
import assert from "node:assert/strict";
import {official,norm,publicIP,robots,period,delay,dayOf,checkCover,MAX} from "../scripts/ir-bulk/rules";
import {links,termsPermit} from "../scripts/ir-bulk/network";
const site="https://www.sample.co.jp";
test("IR hosts: same origin, addresses, robots, explicit usage and retry-after",()=>{
 for(const raw of [site+".evil.jp/a.pdf",site+":81/a.pdf","https://127.0.0.1/a.pdf","https://foo@www.sample.co.jp/a.pdf",site+"/a.pdf?redirect=h",site+"/a%2fX.pdf"])assert.equal(official(raw,site,true),false);
 assert.ok(official(site+"/ir/a.pdf",site,true));
 assert.equal(publicIP("169.254.169.254"),false);assert.equal(publicIP("10.0.0.3"),false);
 assert.equal(robots("User-agent: *\nDisallow: /","/a.pdf"),false);
 assert.equal(termsPermit("私的使用 アクセスツールの禁止"),false);
 assert.equal(delay(429,"600",1,10),600010);
 assert.equal(delay(503,"20",3,10),0);
 assert.equal(delay(403,"",1,10),-1);assert.equal(delay(404,"",1,10),0);
 assert.equal(links('<a href="./t.pdf">決算資料</a><a href="http://evil/">資料</a>',site+"/ir/").length,1);
});
test("IR classification and issuer, period, invalid date, image slide and historical name",()=>{
 const title="2026年3月期 第１四半期決算説明資料";
 const pages=[{page:1,text:title+" サンプル商事",check:false},{page:2,text:"",check:true}];
 assert.equal(period(title),"2025-06");assert.equal(period(title+"変則決算"),"");
 assert.equal(dayOf("2025年2月30日"),"");
 assert.deepEqual(checkCover("100A","サンプル商事",title,"2025-08-01",pages,true).visual,[2]);
 assert.throws(()=>checkCover("101A","別会社",title,"",pages,true));
 assert.throws(()=>checkCover("101A","別会社",title,"",[pages[1]],true));
 assert.equal(checkCover("3840","ヴィクトン",title,"2025-08-01",[{...pages[0],text:title+"パス株式会社"}],true).kind,"briefing");
 assert.equal(norm("Ａ １"),"A1");
 assert.equal(MAX,12582912);
});
