import path from "node:path";
export async function extractPages(data:Uint8Array,root=path.join(process.cwd(),"node_modules","pdfjs-dist")) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    cMapUrl: path.join(root,"cmaps") + "/",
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
    return { total: pdf.numPages, pages };
  } finally {
    await task.destroy();
  }
}
