from common import *
import copy
from forecast.monthly import validate_monthly
from forecast.finance import calculate

e={'sources':[]};m={'period':{'start':'2026-09-01','end':'2026-11-30'},'inputs':[],'calculations':[{'id':'rev','formula':'sep+oct+nov'},{'id':'op','formula':'rev*.4-2'}],'scenarios':{k:{'revenue':'rev','operating_profit':'op'} for k in ['bear','base','bull']},'monthly_model':{'reporting':'yes','series':[{'source_id':'S1','scope':'company','metric':'sales','segment':'retail','scope_bridge':'same company','weighting':'sum of disclosed amounts','months':[]}]}}
v={'sep':10,'oct':20,'nov':30,'rev':60,'op':22}
for n,(iid,value) in enumerate([('sep',10),('oct',20),('nov',None)],1):
 sid='S'+str(n);month='2026-'+str(8+n).zfill(2);e['sources'].append({'id':sid,'title':'月次原本'+sid,'monthly_observations':[{'month':month,'scope':'company','metric':'sales','value':value,'cutoff_status':'eligible','publication_status':'published' if value is not None else 'not_published'}]});m['inputs'].append({'id':iid,'value':v[iid],'kind':'fact' if value is not None else 'assumption','source_ids':[sid]});m['monthly_model']['series'][0]['months'].append({'month':month,'input_id':iid,'source_id':sid,'status':'actual' if value is not None else 'forecast'})
assert validate_monthly(m,e,v,calculate)['passed']
bad=copy.deepcopy(m);bad['inputs'][1]['source_ids']=['S1'];assert not validate_monthly(bad,e,v,calculate)['passed']
bad=copy.deepcopy(m);bad['inputs'][1]['value']=21;assert not validate_monthly(bad,e,v,calculate)['passed']
bad=copy.deepcopy(m);bad['calculations'][0]['formula']='sep+nov+oct*0';assert not validate_monthly(bad,e,{**v,'rev':40,'op':14},calculate)['passed']
bad=copy.deepcopy(e);bad['sources'][1]['monthly_observations'][0]['cutoff_status']='after_cutoff';assert not validate_monthly(m,bad,v,calculate)['passed']
bad=copy.deepcopy(m);bad['inputs'][2]['kind']='fact';assert not validate_monthly(bad,e,v,calculate)['passed']
write_json(ROOT/'additional-work/monthly-source-key/test-result.json',dict(at=now(),passed=True,cases=['independent monthly primary sources accepted','wrong source rejected','wrong value rejected','zero multiplication rejected','after-cutoff rejected','unpublished as fact rejected'],quota=read_json(ROOT/'usage-latest.json')))
print('6 source mapping and safety checks passed')
