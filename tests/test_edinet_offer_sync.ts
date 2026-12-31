import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { syncOffers } from "../lib/edinet/monitor";

test("TOB bootstrap batches affected tickers, clears removed cases and preserves issuer boundaries", async () => {
  const rows = Array.from({ length: 18 }, (_, n) => ({
    ticker: String(4000 + n),
    company_name: "対象" + n,
    headline: "買付者" + n + "による当社株式の公開買付け開始予定に関するお知らせ",
    disclosed_at: "2026-07-01T01:00:00Z",
    pdf_url: "https://www.release.tdnet.info/inbs/" + n + ".pdf",
  }));
  let scans = 0;
  let patches = 0;
  const db = createClient("https://isolated.supabase.co", "isolated", {
    global: {
      fetch: async (input, options) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/tdnet_events")) return Response.json(rows);
        if (url.pathname.endsWith("/edinet_events")) {
          scans++;
          const tickers = url.searchParams.get("ticker")!.slice(4, -1).split(",").sort();
          assert.deepEqual(tickers, [...rows.map((r) => r.ticker), "4999"]);
          return Response.json(
            ["4000", "4017", "4999"].map((ticker) => ({
              ticker,
              id: ticker,
              payload: { kind: "large", entry: "2026-06-30" },
            })),
          );
        }
        assert.ok(url.pathname.endsWith("/rpc/edinet_reclassify"));
        patches++;
        const { changes } = JSON.parse(String(options?.body));
        assert.equal(changes.length, 3);
        assert.equal(changes[0].tob[0].buyer, "買付者0");
        assert.equal(changes[1].tob[0].buyer, "買付者17");
        assert.deepEqual(changes[2].tob, []);
        return new Response(null, { status: 204 });
      },
    },
  });
  const current = await syncOffers(
    db,
    "lease",
    [
      {
        ticker: "4999",
        buyer: "旧案件",
        url: "https://www.release.tdnet.info/inbs/old.pdf",
        state: "開始",
        at: "2026-01-01T00:00:00Z",
      },
    ],
    Infinity,
  );
  assert.equal(current.length, 18);
  await syncOffers(db, "lease", current, Infinity);
  assert.deepEqual([scans, patches], [1, 1]);
});
