import path from "node:path";
import { extractSales, type Box } from "./monthly-sales";

export async function parseMonthlyPdf(bytes: Uint8Array, title: string, date: string, ticker?: string) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    cMapUrl: path.join(process.cwd(),"node_modules","pdfjs-dist","cmaps") + "/", cMapPacked: true,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    for (let i=1; i<=Math.min(pdf.numPages,3); i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const boxes: Box[] = [];
      for (const item of content.items) {
        if ("str" in item && item.str.trim()) boxes.push({
          text:item.str, x:item.transform[4], y:page.view[3]-item.transform[5], width:item.width,
        });
      }
      const result = extractSales(boxes, title, date, ticker);
      if (result.length) return result;
    }
    return [];
  } finally { await task.destroy(); }
}
