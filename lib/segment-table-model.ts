import type { SegmentRecord } from "@/types/segment";
import { segmentProfitLabel, segmentSalesLabel, segmentComparisonReason } from "@/lib/segment-profit";
import { normalizeSegmentDisplayKey, pickSegmentDisplayName } from "@/lib/segment-normalize";
import { buildSegmentColumnUnion, buildSegmentValueMap, hasDisplayableSegmentValue, createSegmentIdentityResolver } from "@/lib/segment-column-union";

// ============================================================
// セグメント結合情報
// ============================================================
interface SegmentColumnDef {
    display_key: string;  // 正規化キー (英日重複排除用)
    segmentName: string;  // 表示名 (日本語優先)
    salesKey: string;
    profitKey: string;
    profitLabel: string;
    salesLabel: string;
}

/** 前四半期の定義 (Q単体計算用) */
const SEG_PREV_QUARTER: Record<string, string | null> = {
    "1Q": null,
    "2Q": "1Q",
    "3Q": "2Q",
    "FY": "3Q",
};

export function buildSegmentInfo(
    segments: SegmentRecord[],
    opts: { disableSemanticMerge?: boolean } = {}
) {
    // ダミーセグメント（「売上」「利益」等で sales=0, profit=0 のみ）を除外
    const DUMMY_NAMES = new Set(["売上", "利益", "#VALUE!", "0", "月次売上", "累計", "ＧＰ"]);

    // ダミー除外のみ。null値行も含め全期間の名前を収集することで
    // 言語が期をまたぐケース（FY=英語、2Q=日本語）でも日本語優先ラベルになる
    const allSegments = segments.filter(
        (seg) =>
            seg.segment_name &&
            !DUMMY_NAMES.has(seg.segment_name) &&
            !seg.segment_name.startsWith("UNKNOWN_"),
    );

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // segmentColumns の基準: source グループごとに最新 FY period を求め合算
    //
    // 変更理由:
    //   全体の最新 FY を基準にすると、Allタブ等で複数 source が混在する場合に
    //   他 source の最新 FY セグメントが列定義に入らなくなる。
    //   例) TDNET 最新FY=2026-03-31 / EDINET 最新FY=2025-03-31 のとき、
    //       全体最新FY=2026-03-31 を基準にすると 2025FY EDINET 日本語列が欠落する。
    //   → source 別に最新FY を求め、各 source の最新FY セグメントを合算する。
    //
    // 単一 source (TDNET/EDINET タブ) の場合は従来と同一の動作になる。
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    const referenceSegments = (() => {
        const uniqueSources = Array.from(
            new Set(allSegments.map((s) => s.source).filter((src): src is string => Boolean(src)))
        );
        if (uniqueSources.length === 0) {
            // source なし: 従来通り全体最新 FY period 基準
            const latestFY = allSegments
                .filter((s) => s.quarter === "FY")
                .reduce((max, s) => (s.period > max ? s.period : max), "");
            const refP = latestFY || allSegments.reduce((max, s) => (s.period > max ? s.period : max), "");
            return allSegments.filter((s) => s.period === refP && (latestFY ? s.quarter === "FY" : true));
        }
        // source 別に最新 FY period を求め、各 source の最新 FY セグメントを収集して重複排除
        const seenKeys = new Set<string>();
        const result: SegmentRecord[] = [];
        for (const src of uniqueSources) {
            const srcSegs = allSegments.filter((s) => s.source === src);
            const srcFY = srcSegs.filter((s) => s.quarter === "FY");
            const latestFYForSrc = srcFY.reduce((max, s) => (s.period > max ? s.period : max), "");
            const refPeriodForSrc = latestFYForSrc ||
                srcSegs.reduce((max, s) => (s.period > max ? s.period : max), "");
            for (const seg of srcSegs) {
                if (
                    seg.period === refPeriodForSrc &&
                    (latestFYForSrc ? seg.quarter === "FY" : true)
                ) {
                    const dedupeKey = `${seg.period}|${seg.quarter}|${seg.segment_name}`;
                    if (!seenKeys.has(dedupeKey)) {
                        seenKeys.add(dedupeKey);
                        result.push(seg);
                    }
                }
            }
        }
        return result;
    })();

    // A substring or translated keyword is not evidence of the same business.
    // Preserve exact normalized source identities across all source tabs.
    const resolveDk = createSegmentIdentityResolver(allSegments, normalizeSegmentDisplayKey);

    // 最新FYの既存列順を維持しつつ、正式API winnerに存在する過年度segmentを
    // 決定論的に右側へ追加する。identity解決はresolveDkへ集約し、同一identityの
    // aliasは1列、別identityは名前の近さだけで統合しない。
    const columnGroups = buildSegmentColumnUnion(
        allSegments,
        referenceSegments,
        resolveDk,
    );

    const filtered = segments.filter((seg) => {
        if (!seg.segment_name) return false;
        if (DUMMY_NAMES.has(seg.segment_name)) return false;
        if (seg.segment_name.startsWith("UNKNOWN_")) return false;
        if (!hasDisplayableSegmentValue(seg.segment_sales, seg.segment_profit)) return false;
        return true;
    });


    const segmentColumns: SegmentColumnDef[] = columnGroups.map(({ displayKey, names }) => ({
        display_key: displayKey,
        segmentName: pickSegmentDisplayName(names),
        salesKey: `seg:${displayKey}:sales`,
        profitKey: `seg:${displayKey}:profit`,
        salesLabel: segmentSalesLabel(allSegments.filter(s => resolveDk(s.segment_name, s) === displayKey)
            .sort((a, b) => b.period.localeCompare(a.period))[0]?.sales_basis),
        profitLabel: segmentProfitLabel(allSegments.filter(s => resolveDk(s.segment_name, s) === displayKey)
            .sort((a, b) => b.period.localeCompare(a.period))[0]?.profit_basis),
    }));

    // 累計用 segmentMap: key = "period|quarter"
    const segmentMap = buildSegmentValueMap(
        filtered,
        segmentColumns,
        resolveDk,
    );

    // Q単体用 segmentQMap: key = "period|quarter"
    // 1Q: 累計そのまま, 2Q: 2Q累計-1Q累計, 3Q: 3Q累計-2Q累計, FY: FY累計-3Q累計
    const segmentQMap = new Map<string, Record<string, number | null>>();
    const segmentQReasons = new Map<string, string>();
    const metadata = new Map(filtered.map(s => [
        `${s.period}|${s.quarter}|${resolveDk(s.segment_name, s)}`, s,
    ]));
    // periodごとにグルーピングして差分計算
    const periodSet = new Set<string>();
    for (const seg of filtered) {
        periodSet.add(seg.period);
    }
    for (const period of periodSet) {
        for (const q of ["1Q", "2Q", "3Q", "FY"]) {
            const curKey = `${period}|${q}`;
            const curData = segmentMap.get(curKey);
            if (!curData) continue;

            const prevQ = SEG_PREV_QUARTER[q];
            const qRow: Record<string, number | null> = {};

            for (const col of segmentColumns) {
                const curSales = curData[col.salesKey] ?? null;
                const curProfit = curData[col.profitKey] ?? null;

                if (prevQ === null) {
                    // 1Q: 累計 = 単体
                    qRow[col.salesKey] = curSales;
                    qRow[col.profitKey] = curProfit;
                    if (curSales === null) segmentQReasons.set(`${curKey}|${col.salesKey}`, "当四半期の売上値が未取得");
                    if (curProfit === null) segmentQReasons.set(`${curKey}|${col.profitKey}`, "当四半期の利益値が未取得");
                } else {
                    const prevKey = `${period}|${prevQ}`;
                    const prevData = segmentMap.get(prevKey);
                    const prevSales = prevData?.[col.salesKey] ?? null;
                    const prevProfit = prevData?.[col.profitKey] ?? null;

                    if (prevData === undefined) {
                        // 前四半期がなければ単独四半期を計算しない。
                        qRow[col.salesKey] = null;
                        qRow[col.profitKey] = null;
                        segmentQReasons.set(`${curKey}|${col.salesKey}`, "前四半期の累計値が未取得");
                        segmentQReasons.set(`${curKey}|${col.profitKey}`, "前四半期の累計値が未取得");
                    } else {
                        // 前四半期データあり: 差分計算
                        const currentMeta = metadata.get(`${curKey}|${col.display_key}`);
                        const previousMeta = metadata.get(`${prevKey}|${col.display_key}`);
                        const salesReason = segmentComparisonReason(currentMeta, previousMeta, "sales");
                        const reason = segmentComparisonReason(currentMeta, previousMeta, "profit");
                        qRow[col.salesKey] = salesReason === null && curSales !== null && prevSales !== null ? curSales - prevSales : null;
                        qRow[col.profitKey] = reason === null && curProfit !== null && prevProfit !== null ? curProfit - prevProfit : null;
                        if (qRow[col.salesKey] === null) segmentQReasons.set(`${curKey}|${col.salesKey}`, salesReason ?? (curSales === null ? "当四半期の売上累計値が未取得" : "前四半期の売上累計値が未取得"));
                        if (qRow[col.profitKey] === null) segmentQReasons.set(`${curKey}|${col.profitKey}`, reason ?? (curProfit === null ? "当四半期の利益累計値が未取得" : "前四半期の利益累計値が未取得"));
                    }
                }
            }
            segmentQMap.set(curKey, qRow);
        }
    }


    // Per-cell source tracking: build from SegmentRecord._salesSource / _profitSource
    // Key: "period|quarter|seg:name:sales" or "period|quarter|seg:name:profit"
    const sourceMap = new Map<string, string>();
    for (const seg of segments) {
        const key = `${seg.period}|${seg.quarter}`;
        const col2 = (() => {
            const dk = resolveDk(seg.segment_name, seg);
            return segmentColumns.find((c) => c.salesKey === `seg:${dk}:sales`);
        })();
        if (col2) {
            if (seg._salesSource) sourceMap.set(`${key}|${col2.salesKey}`, seg._salesSource);
            if (seg._profitSource) sourceMap.set(`${key}|${col2.profitKey}`, seg._profitSource);
        }
    }

    const segmentLabels = new Map<string, string>();
    for (const seg of filtered) {
        const prefix = `${seg.period}|${seg.quarter}|seg:${resolveDk(seg.segment_name, seg)}`;
        const scope = seg.accounting_scope === "non_consolidated" ? " / 非連結" : seg.accounting_scope === "consolidated" ? " / 連結" : "";
        segmentLabels.set(`${prefix}:sales`, segmentSalesLabel(seg.sales_basis) + (seg.sales_label ? ` / 原表: ${seg.sales_label}` : "") + scope);
        segmentLabels.set(`${prefix}:profit`, segmentProfitLabel(seg.profit_basis) + (seg.profit_label ? ` / 原表: ${seg.profit_label}` : "") + scope);
    }
    return { segmentColumns, segmentMap, segmentQMap, segmentQReasons, sourceMap, segmentLabels };
}
