from common import *
import copy,runpy
import resolve
from forecast.monthly import validate_monthly
from forecast.finance import calculate
runpy.run_path(str(Path(__file__).with_name('test-month-sources.py')))
def check(code,model=None):
 m=model or read_json(ROOT/'companies'/code/'resolution/response.json')['model']
 return validate_monthly(m,resolve.inputs(code)[3],resolve.compute(m),calculate)
m=read_json(ROOT/'companies/1419/resolution/response.json')['model'];r=check('1419',m);assert r['passed']
paths=[o for l in r['lineage'] for o in l['outputs'] if o['zero_effect_explanation']];assert len(paths)==6
bad=copy.deepcopy(m);bad['monthly_model']['series'][0]['months'][1]['recognition_deferral']={};assert not check('1419',bad)['passed']
bad=copy.deepcopy(m);bad['monthly_model']['series'][0]['months'][1]['recognition_deferral']['bear']['deferred_amount_ref']='current_q1_revenue';assert not check('1419',bad)['passed']
bad=copy.deepcopy(m);bad['monthly_model']['series'][0]['months'][1]['recognition_deferral']['bear']['recognition_rate_ref']='new_completed_contract_share';assert not check('1419',bad)['passed']
m=read_json(ROOT/'companies/2668/resolution/response.json')['model'];r=check('2668',m);assert r['passed'];assert any(o['input_id']=='bear_nov_all' for l in r['lineage'] for o in l['outputs'])
bad=copy.deepcopy(m);bad['monthly_model']['series'][0]['months'][2]['scenario_input_ids']['bear']='nonexistent';assert not check('2668',bad)['passed']
bad=copy.deepcopy(m);next(x for x in bad['inputs'] if x['id']=='bear_nov_all')['kind']='fact';assert not check('2668',bad)['passed']
write_json(ROOT/'additional-work/monthly-case-and-recognition/tests.json',dict(at=now(),passed=True,total=14,checks='6 source baseline tests + valid deferral, six zero-output paths, missing explanation rejection, unchanged deferred value rejection, nonzero recognition rejection, case-specific forecast connectivity, missing input rejection, forecast-as-fact rejection',normalEligibilityUnchanged=True,paidApiCalls=0))
print('14 checks passed')
