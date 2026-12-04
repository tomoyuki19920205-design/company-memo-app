"""Affected-scope resolution of THIS new analysis, preserving initial artifacts and shared rules."""
from common import *
import copy,math,re
from forecast.backend import CodexBackend
from forecast.finance import evaluate
from forecast.quality import compute
from forecast.util import digest,atomic_text
from forecast.sources import eligible_source
from forecast.review import prepare_company,finish_company
from forecast.quality import assumptions,guidance_comparisons,automatic_findings,aggregate_review
from forecast.output import render_report,fmt
_adapters_spec=__import__('importlib.util',fromlist=['']).spec_from_file_location('report_adapters',Path(__file__).with_name('report-adapters.py'));_adapters=__import__('importlib.util',fromlist=['']).module_from_spec(_adapters_spec);_adapters_spec.loader.exec_module(_adapters)
guidance_comparisons=_adapters.guidance_comparisons
assumptions=_adapters.assumptions

def inputs(code):
 f=ROOT/'companies'/code;src=f/'review/companies'/code
 m=read_json(src/'model.json');bundle=read_json(src/'source_manifest.json');manifest=read_json(f/'run/run_manifest.json')
 req=read_json(f/'resolution-request.json')
 if req.get('bundle_override'):bundle=read_json(req['bundle_override'])
 return f,src,m,bundle,manifest,req

def documents(bundle,asof):
 return [dict(id=s['id'],title=s['title'],url=s['url'],published_at=s.get('published_at'),retrieved_at=s.get('retrieved_at'),text=Path(s.get('selected_text_path') or s['text_path']).read_text('utf8'),monthly_observations=s.get('monthly_observations'),data_period=s.get('data_period'),monthly_publication_evidence=s.get('monthly_publication_evidence')) for s in bundle['sources'] if eligible_source(s,asof)]

def generate(code):
 f,src,m,bundle,man,req=inputs(code);out=f/'resolution';out.mkdir(exist_ok=True)
 if (out/'response.json').exists():return read_json(out/'response.json')
 assert allowed()
 prompt='''単一企業の今回の新規予測の修正担当。初回独立レビューの指摘箇所だけを修正する。対象期・情報基準日時を維持。旧公開予測との比較、旧バグ再現、他社資料/係数の流用、共通エンジン変更は禁止。ChatGPT認証 gpt-6-astra reasoning medium。検索・シェル・公開はしない。
今回の必須予測は四半期単独の売上・営業利益、累計対応値、YoY/QnQ。経常・純利益追加は任意であり、その未算定を連結営業利益の未算定と混同しない。原則3ケース。初回の照合済実績は保存し、必要な影響箇所のみ変更。全社を参考にしない。合理的な中心が支持されるなら採用、支持できなければ成立条件を明示した数値付き連結参考ケース。根拠なく0、確率、中点を採用しない。
重要な月次/KPIは実績→入力→売上→原価/販管費→営業利益へ接続し、全ケースで入力摂動に反応させる。未公表月は予測仮定。全店/既存店、受注/売上、残高/売上の範囲差、認識ラグを説明。会社目標から利益率逆算不可。重要仮定にはestimation_method,rationale,alternative_values,sensitivityを記録。過去実績に基づく推計と将来確定実績の証明を区別。
modelは既存schemaを保ち数値は算式で計算する。売上・営業利益の3ケース×YoY/QoQの12ブリッジと累計対応を揃える。必要な前年Q1が資料にあるならcumulative_historicalsへ追加し正しく差引。残差は丸め/会計範囲/未説明経済要因を区別。consolidation_bridgeはKizuki専用schemaなので他社の直接連結PLには使わない。実際の買収調整が必要なら会社固有の計算式・入力・説明で連結に接続し、架空のKizuki項目を足さない。無関係なテンプレートは除去理由を残す。
累計のaccounting_versionは自由な資料説明ではなく同一会計版の照合キー。実績は既に存在するのに『直前累計不足』なら会計版のキー表現差を確認。同じ基準・修正再表示なしを資料で確認できた期間のみ共通キーにし、固有資料説明は別フィールドへ保存。実際のPPA版差は同一と偽らず、直接四半期値の選択か留保付の比較可能な系列を用いる。scopeも実際の公式PLに合わせ、非連結企業へ架空の連結を要求しない。
coverageは実際の確認根拠がある範囲のみreviewed。資料閲覧確認・合理的推計の留保・中心採用を妨げる重大不足を区別。単なる『未公表の未来値』『AI独立レビュー未実施』を重大未解決として残さない。独立レビューは別工程で実行済み記録がある。material_unresolvedは真の未解決だけ、合理的仮定・感応度上の制約はnarrativeと条件へ移す。ただし通過のために未確認を確認済みと書き換えない。
数値主張は{{value:id}}参照を優先し、変更なしの数値を冗長に固定記述しない。条件別表と本文の一致、取得費・償却・固定費等の二重計上を検査する。
返すJSON: {"code":"...","model":完成モデル,"center_adoption":trueまたはfalse,"center_reason":"採用又は留保の具体的根拠","cases":[{"scenario":"bear|base|bull","name":"実条件名","conditions":"成立条件"}],"report_supplement":"新規予測本文の補足Markdown（旧予測比較不要）","changes":["今回の初回指摘への対応"],"issue_resolutions":[{"index":0,"status":"resolved|unresolved","reason":"根拠"}],"limitations":["..."]}。コード検算と最終独立レビューは親側で実行するので実施済と主張しない。'''
 req={**req,'monthly_source_schema':'月次が月別原本の場合はmonthly_model.series[].months[]の各月にsource_idを指定する。入力source_idsもその実際の原本ID。系列source_idは既定値のみ。全3月、値一致、全ケース売上/利益感応度の検査は維持。data_periodが対象期前の補助月次はexcluded_sourcesにsource_id,usage=historical_comparison,reasonを記録する。forecast月は確認済みnot_published観測値のsource_idを使用。'}
 payload=dict(request=req,model=m,initial_review=read_json(src/'independent_review.json'),machine_errors=read_json(src/'validation.json')['errors'],documents=documents(bundle,man['config']['as_of']))
 response=CodexBackend(dict(model='gpt-6-astra',reasoning_effort='medium',ai_timeout_seconds=1200)).ask(prompt+'\n'+json.dumps(payload,ensure_ascii=False),out/'ai','resolution_model',search=False)
 assert response['code']==code;write_json(out/'response.json',response);return response

def assemble(code):
 f,src,old,bundle,man,req=inputs(code);response=read_json(f/'resolution/response.json');m=response['model'];run=f/'final';cp=run/'companies'/code;cp.mkdir(parents=True,exist_ok=True)
 if (cp/'draft-ready.json').exists():return read_json(cp/'draft-ready.json')
 for p in ['reports','issues']:(run/p).mkdir(exist_ok=True)
 config=copy.deepcopy(man['config']);config.update(output=str(run),require_all_scenario_bridges=True)
 v=_adapters.normalize_optional(evaluate(m,bundle,man['companies'][0],config));values=compute(m);prep=read_json(f/'prepared.json')
 numeric=all(isinstance(v['scenarios'][t][k],(int,float)) and math.isfinite(v['scenarios'][t][k]) for t in ['bear','base','bull'] for k in ['revenue','operating_profit'])
 target=all(m['period'].get(k)==prep['target'][j] for k,j in [('fiscal_year_end','fiscalYearEnd'),('quarter','quarter'),('start','start'),('end','end')])
 checks=dict(target=target,numeric=numeric,monthly=v['monthly_validation'].get('passed',False),bridges=len(v['bridge_checks'])==12 and all(x['status']=='passed' for x in v['bridge_checks']),calculationAndSources=not [x for x in v['errors'] if x not in m.get('material_unresolved',[])])
 prior=read_json(src/'result.json');r=copy.deepcopy(prior)
 for k in ['scenarios','comparisons','values','historicals','bridges','conditions','schedule_warnings','scenario_comparisons','bridge_checks','monthly_validation','partial_scenario_comparisons','partial_bridges','partial_bridge_checks','consolidation_checks','machine_passed','historical_selections']:r[k]=v[k]
 r.update(model=m,sources=bundle['sources'],quality=v['quality'],issues=v['errors'],review_executed=False,review_passed=False,economic_review='初回独立レビュー済み。指摘対応後の最終確認待ち。')
 r['conditions']=[x for x in r.get('conditions',[]) if x!='AI自己レビューのみ。経済的妥当性の独立確認は未実施']
 if (f/'official-schedule-confirmed.json').exists():
  schedule=read_json(f/'official-schedule-confirmed.json');r['announcement_date']=schedule['announcementDate'];r['schedule_observation']=schedule;r['schedule_warnings']=['現在の公式一覧で予定日を確認。予定の初回公表時刻は不明で金融情報の基準日時とは別管理。']
 r['classification']='通常予想候補' if response['center_adoption'] else '条件付き参考試算';m['reference_only']=not response['center_adoption']
 cases=[]
 for item in response['cases']:
  t=item['scenario'];assert t in ['bear','base','bull']
  cases.append(dict(**item,**v['scenarios'][t],comparisons=v['scenario_comparisons'][t]))
 assert {s['scenario'] for s in cases}=={'bear','base','bull'} and len(cases)==3
 report=render_report(r)
 report=report.replace('- AI自己レビューのみ。経済的妥当性の独立確認は未実施\n','')
 report=re.sub(r'\{\{value:([A-Za-z][A-Za-z0-9_]*)\}\}',lambda a:_adapters.precise(values.get(a[1])),report)
 # Rendering corrections are task-local; the numeric gates remain unchanged.
 report=report.replace('公表値（前年100）','公表値（指標別単位は入力・出典欄参照）')
 # Optional comparison notes were normalized structurally; never replace prose substrings.
 if not response['center_adoption']:
  report=report.replace('| 指標 | 弱気 | 中心 | 強気 |','| 指標 | 条件A | 条件B（中心採用保留） | 条件C |')
  report=report.replace('| 比較 | 指標 |','**以下の比較表は条件Bの条件付き'+m['period']['scope']+'参考値と実績の比較です。条件Bを中心予想として採用した意味ではありません。**\n\n| 比較 | 指標 |')
  report='**条件付き参考試算。中心予想は採用保留。各数値は以下の成立条件での計算結果であり、確率的上下限・中央値ではありません。**\n\n'+report
 report+='\n\n## 代表ケースの成立条件\n\n'+response['center_reason']+'\n\n|ケース|成立条件|売上（百万円）|営業利益（百万円）|\n|---|---|---:|---:|\n'
 for c in cases:report+='|'+c['name'].replace('|','／')+'|'+c['conditions'].replace('|','／')+'|'+fmt(c['revenue'])+'|'+fmt(c['operating_profit'])+'|\n'
 report+='\n'+response['report_supplement']+'\n\n## 残る制約\n\n'+''.join('- '+x+'\n' for x in response['limitations'])
 report=re.sub(r'\{\{value:([A-Za-z][A-Za-z0-9_]*)\}\}',lambda a:_adapters.precise(values.get(a[1])),report)
 rp=run/'reports'/(code+'.md');atomic_text(rp,report)
 for name,obj in [('model.json',m),('result.json',r),('validation.json',v),('source_manifest.json',bundle),('conditional-cases.json',dict(center_adoption=response['center_adoption'],cases=cases)),('change-log.json',dict(changes=response['changes'],issue_resolutions=response['issue_resolutions'],initialModelSha256=digest(src/'model.json')))]:write_json(cp/name,obj)
 d=read_json(f/'sources-manifest.json');d['prior_findings']=[dict(id='initial-'+str(i),**x) for i,x in enumerate(read_json(src/'independent_review.json')['findings'])];write_json(cp/'discovery.json',d)
 write_json(run/'run_manifest.json',dict(config=config,companies=man['companies'],source_run=str(f/'review'),pipeline='new20-initial-review-resolution'))
 validation=dict(at=now(),code=code,checks=checks,engineErrors=v['errors'],ready=False,pendingFinalReview=True,centerAdoption=response['center_adoption']);write_json(f/'draft-validation.json',validation)
 ready=dict(at=now(),modelSha256=digest(cp/'model.json'),reportSha256=digest(rp),caseSha256=digest(cp/'conditional-cases.json'));write_json(cp/'draft-ready.json',ready)
 return validation

def final_review(code):
 f,src,old,bundle,man,req=inputs(code);run=f/'final';cp=run/'companies'/code;rp=run/'reports'/(code+'.md');response=read_json(f/'resolution/response.json')
 draft=read_json(cp/'draft-ready.json');assert digest(cp/'model.json')==draft['modelSha256'] and digest(rp)==draft['reportSha256']
 validation=read_json(f/'draft-validation.json');assert all(validation['checks'].values()),validation
 initial=read_json(src/'independent_review.json');m=read_json(cp/'model.json');v=read_json(cp/'validation.json');config=read_json(run/'run_manifest.json')['config']
 recheck=read_json(f/'affected-recheck.json') if (f/'affected-recheck.json').exists() else None
 baseline_review=read_json(Path(recheck['previousReview']).with_name('independent_review.json')) if recheck else initial
 a=assumptions(m,config);g=guidance_comparisons(m,v,bundle,config);findings=automatic_findings(m,v,a,g)
 finalp=cp/'focused-review.json'
 if not finalp.exists():
  assert allowed()
  prompt='''単一企業の新規予測の影響箇所再レビュー担当。初回独立レビューを引き継ぎ、変更箇所・初回指摘の解決と最終本文/表の一致を評価。変更のない実績や仮定を全文再分析しない。売上・営業利益、単独/累計、比較期間、基準日時、月次/KPI計算接続、費用/連結の二重計上、重要仮定の合理性、表示区分が対象。経常/純利益追加はユーザー必須範囲でなく、未算定を営業利益未算定と混同しない。
推計仮定に未来の確定実績証明を求めず、過去実績・会社説明から方法、採用値、代替、影響を評価。根拠なき係数、知らない値の無断ゼロ、単なる参考表示による誤り放置は禁止。合理的中心を支持できる場合は通常予想の条件付き合格、中心を選べない場合は明示条件に限った数値表の合否を別判定。表示だけでゲートを緩めない。
出力は初回レビューの差分JSON（親が初回記録へID単位で結合し、既存のaggregate_reviewをそのまま実行する）:
{"code":"...","table_verdict":"pass|needs_revision","center_adoption":true/false,"quality":"条件付き|要修正|保留|検証未了|検証済み","summary":"最終状態","checks_updates":[{"id":1～7,"status":"passed|conditional|unresolved|fail","reason":"...","source_ids":[],"locator":"...","evidence_excerpt":"資料から正確に8文字以上"}],"assumption_reviews_updates":[{"id":"...","status":"supported|reasonable_estimate|unsupported|contradicted","reason":"...","method_assessment":"...","alternatives_assessment":"...","impact_assessment":"金額","limitations":"...","source_ids":[],"locator":"...","evidence_excerpt":"正確な引用"}],"guidance_reviews_updates":[{"id":"...","explanation_status":"reasonable|unresolved","period_confirmed":true,"revision_confirmed":true,"reason":"...","source_ids":[],"locator":"...","evidence_excerpt":"..."}],"findings":[{"severity":"Critical|High|Medium|Low","category":"...","message":"最終モデルの未解決指摘のみ","source_ids":[],"locator":"...","evidence_excerpt":"..."}],"prior_issue_states":[{"index":0,"status":"resolved|unresolved|revalidation_pending","reason":"具体的根拠","source_ids":[],"locator":"...","evidence_excerpt":"..."}],"limitations":[]}
変更・解決したcheckは更新を必ず返す。変更のないcheck/assumption/guidanceは省略して初回を引継ぐ。新しい重要仮定・計算が変わった仮定は必ず更新。過去指摘全件の最終状態を回答。table_verdict=passは重大計算/根拠/表示問題がなく、数値付き売上・営業利益表を掲載できる場合のみ。中心採用の可否は別。初回判定が誤りだった場合も具体的証拠と適用範囲で訂正し、合格のために重大度を変更しない。
'''
  review_documents=documents(bundle,config['as_of'])
  if recheck:
   review_documents=[d for d in review_documents if d['id'] in recheck['sourceIds']]
   for d in review_documents:
    if d['id'] in recheck.get('pages',{}):
     d['text']='\n'.join(p for p in re.split(r'(?=PDF page \d+\n)',d['text']) if re.match(r'PDF page (\d+)\n',p) and int(re.match(r'PDF page (\d+)\n',p)[1]) in recheck['pages'][d['id']])
   prompt+='\n今回は影響箇所再確認：'+recheck['scope']+'。previous_affected_reviewの未解決指摘の対応だけを見る。既に解決したcheck/assumptionを再分析しない。original_findingsの各indexについてprevious_affected_reviewの解決状態を引継ぎ、今回影響したもののみ更新。必要な新規仮定は独立に評価する。\n'
  prompt+='\n追加の状態区分：中心採用だけを妨げる未解決指摘は、resolvedへ偽装しない。参考表自体が妥当なときのみtable_verdict=passとし、center_only_unresolved_indicesへその初回指摘indexを記録する。数値・根拠・範囲・表示など参考表自体の未修正問題はreference_blocking_issues（文字列配列）へ列挙し、table_verdict=needs_revisionとする。通常予想の判定は変更しない。coverage_contextは現在の一覧照合用で金融入力への使用は禁止。\n'
  payload=dict(initial_review=baseline_review,original_findings=initial['findings'],previous_affected_review=read_json(recheck['previousReview']) if recheck else None,changes=read_json(cp/'change-log.json'),model=m,report=rp.read_text('utf8'),cases=read_json(cp/'conditional-cases.json'),validation=validation,recalculation=v,assumptions=a,guidance=g,automatic_findings=findings,documents=review_documents,coverage_context=_adapters.coverage_context(f,bundle,m))
  if recheck and recheck.get('compact'):
   patterns=recheck['reportPatterns'];report_lines=[line for line in rp.read_text('utf8').splitlines() if any(p in line for p in patterns)];ids=set(recheck.get('inputIds',[]))
   payload.update(model=dict(period=m['period'],changed_inputs=[i for i in m['inputs'] if i['id'] in ids]),report=dict(affected_lines=report_lines,full_report_sha256=digest(rp),record=recheck['scope']),cases=None,recalculation=dict(machine_passed=v['machine_passed'],errors=v['errors'],numerical_values_sha256=__import__('hashlib').sha256(json.dumps(v['values'],sort_keys=True).encode()).hexdigest()),assumptions=[x for x in a if x['id'] in ids],guidance=[x for x in g if x['id'] in recheck.get('guidanceIds',[])],automatic_findings=[x for x in findings if x.get('assumption_id') in ids])
   payload['initial_review']=dict(checks=baseline_review.get('checks'),prior_issue_states=baseline_review.get('prior_issue_states'),quality=baseline_review.get('quality'))
   payload['model']['changed_sections']={k:m[k] for k in recheck.get('modelSections',[]) if k in m}
   prompt+='\ncompact再確認：変更していない金額・算式はハッシュ照合済みで再投入を省略。今回提示した表示行と入力属性、前回レビューの未解決箇所のみ確認し、その他の解決状態を引継ぐ。省略を資料欠落とみなさない。\n'
  answer=CodexBackend(dict(model='gpt-6-astra',reasoning_effort='medium',ai_timeout_seconds=1200)).ask(prompt+'\n'+json.dumps(payload,ensure_ascii=False),cp/'focused-ai','final_review',search=False);write_json(finalp,answer)
 answer=read_json(finalp);assert answer['code']==code
 effective=copy.deepcopy(baseline_review)
 for kind,updates in [('checks','checks_updates'),('assumption_reviews','assumption_reviews_updates'),('guidance_reviews','guidance_reviews_updates')]:
  merged={x['id']:x for x in effective.get(kind,[])}
  for item in answer.get(updates,[]):merged[item['id']]={**merged.get(item['id'],{}),**item}
  if kind=='assumption_reviews':merged={k:x for k,x in merged.items() if k in {i['id'] for i in a}}
  if kind=='guidance_reviews':merged={k:x for k,x in merged.items() if k in {i['id'] for i in g}}
  effective[kind]=list(merged.values())
 for k in ['quality','summary','findings']:effective[k]=answer[k]
 effective['prior_issue_states']=answer['prior_issue_states'];effective['limitations']=answer['limitations']
 write_json(cp/'independent_review.json',effective)
 q=aggregate_review(effective,findings,a,g,bundle,v);q['prior_issue_states']=answer['prior_issue_states'];q['review_provenance']=dict(initialReviewSha256=digest(src/'independent_review.json'),focusedReviewSha256=digest(finalp),modelSha256=digest(cp/'model.json'),reportSha256=digest(rp),method='Unchanged initial checks retained by ID; affected checks independently updated; shared aggregate_review unchanged')
 required_states=[x for x in answer['prior_issue_states'] if x['index'] in range(len(initial['findings']))];complete_states={x['index'] for x in required_states}==set(range(len(initial['findings']))) and len(required_states)==len(initial['findings'])
 center=response['center_adoption'] and answer['center_adoption'];allstates=complete_states and all(x['status']=='resolved' for x in required_states)
 unresolved={x['index'] for x in required_states if x['status']!='resolved'}
 # Some retained issues concern an unconfirmed schedule or a metric outside the
 # requested operating-profit table. Preserve them as unresolved, without
 # falsely relabelling them as centre-estimation issues. This receipt can only
 # record the current independent review's explicit nonblocking conclusions.
 nonblocking=set(); receipt=f/'retained-nonblocking-issues.json'
 if receipt.exists():
  record=read_json(receipt);assert record['reviewSha256']==digest(finalp)
  by_index={s['index']:s for s in required_states}
  for item in record['issues']:
   state=by_index[item['index']];assert state['status']=='unresolved' and item['reviewReason']==state['reason'] and item['referenceAllowedExcerpt'] in state['reason']
   nonblocking.add(item['index'])
 reference_states=(not response['center_adoption'] and not answer['center_adoption'] and complete_states and unresolved==set(answer.get('center_only_unresolved_indices',[]))|nonblocking and answer.get('reference_blocking_issues')==[])
 ready=answer['table_verdict']=='pass' and (allstates or reference_states) and all(validation['checks'].values()) and response['center_adoption']==answer['center_adoption']
 if center:ready=ready and q['passed'] and v['machine_passed']
 else:
  q.update(passed=False,fully_verified=False,quality='保留',reference_table_passed=ready,normal_forecast_passed=False)
 q['center_adoption']=center;write_json(cp/'quality_review.json',q)
 if not ready:
  write_json(f/'final-review-attention.json',dict(at=now(),code=code,tableVerdict=answer['table_verdict'],allPriorResolved=allstates,center=center,aggregateQuality=q['quality'],machineErrors=v['errors'],warnings=q['warnings']));return dict(code=code,ready=False,quality=q['quality'])
 r=read_json(cp/'result.json');r.update(quality=q['quality'],review_executed=True,review_passed=q['passed'],review_fully_verified=q['fully_verified'],review_counts=q['counts'],economic_review='初回独立AIレビューと影響箇所の最終レビュー完了。'+('通常予想は条件付き合格。' if center else '条件表通過、中心採用保留。'),issues=[x['message'] for x in q['warnings']]);write_json(cp/'result.json',r)
 r['conditions']=[x for x in r.get('conditions',[]) if x!='AI自己レビューのみ。経済的妥当性の独立確認は未実施'];write_json(cp/'result.json',r)
 body=rp.read_text('utf8').replace('初回独立レビュー済み。指摘対応後の最終確認待ち。',r['economic_review'])
 body=body.replace('- AI自己レビューのみ。経済的妥当性の独立確認は未実施\n','')
 body=re.sub(r'(品質状態[：:]\s*)\*\*[^*]+\*\*',lambda x:x[1]+'**'+q['quality']+'**',body)
 body+='\n\n## 最終独立レビュー\n\n'+answer['summary']+'\n\n区分：'+('通常予想（推計条件あり）' if center else '条件付き参考試算・中心採用保留')+'。\n'
 atomic_text(rp,body)
 reviewtext='# '+code+' 最終独立レビュー\n\n'+answer['summary']+'\n\n初回照合記録を保持し、指摘の影響箇所のみ再レビュー。ChatGPT認証 gpt-6-astra / medium。\n\n'
 for x in answer['prior_issue_states']:reviewtext+='- 指摘'+str(x['index']+1)+'：'+x['status']+' — '+x['reason']+'\n'
 reviewtext+='\n## 留保事項\n\n'+''.join('- '+x+'\n' for x in answer['limitations'])
 atomic_text(run/'reports'/(code+'_review.md'),reviewtext);atomic_text(run/'issues'/(code+'.md'),reviewtext)
 import csv
 with (run/'summary.csv').open('w',encoding='utf-8-sig',newline='') as h:
  w=csv.DictWriter(h,fieldnames=['code','target_period','announcement_date','revenue','operating_profit','quality']);w.writeheader();w.writerow(dict(code=code,target_period=r['target_period'],announcement_date=r['announcement_date'],revenue=r['scenarios']['base']['revenue'],operating_profit=r['scenarios']['base']['operating_profit'],quality=r['quality']))
 paths=[cp/n for n in ['result.json','model.json','validation.json','quality_review.json','independent_review.json','focused-review.json','conditional-cases.json','source_manifest.json']]+[rp,run/'reports'/(code+'_review.md')]
 hashes={str(p):digest(p) for p in paths};write_json(cp/'completion.json',dict(completed_at=now(),files=hashes,reviewedNumericDraft=draft,statusRenderOnly=True))
 final=dict(code=code,at=now(),ready=True,checks=validation['checks'],quality=q['quality'],centerAdoption=center,run=str(run),finalArtifactReviewed=True,unresolvedRequiredCorrections=[],hashes=hashes,completionReceiptSha256=digest(cp/'completion.json'),scenarios=r['scenarios'],target=r['period'],monthly=r['monthly_validation'])
 write_json(f/'final-validation.json',final);update(code,stage='report_complete',reportCompletedAt=now(),quality=q['quality'],classification='通常予想' if center else '条件付き参考試算',finalRun=str(run))
 with MUTEX:
  readyrows=[read_json(p) for p in (ROOT/'companies').glob('*/final-validation.json') if read_json(p).get('ready')];write_json(ROOT/'release-ready.json',dict(at=now(),companies=readyrows))
 return dict(code=code,ready=True,quality=q['quality'])

if __name__=='__main__':
 code=sys.argv[1];stage=sys.argv[2]
 if stage=='generate':generate(code);print(code,'resolution model saved')
 elif stage=='assemble':print(json.dumps(assemble(code),ensure_ascii=False))
 elif stage=='review':print(json.dumps(final_review(code),ensure_ascii=False))
