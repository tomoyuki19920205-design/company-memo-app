from final_artifacts import *
import importlib.util,shutil
from datetime import datetime
viewer=Path('C:/Users/takuy/Documents/Codex/2026-11-17/2026-11-3-5-1-api/outputs/company-viewer-calendar');p=viewer/'scripts/import-earnings-calendar.py'
spec=importlib.util.spec_from_file_location('importer',p);imp=importlib.util.module_from_spec(spec);spec.loader.exec_module(imp)
before=datetime.fromisoformat('2026-11-18T14:33:00+09:00');ann=datetime.fromisoformat('2026-11-19T00:00:00+09:00');after=datetime.fromisoformat('2026-12-03T00:00:00+09:00')
assert imp.pre_announcement({},before,ann) is True
assert imp.pre_announcement({},ann,ann) is False
assert imp.pre_announcement({},after,ann) is False
assert imp.pre_announcement({'forecast_classification':'posthoc_verification'},before,ann) is False
assert imp.pre_announcement({'forecast_classification':'conditional_reference'},before,ann) is True
record=dict(at=now(),reason='旧基準日時を使った事後作成版を発表前予測と誤認する表示を防止。明示フラグのある新規版だけに適用。旧版・共通採用基準は不変。',file=str(p),before=digest(ROOT/'necessary-importer-fix/importer.before.py'),after=digest(p),tests=dict(passed=True,count=5,testFile=str(Path(__file__).resolve()),sha256=digest(Path(__file__))))
write_json(ROOT/'necessary-importer-fix.json',record)
dest=viewer/'maintenance/kpi20-repair-20261203/necessary-importer-fix';dest.mkdir(exist_ok=True)
for src,name in [(ROOT/'necessary-importer-fix/importer.before.py','importer.before.py'),(p,'importer.after.py'),(Path(__file__),'test-posthoc-import.py')]:shutil.copyfile(src,dest/name)
write_json(dest/'record.json',record)
print('5 posthoc import classification checks passed')
