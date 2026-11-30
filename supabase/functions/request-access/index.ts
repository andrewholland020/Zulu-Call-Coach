// request-access: public sign-up. Creates a login (already confirmed, so no email link is needed)
// and a pending access request. The person sees nothing until a manager approves them in Team access.
import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string, d = "") => (Deno.env.get(k) ?? d).trim();
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// light brake against scripted sign-ups: at most 5 attempts per IP per 10 minutes (per server instance)
const hits = new Map<string, number[]>();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 600_000);
  if (recent.length >= 5) return json({ error: "Too many attempts. Try again in a few minutes." }, 429);
  hits.set(ip, [...recent, now]);

  let body: { email?: string; password?: string; full_name?: string };
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const fullName = String(body.full_name ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!fullName) return json({ error: "Enter your full name." }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email." }, 400);
  if (password.length < 8) return json({ error: "Password must be at least 8 characters." }, 400);

  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return json({ error: "An account with this email already exists. Sign in instead, or ask your manager to reset your password." }, 409);
    return json({ error: error.message }, 400);
  }
  const { data: member } = await admin.from("team_members").select("email").ilike("email", email).maybeSingle();
  if (!member) await admin.from("access_requests").upsert({ email, full_name: fullName });
  return json({ ok: true, approved: !!member });
});
