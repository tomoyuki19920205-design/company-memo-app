"""Monthly observations and numerical lineage, independent of narrative coverage labels."""
from html.parser import HTMLParser
import ast,json,re,math
from pathlib import Path
from datetime import date,timedelta
from .util import timestamp,published,digest

class Tables(HTMLParser):
    def __init__(self):
        super().__init__();self.tables=[];self.table=None;self.row=None;self.cell=None;self.heading=None;self.heading_text=[];self.year=None;self.scope=None
    def handle_starttag(self,tag,attrs):
        if tag in ('h2','h3'):self.heading=tag;self.heading_text=[]
        if tag=='table':self.table={'year':self.year,'scope':self.scope,'rows':[]}
        if self.table is not None and tag=='tr':self.row=[]
        if self.row is not None and tag in ('th','td'):self.cell=[]
    def handle_data(self,data):
        if self.heading:self.heading_text.append(data)
        if self.cell is not None:self.cell.append(data)
    def handle_endtag(self,tag):
        if tag==self.heading:
            text=''.join(self.heading_text).strip()
            if tag=='h2':
                match=re.search(r'吉野家月次推移.*?([0-9]{4})年度',text)
                if match:self.year=int(match[1])
            elif text in ('既存店','全店'):self.scope={'既存店':'same_store','全店':'all_store'}[text]
            self.heading=None
        if tag in ('th','td') and self.cell is not None:
            self.row.append(''.join(self.cell).strip());self.cell=None
        if tag=='tr' and self.row is not None:self.table['rows'].append(self.row);self.row=None
        if tag=='table' and self.table is not None:self.tables.append(self.table);self.table=None

def extract_yoshinoya(html, expected_year):
    parser=Tables();parser.feed(html);observations=[]
    metrics={'売上高(%)':'sales','客数(%)':'traffic','客単価(%)':'ticket'}
    for table in parser.tables:
        if table['scope'] not in ('same_store','all_store'):continue
        if table['year']!=expected_year:raise ValueError('月次対象年度不一致')
        header=table['rows'][0]
        for row in table['rows'][1:]:
            if not row or row[0] not in metrics:continue
            if len(row)!=len(header):raise ValueError('月次列数不一致')
            for column,value in zip(header[1:],row[1:]):
                month=re.fullmatch(r'(\d{1,2})月',column)
                if not month:continue  # Cumulative columns are not individual months.
                m=int(month[1]);year=expected_year+(m<3)
                if not 1<=m<=12:raise ValueError('月不正')
                number=None if value in ('','-','—','－') else float(value.rstrip('%'))
                observations.append(dict(month=f'{year:04}-{m:02}',scope=table['scope'],metric=metrics[row[0]],value=number,unit='prior_year_100',publication_status='not_published' if number is None else 'timing_unverified',retrieval_status='retrieved',extraction_status='extracted',cutoff_status='unverified',locator=f"{expected_year}年度 / {table['scope']} / {row[0]} / {column}"))
    if len(observations)!=72 or len({(x['month'],x['scope'],x['metric']) for x in observations})!=72:raise ValueError('月次表の構造・対象月・指標不足')
    return observations

def attach_monthly(source,raw,as_of):
    if source.get('monthly_parser')!='yoshinoya_html':return
    observations=extract_yoshinoya(raw.decode('utf-8-sig'),int(source['monthly_fiscal_year']))
    proof=source.get('monthly_publication_feed',{});bound=None
    if proof.get('path'):
        path=Path(proof['path']);text=path.read_text('utf-8-sig')
        data=json.loads(text[text.index('{'):text.rindex('}')+1])
        entries=[i for i in data.get('items',[]) if '月次経営報告' in i.get('title','') and any(f.get('url')==source['url'] for f in i.get('files',[]))]
        dates=[timestamp(i['publishDate'].replace('/','-').replace(' ','T')+'+09:00') for i in entries]
        # A later update makes the current rolling HTML unsafe for an earlier cutoff.
        if dates and max(dates)<=timestamp(as_of):bound=max(dates).isoformat()
        source['monthly_publication_evidence']={'url':proof.get('url'),'path':str(path.resolve()),'sha256':digest(path),'available_by':bound,'basis':'official update history links to this exact rolling page; available-by bound, not each month exact publication date','inferred_page_version':True}
    snapshot=source.get('snapshot_observation')
    if snapshot:
        bound=snapshot['available_by']
        source['monthly_publication_evidence']=dict(snapshot,url=source['url'])
    for item in observations:
        item['published_at']=None;item['observed_at']=snapshot['available_by'] if snapshot else source['retrieved_at'];item['available_by']=bound
        # A release cannot attest a month which had not ended at that release.
        if bound and (item['month']<bound[:7] or item['value'] is None):
            item['cutoff_status']='eligible'
            if item['value'] is not None:item['publication_status']='published'
    source['monthly_observations']=observations
    parser=Tables();parser.feed(raw.decode('utf-8-sig'));summaries=[]
    for table in parser.tables:
        if table['scope'] not in ('same_store','all_store'):continue
        for row in table['rows'][1:]:
            metrics={'売上高(%)':'sales','客数(%)':'traffic','客単価(%)':'ticket'}
            if not row or row[0] not in metrics:continue
            for label,value in zip(table['rows'][0][1:],row[1:]):
                if label not in ('上期累計','下期累計','通期計') or value in ('','-','—','－'):continue
                observed=[o for o in observations if o['scope']==table['scope'] and o['metric']==metrics[row[0]] and o['value'] is not None and
                          (label=='通期計' or (label=='上期累計')==(3<=int(o['month'][-2:])<=8))]
                if bound and observed and all(o['cutoff_status']=='eligible' for o in observed):
                    summaries.append(dict(label=label,scope=table['scope'],metric=metrics[row[0]],value=float(value),unit='prior_year_100',months=[o['month'] for o in observed],available_by=bound))
    source['monthly_cumulative_observations']=summaries

def validate_monthly(model,evidence,values,calculate):
    sources={s['id']:s for s in evidence['sources']}
    monthly=[s for s in sources.values() if re.search(r'月次|monthly',s.get('title','')+' '+s.get('url',''),re.I)]
    plan=model.get('monthly_model',{});series=plan.get('series',[]);errors=[];trace=[];pending=[]
    if not monthly and plan.get('reporting')!='yes':return dict(passed=True,applicable=False,errors=[],lineage=[])
    if not series:return dict(passed=False,applicable=True,errors=['重要月次の月別取得・計算利用計画なし'],lineage=[])
    inputs={i['id']:i for i in model.get('inputs',[])}
    formulas={i['id']:i['formula'] for i in model.get('calculations',[])}
    def dependencies(ref,seen=None):
        seen=set() if seen is None else set(seen)
        if ref in seen:return set()
        seen.add(ref)
        if ref not in formulas:return {ref}
        names={n.id for n in ast.walk(ast.parse(formulas[ref],mode='eval')) if isinstance(n,ast.Name)}
        return set().union(*(dependencies(n,seen) for n in names)) if names else set()
    start=model.get('period',{}).get('start','')[:7];end=model.get('period',{}).get('end','')[:7]
    required=[]
    if re.fullmatch(r'\d{4}-\d{2}',start) and re.fullmatch(r'\d{4}-\d{2}',end):
        y,m=map(int,start.split('-'));ey,em=map(int,end.split('-'))
        required=[f'{n//12:04}-{n%12+1:02}' for n in range(y*12+m-1,ey*12+em)]
    exclusions={x.get('source_id'):x for x in plan.get('excluded_sources',[])}
    for s in monthly:
        if any(row.get('source_id')==s['id'] for row in series):continue
        exclusion=exclusions.get(s['id'],{});period=s.get('data_period',{})
        try:
            historical=(date.fromisoformat(period['start'])<=date.fromisoformat(period['end'])<date.fromisoformat(model['period']['start']))
        except (KeyError,ValueError,TypeError):historical=False
        if not (historical and period.get('locator') and exclusion.get('reason') and exclusion.get('usage')=='historical_comparison'):
            errors.append('月次資料の利用・範囲対応なし: '+s['id'])
    for row in series:
        sid=row.get('source_id');source=sources.get(sid,{})
        if not all(row.get(k) for k in ('scope','metric','segment','scope_bridge','weighting')):errors.append('月次と事業売上の範囲・加重方法不足: '+str(sid))
        months=row.get('months',[])
        row_required=required
        if source.get('monthly_period_basis')=='issuer_closing_dates':
            # The evidence, not the generated model, defines business-month boundaries.
            # Require exact continuous coverage, so a closing-date exception cannot hide gaps.
            try:
                target_start=date.fromisoformat(model['period']['start']);target_end=date.fromisoformat(model['period']['end'])
                periods=[]
                for o in source.get('monthly_observations',[]):
                    if (o.get('scope'),o.get('metric'))!=(row.get('scope'),row.get('metric')):continue
                    a=date.fromisoformat(o['period_start']);b=date.fromisoformat(o['period_end'])
                    if b<target_start or a>target_end:continue
                    if not o.get('period_locator') or a>b:raise ValueError('Invalid issuer period evidence')
                    periods.append((a,b,o['month']))
                periods.sort();cursor=target_start
                if not periods:raise ValueError('No issuer periods')
                for a,b,label in periods:
                    if a!=cursor or b>target_end:raise ValueError('Gap, overlap or out-of-period observation')
                    cursor=b+timedelta(days=1)
                if cursor!=target_end+timedelta(days=1):raise ValueError('Incomplete issuer coverage')
                row_required=sorted(p[2] for p in periods)
            except (KeyError,ValueError,TypeError):
                errors.append('締め日別月次の対象期間根拠・連続被覆不足: '+str(sid))
        if sorted(m.get('month','') for m in months)!=row_required:errors.append('対象四半期の月別計画不足・重複: '+str(sid))
        for month in months:
            key=(month.get('month'),row.get('scope'),row.get('metric'));label=str((sid,)+key)
            found=[o for o in source.get('monthly_observations',[]) if (o['month'],o['scope'],o['metric'])==key]
            if len(found)!=1:errors.append('月次抽出未了: '+label);continue
            actual=found[0];iid=month.get('input_id');inp=inputs.get(iid,{});state=month.get('status')
            if actual.get('cutoff_status')!='eligible':errors.append('月次の基準日時以前の公表状態未確認: '+label)
            if actual.get('publication_status')=='published':
                scale=month.get('scale',1)
                if state!='actual' or inp.get('kind')!='fact' or sid not in inp.get('source_ids',[]):errors.append('公表済み月次を実績入力へ接続していません: '+label)
                if scale not in (1,.01) or not isinstance(inp.get('value'),(int,float)) or not math.isclose(inp['value'],actual['value']*scale,abs_tol=1e-10):errors.append('月次実績と入力値不一致: '+label)
            elif actual.get('publication_status')=='not_published':
                if state!='forecast' or inp.get('kind')!='assumption':errors.append('未公表月を実績扱いしています: '+label)
            else:errors.append('月次公表確認未了: '+label)
            paths=[]
            for scenario in ('bear','base','bull'):
                for metric in ('revenue','operating_profit'):
                    ref=model.get('scenarios',{}).get(scenario,{}).get(metric)
                    partial=False
                    if ref is None:
                        ref=model.get('scenarios',{}).get(scenario,{}).get('partial_'+metric)
                        partial=True
                        pending.append(scenario)
                    if not ref or iid not in dependencies(ref):errors.append('月次入力が予測計算へ届いていません: '+label+'/'+scenario+'/'+metric);continue
                    changed=dict(values)
                    if iid not in values:continue
                    changed[iid]=values[iid]+max(abs(values[iid])*.001,.001)
                    try:
                        # Unrelated unknown consolidation inputs do not invalidate a
                        # known partial result. Missing dependencies still fail below.
                        for calc in model.get('calculations',[]):
                            changed.pop(calc['id'],None)
                            try:changed[calc['id']]=calculate(calc['formula'],changed)
                            except (ValueError,KeyError,TypeError,ZeroDivisionError):pass
                        if math.isclose(changed[ref],values[ref],rel_tol=1e-12,abs_tol=1e-9):errors.append('月次入力が数値結果へ影響していません: '+label+'/'+scenario+'/'+metric)
                    except Exception as exc:errors.append('月次感応度再計算失敗: '+str(exc))
                    paths.append(dict(scenario=scenario,metric='partial_'+metric if partial else metric,output_id=ref,output_value=values.get(ref),perturbed_output=changed.get(ref)))
            trace.append(dict(source_id=sid,month=key[0],scope=key[1],metric=key[2],status=state,observed_value=actual.get('value'),input_id=iid,input_value=inp.get('value'),outputs=paths))
    return dict(passed=not errors and not pending,applicable=True,errors=sorted(set(errors)),lineage=trace,
                lineage_passed=not errors,state='disconnected_or_data_invalid' if errors else 'consolidation_pending' if pending else 'complete',
                pending_consolidation_scenarios=sorted(set(pending)),
                consolidation_note='月次は算定可能な売上・部分営業利益へ接続済み。最終連結売上または営業利益に未算定項目が残り、通常予想への採用不可。' if pending and not errors else '')
