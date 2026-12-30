export const PART_SIZE = 196608;
export type Part = { part_no: number; data_b64: string };

type Manifest = { issue_date: string; byte_count: number; part_count: number; sha256_hex: string };
type ReadParts = (date: string, start: number, end: number) => Promise<Part[]>;

// Called only after the issue-specific manifest and size checks.
export async function assemblePdf(
    { issue_date, byte_count, part_count, sha256_hex }: Manifest,
    read: ReadParts,
): Promise<Blob> {
    const bytes = new Uint8Array(byte_count);
    for (let start = 0; start < part_count; start += 4) {
        const end = Math.min(start + 4, part_count);
        const rows = await read(issue_date, start, end);
        if (rows.length !== end - start) throw new Error("PDFを取得できません");
        for (let i = start; i < end; i++) {
            const part = rows[i - start];
            const offset = i * PART_SIZE;
            const data = atob(part.data_b64);
            if (part.part_no !== i || data.length !== Math.min(PART_SIZE, byte_count - offset)) {
                throw new Error("PDFの一部が欠けています");
            }
            for (let j = 0; j < data.length; j++) bytes[offset + j] = data.charCodeAt(j);
        }
    }
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
    if (hex !== sha256_hex || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
        throw new Error("PDFの整合性を確認できません");
    }
    return new Blob([bytes], { type: "application/pdf" });
}
