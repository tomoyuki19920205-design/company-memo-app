import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from rolling_calendar import import_batch,read,save,sha
from calendar_candidates import candidate

def write(p,obj):
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(obj),encoding='utf8')

class RollingCalendar(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.store=self.root/'viewer'
        self.row=dict(code='1234',companyName='対象会社',stage='forecast_finalized',announcementDate='2028-02-09',
            asOf='2028-01-30T12:00:00+09:00',target=dict(start='2027-10-01',end='2027-12-31',quarter=3,
                fiscal_year_end='2028-03-31',scope='連結',accounting_basis='日本基準',unit='百万円'))
        save(self.root/'ledger.json',[self.row,{**self.row,'code':'4321','stage':'held_target'}])
    def version(self,name,base,month='01'):
        f=self.root/'companies'/'1234'/name/'companies'/'1234'
        model=dict(code='1234',period=self.row['target'],inputs=[dict(id=k,value=v)for k,v in base.items()],
            calculations=[],scenarios={t:{k:k for k in base} for t in ('bear','base','bull')})
        write(f/'model.json',model)
        result=dict(code='1234',period=model['period'],model=model,requested_as_of=self.row['asOf'],
            source_as_of=self.row['asOf'],scenarios={t:base for t in model['scenarios']})
        write(f/'result.json',result)
        write(f/'completion.json',dict(completed_at='2028-'+month+('-31' if month=='01' else '-01')+'T12:00:00+09:00',
            files={str(f/'result.json'):sha(f/'result.json'),str(f/'model.json'):sha(f/'model.json')}))
        return f
    def test_closed_and_no_report_and_idempotence(self):
        self.version('old',dict(revenue=100,operating_profit=0))
        self.version('new',dict(revenue=150),'02')
        self.assertEqual(import_batch(self.root,self.store)['added'],1)
        self.assertEqual(import_batch(self.root,self.store)['added'],0)
        v=read(self.store/'saved-references.json')[0]['version']
        self.assertEqual((v['operatingProfit'],v['revenue'],v['version']),(0,100,'過去の保存版'))
        self.assertFalse(v['eligibility']['normal'])
        self.assertEqual(len(read(self.store/'calendar-candidates.json')),2)
    def test_tamper_and_partial(self):
        f=self.version('bad',dict(revenue=100,operating_profit=15))
        write(f/'result.json',{})
        self.version('scope',dict(partial_revenue=10,partial_operating_profit=2))
        import_batch(self.root,self.store)
        v=read(self.store/'saved-references.json')[0]['version']
        self.assertEqual(v['quality'],'部分試算')
        self.assertIsNone(v['revenue'])
        self.assertIsNone(v['operatingProfit'])
    def test_new_fiscal_year(self):
        c=candidate(dict(code='1234',date='2028-01-10',end='2027/11',label='上旬',quarter=3,
                  companyName='会社',source='https://example.org',updatedAt='2027-12-28'),dict(fiscalEndLabel='2月29日'))
        self.assertEqual(c['target']['fiscalYearEnd'],'2028-02-29')
        self.assertEqual(c['status'],'provisional')
if __name__=='__main__':unittest.main()
