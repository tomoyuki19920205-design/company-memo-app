"""Offline calendar import for completed and held batch companies. No model calls."""
import ast,hashlib,json,math,operator,os,re,tempfile
from pathlib import Path
from datetime import date,datetime,timezone,timedelta

TAGS=('bear','base','bull')
METRICS=('revenue','operating_profit','partial_revenue','partial_operating_profit')
JST=timezone(timedelta(hours=9))

def read(file,default=None):
    return json.loads(file.read_text('utf-8-sig')) if file.exists() else default

def encode(value):
    return json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(',',':'))

def save(file,items):
    file.parent.mkdir(exist_ok=True,parents=True)
    body='[\n'+',\n'.join(map(encode,items))+'\n]\n'
    if file.is_file() and file.read_text('utf8')==body:return
    with tempfile.NamedTemporaryFile('w',dir=file.parent,delete=False,encoding='utf8',newline='\n') as f:
        f.write(body)
    os.replace(f.name,file)

def key(s):
    t=s.get('target')
    return (s['code'],t['fiscalYearEnd'],t['quarter']) if t else (s['code'],s['date'][:7],0)

def finite(x):
    return type(x) in (int,float) and math.isfinite(x)

def require(value):
    if not value:raise ValueError('unverified saved calculation')

def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

def calculate(model):
    # Same four arithmetic operators as the forecast engine. No eval or imports from batch folders.
    vals={}
    ops={ast.Add:operator.add,ast.Sub:operator.sub,ast.Mult:operator.mul,ast.Div:operator.truediv}
    def walk(n):
        if isinstance(n,ast.Constant) and finite(n.value):return n.value
        if isinstance(n,ast.Name):return vals[n.id]
        if isinstance(n,ast.UnaryOp) and isinstance(n.op,ast.USub):return -walk(n.operand)
        if isinstance(n,ast.BinOp):return ops[type(n.op)](walk(n.left),walk(n.right))
        raise ValueError()
    seen=set()
    records=[(x,False) for x in model['inputs']]+[(x,True) for x in model['calculations']]
    for x,formula in records:
        k=x['id']
        require(k not in seen)
        seen.add(k)
        try:
            v=walk(ast.parse(x['formula'],mode='eval').body) if formula else x['value']
            if finite(v):vals[k]=v
        except (KeyError,ValueError,SyntaxError,ArithmeticError,TypeError):continue
    return vals

def extract(cp,row):
    result=read(cp/'result.json',{})
    model=read(cp/'model.json',{})
    target=row['target']
    require(result['code']==model['code']==row['code'])
    require(result['source_as_of']==row['asOf']==result['requested_as_of'])
    require(model.get('as_of') in (row['asOf'],row['asOf'][:10],None))
    require(result.get('mode') not in ('archive','mock') and result.get('forecast_classification')!='posthoc_verification')
    require(target['unit']=='百万円')
    scope=model['period']['scope']
    require(scope==result['period']['scope'] and (scope==target['scope'] or
        (scope=='連結・継続事業' and target['scope']=='連結')))
    for name in ('start','end','quarter','fiscal_year_end','accounting_basis','unit'):
        require(target[name] and target[name]==model['period'][name]==result['period'][name])
    ready=read(cp/'draft-ready.json',{})
    cases={}
    if ready:
        require(ready['modelSha256']==sha(cp/'model.json') and ready['caseSha256']==sha(cp/'conditional-cases.json'))
        if ready.get('executionEvidenceSha256'):
            require(sha(cp/'execution-evidence.json')==ready['executionEvidenceSha256'])
            proof=read(cp/'execution-evidence.json')
            require(proof['code']==row['code'] and proof['as_of']==row['asOf'])
            for file in ('model.json','validation.json'):require(proof['bound_files'][file]==sha(cp/file))
        cases={x['scenario']:x for x in read(cp/'conditional-cases.json')['cases']}
        at=ready['at']
    else:
        done=read(cp/'completion.json',{})
        files={Path(k):v for k,v in done['files'].items()}
        require(files[cp/'result.json']==sha(cp/'result.json'))
        if cp/'model.json' in files:require(files[cp/'model.json']==sha(cp/'model.json'))
        else:require(result.get('model')==model)
        at=done['completed_at']
    require(datetime.fromisoformat(at).tzinfo is not None)
    vals=calculate(model)
    validation=read(cp/'validation.json',{})
    rows={}
    for tag in TAGS:
        group=rows[tag]={}
        for metric in METRICS:
            v=vals.get(model['scenarios'][tag].get(metric))
            if not finite(v):continue
            checks=[result['scenarios'][tag].get(metric)]
            if validation:checks.append(validation['scenarios'][tag].get(metric))
            if ready:checks.append(cases[tag].get(metric))
            if all(finite(x) and math.isclose(x,v,rel_tol=1e-12,abs_tol=1e-7) for x in checks):group[metric]=v
    return dict(rows=rows,savedAt=at,scope=scope,model=sha(cp/'model.json'),result=sha(cp/'result.json'),
        yoy=result.get('comparisons',{}).get('yoy',{}),persistence=result.get('profit_persistence',{}))

def reference(s,row,version,older):
    rows=version['rows']
    base=rows['base']
    sales,op=base.get('revenue'),base.get('operating_profit')
    complete=sales is not None and op is not None
    quality='参考予測' if sales is not None or op is not None else '部分試算'
    reasons=['通常予測の採用条件を満たしていない保存値です。']
    if older:reasons.append('数値が揃う過去の保存版を使用。')
    if version['scope']!=row['target']['scope']:reasons.append('連結の継続事業に限定した数値です。')
    if not complete:reasons.append('未算定の全社数値は空欄。部分試算は全社合計に含みません。')
    if version['persistence'].get('errors'):reasons.append('一時要因の持続性に未確認事項があります。')
    yoy={}
    def growth(metric):
        y=version['yoy'].get(metric) or {}
        value=base.get(metric)
        if finite(value) and finite(y.get('amount')):
            prior=value-y['amount']
            rate=y.get('rate')
            if prior>0 and value>=0 and finite(rate) and math.isclose(rate,y['amount']/prior,rel_tol=1e-6,abs_tol=1e-8):
                yoy[metric]=dict(rate=rate,amount=y['amount'])
                return dict(rate=rate,label=f'{rate:+.1%}',tone='positive' if rate>0 else 'negative' if rate<0 else 'neutral',note='保存版の前年同期比較')
        return dict(rate=None,label='—',tone='neutral',note='比較値なし')
    v=dict(code=s['code'],companyName=s['companyName'],announcementDate=s['date'],target=s['target'],
        asOf=row['asOf'],savedAt=version['savedAt'],version='過去の保存版' if older else '保存版',
        savedReference=True,quality=quality,valid=True,preAnnouncement=True,reviewPassed=False,reviewExecuted=False,
        eligibility=dict(policyVersion=2,normal=False,structure=True,dataComplete=False,machinePassed=False,reviewPassed=False,
            reasons=reasons,numericComplete=complete,reviewState='not_reviewed'),
        revenue=sales,operatingProfit=op,revenueYoY=growth('revenue'),profitYoY=growth('operating_profit'))
    t=row['target']
    md=[f"## {quality}（Q{t['quarter']}単独）",f"{t['start']} ～ {t['end']}　{version['scope']}・{t['accounting_basis']}　単位は百万円",
        f"基準日 {v['asOf'][:10]}　{v['version']} {v['savedAt'][:10]}"]
    for prefix,title in [('',version['scope']),('partial_','部分試算（全社合計には含めません）')]:
        if not any(prefix+metric in group for group in rows.values() for metric in METRICS[:2]):continue
        md+=['### '+title]
        lines=['| ケース | 売上 | 営業利益 |','| --- | ---: | ---: |']
        for tag,name in zip(TAGS,['弱気','基本','強気']):
            lines.append('| '+name+' | '+' | '.join(f'{rows[tag][prefix+k]:,.2f}' if prefix+k in rows[tag] else '—' for k in METRICS[:2])+' |')
        md.append('\n'.join(lines))
    for driver in version['persistence'].get('drivers',[]):
        case=driver.get('cases',{}).get('base',{})
        if not all(finite(case.get(x)) for x in ('op','without','effect')) or case['op']!=op:continue
        label=re.sub(r'[^\wぁ-んァ-ヶ一-鿿ー・ ]','',str(driver.get('name','')))[:48]
        md.append(f"### {label}の持続性\n\n基本ケースの寄与額 {case['effect']:+,.2f} 百万円。この要因がなくなる場合の営業利益 {case['without']:,.2f} 百万円。")
        for k,title in [('spot','スポット'),('contract','契約価格')]:
            price=driver.get('prices',{}).get(k,{})
            if finite(price.get('change')):
                info=' '.join(str(price.get(x,'')) for x in ('product','period','basis'))
                info=re.sub(r'[^\wぁ-んァ-ヶ一-鿿ー・/ →年月日.-]','',info)[:110]
                md.append(f"{title}　{info}　{price['change']:+.2%}")
    doc=dict(markdown='\n\n'.join(md),reviewMarkdown='保存版の計算式と金額を照合しました。独立審査の通過は確認できていません。',
        result=dict(classification=quality,comparisons=dict(yoy=yoy),scenarios=rows),review={},issues=[{'確認事項':r} for r in reasons],
        assumptions=[],guidance=[],scheduleCheck=None,sourceHashes=dict(model=version['model'],result=version['result']))
    v['id']=s['code']+'-'+hashlib.sha256(encode([v,doc]).encode()).hexdigest()
    return dict(version=v,report=doc)

def import_batch(root,store):
    root=Path(root).resolve()
    records=read(root/'ledger.json')
    require(isinstance(records,list))
    schedules=store/'calendar-candidates.json'
    refs=store/'saved-references.json'
    existing=read(refs,[])
    known={(x['version']['code'],x['report']['sourceHashes'].get('result')) for x in existing}
    candidates={key(s):s for s in read(schedules,[])}
    master={r['code']:r for r in read(store/'registry.json',{}).get('companies',[])}
    terminal={}
    for row in records:
        code=row['code']
        require(re.fullmatch(r'[0-9][A-Z0-9]{3}',code))
        day=row.get('officialDate') or row.get('announcementDate') or row['sourceDateBucket']
        date.fromisoformat(day)
        t=row.get('target')
        target=dict(fiscalYearEnd=t['fiscal_year_end'],quarter=t['quarter']) if t else row.get('targetCandidate')
        if target:
            date.fromisoformat(target['fiscalYearEnd'])
            require(target['quarter'] in (1,2,3,4))
        source=row.get('scheduleSource') or ''
        if row.get('officialDate') and not source:
            source=read(root/'companies'/code/'discovery/ai/discovery_response.json',{}).get('schedule_evidence','')
        match=re.search(r'https://[^\s)）「」、。<>]+',source)
        official=match and (row.get('officialDate') or row.get('scheduleStatus')=='issuer_confirmed')
        company=master.get(code,{}).get('companyName') or row.get('companyName') or row['sourceName']
        item=dict(code=code,companyName=company,target=target,date=day,targetConfirmed=bool(t),
            source=match[0] if official else row.get('sourceUrl',''),status='official_ir' if official else 'provisional',
            updatedAt=row.get('updatedAt') or row['asOf'],note='企業IRの公表日程' if official else '暫定日。発表日は未確定です。')
        k=key(item)
        if k not in candidates or official:candidates[k]=item
        if t and candidates[k].get('target')==target:candidates[k]['targetConfirmed']=True
        if row['stage'] not in ('forecast_finalized','held_target','needs_attention'):continue
        terminal[code]=row
        candidates[k]['forecastHold']='対象期または計算結果を確認できないため、数値を掲載していません。'
    versions={}
    if terminal:
        # Avoid walking the source archives, browser caches and individual PDF pages.
        roots=[root]+[d for d in root.iterdir() if d.is_dir() and (d/'companies').is_dir() and d.name not in ('history','pause-history','sequence-archive')]
        paths=set()
        for folder in roots:
            for code in terminal:
                issuer=folder/'companies'/code
                if not issuer.is_dir():continue
                if (issuer/'result.json').is_file():paths.add(issuer/'result.json')
                paths.update(issuer.glob('*/companies/'+code+'/result.json'))
        for path in sorted(paths):
            cp=path.parent
            if cp.name not in terminal or cp.parent.name!='companies' or any(x in cp.parts for x in ('history','pause-history','sequence-archive')):continue
            row=terminal[cp.name]
            if not row.get('target') or row['stage']=='held_target':continue
            try:v=extract(cp,row)
            except (OSError,TypeError,ValueError,KeyError,ArithmeticError,AttributeError,IndexError):continue
            versions.setdefault(cp.name,[]).append(v)
    added=numeric=0
    for code,options in versions.items():
        row=terminal[code]
        t=row['target']
        s=candidates[(code,t['fiscal_year_end'],t['quarter'])]
        cutoff=datetime.fromisoformat(row['asOf'])
        if not cutoff.tzinfo or cutoff.astimezone(JST).date()>=date.fromisoformat(s['date']):continue
        best=max(options,key=lambda x:(sum(m in x['rows']['base'] for m in METRICS[:2]),datetime.fromisoformat(x['savedAt']),x['result']))
        if not best['rows']['base']:
            partial=[v for v in options if v['rows']['base']]
            if not partial:continue
            best=max(partial,key=lambda v:datetime.fromisoformat(v['savedAt']))
        numeric+=1
        older=any(datetime.fromisoformat(v['savedAt'])>datetime.fromisoformat(best['savedAt']) for v in options)
        entry=reference(s,row,best,older)
        s.pop('forecastHold',None)
        if (code,best['result']) not in known:
            existing.append(entry)
            known.add((code,best['result']))
            added+=1
    save(refs,existing)
    save(schedules,sorted(candidates.values(),key=key))
    return dict(candidates=len(records),terminal=len(terminal),numeric=numeric,added=added)
