import { test } from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "../app/api/edinet/route";

test("direct viewer requests enforce allowlist, administrator, origin and flag ownership", async (t) => {
  const origin = "https://viewer.example.test";
  const url = origin + "/api/edinet";
  const id = "11111111-1111-1111-1111-111111111111";
  const email = "user@example.test";
  const user = { id, email };
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://isolated.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-public",
    SUPABASE_SERVICE_ROLE_KEY: "test-server",
    EDINET_ENABLED: "1",
    EDINET_ADMIN_USER_IDS: "",
  });
  const session = { access_token: "mock", refresh_token: "mock", expires_at: 4102444800, user };
  let signedIn = false,
    allowed = false;
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  t.mock.method(require("next/headers"), "cookies", async () => ({
    getAll: () => (signedIn ? [{ name: "sb-isolated-auth-token", value: JSON.stringify(session) }] : []),
  }));
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(input);
    if (pathname === "/auth/v1/user") return Response.json(user);
    if (pathname.endsWith("/allowed_users")) return Response.json(allowed ? [{ email }] : []);
    if (pathname.endsWith("/edinet_events")) {
      assert.equal(searchParams.get("edinet_flags.user_id"), "eq." + id);
      return Response.json([]);
    }
    if (init.method === "POST") {
      writes.push({ path: pathname, body: JSON.parse(String(init.body)) });
      return Response.json({});
    }
    throw Error("unexpected request");
  });
  const send = (body: unknown, site = origin) =>
    POST(
      new Request(url, {
        method: "POST",
        headers: { origin: site, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const save = { action: "save", name: "検証", aliases: [], status: "active" };
  assert.equal((await GET(new Request(url))).status, 401);
  signedIn = true;
  assert.equal((await GET(new Request(url))).status, 403);
  allowed = true;
  assert.equal((await GET(new Request(url))).status, 200);
  assert.equal((await send(save)).status, 403);
  assert.equal(
    (await send({ action: "flag", id, field: "is_starred", value: true, user_id: "other" })).status,
    200,
  );
  assert.equal(writes[0].body.user_id, id);
  process.env.EDINET_ADMIN_USER_IDS = id;
  assert.equal((await send(save, "https://else.example.test")).status, 403);
  assert.equal((await send(save)).status, 200);
  assert.equal(writes.at(-1)?.path, "/rest/v1/rpc/edinet_manage");
  assert.equal(writes.length, 2);
});

test("signed sync rejects replay, expired timestamps, changed actions and static credentials", async (t) => {
  const { createHmac, randomBytes } = await import("node:crypto");
  const { POST: tick } = await import("../app/api/edinet/sync/route");
  const secret = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://isolated.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-server", EDINET_ENABLED: "1",
    EDINET_MONITOR_ENABLED: "1", EDINET_CRON_SECRET: secret,
  });
  let used = false;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (String(url).includes("/edinet_monitor?")) {
      const data = used ? [] : [{ singleton:true }];
      used = true;
      return Response.json(data);
    }
    return Response.json([]);
  });
  const time = String(Math.floor(Date.now() / 1000));
  const send = (stamp:string, action = "sync") => tick(new Request("https://viewer.example.test/api/edinet/sync", {
    method:"POST", headers: {
      "X-Edinet-Time": stamp, "X-Edinet-Action":action,
      "X-Edinet-Signature": createHmac("sha256", secret).update("edinet:v1:"+stamp+":sync").digest("hex"),
    },
  }));
  assert.equal((await send(String(Number(time)-120))).status,401);
  assert.equal((await send(time,"check:2026-11-11:S0000001")).status,401);
  assert.equal((await send(time)).status,200);
  assert.equal((await send(time)).status,409);
});
