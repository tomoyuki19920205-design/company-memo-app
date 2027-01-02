import {readPages} from "../lib/discovery/archive";
import { extractPages } from "../lib/discovery/extract-pdf";
import { documentUrls, download } from "../lib/tdnet-alerts/monthly-source";
import { hash } from "../lib/discovery/reader";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";

const dir = "scratch/discovery/reading";
// The only inputs are a public ticker and a URL returned by the Viewer queue.
// Capture each PDF once. No server credentials, AI API or database access.
export async function capture(ticker: string, url: string, revision?: string) {
  const urls = documentUrls({ ticker, pdf_url: url, source_url: null, headline: "", disclosed_at: "" });

  const local = revision ? await import("./ir-bulk/borrow").then(m => m.borrow(ticker,url,revision)).catch(()=>undefined) : undefined;
  if (!urls.length && !local) throw Error("unsupported URL");
  let data: Uint8Array | undefined = local?.data,
    actual = local ? url : "";
  for (const u of local ? [] : urls) {
    try {
      data = await download(u, "local-discovery");
      actual = u;
      break;
    } catch {
      continue;
    }
  }
  if (!data) throw Error("unavailable");
  const digest = hash(data);
  await writeFile(path.join(dir, digest + ".pdf"), data, { flag: "wx" }).catch((e) => {
    if (e.code !== "EEXIST") throw e;
  });
  if (hash(await readFile(path.join(dir, digest + ".pdf"))) !== digest) throw Error("cache mismatch");
  const parsed = await extractPages(data);
  if (local) {
    if (parsed.total !== local.total) throw Error("cache mismatch");
    local.receipt();
  }
  return { ticker, url: actual, digest, ...parsed, ...(local ? {localVerified:true} : {}) };
}
async function run(args: string[]) {
  if (args[0] === "pages") {
    const [, digest, start, end] = args;
    if (
      !/^[a-f0-9]{64}$/.test(digest) ||
      !(Number(start) > 0 && Number(end) >= Number(start) && Number(end) - Number(start) < 10)
    )
      throw Error("range");
    const data = JSON.parse(readPages(path.join(dir, digest + ".json")));
    console.log(JSON.stringify(data.pages.slice(Number(start) - 1, Number(end))));
    return;
  }
  const revision = args.length===4 && args[2]==="--revision" ? args[3] : undefined;
  if (revision) args=args.slice(0,2);
  if (args.length < 2 || args.length > 8 || args.length % 2) throw Error("one to four public ticker URL pairs");
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < args.length; i += 2) {
    const ticker = args[i],
      url = args[i + 1];
    try {
      const data = await capture(ticker, url, revision);
      const { pages, ...source } = data;
      const cache = path.join(dir, source.digest + ".json");
      const serialized = JSON.stringify({ pages });
      await writeFile(cache, serialized, { flag: "wx" }).catch(
        (e) => {
          if (e.code !== "EEXIST") throw e;
        },
      );
      if ((await readFile(cache, "utf8")) !== serialized) throw Error("cache mismatch");
      console.log(
        JSON.stringify({
          ...source,
          selection:await import("./ir-bulk/hint").then(m=>m.hint(ticker,source.digest)).catch(()=>undefined),
          needsVisual: pages.filter((p) => p.check).map((p) => p.page),
          characters: pages.reduce((a, p) => a + p.chars, 0),
        }),
      );
    } catch {
      console.log(JSON.stringify({ ticker, issue: "原典未取得または範囲外" }));
      process.exitCode = 1;
    }
  }
}
if (path.basename(process.argv[1] ?? "") === "discovery-source.ts") run(process.argv.slice(2)).catch(() => {
  console.error("原典を照合できません");
  process.exitCode = 1;
});
