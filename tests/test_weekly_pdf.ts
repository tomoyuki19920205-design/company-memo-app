import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { readWeeklyPdf } from "../lib/weekly-pdf";

const pdf = Buffer.from("%PDF-1.7\n" + "x".repeat(805000) + "\n%%EOF");
const issue = {
    issue_date: "2027-01-02", published_at: "2027-01-02T14:00:00Z",
    page_count: 42, sector_count: 33, byte_count: pdf.length,
    part_count: Math.ceil(pdf.length / 196608),
    sha256_hex: createHash("sha256").update(pdf).digest("hex"),
};
const parts = Array.from({ length: issue.part_count }, (_, i) => ({
    part_no: i, data_b64: pdf.subarray(i * 196608, (i + 1) * 196608).toString("base64"),
}));
const read = async (date: string, start: number, end: number) => {
    assert.equal(date, issue.issue_date);
    return parts.slice(start, end);
};

test("weekly PDF reconstructs ordered batches for one issue", async () => {
    const blob = await readWeeklyPdf(issue, read);
    assert.equal(blob.type, "application/pdf");
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), pdf);
});
test("incomplete issues and oversized files fail before fetching data", async () => {
    await assert.rejects(readWeeklyPdf({ ...issue, sector_count: 32 }, read), /合本情報/);
    await assert.rejects(readWeeklyPdf({ ...issue, part_count: 513, byte_count: 513 * 196608 }, read), /合本情報/);
});
test("only the December 26 second volume may contain 20 sectors", async () => {
    const volume = { ...issue, issue_date: "2026-12-26", sector_count: 20 };
    const blob = await readWeeklyPdf(volume, async (date, start, end) => {
        assert.equal(date, volume.issue_date);
        return parts.slice(start, end);
    });
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), pdf);
    await assert.rejects(readWeeklyPdf({ ...issue, sector_count: 20 }, read), /合本情報/);
    await assert.rejects(readWeeklyPdf({ ...volume, sector_count: 19 }, read), /合本情報/);
});
test("missing, reordered and unauthorized parts never produce a download", async () => {
    await assert.rejects(readWeeklyPdf(issue, async () => []), /取得/);
    await assert.rejects(readWeeklyPdf(issue, async () => parts.slice(0, 4).reverse()), /一部/);
    await assert.rejects(readWeeklyPdf(issue, async (date, start, end) => start ? [] : read(date, start, end)), /取得/);
});
test("integrity mismatch prevents download", async () => {
    await assert.rejects(readWeeklyPdf({ ...issue, sha256_hex: "0".repeat(64) }, read), /整合性/);
});
