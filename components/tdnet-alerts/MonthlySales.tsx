"use client";

import React, { useEffect, useState } from "react";
import type { SalesPoint } from "@/lib/tdnet-alerts/monthly-sales";

const requests = new Map<string, { expires: number; promise: Promise<SalesPoint[]> }>();

// The virtual list unmounts cards on scroll. Share in-flight work across remounts.
function load(id: string) {
  const cached = requests.get(id);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const promise = fetch("/api/monthly-sales?id=" + encodeURIComponent(id), {
    signal: AbortSignal.timeout(30000), cache:"no-store",
  }).then(async response => {
    if (!response.ok) throw new Error("monthly data unavailable");
    const { points } = await response.json();
    return Array.isArray(points) ? points as SalesPoint[] : [];
  });
  if (requests.size >= 200) requests.delete(requests.keys().next().value!);
  requests.set(id, {expires:Date.now()+600000, promise});
  promise.catch(() => requests.delete(id));
  return promise;
}

export function SalesLine({ points }: { points: SalesPoint[] }) {
  if (points.length !== 4 || points[3].ratio == null) return null;
  const total = points[3].metric === "total-yoy";
  return <div className="monthly-sales">
    <span>{total ? "売上合計" : "全店売上"}<br />{total ? "単月YoY" : "前年同月比"}</span>
    {points.map(({period,ratio}) => <span key={period} title={period}>
      {Number(period.slice(5))}月
      <strong>{ratio == null ? "—" : ratio.toLocaleString("ja-JP", {
        minimumFractionDigits:total ? 0 : 1, maximumFractionDigits:2, signDisplay:total ? "exceptZero" : "auto",
      }) + "%"}</strong>
    </span>)}
  </div>;
}

export default function MonthlySales({ id }: { id: string }) {
  const [points, setPoints] = useState<SalesPoint[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      load(id).then(data => { if (active) setPoints(data); })
        .catch(() => { if (active) setFailed(true); });
    },120);
    return () => { active = false; clearTimeout(timer); };
  },[id,attempt]);
  if (failed) return <button type="button" className="action-btn" onClick={event => {
    event.stopPropagation(); setFailed(false); setAttempt(n=>n+1);
  }}>月次売上の取得を再試行</button>;
  return <SalesLine points={points} />;
}
