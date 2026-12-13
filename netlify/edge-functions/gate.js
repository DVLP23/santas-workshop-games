// © 2026 rldomondon. All rights reserved.
// Runs on Netlify before any page is sent. Only signed-in Supabase users get the app;
// everyone else is sent to the login page. Set SUPABASE_URL and SUPABASE_ANON_KEY
// in Netlify: Site configuration > Environment variables.
// Which edition this site is. Buyers need a row in buyer_editions with this edition, or "all".
const EDITION = "kids";

export default async (request, context) => {
  const url = new URL(request.url);
  const SUPABASE_URL = Netlify.env.get("SUPABASE_URL");
  const KEY = Netlify.env.get("SUPABASE_ANON_KEY");
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)xg_at=([^;]+)/);
  if (m && SUPABASE_URL && KEY) {
    try {
      // Ask Supabase whether this sign-in is real and the user still exists.
      const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${decodeURIComponent(m[1])}`, apikey: KEY },
      });
      if (r.ok) {
        // Is this buyer allowed to open this edition? (Supabase table: buyer_editions)
        const q = await fetch(`${SUPABASE_URL}/rest/v1/buyer_editions?select=edition&edition=in.(${EDITION},all)&limit=1`, {
          headers: { Authorization: `Bearer ${decodeURIComponent(m[1])}`, apikey: KEY },
        });
        const rows = q.ok ? await q.json() : [];
        if (!Array.isArray(rows) || rows.length === 0) {
          const login = new URL("/login.html", url);
          login.searchParams.set("denied", "1");
          return Response.redirect(login.toString(), 302);
        }
        const res = await context.next();
        const out = new Response(res.body, res);
        out.headers.set("Cache-Control", "private, no-store");
        return out;
      }
    } catch (_) { /* fall through to login */ }
  }
  const login = new URL("/login.html", url);
  login.searchParams.set("next", url.pathname);
  return Response.redirect(login.toString(), 302);
};

export const config = {
  path: "/*",
  excludedPath: ["/login.html", "/config.js", "/favicon.ico"],
};
