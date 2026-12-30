export function finite(value: string | null): number | null {
    if (value === null || value.trim() === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}
export function csv(value: string | null): string[] {
    return (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}
