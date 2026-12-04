"""Compact, reproducible report from saved artifacts and quota samples; no AI calls."""
from common import *
from datetime import datetime
rows=tokens();ledger=read_json(ROOT/'ledger.json');points=read_json(ROOT/'checkpoints.json');latest=read_json(ROOT/'usage-latest.json')
history=[]
for line in (ROOT/'usage-history.jsonl').read_text('utf8').splitlines():
 try:history.append(json.loads(line))
 except ValueError:pass
def interval(a,b):
 samples=[a]+[x for x in history if a['checkedAt']<x['checkedAt']<b['checkedAt']]+[b];windows={}
 for sample in samples:
  for w in sample.get('windows',[]):
   key=(w.get('limitId'),w['window'],w['windowDurationMins']);windows.setdefault(key,[]).append(dict(at=sample['checkedAt'],**w))
 result=[]
 for key,ss in windows.items():
  segments=[];segment=[ss[0]]
  for x in ss[1:]:
   # Ignore one-second reset-time jitter; a new reset boundary changes the quota epoch.
   if abs(x['resetsAt']-segment[-1]['resetsAt'])>120 or x['usedPercent']<segment[-1]['usedPercent']:
    segments.append(segment);segment=[x]
   else:segment.append(x)
  segments.append(segment)
  result.append(dict(window=list(key),segments=[dict(startAt=s[0]['at'],endAt=s[-1]['at'],startRemaining=s[0]['remainingPercent'],endRemaining=s[-1]['remainingPercent'],percentagePoints=s[-1]['usedPercent']-s[0]['usedPercent'],resetsAt=s[0]['resetsAt']) for s in segments],estimatedPoints=sum(s[-1]['usedPercent']-s[0]['usedPercent'] for s in segments),resetObserved=len(segments)>1))
 return result
bypt={p['point']:p['usage'] for p in points};phases={}
if 1 in bypt and 2 in bypt:phases['A']=interval(bypt[1],bypt[2])
if 2 in bypt:phases['B']=interval(bypt[2],bypt.get(6,latest))
if 6 in bypt:phases['C']=interval(bypt[6],bypt.get(7,latest))
phases['D']='月別資料ID接続、未観測/未公表の区分、シナリオ別予測月入力・引渡繰越の検証、表示精度・任意指標null注記・感応度表・レビュー状態の最小修復、および不要な企業固有連結テンプレートの個社内除去。D専用AI呼出は0回だが、修復関連の影響箇所確認が資料補完・経済的修正と同じ会社別CLIに混在しBから正確に分離不可。親トークンも取得不可。B/Eに重複加算しない。今回の測定値を、不具合修復を含まない通常新規20社の純消費とは断定できない。'
phases['E']=interval(bypt[1],bypt.get(7,latest))
fields=['input_tokens','cached_input_tokens','cache_write_input_tokens','output_tokens','reasoning_output_tokens'];totals={k:sum(r['tokenTotals'][k] or 0 for r in rows) if any(r['tokenTotals'][k] is not None for r in rows) else None for k in fields}
companies=[];proof=read_json(ROOT/'production-proof.json') if (ROOT/'production-proof.json').exists() else {};published={r['code']:r for r in proof.get('selection',[])}
for row in ledger:
 code=row['code'];f=ROOT/'companies'/code;valid=read_json(f/'final-validation.json') if (f/'final-validation.json').exists() else {};complete=bool(valid.get('ready'));r=read_json(f/'final/companies'/code/'result.json') if (f/'final/companies'/code/'result.json').exists() else None;t=next(x for x in rows if x['code']==code);sched=read_json(f/'official-schedule-confirmed.json') if (f/'official-schedule-confirmed.json').exists() else {}
 companies.append(dict(code=code,companyName=row['companyName'],target=row['target'],announcementDate=sched.get('announcementDate',row['announcementDate']),scheduleStatus='issuer_confirmed' if sched else row['scheduleStatus'],asOf=row['asOf'],complete=complete,classification=('通常予想' if valid.get('centerAdoption') else '条件付き参考') if complete else '未完成',revenue=r['scenarios']['base']['revenue'] if r else None,operatingProfit=r['scenarios']['base']['operating_profit'] if r else None,yoy=r['scenario_comparisons']['base']['yoy'] if r else None,publicationVersionId=published.get(code,{}).get('versionId'),stage=row['stage'],tokenTotals=t['tokenTotals'],aiInvocations=t['aiInvocations'],completedTurns=t['completedTurns'],reviewInvocations=t['reviewInvocations'],additionalStageInvocations=t['additionalStageInvocations'],samplingRetries=t['samplingRetries'],rateLimit429Count=t['rateLimit429Count']))
started=sum(r.get('startedAt') is not None for r in ledger);completed=sum(c['complete'] for c in companies);numeric=sum(c['revenue'] is not None and c['operatingProfit'] is not None for c in companies)
report=dict(at=now(),runId=ROOT.name,model=read_json(ROOT/'measurement-plan.json'),quota=latest,phases=phases,checkpoints=points,tokenTotals=totals,tokenSumInputPlusOutput=(totals['input_tokens'] or 0)+(totals['output_tokens'] or 0),averagesPerStarted={k:v/started if v is not None and started else None for k,v in totals.items()},started=started,completed=completed,numericDrafts=numeric,published=len(published),unfinished=20-completed,companies=companies,production=proof,paidApiCalls=0,extraApiCostYen=0,desktopOperations=0,limitations=['利用枠はアカウント全体の丸められた残量であり、ポイント差は使用量の概算。トークン数へ換算しない。','会社別CLIイベントのturn.completedのみ実測。親チャット、開始前、usage未出力で中断した呼出のトークンは取得不可。','入力にはキャッシュ入力、出力には推論出力を内包する。内数を別加算しない。','今回起動した無関係AIは0。既存の他チャット・他作業の消費混在は分離不可。','過去の約10%/約20%と比べ、今回は原資料補完・初回指摘対応・必須の影響箇所再レビューが含まれ、モデル/推論/リセット/他作業の統一比較値がないため厳密な増減率は算出しない。'])
write_json(ROOT/'measurement-report.json',report)
def num(x):return '取得不可' if x is None else f'{x:,.2f}' if isinstance(x,float) else f'{x:,}'
def yoy(c,k):
 v=(c.get('yoy') or {}).get(k) or {}
 return f"{v['rate']*100:+.1f}%" if v.get('rate') is not None else ('増減'+num(v.get('amount')) if v.get('amount') is not None else '未算定')
text=f'新規20社 業績予測・利用量測定（{report["at"]}）\n\n着手{started}社、数値下書き{numeric}社、検算・最終レビュー完了{completed}社、未完成{20-completed}社、本番掲載{len(published)}社。\n情報基準日時2026-12-03T23:23:12+09:00。モデルgpt-6-astra / reasoning medium、最大4社。表示額は百万円、未完成数値は未承認の下書き。\n\n'
text+='|コード・会社|対象決算期|発表予定|売上|営業利益|売上YoY|利益YoY|区分|掲載版ID|\n|---|---|---|---:|---:|---|---|---|---|\n'
for c in companies:text+='|'+c['code']+' '+c['companyName']+'|'+c['target']['fiscalYearEnd']+' Q'+str(c['target']['quarter'])+'単独|'+c['announcementDate']+('（公式）' if c['scheduleStatus']=='issuer_confirmed' else '（中旬暫定）')+'|'+num(c['revenue'])+'|'+num(c['operatingProfit'])+'|'+yoy(c,'revenue')+'|'+yoy(c,'operating_profit')+'|'+c['classification']+'|'+(c['publicationVersionId'] or '未掲載：'+c['stage'])+'|\n'
text+='\n会社別トークン（キャッシュと推論は内数。レビュー回数には必要な影響箇所再レビューを含む）\n\n|コード|入力|うちキャッシュ|出力|うち推論|AI呼出|レビュー|追加同工程呼出|内部再試行|\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n'
for c in companies:text+='|'+c['code']+'|'+'|'.join(num(c['tokenTotals'][k]) for k in ['input_tokens','cached_input_tokens','output_tokens','reasoning_output_tokens'])+'|'+'|'.join(str(c[k]) for k in ['aiInvocations','reviewInvocations','additionalStageInvocations','samplingRetries'])+'|\n'
text+='\n実測可能な会社別CLI合計：入力'+num(totals['input_tokens'])+'、出力'+num(totals['output_tokens'])+'、内数を加算しない合計'+num(report['tokenSumInputPlusOutput'])+'。着手1社あたり'+num(report['tokenSumInputPlusOutput']/started if started else None)+'トークン。未完成企業の消費を含む。親チャットを含む厳密な総トークンは取得不可。\n\n'
for phase,data in phases.items():text+=phase+'：'+(data if isinstance(data,str) else ' / '.join(str(x['window'])+' '+num(x['estimatedPoints'])+'ポイント'+('（リセット前後分割）' if x['resetObserved'] else '（同一利用枠期間）') for x in data))+'\n\n'
text+='Bは完了前なら途中累計。Cは分析完了後から公開・報告保存まで。A/Cの親トークンとDの正確な消費は取得不可。DはBのアカウント概算から分離できず、Eへ再加算しない。\n\n'+''.join('- '+x+'\n' for x in report['limitations'])
text+='\n今回の会社別AI呼出は'+str(sum(c['aiInvocations'] for c in companies))+'回、うち独立レビューと必要な影響箇所確認は'+str(sum(c['reviewInvocations'] for c in companies))+'回。初回レビューは各社1回、その後の修正・表示/引用確認を含む。トークン未返却の中断呼出は'+str(sum(call['completedTurns']==0 for row in rows for call in row['calls']))+'回で、その未返却消費は正確に集計できない。キャッシュ書込トークン：'+num(totals['cache_write_input_tokens'])+'。\n'
text+='\n参考試算の表中数値は条件Bの計算結果であり、中心予想・中央値ではない。各社本文の成立条件と不確定事項を併読する。\n'
for w in latest.get('windows',[]):text+='\n利用枠：'+str(w.get('limitId'))+' / '+w['window']+'、'+str(w['windowDurationMins'])+'分枠。リセット予定 '+datetime.fromtimestamp(w['resetsAt'],timezone(timedelta(hours=9))).isoformat()+'。残量はアカウント全体の概算であり、上記CLIトークンと同一の計測範囲ではない。\n'
text+='\n計測点\n\n|点|時刻|残量|状態|\n|---|---|---:|---|\n'
for p in points:text+='|'+str(p['point'])+'|'+p['usage']['checkedAt']+'|'+str(p['usage']['minimumRemainingPercent'])+'%|'+p['description']+'|\n'
text+='\n終了直前確認残量：'+str(latest['minimumRemainingPercent'])+'%。追加有料AI API呼出0回、追加API費用0円、PC画面操作0回。\n'
if proof:text+='\n本番コミット：'+proof['commit']+'\n本番デプロイ：'+proof['deploymentId']+'\n'+str(proof['verifiedFileCount'])+'ファイルを認証済みAPIと照合。全20社の選択版・対象期・表示区分を既存選択処理で確認。旧836版と対象外の判定は維持。\n'
(ROOT/'measurement-report.md').write_text(text,'utf8');print(json.dumps(dict(at=report['at'],started=started,completed=completed,published=len(published),quota=latest['minimumRemainingPercent'],cliTokens=report['tokenSumInputPlusOutput']),ensure_ascii=False))
