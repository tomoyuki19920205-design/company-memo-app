// TypeScript types for TDNET Alerts

export interface NotificationCompare {
  current: {
    label: string;
    sales_yoy: number | null;
    op_yoy: number | null;
  };
  compare: {
    label: string;
    sales_yoy: number | null;
    op_yoy: number | null;
  } | null;
}

export interface TdnetEvent {
  id: string;
  created_at: string;
  detected_at: string;
  disclosed_at: string | null;
  ticker: string;
  company_name: string;
  market: string | null;
  event_type: string;
  event_subtype: string | null;
  headline: string;
  summary: string;
  source_title: string | null;
  source_url: string | null;
  pdf_url: string | null;
  raw_payload: Record<string, unknown>;
  strength_score: number | null;
  priority_rank: number;
  primary_metric_name: string | null;
  primary_metric_value: string | null;
  primary_metric_yoy: string | null;
  display_title: string;
  display_summary: string;
  formatted_message: string;
  sort_key: string | null;
  dedupe_key: string;
  notify_to_discord: boolean;
  discord_sent_at: string | null;
  archived_at: string | null;
  status: string;
  schema_version: number;
}

export interface TdnetEventRead {
  id: string;
  event_id: string;
  user_id: string;
  read_at: string;
}

export interface TdnetEventStar {
  id: string;
  event_id: string;
  user_id: string;
  starred_at: string;
}

export interface TdnetEventComment {
  id: string;
  created_at: string;
  event_id: string;
  user_id: string;
  comment: string;
}

export type IpoAnalysisStatus = "pending" | "collecting" | "completed" | "partial" | "failed";

export interface IpoAnalysisSource {
  source_id: string;
  title: string;
  published_at: string | null;
  issuer: string;
  url: string;
  document_id: string;
  version_relation: string;
  fetch_status: "success" | "failed";
  sha256: string | null;
  page_count: number | null;
  used_pages: number[];
}

export interface IpoAnalysisReport {
  id: string;
  event_id: string;
  ticker: string;
  company_name: string;
  listing_date: string;
  market: string | null;
  status: IpoAnalysisStatus;
  source_manifest: IpoAnalysisSource[];
  validation_result: Record<string, unknown>;
  report_markdown: string;
  generation_model: string | null;
  generated_at: string | null;
  updated_at: string;
}

// Enriched event with user-specific states
export interface EnrichedEvent extends TdnetEvent {
  acceleration?: import('./acceleration').AccelerationReport;
  is_read: boolean;
  is_starred: boolean;
  comments_count: number;
}

// Filter state
export type FilterType =
  | "investor"
  | "acceleration"
  | "all"
  | "unread"
  | "starred"
  | "buyback"
  | "forecast_up"
  | "forecast"
  | "dividend"
  | "earnings"
  | "monthly_update"
  | "company_ir"
  | "company_ir_undated"
  | "management_strategy"
  | "discord"
  | "today"
  | "edinet_order";

export interface AlertsFilter {
  type: FilterType;
  search: string;
  showArchived: boolean;
}

// Event type display config
export const EVENT_TYPE_CONFIG: Record<
  string,
  { label: string; emoji: string; color: string }
> = {
  // 正規化後の6カテゴリ
  buyback: { label: "自社株買い", emoji: "📊", color: "#6366f1" },
  capital_action: { label: "資本・株式需給", emoji: "🏦", color: "#dc2626" },
  forecast: { label: "業績予想修正", emoji: "📈", color: "#f59e0b" },
  dividend: { label: "配当修正", emoji: "💰", color: "#10b981" },
  earnings: { label: "決算", emoji: "📋", color: "#3b82f6" },
  management_strategy: { label: "中期経営・戦略", emoji: "🧭", color: "#0f766e" },
  company_ir_material: { label: "会社IR資料", emoji: "📄", color: "#2563eb" },
  company_ir_video: { label: "会社IR動画", emoji: "🎥", color: "#7c3aed" },
  shareholder: { label: "大量保有", emoji: "👥", color: "#8b5cf6" },
  other: { label: "その他", emoji: "📄", color: "#94a3b8" },
  edinet_order: { label: "受注・受注残", emoji: "🏢", color: "#14b8a6" },
  edinet_order_partial: { label: "受注・受注残", emoji: "🏢", color: "#14b8a6" },
  // 後方互換 (旧キー)
  forecast_revision: { label: "業績予想修正", emoji: "📈", color: "#f59e0b" },
  dividend_revision: { label: "配当修正", emoji: "💰", color: "#10b981" },
};

// headline ベースの軽い再判定キーワード (保険用)
const _HEADLINE_CATEGORY_RULES: [string, string[]][] = [
  ["buyback", ["自己株式", "自社株買", "自己株取得"]],
  ["capital_action", ["株式の売出し", "立会外分売", "公募増資", "第三者割当増資", "新株式発行"]],
  ["forecast", ["業績予想", "予想修正", "上方修正", "下方修正"]],
  ["dividend", ["配当", "増配", "減配"]],
  ["earnings", ["決算短信", "決算"]],
  ["shareholder", ["大量保有", "変更報告書"]],
];

// event_type エイリアスマップ: 大文字・旧名含む全ての揺れを吸収
const _EVENT_TYPE_ALIAS: Record<string, string> = {
  // 正規化後 (小文字)
  buyback: "buyback",
  capital_action: "capital_action",
  forecast: "forecast",
  dividend: "dividend",
  earnings: "earnings",
  earnings_material: "earnings",
  management_strategy: "management_strategy",
  monthly_update: "other",
  shareholder: "shareholder",
  other: "other",
  edinet_order: "edinet_order",
  edinet_order_partial: "edinet_order",
  // 旧パイプライン名
  forecast_revision: "forecast",
  dividend_revision: "dividend",
};

/**
 * event_type を表示用カテゴリに正規化する (唯一の正規化関数)。
 *
 * 1. trim().toLowerCase() で大文字小文字を統一
 * 2. エイリアスマップで既知カテゴリに解決
 * 3. 未知値は headline キーワードで再判定
 * 4. 最終フォールバック → "other"
 */
export function getDisplayCategory(eventType: string, headline?: string): string {
  const normalized = String(eventType ?? "").trim().toLowerCase();

  // 1) エイリアスマップで既知カテゴリに解決
  if (normalized in _EVENT_TYPE_ALIAS) {
    return _EVENT_TYPE_ALIAS[normalized];
  }

  // 2) headline ベース再判定 (保険)
  if (headline) {
    const h = headline.toLowerCase();
    for (const [cat, keywords] of _HEADLINE_CATEGORY_RULES) {
      if (keywords.some((kw) => h.includes(kw))) return cat;
    }
  }

  // 3) フォールバック
  return "other";
}

export const EVENT_SUBTYPE_LABELS: Record<string, string> = {
  conditional_self_tender_plan: "公開買付け予定・条件付き",
  other_company_buyback_sale: "他社の自己株式取得への売付け",
  resolution: "決議",
  status: "状況",
  result: "結果",
  cancellation: "消却",
  upward: "上方修正",
  downward: "下方修正",
  difference: "差異開示",
  neutral: "修正",
  increase: "増配",
  decrease: "減配",
  special_dividend: "特別配当",
  commemorative_dividend: "記念配当",
  maintain: "据え置き",
  undecided: "",  // サブタイプ未定の場合は親カテゴリラベルを表示
  announced: "発表",
  conditions_decided: "更新",
  implemented: "実施",
  completed: "終了",
  corrected: "訂正",
  cancelled: "中止",
};
