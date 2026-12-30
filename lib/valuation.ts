import type { CorporateActionRecord, MarketDataRecord, PerShareRecord, ValuationMetrics } from "@/types/market-data";
import { cumulativeShareBasisFactor } from "./per-share-adjustment";

// Valuation Metrics — API側で都度計算
// 予想PER: market_data.close ÷ price-date basisへ正規化したforecast_eps
// 実績EPSへのフォールバックは行わない（表示意味の統一）
// ============================================================

/**
 * バリュエーション指標を計算する。
 *
 * ルール:
 * - PER: 予想EPSのみ使用。forecast_eps <= 0 or null なら PER = null（"—" 表示）。
 *         実績EPSへのフォールバックは行わない。
 * - PER/配当利回り: 最新年度の最新開示を使用し、古い期初FY予想へ戻らない。
 * - PBR: 最新の非null実績BPS。bps <= 0 なら null。
 * - 株式分割等: 予想EPSが将来basisを先取りした係数と、開示日の翌日から
 *   株価基準日までの adj_factor を累積し、raw close と株式基準を揃える。
 * - 時価総額: market_data の値のみを使用 (price-date basisで算出済み)。
 *   shares の corporate-action basis をブラウザでは再現できないため、
 *   market_cap が null の場合に不正確な fallback 計算は行わない。
 */
export function calculateValuation(
    market: MarketDataRecord | null,
    perShareRows: PerShareRecord[],
    corporateActions: CorporateActionRecord[] = [],
): ValuationMetrics {
    const empty: ValuationMetrics = {
        stock_price: null,
        market_cap: null,
        per: null,
        pbr: null,
        div_yield: null,
        price_date: null,
        price_source: null,
        eps_used: null,
        eps_basis: null,
        raw_forecast_eps: null,
        forecast_eps_basis_factor: null,
        split_factor_applied: null,
        bps_used: null,
        dividend_used: null,
        dividend_basis: null,
        forecast_period: null,
        forecast_disclosed_date: null,
        bps_period: null,
    };

    if (!market || market.close === null) return empty;

    const price = market.close;
    const priceDate = market.date;

    const rowDate = (row: PerShareRecord) => row.disclosed_date ?? "";
    const newestFirst = (a: PerShareRecord, b: PerShareRecord) =>
        rowDate(b).localeCompare(rowDate(a)) || b.period.localeCompare(a.period);
    const latestPeriod = perShareRows.reduce<string | null>(
        (latest, row) => latest === null || row.period > latest ? row.period : latest,
        null,
    );
    // Forecasts are point-in-time facts.  A generated FY row is the initial
    // forecast, not a reason to ignore a newer 1Q/2Q/3Q revision.
    const primary = latestPeriod === null
        ? null
        : [...perShareRows]
            .filter((row) => row.period === latestPeriod)
            .sort(newestFirst)[0] ?? null;

    if (!primary) {
        return {
            ...empty,
            stock_price: price,
            market_cap: market.market_cap,
            price_date: priceDate,
            price_source: market.source ?? null,
        };
    }

    // Keep the raw action list here. Display-only verification is a separate policy.
    const adjustmentFor = (disclosedDate: string | null) =>
        cumulativeShareBasisFactor(disclosedDate, priceDate, corporateActions);

    // EPS: 最新年度・最新開示の会社予想のみ（実績へのフォールバック禁止）
    let epsUsed: number | null = null;
    let epsBasis: "forecast" | null = null;
    let epsNormalizationFactor: number | null = null;
    if (primary.forecast_eps !== null && primary.forecast_eps > 0) {
        const disclosedBasisFactor =
            Number.isFinite(primary.forecast_eps_basis_factor) &&
            primary.forecast_eps_basis_factor > 0
                ? primary.forecast_eps_basis_factor
                : 1;
        epsNormalizationFactor =
            disclosedBasisFactor * adjustmentFor(primary.disclosed_date);
        epsUsed = primary.forecast_eps * epsNormalizationFactor;
        epsBasis = "forecast";
    }
    // forecast_eps が null/0以下の場合 → PER = null → UI は "—" 表示

    // BPS: 最新の利用可能な実績。予想専用FY行の null は使わない。
    const bpsRow = [...perShareRows]
        .filter((row) => row.bps !== null && row.bps > 0)
        .sort(newestFirst)[0] ?? null;
    const bpsUsed = bpsRow?.bps !== null && bpsRow?.bps !== undefined
        ? bpsRow.bps * adjustmentFor(bpsRow.disclosed_date)
        : null;

    // 配当: 予想 → 実績
    let dividendUsed: number | null = null;
    let dividendBasis: "forecast" | "actual" | null = null;
    if (
        primary.forecast_dividend_annual !== null &&
        primary.forecast_dividend_annual >= 0
    ) {
        dividendUsed = primary.forecast_dividend_annual * adjustmentFor(primary.disclosed_date);
        dividendBasis = "forecast";
    } else if (
        primary.dividend_annual !== null &&
        primary.dividend_annual >= 0
    ) {
        dividendUsed = primary.dividend_annual * adjustmentFor(primary.disclosed_date);
        dividendBasis = "actual";
    }

    // PER
    const per =
        epsUsed !== null && epsUsed > 0
            ? Math.round((price / epsUsed) * 100) / 100
            : null;

    // PBR
    const pbr =
        bpsUsed !== null && bpsUsed > 0
            ? Math.round((price / bpsUsed) * 100) / 100
            : null;

    // 配当利回り
    const divYield =
        price > 0 && dividendUsed !== null && dividendUsed >= 0
            ? Math.round((dividendUsed / price) * 100 * 100) / 100
            : null;

    return {
        stock_price: price,
        market_cap: market.market_cap,
        per,
        pbr,
        div_yield: divYield,
        price_date: priceDate,
        price_source: market.source ?? null,
        eps_used: epsUsed,
        eps_basis: epsBasis,
        raw_forecast_eps: primary.forecast_eps,
        forecast_eps_basis_factor: primary.forecast_eps_basis_factor,
        split_factor_applied: epsNormalizationFactor,
        bps_used: bpsUsed,
        dividend_used: dividendUsed,
        dividend_basis: dividendBasis,
        forecast_period: primary.period,
        forecast_disclosed_date: primary.disclosed_date,
        bps_period: bpsRow?.period ?? null,
    };
}
