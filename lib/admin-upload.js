/* Shared logic for the unlisted Insights uploader (/admin/upload).
 *
 * The browser signs in against Vercel environment variables, receives a signed
 * session cookie, then asks for a short-lived upload ticket. The ticket names the
 * exact file (built here, never taken from the browser) and is signed with
 * UPLOAD_SECRET, which the Apps Script receiver also holds. The PDF itself goes
 * straight from the browser to Apps Script, so Vercel's request size limit and
 * Google credentials are never involved here.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const MAX_BYTES = 20 * 1024 * 1024;       // keep in sync with the Apps Script
export const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const COOKIE = "itg_admin";
export const SESSION_SECONDS = 8 * 60 * 60;
const TICKET_MS = 15 * 60 * 1000;
const MIN_YEAR = 2000;

/* ---------- configuration ---------- */

export function config() {
  const c = {
    user: process.env.UPLOAD_USERNAME || "",
    pass: process.env.UPLOAD_PASSWORD || "",
    secret: process.env.UPLOAD_SECRET || "",
    scriptUrl: (process.env.UPLOAD_SCRIPT_URL || "").trim(),
  };
  const missing = [];
  if (!c.user) missing.push("UPLOAD_USERNAME");
  if (!c.pass) missing.push("UPLOAD_PASSWORD");
  if (c.secret.length < 32) missing.push("UPLOAD_SECRET (32+ characters)");
  // A /dev URL only works for script editors, so require the deployed /exec URL.
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(c.scriptUrl)) missing.push("UPLOAD_SCRIPT_URL (Apps Script URL ending in /exec)");
  c.missing = missing;
  c.ready = missing.length === 0;
  return c;
}

/* ---------- primitives ---------- */

// Constant-time comparison for strings of any length.
export function same(a, b) {
  const key = randomBytes(32);
  const x = createHmac("sha256", key).update(String(a)).digest();
  const y = createHmac("sha256", key).update(String(b)).digest();
  return timingSafeEqual(x, y);
}

export function checkCredentials(c, username, password) {
  // Evaluate both so a wrong username and a wrong password take the same time.
  const u = same(String(username || "").trim(), c.user);
  const p = same(String(password || ""), c.pass);
  return u && p;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/* ---------- session cookie ---------- */

// Changing the username, password or secret signs every browser out.
function sessionKey(c) {
  return createHmac("sha256", c.secret).update("session\n" + c.user + "\n" + c.pass).digest();
}

export function issueSession(c, now = Date.now()) {
  const exp = now + SESSION_SECONDS * 1000;
  const body = Buffer.from(JSON.stringify({ u: c.user, e: exp })).toString("base64url");
  const sig = createHmac("sha256", sessionKey(c)).update(body).digest("base64url");
  return { value: body + "." + sig, exp };
}

export function readSession(request, c, now = Date.now()) {
  const token = parseCookies(request.headers.get("cookie"))[COOKIE];
  if (!token || token.length > 512) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = createHmac("sha256", sessionKey(c)).update(body).digest("base64url");
  if (!same(sig, expected)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!data || typeof data.e !== "number" || data.e <= now || data.u !== c.user) return null;
  return data;
}

export function sessionCookie(value, maxAge = SESSION_SECONDS) {
  return COOKIE + "=" + value + "; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}

export function clearCookie() {
  return COOKIE + "=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0";
}

/* ---------- naming ---------- */

// Removes characters Drive, Windows or the archive parser would trip over.
export function cleanTitle(title) {
  return String(title || "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\.pdf\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—.\s]+|[-–—.\s]+$/g, "");
}

export function buildFileName(input, now = new Date()) {
  const month = Number(input && input.month);
  const year = Number(input && input.year);
  const title = cleanTitle(input && input.title);
  const maxYear = now.getUTCFullYear() + 1;
  if (!Number.isInteger(month) || month < 1 || month > 12) return { error: "Choose a month." };
  if (!Number.isInteger(year) || year < MIN_YEAR || year > maxYear) return { error: "Choose a year between " + MIN_YEAR + " and " + maxYear + "." };
  if (title.length < 2) return { error: "Enter a title." };
  if (title.length > 120) return { error: "Keep the title under 120 characters." };
  return { name: MONTHS[month - 1] + " - " + year + " - " + title + ".pdf", month, year, title };
}

/* ---------- upload ticket ---------- */

// The Apps Script recomputes HMAC-SHA256(UPLOAD_SECRET, payload) and compares hex.
export function issueTicket(c, { name, size, replace }, now = Date.now()) {
  const payload = JSON.stringify({
    v: 1,
    name,
    size,
    replace: !!replace,
    exp: now + TICKET_MS,
    nonce: randomBytes(16).toString("hex"),
  });
  const sig = createHmac("sha256", c.secret).update(payload, "utf8").digest("hex");
  return { payload, sig, expiresAt: new Date(now + TICKET_MS).toISOString() };
}

/* ---------- request helpers ---------- */

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...extra,
    },
  });
}

// Requests must come from this site's own pages.
export function sameOrigin(request) {
  const h = request.headers;
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = h.get("origin");
  if (!origin) return true;
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  try { return new URL(origin).host === host; } catch { return false; }
}

export function clientIp(request) {
  const h = request.headers;
  return (h.get("x-real-ip") || (h.get("x-forwarded-for") || "").split(",")[0] || "unknown").trim();
}

/* ---------- sign-in throttling ----------
   Per-instance memory: slows guessing without a database. Use a long password;
   Vercel Firewall rate limiting can add a global limit if ever needed. */
const failures = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;

export function lockedFor(ip, now = Date.now()) {
  const f = failures.get(ip);
  if (!f) return 0;
  if (now - f.first > WINDOW_MS) { failures.delete(ip); return 0; }
  return f.count >= MAX_FAILURES ? Math.ceil((f.first + WINDOW_MS - now) / 1000) : 0;
}

export function recordFailure(ip, now = Date.now()) {
  const f = failures.get(ip);
  if (!f || now - f.first > WINDOW_MS) failures.set(ip, { count: 1, first: now });
  else f.count++;
  if (failures.size > 5000) failures.delete(failures.keys().next().value);
}

export function clearFailures(ip) {
  failures.delete(ip);
}
