import policy from "./weights.json";
export type Page={page:number;text:string;check:boolean};
const themes=[
 ["価格・経営","価格改定|有償化|契約更改|価格転嫁|新社長|代表取締役|就任|値上げ|採算基準"],
 ["事業構造","撤退|縮小|統合|譲渡|クロスセル|共通基盤|人員|開発費|買収|のれん|リストラ"],
 ["需給・設備","受注|量産|認定|増設|稼働|設備投資|生産能力|顧客評価|キャンセル|在庫増"],
 ["コスト","原材料|調達|歩留まり|物流|ヘッジ|原価|転嫁|売価"],
 ["還元","増配|減配|普通配当|記念配当|特別配当|自己株|累進配当|DOE|還元|政策保有株"],
 ["目標・収益","数値目標|計画|利益率|中計|中期経営|ガイダンス|KPI|上方修正|下方修正|撤回|訂正"]
].map(([name,src])=>({name,re:new RegExp(src,"i")}));
const clean=(s:string)=>s.normalize("NFKC").replace(/[\t 　]+/g," ").trim();
const negative=/ない|未定|中止|未達|遅延|延期|撤回|撤退|下方|減配|不足|キャンセル|赤字|悪化|後ずれ|見送り|損失|顧客離れ|数量減/;
const past=/実施済|前期に|昨年|回顧|完了した|実施した/;
const denial=/ない|未定|未決議|未実施|見送り|見送る|予定なし|否定/;
const joint=/上方|改善|拡大|増益|増配|前倒し|回復|採算向上/;
const item=/設備投資(?:額|計画)?|生産能力|稼働率|受注高|受注残(?:高)?|営業利益率|営業利益|経常利益|純利益|売上(?:高|収益)?|販売数量|販売単価|原材料費|製品構成比|研究開発費|自己株式取得枠|普通配当|配当金|買付枠/g;
const signature=(s:string)=>s.replace(/[△▲+−-]?[0-9][0-9,.]*/g,"#").replace(/[\s・／/]/g,"");
function grams(s:string){
 const a=new Set<string>();for(let i=0;i<s.length-1;i++)a.add(s.slice(i,i+2));return a;
}
function similar(a:Set<string>,b:Set<string>){
 let n=0;for(const k of a)if(b.has(k))n++;
 return n?2*n/(a.size+b.size):0;
}
export function facts(raw:string,ref=""){
 const text=clean(raw).replace(/(\d),(?=\d{3})/g,"$1").replace(/(?<=\d)\s+(?=億円|百万円|千円|円|%|台|個|万台)/g,"");
 const result=[];
 for(const m of text.matchAll(item)){
  const near=text.slice(m.index!+m[0].length,m.index!+m[0].length+60);
  const v=near.match(/^(?:[はをがの:＝= ]|実績|見込|予想|計画|目標|約|として|を予定){0,16}([+△▲−-]?\d+(?:\.\d+)?)(億円|百万円|千円|円|%|万台|台|個)/);
  if(!v)continue;
  const before=text.slice(Math.max(0,m.index!-45),m.index);
  const key=m[0]==="売上"&&v[2]==="%"?"売上構成比候補":m[0].replace(/設備投資(額|計画)/,"設備投資");
  const around=before.split(/[。；;]/).at(-1)+m[0]+v[0].split(v[1])[0];
  const type=/実績|確定/.test(around)?/計画|見込|予想|目標/.test(around)?"混在":"実績":/計画|見込|予想|目標/.test(around)?"計画":"未区分";
  const period=around.match(/20\d\d年(?:度|\d+月期)(?:第?\d四半期|上期|下期|通期)?/)?.[0]??ref;
  const segment=around.match(/(?:食品|不動産|化成品|半導体|電子機器|自動車|海外|国内|継手|ポイント|機械|製造)(?:事業|部門|セグメント)/u)?.[0]??"未特定";
  const scope=around.match(/非連結|連結|単体|累計|四半期単独/)?.[0]??"不明";
  result.push({key,period,segment,scope,type,unit:v[2],value:Number(v[1].replace(/[△▲−]/,"-")),at:m.index});
 }
 return result;
}
export function differences(before:string,after:string,period=""){
 const left=facts(before,period),right=facts(after,period),d=[];
 for(const f of right){
  const eq=(x:typeof f)=>x.key===f.key&&x.type===f.type&&x.scope===f.scope&&x.segment===f.segment&&x.period===f.period&&x.unit===f.unit;
  const prev=left.filter(eq);
  if(f.type==="混在"||prev.length!==1||right.filter(eq).length!==1||prev[0].value===f.value)continue;
  const base=prev[0].value,delta=f.value-base;
  d.push({...f,before:base,delta:+delta.toFixed(5),points:f.unit==="%"?+delta.toFixed(5):null,
    rate:f.unit!=="%"&&base>0&&f.value>=0?+(delta/base*100).toFixed(2):null,provisional:!f.period||f.type==="未区分"||f.segment==="未特定"});
 }
 return d;
}
// Require a single identified fiscal year, an explicitly dated old forecast
// in the last column, a unit and the signed YoY difference as a cross-check.
export function guidanceTable(raw:string){
 const text=clean(raw).replace(/\s/g,"").replace(/(\d),(?=\d{3})/g,"$1");
 const h=text.match(/(20\d{2}年\d{1,2}月期)予想増減増減率%\1予想\((\d{1,2}月\d{1,2}日)公表値\)/);
 if(!h||!text.includes("単位:億円")||/非連結|単体|セグメント別/.test(text))return [];
 const rows=[...text.matchAll(/営業利益(\d+)\(\d+(?:\.\d+)?\)(\d+)\(\d+(?:\.\d+)?\)([▲△+\-−]\d+)([▲△+\-−]\d+\.\d)(\d+)\(\d+(?:\.\d+)?\)税引前/g)];
 if(rows.length!==1||!rows[0][5])return [];
 const [,prior,next,change,rate,old]=rows[0];
 const n=(s:string)=>Number(s.replace(/[△▲−]/,"-"));
 const before=n(old),value=n(next),delta=value-before;
 if(!delta||before<=0||n(prior)<=0||Math.abs(n(prior)+n(change)-value)>1||
    Math.abs(100*n(change)/n(prior)-n(rate))>.2)return [];
 return [{key:"営業利益",period:h[1],type:"計画",segment:"全社",scope:"決算サマリー",unit:"億円",
  before,value,delta,points:null,rate:+(delta/before*100).toFixed(2),provisional:false,at:rows[0].index,priorPublication:h[2]}];
}
function shift(s:string){
 const m=clean(s).match(/(?:稼働|量産|供給|開始|竣工|発売)[^。]{0,14}?(20\d\d)年(1[012]|[1-9])月/);
 return m?Number(m[1])*12+Number(m[2]):null;
}
export function signal(raw:string){
 const s=clean(raw).replace(/\s/g,"");
 const speaker=/^(質問|Q[.0-9:：]|問[:：])|質問者|との質問/.test(s)?"質問":/^(回答|A[:：]|答[:：])/.test(s)?"回答":"本文";
 const caution=speaker==="質問"||denial.test(s)||past.test(s);
 const phase=caution?"留保・回顧":/実績|達成/.test(s)?"実績":/稼働開始|実施中|着手|量産開始/.test(s)?"実行":/決議|決定|契約締結/.test(s)?"決定":/検討|予定|計画|見込/.test(s)?"検討":"兆候";
 const adverse=speaker!=="質問"&&negative.test(s),up=!caution&&joint.test(s);
 return {speaker,phase,adverse,up,direction:adverse?up?"混在":"マイナス":up?"プラス":"不明",themes:themes.filter(x=>x.re.test(s)).map(x=>x.name)};
}
function pieces(pages:Page[]){
 const count=new Map<string,number>();
 const parsed=pages.map(p=>({...p,lines:clean(p.text).split(/\n|(?<=。)/).map(clean).filter(s=>s&&!/^(?:\d+\s*\/\s*\d+|[- ]*\d+[- ]*|©.{0,100}|免責事項)$/.test(s))}));
 for(const p of parsed)for(const a of new Set(p.lines))count.set(a,1+(count.get(a)??0));
 return parsed.map(p=>{
  const lines=p.lines.filter(s=>!(pages.length>=4&&(count.get(s)??0)>pages.length*.65&&!/\d|ない|計画|目標|延期/.test(s)));
  const text=lines.join("\n"),head=lines.slice(0,2).join(" ").slice(0,100);
  return {...p,lines,text,head,full:grams(signature(text)),h:grams(signature(head))};
 });
}
export function compare(current:Page[],old:Page[],kind:string,short=false){
 const prior=pieces(old),priorText=new Set(prior.flatMap(p=>p.lines));
 const latest=pieces(current),nowText=new Set(latest.flatMap(p=>p.lines));
 const pages=latest.map(p=>{
  const matches=prior.map(x=>({x,sim:0.78*similar(p.full,x.full)+0.22*similar(p.h,x.h)})).sort((a,b)=>b.sim-a.sim);
  const best=matches[0],match=best&&best.sim>=.32?best.x:null;
  const added=p.lines.filter(s=>!priorText.has(s)&&s.length>3);
  const lines=added.map((s,i)=>({...signal(s),s,i})).filter(x=>x.themes.length&&x.speaker!=="質問"&&!/将来の見通しに関する注意|リスクを含/.test(x.s));
  const revisions=guidanceTable(p.text);
  const diffs=[...revisions,...(match?differences(match.text,p.text):[])];
  const from=match?shift(match.text):null,to=shift(p.text);
  const months=from!==null&&to!==null?to-from:/半年(?:間)?(?:の)?延期/.test(added.join(""))?6:null;
  const identical=!!prior.length&&!added.length&&!diffs.length;
  const adverse=revisions.some(r=>r.delta<0)||lines.some(x=>x.adverse)||(months??0)>0;
  const up=revisions.some(r=>r.delta>0)||lines.some(x=>x.up);
  const names=[...new Set(lines.flatMap(x=>x.themes))];
  const material=diffs.some(x=>!x.provisional&&Math.abs(x.rate??x.delta)>=1);
  const severe=revisions.some(r=>r.delta<0&&r.rate<=-5)||kind==="correction"||lines.some(x=>/撤回|契約解除|中止|下方修正|減配|撤退/.test(x.s)&&x.phase!=="留保・回顧");
  const concrete=lines.some(x=>x.phase==="決定"||x.phase==="実行");
  const hasNumber=lines.some(x=>/\d+(?:億円|百万円|円|%|年|台|月)/.test(x.s));
  const parts=[identical?0:material||months||severe?25:match&&lines.length?19:lines.length?12:5,
   names.length?(adverse||material?23:concrete?18:12):0,
   (hasNumber?7:0)+(concrete?8:0),severe?15:adverse?12:material?8:0,
   p.check?3:lines.some(x=>x.speaker==="回答")?10:8,short?10:match?6:4].map((x,i)=>Math.min(x,policy.limits[i]));
  const score=parts.reduce((a,b)=>a+b,0);
  const reasons=[revisions.length?"通期予想の変更":severe?"訂正・撤回等":null,adverse?"反証・遅延の候補":null,diffs.length?material?"数値の変化":"数値候補・範囲要確認":null,concrete?"決定・実行":null,match?"比較箇所あり":null,...names].filter(Boolean).slice(0,3);
  return {page:p.page,head:p.head,prior:match?.page??null,related:matches.filter(x=>x.sim>=.4).slice(0,3).map(x=>x.x.page),
   confidence:best?+best.sim.toFixed(3):0,visual:p.check,parts,score,severe,adverse,diffs,months,identical,
   direction:adverse?up?"混在":"マイナス":up?"プラス":"不明",reasons,names,
   signals:lines.slice(0,6).map(x=>({text:x.s.slice(0,180),phase:x.phase,speaker:x.speaker,context:added.slice(Math.max(0,x.i-1),x.i+2).join(" ").slice(0,300)}))};
 }).sort((a,b)=>Number(b.severe)-Number(a.severe)||b.score-a.score||a.page-b.page);
 const missing=prior.filter(x=>x.lines.some(s=>/目標|予定|計画/.test(s)&&!nowText.has(s))&&!pages.some(p=>p.prior===x.page||p.related.includes(x.page))).map(x=>x.page);
 const top=pages[0],score=top?.score??0;
 return {version:policy.version,pages,score,missing,visual:pages.filter(p=>p.visual).map(p=>p.page),urgent:!!top?.severe,
  rank:top?.severe||score>=policy.priority?"優先":score>=policy.normal?"通常":"巡回"};
}
