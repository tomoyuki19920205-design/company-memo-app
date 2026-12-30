"""Read the public calendar one month at a time. Never infer a zero from a failed page."""
from datetime import datetime, timezone, timedelta, date
import calendar, hashlib, re, time, json
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from lxml import html

def now():
    return datetime.now(timezone(timedelta(hours=9))).isoformat(timespec="seconds")

def fetch_page(url, dest):
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=35) as res:
                body = res.read(16000001)
            if not body or len(body) > 16000000:
                raise ValueError("Invalid page size")
            dest.write_bytes(body)
            time.sleep(.4)
            return
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def fetch(url, cache):
    cache.mkdir(exist_ok=True, parents=True)
    dest = cache / (hashlib.sha256(url.encode()).hexdigest() + '.html')
    if not dest.exists():
        fetch_page(url, dest)
    return html.fromstring(dest.read_bytes()), datetime.fromtimestamp(dest.stat().st_mtime, timezone.utc).isoformat()


def compact(node):
    return ' '.join(node.text_content().split())

def url_for(day,page=1):
    return f'https://kabuyoho.jp/calender?lst={day}&ym={day[:6]}&publ=off'+(f'&page={page}' if page>1 else '')

def counts(doc,month):
    out={}
    for a in doc.xpath('//table[contains(@class,"mntly_box_inner")]//a[@href]'):
        day=parse_qs(urlparse(a.get('href')).query).get('lst',[''])[0]
        if day.startswith(month) and len(day)==8:
            match=re.match(r'^(\d+)',compact(a))
            if match: out[day]=int(match[1])
    return out

def collect(month,cache):
    start=date.fromisoformat(month+'-01')
    ym=start.strftime('%Y%m')
    doc,_=fetch(url_for(ym+'01'),cache)
    links=doc.xpath('//table[contains(@class,"mntly_box_inner")]//a[@href]')
    dates={parse_qs(urlparse(a.get('href')).query).get('lst',[''])[0] for a in links}
    if not all(ym+f'{n:02}' in dates for n in range(1,calendar.monthrange(start.year,start.month)[1]+1)):
        raise ValueError('Calendar missing: '+month)
    planned=counts(doc,ym)
    out=[]
    for day,expected in sorted(planned.items()):
        if not expected:continue
        rows={}
        for page in range(1,101):
            url=url_for(day,page)
            doc,at=fetch(url,cache)
            if counts(doc,ym).get(day)!=expected:raise ValueError('Day total changed: '+day)
            before=len(rows)
            for tr in doc.xpath('//table//tr[td/a[contains(@href,"reportTop?bcode=")]]'):
                cells=tr.xpath('./td')
                anchor=cells[0].xpath('./a')[0]
                code=parse_qs(urlparse(anchor.get('href')).query)['bcode'][0]
                if code in rows or not re.fullmatch('[0-9][0-9A-Z]{3}',code):raise ValueError((day,code))
                label,end,q=map(compact,cells[1:4])
                quarter=4 if q=='本' else int(q[0]) if re.fullmatch('[1-4]Q',q) else None
                rows[code]=dict(code=code,companyName=compact(anchor.xpath('./p')[0]),date=datetime.strptime(day,'%Y%m%d').date().isoformat(),
                    label=label,end=end,quarter=quarter,source=url,updatedAt=at)
            if len(rows)==expected:break
            if len(rows)==before or len(rows)>expected:raise ValueError((day,len(rows),expected))
        if len(rows)!=expected:raise ValueError((day,len(rows),expected))
        out.extend(rows.values())
        print(day,expected,flush=True)
    return out

def candidate(row,master):
    q=row['quarter']
    target=None
    if q and re.fullmatch(r'\d{4}/\d{2}',row['end']):
        y,m=map(int,row['end'].split('/'))
        year,month=divmod(y*12+m-1+3*(4-q),12)
        month+=1
        last=calendar.monthrange(year,month)[1]
        fiscal=re.fullmatch(r'(\d+)月(\d+)日',master.get('fiscalEndLabel') or '')
        if not fiscal or int(fiscal[1])==month:
            d=min(last,int(fiscal[2])) if fiscal else last
            target=dict(fiscalYearEnd=date(year,month,d).isoformat(),quarter=q)
    exact=bool(re.fullmatch(r'\d{4}/\d{2}/\d{2}',row['label']))
    return dict(code=row['code'],companyName=master.get('companyName') or row['companyName'],
        date=row['date'],target=target,quarter=q,targetConfirmed=False,status='external' if exact else 'provisional',
        source=row['source'],updatedAt=row['updatedAt'],note='株予報　'+row['label']+'。企業発表・対象期は未照合。')

def load_month(month, cache, *, offline, refresh):
    from rolling_calendar import read, save
    cached = cache / (month + '.json')
    if offline or (not refresh and cached.exists() and time.time() - cached.stat().st_mtime < 86400):
        return read(cached, None)
    batch = collect(month, cache / str(time.time_ns()))
    save(cached, batch)
    return batch


def merge_candidates(rows, batch, companies, start, end):
    from rolling_calendar import key
    for raw in batch:
        if not start.isoformat() <= raw['date'] <= end.isoformat():
            continue
        row = candidate(raw, companies.get(raw['code'], {}))
        identity = key(row)
        old = rows.get(identity)
        if old and old['status'] == 'official_ir':
            continue
        if old and old.get('forecastHold'):
            row['forecastHold'] = old['forecastHold']
        if not old or any(old.get(k) != v for k, v in row.items() if k != 'updatedAt'):
            rows[identity] = row


def update(store,cache,start,end,offline=False,refresh=False):
    from rolling_calendar import read,save,key
    if start>end:raise ValueError('期間が逆です')
    file=store/'calendar-candidates.json'
    rows={key(s):s for s in read(file,[])}
    companies={r['code']:r for r in read(store/'registry.json',{}).get('companies',[])}
    current=start.replace(day=1)
    while current<=end:
        month=current.isoformat()[:7]
        batch = load_month(month, cache, offline=offline, refresh=refresh)
        if batch is not None:
            merge_candidates(rows, batch, companies, start, end)
            print(month,len(batch),'候補')
        current=(current.replace(day=28)+timedelta(days=4)).replace(day=1)
    save(file,sorted(rows.values(),key=key))

if __name__=='__main__':
    from pathlib import Path
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument('--store',type=Path,required=True)
    p.add_argument('--cache',type=Path,required=True)
    p.add_argument('--start',type=date.fromisoformat,required=True)
    p.add_argument('--end',type=date.fromisoformat,required=True)
    p.add_argument('--offline',action='store_true')
    p.add_argument('--refresh',action='store_true')
    update(**vars(p.parse_args()))
