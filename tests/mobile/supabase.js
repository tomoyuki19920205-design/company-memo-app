// Deterministic browser fixtures. No live credentials or backend writes are used.
import financials from '../fixtures/alphanumeric-pl-viewer.json';
import reasonEvents from '../fixtures/forecast_reason_events.json';
import { fullMemo, longCompanyName } from './focus-fixtures.mjs';
const params = new URLSearchParams(location.search);
const ticker = params.get('fixtureTicker') || '418A';
const companyName = params.has('longName') ? longCompanyName : ticker === '7203' ? 'トヨタ自動車' : 'モバイル検証株式会社';
const date = '2026-09-06T01:00:00Z';
const user = { id: 'mobile-test', email: 'mobile@example.test' };
const tables = {
  companies: [{ ticker_code: ticker, name_ja: companyName }],
  company_memo_grids: [{ ticker, period: '__manual_pl_cum__', quarter: 'MANUAL', grid_json: [[fullMemo]], updated_at: date }],
  market_data: [{ ticker, date: '2026-09-04', close: 3000, market_cap: 40000000000000, shares_outstanding: 13000000000 }],
  api_latest_financials_canonical: financials['418A'],
  api_latest_segments: Array.from({ length: 8 }, (_, i) => ({ ticker: '418A', period: '2026-11-30', quarter: '2Q', segment_name: `Business ${i}`, sales: 12345, profit: 1234, source: 'xbrl', source_priority: 0 })),
  per_share_data: [{ ticker: '418A', period: '2025-11-30', quarter: 'FY', eps: 12, bps: 100, dividend_annual: 5 }],
  order_kpis: ['orders_received', 'order_backlog', 'carried_forward_construction'].map((name, i) => ({ id: i, ticker: '418A', canonical_kpi_name: name, normalized_value: 123456789012, fiscal_year: '2026年11月期', quarter: '2Q', review_status: 'auto_accepted', confidence_score: 1 })),
  edinet_order_data: [{ ticker: '418A', period: '2025-11-30', fiscal_year: 2025, orders_received: 123456, order_backlog: 234567, construction_carryover: 345678, completed_construction: 456789, rpo: 567890, confidence: 'high', source_unit: 'million_yen' }],
  monthly_data: [{ ticker: '418A', month: '2026-08', metric_name: '月次売上', metric_value: 12345, unit: '百万円', yoy_pct: 10 }],
  kpi_data: [{ ticker: '418A', period: '2026-11-30', metric_name: '店舗数', metric_value: 1234, table_title: '各種KPIの検証' }],
  forecast_revision: [{ ticker: '418A', disclosed_date: '2026-09-01', title: '業績予想修正の検証', metric_name: '営業利益', before_value: 100, after_value: 200, delta_value: 100, delta_pct: 100 }],
  api_authorized_news_stream: Array.from({ length: 20 }, (_, i) => ({ stream_id: `news-${i}`, report_type: 'sector_weekly', title: `業種レポート ${i}`, sort_at: date, created_at: date, period_start: date, period_end: date, sector_code: '01', sector_name: '検証業種', category: 'weekly', direction: 'positive', importance: 'A', summary_bullets: ['一覧の概要'], full_report_md: '# 全文レポート\n\n' + '詳しいニュース本文です。\n\n'.repeat(50), sources: [], watchlist_companies: [], next_week_watchpoints: [], missed_candidates: [] })),
  tdnet_events: Array.from({ length: 20 }, (_, i) => ({ id: `event-${i}`, ticker: '418A', company_name: 'モバイル検証株式会社', event_type: 'dividend', event_subtype: 'increase', headline: `増配のお知らせ ${i}`, detected_at: date, disclosed_at: date, created_at: date, priority_rank: 10, status: 'active', notify_to_discord: true, raw_payload: { extracted: { previous_dividend_per_share: 5, revised_dividend_per_share: 10 } } })),
};
if (params.has('catalystFixture')) {
  tables.company_catalysts = ['2027年3月期下期', '2027年3月完成予定、採用は翌年度以降を想定'].map((timing, i) => ({
    ticker, event_key: String(i), timing, stage: '会社見通し', title: i ? '生産設備の稼働' : '新工場の着工',
    note: '進捗を次の決算で確認', impact: i ? '＋3億円' : null, basis: i ? '年換算・会社公表' : '金額未定', rationale: '増産効果',
    checked_on: '2026-12-27', review_after: '2099-03-31',
  }));
}
const plFixture = params.get('plFixture');
if (plFixture) {
  // Enough history to require scrolling even on a large desktop.
  const rows = financials['418A'];
  const previous = Array.from({ length: 5 }, (_, i) =>
    ['1Q', '2Q', '3Q', 'FY'].map(quarter => ({ ...rows[0], period: `${2024 - i}-11-30`, quarter })));
  tables.api_latest_financials_canonical = [
    ...rows.filter(row => plFixture !== 'half' || row.quarter !== '2Q'), ...previous.flat(),
  ];
  tables.api_latest_financials_canonical_forecast = plFixture === 'none' ? [] : [
    { ...rows[0], quarter: 'FY', sales: 2600, operating_profit: 458, ordinary_profit: 429,
      net_income: 304, eps: 126.82, source: 'jquants_forecast_fy' },
    { ...rows[0], quarter: '2Q', sales: 1200, operating_profit: 99, net_income: 71, eps: 29.6,
      sales_accounting_scope: 'consolidated', operating_profit_accounting_scope: 'consolidated', source: 'jquants_forecast' },
  ];
}
const searchFixture = params.has('searchFixture');
if (searchFixture) {
  tables.companies = Object.keys(financials).map(code => ({ ticker_code: code, name_ja: `検証企業 ${code}` }));
  tables.api_latest_financials_canonical = Object.values(financials).flat();
}
const pinFixture = params.has('pinFixture');
// Match the current read-only view name used by loadNewsStream.
tables.api_authorized_news_stream_with_precision = tables.api_authorized_news_stream.map(row => ({ ...row, tags: [] }));
if (params.has('reasonFixture')) {
  tables.tdnet_events = reasonEvents;
  tables.companies = reasonEvents.map(row => ({ ticker_code: row.ticker, name_ja: row.company_name }));
  tables.tdnet_event_reads = [];
  tables.tdnet_event_stars = [];
}
const pinListeners = [];
if (pinFixture) {
  tables.tdnet_events = ['418A', '7203', '7512'].map((code, i) => ({
    ...tables.tdnet_events[i], id: `pin-${i}`, ticker: code, company_name: `固定検証 ${code}`,
    pdf_url: 'https://www.release.tdnet.info/inbs/140120260928541194.pdf',
    raw_payload: { extracted: { previous_dividend_per_share: 5, revised_dividend_per_share: 10 } },
  }));
  tables.companies = tables.tdnet_events.map(row => ({ ticker_code: row.ticker, name_ja: row.company_name }));
  tables.tdnet_event_reads = [];
  tables.tdnet_event_stars = [];
}
if (params.has('nightlyFixture')) {
  const card = (id, event_type, time, ticker) => ({
    ...tables.tdnet_events[0], id, event_type, ticker, event_subtype: null,
    headline: id, raw_payload: {}, disclosed_at: `2026-09-06T${time}+09:00`,
    pdf_url: `https://example.test/${id}.pdf`,
  });
  tables.tdnet_events = [
    ...Array.from({ length: 110 }, (_, i) => card(`ir-${i}`, i < 2 ? 'company_ir_video' : 'company_ir_material', '19:22:44', String(1000 + i))),
    card('results', 'earnings', '15:50:00', '2935'),
    card('tdnet', 'earnings_material', '15:30:00', '6551'),
    card('monthly', 'monthly_update', '15:30:00', '9267'),
    { ...card('archive', 'company_ir_material', '19:22:44', '1981'),
      detected_at: '2026-09-06T19:22:44+09:00', disclosed_at: '2026-08-05T15:00:00Z' },
    { ...card('unknown', 'company_ir_video', '19:22:44', '8360'),
      detected_at: '2026-09-06T19:22:44+09:00', disclosed_at: null },
  ];
}
export function emitPinFixtureUpdate() {
  tables.tdnet_events = tables.tdnet_events.slice().reverse().map((row, i) => ({
    ...row, company_name: `更新済 ${row.ticker}`, disclosed_at: new Date(Date.now() - i * 60_000).toISOString(),
  }));
  for (const listener of pinListeners) if (listener.event === 'UPDATE') listener.callback({ new: tables.tdnet_events[0] });
}
export function emitPinFixtureInsert() {
  const row = { ...tables.tdnet_events[0], id: 'pin-new', ticker: '8904', company_name: '新規通知', disclosed_at: new Date().toISOString() };
  tables.tdnet_events = [row, ...tables.tdnet_events.filter(item => item.id !== row.id)];
  for (const listener of pinListeners) if (listener.event === 'INSERT') listener.callback({ new: row });
}
// Explicitly enabled by the navigation regression suite only.
const scenario = params.has('safety') ? window.viewerFixture = {
  kpiWrites: [], attempts: [], reject: [], price: 3000, pause: '', release: null, requests: [], writes: [], failSave: false, failPl: false,
} : null;
if (scenario) tables.company_memo_grids = JSON.parse(sessionStorage.getItem('testGrids') || '[]');
function query(table) {
  let target = '';

  if (table === 'viewer_tdnet_events') table = 'tdnet_events';
  let single = false;
  const predicates = [];
  let operation = null;
  let payload;
  const proxy = new Proxy({}, { get(_, key) {
    if (key === 'then') return (resolve) => {
      let rows = tables[table] ?? [];
      if (scenario) {
        scenario.requests.push([table, target]);
        if (table === 'api_authorized_news_events_with_precision') {
          if (scenario.failNews) return resolve({data:null, error:{message:'fixture news failure'}});
          if (scenario.article) rows = [{ticker:target, event_id:'test', tags:[], headline:'確認記事 ' + target, published_at:date, source_url:null}];
        }
        if (table === 'api_authorized_news_scan_runs') {
          if (scenario.failScan) return resolve({data:null, error:{message:'fixture scan failure'}});
          if (scenario.scan) rows = [{ticker:target, checked_at:date, status:scenario.scan, items_found:0}];
        }
        if (table === 'market_data') rows = [{ ...tables.market_data[0], ticker: target, close: scenario.price }];
        if (table === 'company_kpi_values' && operation === 'upsert') {
          for (const row of [payload].flat()) scenario.kpiWrites.push(row.ticker);
          return resolve({data:null,error:null});
        }
        if (table === 'company_memo_grids') {
          if (!operation && scenario.offline) return resolve({data:null,error:{message:'offline'}});
          if (operation) {
            const same = r => r.ticker === payload.ticker && r.period === payload.period && r.quarter === payload.quarter;
            const original = rows.find(r => operation === 'update' ? predicates.every(p => p(r)) : same(r));
            const record = {...original, ...payload};
            scenario.attempts.push([record.ticker, record.period, record.quarter]);
            const n = scenario.attempts.length;
            if (scenario.failSave || scenario.reject.includes(n))
              return resolve({data:null, error:{message:'fixture rejected',code:'42501'}});
            if (original && scenario.concurrent) {
              original.grid_json[0][scenario.concurrent.col] = 'other';
              original.updated_at = 'newer';
              scenario.concurrent = null;
              sessionStorage.setItem('testGrids',JSON.stringify(rows));
            }
            if (operation === 'update' && (!original || !predicates.every(p=>p(original))))
              return resolve({data:null,error:null});
            if (operation === 'insert' && original) return resolve({data:null,error:{code:'23505'}});
            record.id ||= 'id-' + n;
            record.updated_at = 'rev-' + n;
            scenario.writes.push(record.ticker);
            tables[table] = [...rows.filter(r => r !== original), record];
            sessionStorage.setItem('testGrids', JSON.stringify(tables[table]));
            if (scenario.delayWrite) {
              scenario.releaseWrite = () => resolve({data:record,error:null});
              return;
            }
            if (scenario.drop === n) {
              scenario.offline = !!scenario.failRead;
              return resolve({data:null,error:{message:'response lost'}});
            }
            return resolve({data:record,error:null});
          }
        }
        if (table === 'company_2q_forecast_status' && scenario.failStatus)
          return resolve({data:null, error:{message:'fixture status failure'}});
        if (table === 'api_latest_financials_canonical' && scenario.failPl)
          return resolve({ data: null, error: { message: 'fixture PL failure' } });
      }
      if (searchFixture || table === 'edinet_order_data') rows = rows.filter(row => predicates.every(predicate => predicate(row)));
      if (pinFixture) {
        if (operation === 'upsert') tables[table] = rows = [...rows.filter(row => row.event_id !== payload.event_id), payload];
        if (operation === 'delete') tables[table] = rows = rows.filter(row => !predicates.every(predicate => predicate(row)));
        rows = rows.filter(row => predicates.every(predicate => predicate(row)));
      }
      const finish = () => resolve({ count: rows.length, data: single ? (rows[0] ?? null) : rows, error: null });
      if (scenario && target && scenario.pause === target && table === 'api_latest_financials_canonical') {
        scenario.release = finish;
        return;
      }
      finish();
    };
    return (...args) => {
      if (scenario && table === 'company_memo_grids' && key === 'eq' && args[0] !== 'ticker') predicates.push(row => row[args[0]] === args[1]);
      if (scenario && ['upsert','insert','update'].includes(key)) { operation = key; payload = args[0]; }
      if (scenario && ['eq', 'in'].includes(key) && args[0] === 'ticker') target = key === 'in' ? args[1][0] : args[1];
      if (key === 'maybeSingle' || key === 'single') single = true;
      if (searchFixture && ['ticker', 'ticker_code'].includes(args[0])) {
        if (key === 'eq') predicates.push(row => row[args[0]] === args[1]);
        if (key === 'in') predicates.push(row => args[1].includes(row[args[0]]));
      } else if (table === 'edinet_order_data' && key === 'eq' && args[0] === 'ticker') {
        predicates.push(row => row.ticker === args[1]);
      }
      if (pinFixture && ['tdnet_events', 'tdnet_event_reads', 'tdnet_event_stars', 'companies'].includes(table)) {
        if (key === 'is') predicates.push(row => row[args[0]] === args[1]);
        if (key === 'gte') predicates.push(row => Date.parse(row[args[0]]) >= Date.parse(args[1]));
        if (key === 'lt') predicates.push(row => Date.parse(row[args[0]]) < Date.parse(args[1]));
        if (key === 'eq') predicates.push(row => row[args[0]] === args[1]);
        if (key === 'in') predicates.push(row => args[1].includes(row[args[0]]));
        if (key === 'or') {
          const code = args[0].match(/ticker\.eq\.([^,]+)/)?.[1];
          if (code) predicates.push(row => row.ticker === code);
        }
        if (key === 'upsert') { operation = 'upsert'; payload = args[0]; }
        if (key === 'delete') operation = 'delete';
      }
      return proxy;
    };
  } });
  return proxy;
}
const channel = { on() { return this; }, subscribe() { return this; }, track: async () => {}, untrack: async () => {}, unsubscribe() {}, presenceState: () => ({}) };
function fixtureChannel() {
  const owned = [];
  return {
    ...channel,
    on(_kind, filter, callback) { const listener = { event: filter.event, callback }; owned.push(listener); pinListeners.push(listener); return this; },
    subscribe(callback) { callback?.('SUBSCRIBED'); return this; },
    unsubscribe() { for (const listener of owned) { const i = pinListeners.indexOf(listener); if (i >= 0) pinListeners.splice(i, 1); } },
  };
}
const client = { from: query, rpc: () => query('empty'), channel: () => pinFixture ? fixtureChannel() : channel, removeChannel(ch) { if (pinFixture) ch.unsubscribe(); }, auth: { getUser: async () => {
  const delay = Number(new URLSearchParams(location.search).get('delayAuth') || 0);
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  return { data: { user } };
}, onAuthStateChange: callback => {
  if (scenario) scenario.sign = id => callback(id ? 'SIGNED_IN' : 'SIGNED_OUT',
    id ? {user: id === 'original' ? user : {...user,id}} : null);
  return { data: { subscription: { unsubscribe() {} } } };
}, getSession: async () => ({ data: { session: { user } } }) } };
export const createSupabaseBrowser = () => client;
