"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { createSupabaseBrowser } from "@/lib/supabase-browser";
import {
  markAsRead,
  markAsUnread,
  toggleStar,
  fetchComments,
  addComment,
  fetchSegmentFinancials,
} from "@/lib/tdnet-alerts/queries";
import type { EnrichedEvent, TdnetEventComment } from "@/lib/tdnet-alerts/types";
import type { SegmentRow } from "@/lib/tdnet-alerts/queries";
import { EVENT_TYPE_CONFIG, EVENT_SUBTYPE_LABELS, getDisplayCategory } from "@/lib/tdnet-alerts/types";
import { buildSegmentViewData } from "@/lib/tdnet-alerts/segment-normalize";
import { getDividendCompositeLabel } from "@/lib/tdnet-alerts/dividend-policy";
import { getBuybackCard } from "@/lib/tdnet-alerts/buyback-card";
import { companyIrPublicationLabel, getValidatedMaterialUrl, isCompanyIrEvent, isPdfOnlyMaterialEvent } from "@/lib/tdnet-alerts/material-alerts";
import { getForecastEpsPresentation } from "@/lib/tdnet-alerts/forecast-eps-presentation";
import { spaceEarningsReasonItems } from "@/lib/tdnet-alerts/earnings-reason-spacing";
import { isEdinetOrderEvent } from "./AlertsPage";
import IpoAnalysisPanel from "./IpoAnalysisPanel";
import ForecastReason from "./ForecastReason";
import { fetchCachedEventDetail } from "@/lib/tdnet-alerts/detail-cache";

interface AlertDetailPanelProps {
  event: EnrichedEvent;
  userId: string;
  onUpdate: (event: EnrichedEvent) => void;
}

export default function AlertDetailPanel({
  event: initialEvent,
  userId,
  onUpdate,
}: AlertDetailPanelProps) {
  const [event, setEvent] = useState<EnrichedEvent>(initialEvent);
  const [comments, setComments] = useState<TdnetEventComment[]>([]);
  const [newComment, setNewComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [rawSegments, setRawSegments] = useState<SegmentRow[]>([]);
  const [segLoading, setSegLoading] = useState(false);
  const supabaseRef = useRef(createSupabaseBrowser());
  const isMaterial = isPdfOnlyMaterialEvent(event.event_type) || isCompanyIrEvent(event.event_type);
  const materialUrl = isMaterial ? getValidatedMaterialUrl(event) : "";
  const sourceLink = isMaterial ? materialUrl : (event.source_url || "");
  const pdfLink = isMaterial ? materialUrl : (event.pdf_url || "");
  const buybackCard = getBuybackCard(event);
  const isIpoListing = /^新規上場\s+[0-9A-Z]{4}\s+/u.test(event.display_title || event.headline || "");

  // rawSegments が変わった時だけ統合キー計算を実行（再描画のたびには走らない）
  const segmentViewData = useMemo(() => buildSegmentViewData(rawSegments), [rawSegments]);

  useEffect(() => {
    let active = true;
    setEvent(initialEvent);
    
    // 足りないフィールド（一覧の軽量化で省略されたもの）があれば取得
    if (initialEvent.summary === undefined || initialEvent.formatted_message === undefined) {
      fetchCachedEventDetail(supabaseRef.current, initialEvent, userId)
        .then((data) => {
          if (active && data) {
            setEvent(prev => ({ ...prev, ...data }));
          }
        }).catch(err => { if (active) console.error("Failed to load event detail:", err); });
    }
    
    setComments([]);
    fetchComments(supabaseRef.current, initialEvent.id)
      .then(data => { if (active) setComments(data); })
      .catch(err => { if (active) console.error("Failed to load comments:", err); });
    setShowRaw(false);
    setRawSegments([]);
    // earnings / forecast イベントのみセグメント取得
    const cat = getDisplayCategory(initialEvent.event_type, initialEvent.headline);
    setSegLoading(false);
    if (cat === "earnings" || cat === "forecast") {
      setSegLoading(true);
      // raw_payload から period / quarter を取得（なければ null で最新を取得）
      const payload = initialEvent.raw_payload as Record<string, unknown>;
      const period = (payload?.period ?? payload?.fiscal_year_end ?? null) as string | null;
      const quarter = (payload?.quarter ?? null) as string | null;
      fetchSegmentFinancials(supabaseRef.current, initialEvent.ticker, period, quarter)
        .then((rows) => { if (active) setRawSegments(rows); })
        .catch(() => { if (active) setRawSegments([]); })
        .finally(() => { if (active) setSegLoading(false); });
    }
    return () => { active = false; };
  }, [initialEvent, userId]);

  const handleToggleRead = async () => {
    try {
      if (event.is_read) {
        await markAsUnread(supabaseRef.current, event.id, userId);
      } else {
        await markAsRead(supabaseRef.current, event.id, userId);
      }
      onUpdate({ ...event, is_read: !event.is_read });
    } catch (err) {
      console.error("Failed to toggle read:", err);
    }
  };

  const handleToggleStar = async () => {
    try {
      await toggleStar(supabaseRef.current, event.id, userId, event.is_starred);
      onUpdate({ ...event, is_starred: !event.is_starred });
    } catch (err) {
      console.error("Failed to toggle star:", err);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    setSubmitting(true);
    try {
      await addComment(supabaseRef.current, event.id, userId, newComment.trim());
      setNewComment("");
      const updatedComments = await fetchComments(supabaseRef.current, event.id);
      setComments(updatedComments);
      onUpdate({ ...event, comments_count: comments.length + 1 });
    } catch (err) {
      console.error("Failed to add comment:", err);
    } finally {
      setSubmitting(false);
    }
  };

  const displayCat = getDisplayCategory(event.event_type, event.headline);
  const badge = EVENT_TYPE_CONFIG[displayCat] || {
    label: "その他",
    emoji: "📄",
  };
  const subtypeLabel = event.event_subtype
    ? (EVENT_SUBTYPE_LABELS[event.event_subtype] ?? event.event_subtype)
    : "";

  const formatDateTime = (dt: string | null) => {
    if (!dt) return "—";
    const d = new Date(dt);
    return d.toLocaleString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatCommentTime = (dt: string) => {
    const d = new Date(dt);
    const MM = String(d.getMonth() + 1).padStart(2, "0");
    const DD = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${MM}/${DD} ${hh}:${mm}`;
  };

  // formatted_message → display_title+display_summary フォールバック
  let mainMessage = event.formatted_message?.trim()
    ? event.formatted_message
    : [event.display_title, event.display_summary]
        .filter((s) => s?.trim())
        .join("\n")
      || event.headline
      || "";
  if (buybackCard) {
    mainMessage = [event.headline, buybackCard.sharesLine, buybackCard.provenance].filter(Boolean).join("\n");
  }

  // 指標行なし(改行なし) → headline をメイン本文に統合
  const isShort = !mainMessage.includes("\n");
  if (
    isShort &&
    event.headline?.trim() &&
    !mainMessage.includes(event.headline.trim())
  ) {
    mainMessage = mainMessage + "\n" + event.headline;
  }
  const forecastEps = event.event_type === "forecast" ? getForecastEpsPresentation(event) : null;
  if (forecastEps?.lines.length) {
    const storedSummary = event.formatted_message?.trim() || event.display_summary?.trim() || "";
    const machineSummary = /^(?:upward|downward|difference|neutral|undecided)\s+20\d{2}年(?:[1-9]|1[0-2])月期(?:\s+(?:第[1-4]四半期|中間期|上期|通期))?$/.test(storedSummary);
    const heading = event.headline?.trim() || (machineSummary ? event.display_title?.trim() : mainMessage.split("\n")[0]?.trim()) || "";
    const messageLines = machineSummary ? [] : mainMessage.trim().split("\n");
    if (messageLines[0]?.trim() === heading) messageLines.shift();
    if (messageLines[messageLines.length - 1]?.trim() === heading) messageLines.pop();
    const tail = messageLines.join("\n").trim();
    mainMessage = [heading, ...forecastEps.lines, tail].filter(Boolean).join("\n");
  }

  return (
    <div className="detail-panel">
      {/* Main message: Discord と同一内容 */}
      <div className="detail-main-message">{event.event_type === "earnings" ? spaceEarningsReasonItems(mainMessage) : mainMessage}</div>

      {/* Meta info */}
      <div className="detail-meta">
        <span className="detail-meta-label">種別</span>
        <span className="detail-meta-value">
          {badge.emoji} {event.event_type === "dividend" ? getDividendCompositeLabel(event) : badge.label}
          {event.event_type !== "dividend" && subtypeLabel && ` (${subtypeLabel})`}
        </span>

        <span className="detail-meta-label">ティッカー</span>
        <span className="detail-meta-value" style={{ fontFamily: "var(--font-mono)" }}>
          {event.ticker}
        </span>

        <span className="detail-meta-label">会社名</span>
        <span className="detail-meta-value">{event.company_name}</span>

        <span className="detail-meta-label">検知日時</span>
        <span className="detail-meta-value">{formatDateTime(event.detected_at)}</span>

        <span className="detail-meta-label">{isCompanyIrEvent(event.event_type) ? "公開日" : "開示日時"}</span>
        <span className="detail-meta-value">{isCompanyIrEvent(event.event_type)
          ? companyIrPublicationLabel(event.disclosed_at) : formatDateTime(event.disclosed_at)}</span>

        <span className="detail-meta-label">優先度</span>
        <span className="detail-meta-value">Rank {event.priority_rank}</span>
      </div>

      {/* Action buttons */}
      <div className="detail-actions">
        <button
          className={`detail-action-btn ${event.is_read ? "" : "active"}`}
          onClick={handleToggleRead}
        >
          {event.is_read ? "📖 既読" : "📩 未読"}
          {" — "}
          {event.is_read ? "未読に戻す" : "既読にする"}
        </button>
        <button
          className={`detail-action-btn ${event.is_starred ? "active" : ""}`}
          onClick={handleToggleStar}
        >
          {event.is_starred ? "⭐ スター済" : "☆ スター"}
        </button>
      </div>

      {/* Source links */}
      {(sourceLink || pdfLink) && (
        <div className="detail-links">
          {sourceLink && (
            <a
              href={sourceLink}
              target="_blank"
              rel="noopener noreferrer"
              className="detail-link"
            >
              🔗 原文
            </a>
          )}
          {pdfLink && (
            <a
              href={pdfLink}
              target="_blank"
              rel="noopener noreferrer"
              className="detail-link"
            >
              📄 PDF
            </a>
          )}
        </div>
      )}
      {buybackCard?.sourceUrl && (
        <div className="detail-links">
          <a href={buybackCard.sourceUrl} target="_blank" rel="noopener noreferrer" className="detail-link">📄 分母の会社公表値</a>
          {buybackCard.adjustmentUrl && <a href={buybackCard.adjustmentUrl} target="_blank" rel="noopener noreferrer" className="detail-link">📄 累計取得株数の開示</a>}
        </div>
      )}

      {isIpoListing && <IpoAnalysisPanel eventId={event.id} supabase={supabaseRef.current} />}

      {getDisplayCategory(event.event_type, event.headline) === "forecast" && <ForecastReason event={event} />}

      {/* Segment financials */}
      {(() => {
        const cat = getDisplayCategory(event.event_type, event.headline);
        if (cat !== "earnings" && cat !== "forecast") return null;
        return (
          <div className="segment-section">
            <div className="segment-title">📊 セグメント業績</div>
            {segLoading ? (
              <div className="segment-empty">読み込み中...</div>
            ) : segmentViewData.length === 0 ? (
              <div className="segment-empty">セグメント業績なし</div>
            ) : (
              <table className="segment-table">
                <thead>
                  <tr>
                    <th>セグメント</th>
                    <th>売上高 (百万円)</th>
                    <th>営業利益 (百万円)</th>
                    <th>利益率</th>
                  </tr>
                </thead>
                <tbody>
                  {segmentViewData.map((row) => {
                    const margin =
                      row.segment_sales && row.segment_profit && row.segment_sales !== 0
                        ? ((row.segment_profit / row.segment_sales) * 100).toFixed(1) + "%"
                        : "—";
                    return (
                      <tr key={row.display_key}>
                        <td>{row.display_name}</td>
                        <td>{row.segment_sales != null ? row.segment_sales.toLocaleString() : "—"}</td>
                        <td>{row.segment_profit != null ? row.segment_profit.toLocaleString() : "—"}</td>
                        <td>{margin}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        );
      })()}

      {/* Order Data */}
      {(() => {
        const isOrderEvent = isEdinetOrderEvent(event.event_type);
        if (!isOrderEvent) return null;
        
        const ext = (event.raw_payload as Record<string, unknown>)?.extracted as Record<string, unknown> | undefined;
        if (!ext) return null;

        const isPartial = event.event_type === "edinet_order_partial";
        const orRaw = ext.orders_received;
        const obRaw = ext.order_backlog;
        
        const fmtVal = (val: unknown) => {
          if (val == null) return "未開示";
          return `${Number(val).toLocaleString()}百万円`;
        };

        const reviewLabel = ext.review_label as string | undefined;

        return (
          <div className="segment-section" style={{ marginTop: "16px" }}>
            <div className="segment-title">🏢 受注実績・受注残高</div>
            {isPartial && (
              <div style={{ marginBottom: "8px", display: "flex", gap: "8px" }}>
                <span className="alert-badge" style={{ backgroundColor: "#fef08a", color: "#854d0e" }}>
                  片側のみ
                </span>
                {reviewLabel && (
                  <span className="alert-badge" style={{ backgroundColor: "#fef08a", color: "#854d0e" }}>
                    {reviewLabel}
                  </span>
                )}
                {ext.classification === "PARTIAL_METRIC_REVIEW_CAUTION" && (
                  <span className="alert-badge" style={{ backgroundColor: "#fecaca", color: "#991b1b" }}>
                    要確認
                  </span>
                )}
              </div>
            )}
            {(ext.classification === "PARTIAL_METRIC_REVIEW_CAUTION" && typeof ext.notes === "string" && ext.notes) ? (
              <div style={{ fontSize: "0.85rem", color: "#b91c1c", marginBottom: "8px" }}>
                {ext.notes}
              </div>
            ) : null}
            <table className="segment-table">
              <thead>
                <tr>
                  <th>受注高</th>
                  <th>受注残高</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{fmtVal(orRaw)}</td>
                  <td>{fmtVal(obRaw)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })()}

      {/* Comments */}
      <div className="comments-section">
        <div className="comments-title">💬 コメント ({comments.length})</div>
        {comments.map((c) => (
          <div key={c.id} className="comment-item">
            <div className="comment-header">
              <span className="comment-user">{c.user_id.slice(0, 8)}</span>
              <span className="comment-time">
                {formatCommentTime(c.created_at)}
              </span>
            </div>
            <div className="comment-text">{c.comment}</div>
          </div>
        ))}
        <form className="comment-form" onSubmit={handleSubmitComment}>
          <input
            type="text"
            className="comment-input"
            placeholder="コメントを入力..."
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
          />
          <button
            type="submit"
            className="comment-submit"
            disabled={submitting || !newComment.trim()}
          >
            送信
          </button>
        </form>
      </div>

      {/* Raw Payload toggle */}
      <button
        className="raw-toggle"
        onClick={() => setShowRaw(!showRaw)}
      >
        {showRaw ? "▼ Raw payload を隠す" : "▶ Raw payload を表示"}
      </button>
      {showRaw && (
        <pre className="raw-payload">
          {JSON.stringify(event.raw_payload, null, 2)}
        </pre>
      )}
    </div>
  );
}
