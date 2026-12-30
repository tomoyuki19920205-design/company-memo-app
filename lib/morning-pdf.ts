import { assemblePdf, PART_SIZE, type Part } from "./pdf-parts";
import { createSupabaseBrowser } from "./supabase-browser";

export type MorningIssue = {
    issue_date: string;
    published_at: string;
    page_count: number;
    byte_count: number;
    part_count: number;
    sha256_hex: string;
};

export async function listMorningIssues(): Promise<MorningIssue[]> {
    const { data, error } = await createSupabaseBrowser().from("api_morning_daily_pdfs")
        .select("issue_date,published_at,page_count,byte_count,part_count,sha256_hex")
        .order("issue_date", { ascending: false });
    if (error) throw error;
    return data ?? [];
}

async function loadParts(date: string, start: number, end: number): Promise<Part[]> {
    const { data, error } = await createSupabaseBrowser().from("api_morning_daily_pdf_parts")
        .select("part_no,data_b64").eq("issue_date", date)
        .gte("part_no", start).lt("part_no", end).order("part_no", { ascending: true });
    if (error) throw error;
    return data ?? [];
}

// Only request file data on click. The current session must be allowed for every batch.
export async function readMorningPdf(issue: MorningIssue, read = loadParts): Promise<Blob> {
    const { issue_date, byte_count, part_count, sha256_hex } = issue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issue_date) ||
        !Number.isSafeInteger(byte_count) || byte_count < 1 || !Number.isSafeInteger(part_count) || part_count < 1 || part_count > 512 ||
        Math.ceil(byte_count / PART_SIZE) !== part_count || !/^[a-f0-9]{64}$/.test(sha256_hex)) {
        throw new Error("朝刊PDF情報が不正です");
    }
    return assemblePdf(issue, read);
}
