import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { readMorningPdf } from "../lib/morning-pdf";
const pdf = Buffer.from("%PDF-1.7\n" + "x".repeat(805000) + "\n%%EOF");
const issue = {
    issue_date: "2026-12-28", published_at: "2026-12-27T23:00:00Z",
    page_count: 12, byte_count: pdf.length, part_count: Math.ceil(pdf.length / 196608),
    sha256_hex: createHash("sha256").update(pdf).digest("hex"),
};
const parts = Array.from({ length: issue.part_count }, (_, i) => ({
    part_no: i, data_b64: pdf.subarray(i * 196608, (i + 1) * 196608).toString("base64"),
}));
const read = async (date: string, start: number, end: number) => {
    assert.equal(date, issue.issue_date);
    return parts.slice(start, end);
};
test("morning PDF reconstructs an ordered multi-batch document", async () => {
    const blob = await readMorningPdf(issue, read);
    assert.equal(blob.type, "application/pdf");
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), pdf);
});
test("morning PDF rejects malformed and oversized manifests before fetching", async () => {
    const forbidden = async () => { assert.fail("should not fetch"); };
    await assert.rejects(readMorningPdf({...issue, part_count: 0}, forbidden), /朝刊PDF情報/);
    await assert.rejects(readMorningPdf({...issue, part_count: 513, byte_count: 513 * 196608}, forbidden), /朝刊PDF情報/);
    await assert.rejects(readMorningPdf({...issue, sha256_hex: "invalid"}, forbidden), /朝刊PDF情報/);
});
test("morning PDF rejects missing, reordered and unavailable parts", async () => {
    await assert.rejects(readMorningPdf(issue, async () => []), /取得/);
    await assert.rejects(readMorningPdf(issue, async () => parts.slice(0,4).reverse()), /一部/);
    await assert.rejects(readMorningPdf(issue, async (date,start,end) => start ? [] : read(date,start,end)), /取得/);
});
test("morning PDF rejects wrong hash", async () => {
    await assert.rejects(readMorningPdf({...issue,sha256_hex:"0".repeat(64)},read), /整合性/);
});
