import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { normalize, type Investor } from "./model";

export function database() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Error("unconfigured");
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
export function permission(
  user: { id: string; email?: string; is_anonymous?: boolean } | null,
  allowed: boolean,
  admins = process.env.EDINET_ADMIN_USER_IDS,
) {
  if (!user?.email || user.is_anonymous) return 401;
  if (!allowed) return 403;
  return { id: user.id, admin: (admins ?? "").split(",").some((id) => id.trim() === user.id) };
}
export async function authorize() {
  const jar = await cookies();
  const session = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: { getAll: () => jar.getAll(), setAll: () => undefined },
    },
  );
  const {
    data: { user },
    error,
  } = await session.auth.getUser();
  if (error || !user?.email) return 401;
  const db = database();
  const allowed = await db
    .from("allowed_users")
    .select("email")
    .eq("email", user.email)
    .maybeSingle()
    .throwOnError();
  const access = permission(user, !!allowed.data);
  return typeof access === "number" ? access : { ...access, db };
}
export type Access = Exclude<Awaited<ReturnType<typeof authorize>>, number>;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function change(body: Record<string, unknown>, user: Pick<Access, "id" | "admin">) {
  if (body.action === "flag") {
    if (
      typeof body.id !== "string" ||
      !uuid.test(body.id) ||
      typeof body.value !== "boolean" ||
      (body.field !== "is_read" && body.field !== "is_starred")
    )
      return 400;
    return { flag: { user_id: user.id, event_id: body.id, [body.field]: body.value } } as const;
  }
  if (!user.admin) return 403;
  if (
    body.action !== "save" ||
    typeof body.name !== "string" ||
    !Array.isArray(body.aliases) ||
    body.aliases.length > 20 ||
    (body.id != null && (typeof body.id !== "string" || !uuid.test(body.id)))
  )
    return 400;
  const names = [body.name, ...body.aliases];
  if (
    names.some(
      (s) => typeof s !== "string" || !normalize(s) || s.length > 160 || /[\u0000-\u001f]/.test(s),
    ) ||
    new Set(names.map(normalize)).size !== names.length
  )
    return 400;
  const code = body.code || null;
  if (code !== null && (typeof code !== "string" || !/^E\d{5}$/.test(code))) return 400;
  if (
    !["active", "paused", "deleted"].includes(String(body.status)) ||
    (!body.id && body.status !== "active")
  )
    return 400;
  const extended = body.category !== undefined;
  if (
    extended &&
    (!["individual", "activist", "other"].includes(String(body.category)) ||
      (body.priority != null && !["S", "A", "B"].includes(String(body.priority))) ||
      (body.group_id != null && (typeof body.group_id !== "string" || !uuid.test(body.group_id))) ||
      typeof body.is_group !== "boolean" ||
      (body.is_group && (body.group_id || code || body.aliases.length)))
  )
    return 400;
  return {
    args: {
      ...(extended
        ? {
            p_category: body.category,
            p_priority: body.priority ?? null,
            p_group: body.group_id ?? null,
            p_is_group: body.is_group,
          }
        : {}),
      p_id: body.id ?? null,
      p_name: body.name.trim(),
      p_aliases: body.aliases,
      p_code: code,
      p_status: body.status as Investor["status"],
    },
  } as const;
}

export async function scan<T>(
  page: (offset: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (let i = 0; ; i += 500) {
    const { data, error } = await page(i);
    if (error || !data) throw Error("database");
    rows.push(...(data as T[]));
    if (data.length < 500) return rows;
  }
}
