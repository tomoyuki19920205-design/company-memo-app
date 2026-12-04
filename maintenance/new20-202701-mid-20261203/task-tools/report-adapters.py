"""Task-local presentation fixes; common forecast/normal-eligibility gates unchanged."""
from common import *
from forecast.quality import guidance_comparisons as original_guidance,assumptions as original_assumptions,compute
def assumptions(model,config):
 rows=original_assumptions(model,config)
 original={i['id']:i for i in model['inputs']};values=compute(model);base_id=model['scenarios']['base']['operating_profit']
 for r in rows:
  joint=original[r['id']].get('joint_alternatives')
  if not joint:continue
  impacts=[]
  for alt in joint:
   assert set(alt['overrides'])<=set(original)
   updated=compute(model,alt['overrides']);changes={t:updated[s['operating_profit']]-values[s['operating_profit']] for t,s in model['scenarios'].items()}
   impacts.append(dict(kind='declared_joint_alternative_not_probability_interval',overrides=alt['overrides'],reason=alt['reason'],value=alt['overrides'][r['id']],operating_profit=updated[base_id],change=changes['base'],scenario_profit_changes=changes))
  effect=max(abs(v) for a in impacts for v in a['scenario_profit_changes'].values());base=values[base_id]
  r.update(alternative_scenarios=impacts,max_absolute_profit_change=effect,relative_to_forecast_profit=effect/abs(base) if abs(base)>1e-10 else None,sensitivity_status='joint_alternatives_computed',alternative_note='排他的な方式の切替はoverridesの全入力を同時変更。個別変更による重複費用減を採用しない。')
 for r in rows:
  for alt in r['alternative_scenarios']:
   if 'error' in alt:continue
   changes=alt.get('scenario_profit_changes',{});profits={t:values[model['scenarios'][t]['operating_profit']]+d for t,d in changes.items()};affected=[t for t,d in changes.items() if abs(d)>1e-9]
   alt.update(base_operating_profit=alt['operating_profit'],base_change=alt['change'],scenario_operating_profits=profits)
   declared=original[r['id']].get('comparison_scenario')
   if declared in profits:
    alt.update(operating_profit=profits[declared],change=changes[declared],comparison_scenario=declared)
   elif len(affected)==1:
    t=affected[0];alt.update(operating_profit=profits[t],change=changes[t],comparison_scenario=t)
   else:alt['comparison_scenario']='base; scenario_operating_profits contains all cases'
  r['base_profit_relative_effect']=r.get('relative_to_forecast_profit');r['relative_to_forecast_profit']=None;r['relative_note']='単一の中心利益分母による比率は採用しない。ケース別金額変化を比較する。base_profit_relative_effectは診断上の旧基準値で、各ケースの変化率ではない。'
 if model['period']['scope']=='非連結':
  for r in rows:r['profit_measure']='nonconsolidated_operating_profit'
 return rows
def precise(value):
 return '未算定' if value is None else f'{value:,.8f}'.rstrip('0').rstrip('.') if isinstance(value,(int,float)) else str(value)
def normalize_optional(obj):
 if isinstance(obj,dict):
  for k,v in obj.items():
   if k in ['ordinary_profit','net_profit'] and isinstance(v,dict) and v.get('amount') is None and '連結調整待ち' in v.get('note',''):v['note']='比較実績あり。今回の必須対象外で営業外・特別損益・税等の予測仮定は未設定。'
   normalize_optional(v)
 elif isinstance(obj,list):
  for v in obj:normalize_optional(v)
 return obj
def guidance_comparisons(model,validation,evidence,config):
 out=original_guidance(model,validation,evidence,config)
 for g in out:
  if g['forecast'] is not None or not any('NoneType' in w for w in g['warnings']):continue
  # The original implementation reaches subtraction only after period/scope/source checks.
  # Re-evaluate with a disposable comparison operand to retain valid company implications.
  import copy
  v=copy.deepcopy(validation);v['scenarios']['base'][g['metric']]=0
  checked=next(x for x in original_guidance(model,v,evidence,config) if x['id']==g['id'])
  if not checked['eligible']:continue
  g.update(checked);g.update(forecast=None,difference=None,relative_difference=None,large_gap=False,explanation_status='独自予測未設定・差額算定対象外',forecast_comparison_status='not_requested')
 return out
def coverage_context(folder,bundle,model):
 rows=[]
 for s in bundle['sources']:
  if s.get('status')=='retrieved' and not s.get('published_at') and s.get('text_path'):
   rows.append(dict(id=s['id'],url=s['url'],retrievedAt=s.get('retrieved_at'),publishedAt=None,sha256=s.get('sha256'),text=Path(s['text_path']).read_text('utf8')[:6500]))
 for p in (folder/'coverage').glob('*.json'):
  d=read_json(p)
  if not isinstance(d,dict):continue
  items=d.get('item') or d.get('data',{}).get('item') if isinstance(d.get('data',{}),dict) else None
  if items:rows.append(dict(file=p.name,items=[dict(date=i.get('date'),title=i.get('title'),url=i.get('link')) for i in items if i.get('date','')>='2026/09'][:30]))
  elif d.get('textPath'):
   rows.append(dict(url=d.get('url'),retrievedAt=d.get('retrievedAt'),publishedAt=None,sha256=d.get('sha256'),text=Path(d['textPath']).read_text('utf8')[:5000]))
 return dict(restriction='現在の一覧確認用。過去時点の原本・金融入力の適格資料ではない。個別金融入力はdocumentsの基準日時適格原本のみ。',evidence=model.get('coverage_evidence'),currentIndexObservations=rows)
