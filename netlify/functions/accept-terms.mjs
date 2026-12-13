// © 2026 rldomondon. All rights reserved.
// ---- Send email through Gmail (no extra packages) ----
// Netlify environment variables: GMAIL_USER (the Gmail address) and GMAIL_APP_PASSWORD (a Google app password, secret).
import tls from "node:tls";
const b64 = s => Buffer.from(String(s), "utf8").toString("base64");
const hdr = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
const wrap = s => s.replace(/.{1,76}/g, "$&\r\n");
async function sendGmail({ user, pass, fromName, to, bcc = [], replyTo, subject, text, html }) {
  const host = Netlify.env.get("SMTP_HOST") || "smtp.gmail.com", port = +(Netlify.env.get("SMTP_PORT") || 465);
  const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: Netlify.env.get("SMTP_TEST_INSECURE") !== "1" });
  sock.setEncoding("utf8"); sock.setTimeout(15000, () => sock.destroy(new Error("SMTP timeout")));
  let buf = "", waiters = [];
  sock.on("data", d => { buf += d; let m; while ((m = buf.match(/^(\d{3})[ ](.*)\r?\n/m))) { const i = buf.indexOf(m[0]) + m[0].length, block = buf.slice(0, i); buf = buf.slice(i); const w = waiters.shift(); if (w) w.res({ code: +m[1], text: block }) } });
  sock.on("error", e => waiters.splice(0).forEach(w => w.rej(e)));
  const read = () => new Promise((res, rej) => waiters.push({ res, rej }));
  const cmd = async (line, ok) => { if (line != null) sock.write(line + "\r\n"); const r = await read(); if (!ok.includes(r.code)) throw new Error(`SMTP ${r.code}: ${r.text.trim().slice(0, 200)}`); return r };
  try {
    await cmd(null, [220]); await cmd("EHLO netlify", [250]);
    await cmd("AUTH LOGIN", [334]); await cmd(b64(user), [334]); await cmd(b64(pass), [235]);
    await cmd(`MAIL FROM:<${user}>`, [250]);
    for (const r of [...to, ...bcc]) await cmd(`RCPT TO:<${r}>`, [250, 251]);
    await cmd("DATA", [354]);
    const bd = "b" + Math.random().toString(36).slice(2);
    const msg = [`From: ${hdr(fromName)} <${user}>`, `To: ${to.join(", ")}`, ...(replyTo ? [`Reply-To: ${replyTo}`] : []), `Subject: ${hdr(subject)}`,
      `Date: ${new Date().toUTCString()}`, `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@${user.split("@")[1]}>`, "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${bd}"`, "", `--${bd}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(text)),
      `--${bd}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(html)), `--${bd}--`, ""].join("\r\n");
    await cmd(msg + "\r\n.", [250]); await cmd("QUIT", [221]).catch(() => {});
    return true;
  } finally { sock.end() }
}
// ---- end of Gmail sender ----

// Records a buyer's acceptance of the Terms and Conditions and emails a copy to the buyer and to the seller.
// Netlify environment variables used:
//   SUPABASE_URL, SUPABASE_ANON_KEY  (same values as config.js)
//   GMAIL_USER, GMAIL_APP_PASSWORD   (the Gmail account that sends the copies; the app password is secret, scope Functions)
//   OWNER_EMAIL                      (the seller's address: gets a copy of every acceptance)
//   (optional instead of Gmail: RESEND_API_KEY + TERMS_FROM_EMAIL)
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const env = k => Netlify.env.get(k);
  const SUPABASE_URL = env("SUPABASE_URL"), KEY = env("SUPABASE_ANON_KEY");

  // Who is this? Use the sign-in cookie and ask Supabase, so the buyer's address can't be faked.
  const m = (req.headers.get("cookie") || "").match(/(?:^|;\s*)xg_at=([^;]+)/);
  if (!m || !SUPABASE_URL || !KEY) return json({ error: "signin" }, 401);
  const token = decodeURIComponent(m[1]);
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: KEY } });
  if (!u.ok) return json({ error: "signin" }, 401);
  const user = await u.json();

  let b;
  try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const name = String(b.name || "").trim().slice(0, 100);
  const edition = String(b.edition || "").slice(0, 80);
  const version = String(b.version || "").slice(0, 40);
  const text = String(b.text || "").slice(0, 20000);
  const adult = !!b.adult;
  if (name.length < 2) return json({ error: "name" }, 400);
  const accepted_at = new Date().toISOString();

  // 1. Keep a record in Supabase (row-level security only lets a signed-in buyer add their own row).
  let saved = false;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/terms_acceptances`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, apikey: KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        user_id: user.id, email: user.email, full_name: name, edition, terms_version: version, adult_confirmed: adult,
        accepted_at, ip: req.headers.get("x-nf-client-connection-ip") || "", user_agent: (req.headers.get("user-agent") || "").slice(0, 300),
        terms_text: text,
      }),
    });
    saved = r.ok;
  } catch (_) {}

  // 2. Email the buyer, with the seller on BCC.
  let emailed = false;
  const OWNER = env("OWNER_EMAIL"), record = `Accepted by ${name} <${user.email}> on ${accepted_at} (UTC).`;
  const subject = `Your copy: ${edition} Terms and Conditions`;
  const textBody = `Hi ${name},\n\nThanks for accepting the Terms and Conditions for ${edition}. Here is your copy.\n${record}\n\n${text}\n`;
  const htmlBody = `<p>Hi ${esc(name)},</p><p>Thanks for accepting the Terms and Conditions for <b>${esc(edition)}</b>. Here is your copy.</p><p>${esc(record)}</p><pre style="white-space:pre-wrap;font-family:Arial,sans-serif;font-size:14px">${esc(text)}</pre>`;
  const GU = env("GMAIL_USER"), GP = env("GMAIL_APP_PASSWORD"), RESEND = env("RESEND_API_KEY"), FROM = env("TERMS_FROM_EMAIL");
  try {
    if (GU && GP) emailed = await sendGmail({ user: GU, pass: GP.replace(/\s+/g, ""), fromName: "Dceno Innovations", to: [user.email], bcc: OWNER && OWNER.toLowerCase() !== String(user.email).toLowerCase() ? [OWNER] : [], replyTo: OWNER || GU, subject, text: textBody, html: htmlBody });
    else if (RESEND && FROM) emailed = (await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [user.email], ...(OWNER ? { bcc: [OWNER], reply_to: OWNER } : {}), subject, text: textBody, html: htmlBody }) })).ok;
  } catch (e) { console.log("terms email failed:", e.message) }
  return json({ saved, emailed, email: user.email });
};

export const config = { path: "/api/accept-terms" };
