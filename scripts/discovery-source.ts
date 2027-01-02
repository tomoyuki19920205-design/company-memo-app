import { documentUrls, download } from "../lib/tdnet-alerts/monthly-source";
import { hash } from "../lib/discovery/reader";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";

const dir = "scratch/discovery/reading";
// The only inputs are a public ticker and a URL returned by the Viewer queue.
// Capture each PDF once. No server credentials, AI API or database access.
export async function capture(ticker: string, url: string) {
  const urls = documentUrls({ ticker, pdf_url: url, source_url: null, headline: "", disclosed_at: "" });
  if (!urls.length) throw Error("unsupported URL");
  let data: Uint8Array | undefined,
    actual = "";
  for (const u of urls) {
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
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    cMapUrl: path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps") + "/",
    cMapPacked: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 80) throw Error("scope");
    const pages = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const p = await pdf.getPage(page);
      const data = await p.getTextContent();
      const text = data.items
        .flatMap((i) => ("str" in i ? [i.str + (i.hasEOL ? "\n" : " ")] : []))
        .join("")
        .replace(/[ \t]+/g, " ")
        .replace(/\n +/g, "\n")
        .trim();
      pages.push({ page, chars: text.length, check: text.length < 40 || text.includes("�"), text });
      p.cleanup();
    }
    return { ticker, url: actual, digest, total: pdf.numPages, pages };
  } finally {
    await task.destroy();
  }
}
async function run(args: string[]) {
  if (args[0] === "pages") {
    const [, digest, start, end] = args;
    if (
      !/^[a-f0-9]{64}$/.test(digest) ||
      !(Number(start) > 0 && Number(end) >= Number(start) && Number(end) - Number(start) < 10)
    )
      throw Error("range");
    const data = JSON.parse(await readFile(path.join(dir, digest + ".json"), "utf8"));
    console.log(JSON.stringify(data.pages.slice(Number(start) - 1, Number(end))));
    return;
  }
  if (args.length < 2 || args.length > 8 || args.length % 2) throw Error("one to four public ticker URL pairs");
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < args.length; i += 2) {
    const ticker = args[i],
      url = args[i + 1];
    try {
      const data = await capture(ticker, url);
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
