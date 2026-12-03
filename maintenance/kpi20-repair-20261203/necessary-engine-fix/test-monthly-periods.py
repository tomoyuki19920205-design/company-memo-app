from pathlib import Path
import sys,copy,unittest
ENGINE=Path('C:/Users/takuy/Documents/Codex/2026-11-17/2026-11-3-5-1-api/outputs/earnings-forecast-system');sys.path.insert(0,str(ENGINE))
from forecast.monthly import validate_monthly
from forecast.util import read_json,write_json,digest,now
ROOT=Path(__file__).resolve().parent.parent/'kpi20-repair-20261203'
def fixture(closing=True):
 start='2026-08-21' if closing else '2026-09-01';end='2026-11-20' if closing else '2026-11-30'
 m=dict(period=dict(start=start,end=end),inputs=[],calculations=[dict(id='r',formula='a+b+c'),dict(id='p',formula='r*0.2')],scenarios={s:dict(revenue='r',operating_profit='p') for s in ['bear','base','bull']},monthly_model=dict(reporting='yes',series=[dict(source_id='S1',scope='all_store',metric='sales',segment='retail',scope_bridge='matched',weighting='equal sensitivity fixture',months=[])]))
 src=dict(id='S1',title='公式月次',monthly_observations=[])
 if closing:src['monthly_period_basis']='issuer_closing_dates'
 for i,(month,key) in enumerate(zip(['2026-09','2026-10','2026-11'],['a','b','c'])):
  m['inputs'].append(dict(id=key,value=100,kind='fact',source_ids=['S1']))
  m['monthly_model']['series'][0]['months'].append(dict(month=month,status='actual',input_id=key,scale=1))
  src['monthly_observations'].append(dict(month=month,scope='all_store',metric='sales',value=100,cutoff_status='eligible',publication_status='published',period_start=['2026-08-21','2026-09-21','2026-10-21'][i],period_end=['2026-09-20','2026-10-20','2026-11-20'][i],period_locator='公式説明:前月21日～当月20日'))
 return m,dict(sources=[src])
def run(m,e):
 calc=lambda formula,values:eval(formula,{'__builtins__':{}},values)
 values=dict(a=100,b=100,c=100)
 for c in m['calculations']:values[c['id']]=calc(c['formula'],values)
 return validate_monthly(m,e,values,calc)
class Cases(unittest.TestCase):
 def test_closing_dates_cover_quarter(self):self.assertTrue(run(*fixture())['passed'])
 def test_calendar_unchanged(self):self.assertTrue(run(*fixture(False))['passed'])
 def test_gap_overlap_missing_rejected(self):
  for change in ['2026-09-22','2026-09-20','missing']:
   m,e=fixture()
   if change=='missing':e['sources'][0]['monthly_observations'].pop()
   else:e['sources'][0]['monthly_observations'][1]['period_start']=change
   self.assertFalse(run(m,e)['passed'])
 def test_missing_period_proof_rejected(self):
  m,e=fixture();e['sources'][0]['monthly_observations'][0].pop('period_locator');self.assertFalse(run(m,e)['passed'])
 def test_input_disconnect_still_rejected(self):
  m,e=fixture();m['calculations'][0]['formula']='a+b+c*0';self.assertFalse(run(m,e)['passed'])
 def test_missing_month_plan_still_rejected(self):
  m,e=fixture();m['monthly_model']['series'][0]['months'].pop();self.assertFalse(run(m,e)['passed'])
 def test_historical_exclusion_requires_source_and_reason(self):
  for end,reason,expected in [('2026-05-31','前年比較資料',True),('2026-10-31','当期を除外',False),('2026-05-31','',False)]:
   m,e=fixture();e['sources'].append(dict(id='S0',title='前年月次',data_period=dict(start='2025-06-01',end=end,locator='資料表紙')))
   m['monthly_model']['excluded_sources']=[dict(source_id='S0',usage='historical_comparison',reason=reason)]
   self.assertEqual(run(m,e)['passed'],expected)
 def test_unproven_exclusion_rejected(self):
  m,e=fixture();e['sources'].append(dict(id='S0',title='月次'));m['monthly_model']['excluded_sources']=[dict(source_id='S0',usage='historical_comparison',reason='claim')];self.assertFalse(run(m,e)['passed'])
result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Cases))
assert result.wasSuccessful()
baseline=read_json(ROOT/'engine-baseline.json');rel=next(k for k in baseline if k.replace('\\','/')=='forecast/monthly.py')
write_json(ROOT/'necessary-engine-fixes.json',dict(at=now(),reason='20日締めの対象期被覆と前年月次比較資料の区別。新規再分析を阻む検証上の不具合に限定。採用条件・感応度検査は維持。',files={rel:dict(before=baseline[rel],after=digest(ENGINE/rel))},tests=dict(passed=True,count=result.testsRun,testFile=str(Path(__file__).resolve()),sha256=digest(__file__))))
