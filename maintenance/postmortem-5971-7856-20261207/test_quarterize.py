import unittest,json,pathlib,sys,copy,types
ROOT=pathlib.Path(__file__).resolve().parent
SYSTEM=pathlib.Path('C:/Users/takuy/Documents/Codex/2026-11-17/2026-11-3-5-1-api/outputs/earnings-forecast-system');sys.path.insert(0,str(SYSTEM))
from forecast.finance import quarterize
def model(code):return json.loads((ROOT/'originals'/code/'model.json').read_text(encoding='utf-8-sig'))
class QuarterComparison(unittest.TestCase):
    def test_version_mismatch_is_distinguished_from_missing_source(self):
        rows,errors=quarterize(model('7856')['cumulative_historicals'])
        q=next(h for h in rows if h['fiscal_year_end']=='2025-10-31' and h['quarter']==4)
        self.assertIsNone(q['operating_profit'])
        self.assertTrue(any('比較会計版不一致' in e and '2025-10-31' in e for e in errors),errors)
    def test_evidence_confirmed_same_pl_version_restores_q4_only(self):
        m=model('7856'); original=copy.deepcopy(m)
        rows=m['cumulative_historicals'];q3=next(h for h in rows if h['period_end']=='2025-07-31');q4=next(h for h in rows if h['period_end']=='2025-10-31')
        q4['accounting_version']=q3['accounting_version']
        out,errors=quarterize(rows);q=next(h for h in out if h['period_end']=='2025-10-31')
        self.assertAlmostEqual(q['revenue'],7892.414,places=6);self.assertAlmostEqual(q['operating_profit'],135.113,places=6)
        self.assertEqual(m['inputs'],original['inputs']);self.assertEqual(m['calculations'],original['calculations'])
    def test_kyowa_q2_unchanged(self):
        out,_=quarterize(model('5971')['cumulative_historicals']);q=next(h for h in out if h['period_end']=='2025-10-31')
        self.assertAlmostEqual(q['revenue'],2520.530,places=6);self.assertAlmostEqual(q['operating_profit'],178.657,places=6)
    def test_unit_mismatch_does_not_subtract(self):
        rows=model('5971')['cumulative_historicals'];rows[0]['unit']='千円'
        out,errors=quarterize(rows);self.assertIsNone(next(h for h in out if h['period_end']=='2025-10-31')['operating_profit'])
        self.assertTrue(any('直前累計不足' in e for e in errors))
    def test_two_other_saved_companies_keep_same_values(self):
        # Q2 and Q3 cases from unrelated saved reports; no AI regeneration.
        before=types.ModuleType('forecast._comparison_baseline');before.__package__='forecast';before.__file__=str(SYSTEM/'forecast/finance.py')
        exec(compile((ROOT/'originals/finance-before.py.txt').read_text(encoding='utf8'),before.__file__,'exec'),before.__dict__)
        store=SYSTEM.parent/'company-viewer-calendar/server-data/earnings-calendar/details'
        for code in ['1377','189A']:
            with self.subTest(code=code):
                d=json.loads(next(store.glob(code+'-*.json')).read_text(encoding='utf8'));rows=d['result']['model']['cumulative_historicals']
                self.assertEqual(before.quarterize(rows)[0],quarterize(rows)[0])
if __name__=='__main__':unittest.main()
