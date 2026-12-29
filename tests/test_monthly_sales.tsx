import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import assert from "node:assert/strict";
import { SalesLine } from "../components/tdnet-alerts/MonthlySales";
import { extractSales, reportedMonth, type Box } from "../lib/tdnet-alerts/monthly-sales";
import { completeHistory, documentUrls } from "../lib/tdnet-alerts/monthly-source";

const title = "2027年２月期売上高前年比速報（12月度）";
const date = "2026-12-21T06:30:00Z";
const box = (text: string, x: number, y: number): Box => ({text,x,y,width:22});
const line = (y: number, cells: string[]) => cells.map((s,i)=>box(s,120+i*44,y));
const table = [
  box("売上高、客数、客単価の前年比の推移",50,10),
  ...line(30,["９月度","10月度","11月度","第3四半期","12月度","１月度","２月度","通期累計"]),
  box("全",30,50),box("店",30,66),box("売 上 高",65,46),
  ...line(46,["115.2","96.9","98.7","102.3","101.0","","","104.0"]),
  box("客数",65,60),...line(60,["112.5","96.8","99.6","102.3","96.4"]),
  box("既存店",30,90),box("売上高",65,90),...line(90,["112.4","94.4","96.0","99.7","99.7"]),
];

test("all-store monthly sales exclude quarterly, YTD, existing stores and customer counts",()=>{
  const p=extractSales(table,title,date);
  assert.deepEqual(p.map(x=>x.period),["2026-09","2026-10","2026-11","2026-12"]);
  assert.deepEqual(p.map(x=>x.ratio),[115.2,96.9,98.7,101]);
  const html=renderToStaticMarkup(<SalesLine points={p}/>);
  assert.match(html,/全店売上.*前年同月比.*9月.*115\.2%.*10月.*96\.9%.*11月.*98\.7%.*12月.*101\.0%/);
  assert.equal(renderToStaticMarkup(<SalesLine points={[]}/>),"");
});
test("Genky's 13-month table distinguishes the two Decembers using the separate year row",()=>{
  // TDnet 140120261228504686, 2026-12-29. Japanese labels sit above the numbers.
  const cell=(text:string,i:number,y:number)=>box(text,157+i*31.3,y);
  const years=[cell("2025",0,213),cell("2026",1,213)];
  const months=Array.from({length:13},(_,i)=>cell((i||12)+"月",i,221.5));
  const values=["110.6","105.7","107.2","110.7","109.4","110.5","111.1","105.0","106.5","106.9","109.1","110.1","110.8"];
  const data=[...months,box("売上⾼前年⽐（全店）",37,238.8),
    ...values.map((s,i)=>cell(s,i,243.8)),box("Net sales % change (all stores)",37,247.2),
    box("売上⾼前年⽐（既存店）",37,256.1),cell("104.7",12,261.1)];
  const parse=(page:Box[])=>extractSales(page,"2027年6月期 12月度月次営業速報","2026-12-29T06:30:00Z");
  const points=parse([...years,...data]);
  assert.deepEqual(points.map(p=>p.ratio),[106.9,109.1,110.1,110.8]);
  assert.match(renderToStaticMarkup(<SalesLine points={points}/>),/9月.*106\.9%.*10月.*109\.1%.*11月.*110\.1%.*12月.*110\.8%/);
  assert.deepEqual(parse([...years,...data.filter(c=>c.text!=="110.8")]),[]);
  assert.deepEqual(parse(data),[]);
  assert.deepEqual(parse([cell("2024",0,213),cell("2025",1,213),...data]),[]);
});
test("a rolling table can cross into January without losing the previous calendar year's sales",()=>{
  const page=[box("全店売上前年比",30,46),box("2026年",120,20),box("2027年",120+12*44,20),
    ...line(30,Array.from({length:13},(_,i)=>(i%12+1)+"月")),
    ...line(46,["99.1","","","","","","","","","101.1","102.2","103.3","104.4"])];
  const p=extractSales(page,"1月度月次営業速報","2027-02-01");
  assert.deepEqual(p.map(x=>x.period),["2026-10","2026-11","2026-12","2027-01"]);
  assert.deepEqual(p.map(x=>x.ratio),[101.1,102.2,103.3,104.4]);
});
test("ambiguity, non-sales data and missing current month never produce a substitute",()=>{
  for(const boxes of [
    table.filter(c=>c.text!=="全"),table.filter(c=>c.text!=="101.0"),
    table.filter(c=>!c.text.includes("前年比")),
    [...table,box("全店売上高",45,120),...line(120,["","","","","110.0"])],
  ]) assert.deepEqual(extractSales(boxes,title,date),[]);
  const p=extractSales(table.filter(c=>c.text!=="96.9"),title,date);
  assert.deepEqual(p.map(x=>x.ratio),[115.2,null,98.7,101]);
  assert.match(renderToStaticMarkup(<SalesLine points={p}/>),/10月.*—/);
});
test("fiscal year is not the disclosure month; handle year transition and Japanese dates",()=>{
  assert.equal(reportedMonth("2027年２月期 月次速報"),null);
  assert.equal(reportedMonth("2027年２月期 11月度 月次"),11);
  const p=extractSales([box("全店の対前年比較",5,10),...line(25,["10月","11月","12月","1月"]),
    box("売上高",30,40),...line(40,["106.1%","99.0%","100.0%","101.0%"])],"１月度売上速報","2027-02-01");
  assert.deepEqual(p.map(x=>x.period),["2026-10","2026-11","2026-12","2027-01"]);
});
test("vertical table reads only the all-store sales column and the single month",()=>{
  const p=extractSales([box("前年比",0,0),box("全店",180,30),box("既存店",430,30),
    ...line(48,["売上高","客数","客単価","売上高","客数","客単価"]),
    box("12月度",10,75),box("単月",60,66), ...line(66,["94.9","91.1","103.7","94.7"]),
    box("累計",60,84), ...line(84,["99.3","99.4","99.6","97.0"])],title,date);
  assert.deepEqual(p.map(x=>x.ratio),[null,null,null,94.9]);
});
test("explicit standalone ratios only, no conversion of growth or previous month figures",()=>{
  const parse=(text:string)=>extractSales([box(text,10,10)],title,date);
  assert.equal(parse("12月の全店売上高は前年同月比101.0％").at(-1)?.ratio,101);
  for (const text of ["12月の既存店売上高は前年同月比99.7％","12月の全店売上高は前年比30%増","12月の全店売上高は前月比101.0%"])
    assert.deepEqual(parse(text),[]);
});
const source={headline:title,ticker:"7545",disclosed_at:date,pdf_url:"https://www.release.tdnet.info/inbs/140120261221500045.pdf",source_url:null};
const report="2026年11月度　経営情報　Monthly Report";
const kyoritsu=[
  box("共立メンテナンスグループ セグメント別 売上状況",118,133),
  box("2026年１１月（単月）",253,300),box("2026年１１月（累計）",464,300),
  box("YoY",315,349),box("YoY",526,349),
  box("その他事業",15,702),box("+10%",344,710),
  box("合",37,732),box("計",64,732),box("Total",37,747),
  box("26,279",178,740),box("23,345",244,740),box("+2,934",297,739),box("+13%",339,740),
  box("+14,434",505,739),box("+8%",557,740),
];
test("9616 uses the signed single-month total, never a segment, amount or cumulative YoY",()=>{
  const parse=(page:Box[])=>extractSales(page,report,"2026-12-29","9616");
  const points=parse(kyoritsu);
  assert.deepEqual(points.map(p=>p.ratio),[null,null,null,13]);
  assert.match(renderToStaticMarkup(<SalesLine points={points}/>),/売上合計.*単月YoY.*11月.*\+13%/);
  for (const remove of ["+13%","合","YoY","2026年１１月（単月）"]) {
    assert.deepEqual(parse(kyoritsu.filter(c=>c.text!==remove)),[]);
  }
  assert.deepEqual(parse([...kyoritsu,box("+7%",339,744)]),[]);
  assert.deepEqual(extractSales(kyoritsu,report,date,"9267"),[]);
  assert.deepEqual(extractSales(kyoritsu,report.replace("11月","10月"),date,"9616"),[]);
  for (const s of ["-9%","0%"]) {
    const p=parse(kyoritsu.map(c=>c.text==="+13%"?{...c,text:s}:c));
    assert.ok(renderToStaticMarkup(<SalesLine points={p}/>).includes(">"+s+"<"));
  }
});
test("same-period all-store indices cannot fill gaps in total growth",async()=>{
  const current={...source,ticker:"9616",headline:report};
  const points=extractSales(kyoritsu,report,date,"9616");
  const older={...current,headline:report.replace("11月","10月"),disclosed_at:"2026-11-30"};
  const result=await completeHistory(current,points,[older],async()=>[
    {period:"2026-09",ratio:118},{period:"2026-10",ratio:15,metric:"total-yoy"}]);
  assert.deepEqual(result.map(p=>p.ratio),[null,null,15,13]);
});
test("strict PDF and issuer allowlist for the two official hosts",()=>{
  assert.equal(documentUrls(source)[1],"https://www2.jpx.co.jp/disc/75450/140120261221500045.pdf");
  const archive="https://www2.jpx.co.jp/disc/96160/140120260930542721.pdf";
  assert.deepEqual(documentUrls({...source,ticker:"9616",pdf_url:archive}),[archive]);
  assert.deepEqual(documentUrls({...source,pdf_url:archive}),[]);
  for(const url of ["https://localhost/file.pdf",source.pdf_url+"?other",source.pdf_url.replace(".info/",".info.example/")])
    assert.deepEqual(documentUrls({...source,pdf_url:url}),[]);
  assert.deepEqual(documentUrls({...source,ticker:"../../"}),[]);
});
test("previous releases fill exact gaps for the same issuer only",async()=>{
  const points=extractSales(table.filter(c=>c.text!=="96.9"),title,date);
  const older={...source,disclosed_at:"2026-10-21",headline:"10月度速報"};
  let calls=0;
  const result=await completeHistory(source,points,[{...older,ticker:"9999"},{...older,disclosed_at:"2027-01-01"},older],
    async()=>{calls++;return [{period:"2025-10",ratio:99},{period:"2026-10",ratio:96.9},{period:"2026-09",ratio:99}];});
  assert.equal(calls,1);
  assert.deepEqual(result.map(x=>x.ratio),[115.2,96.9,98.7,101]);
});
