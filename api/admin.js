/**
 * /api/admin — Vercel Function for the unlisted Insights uploader (/admin/upload)
 *
 *   GET                              → sign-in status
 *   POST {action:"login", username, password}
 *   POST {action:"logout"}
 *   POST {action:"ticket", month, year, title, size, replace}
 *                                    → signed, 15-minute upload ticket for one file
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   UPLOAD_USERNAME    required  sign-in name
 *   UPLOAD_PASSWORD    required  sign-in password (use a long one)
 *   UPLOAD_SECRET      required  32+ random characters; must match the Apps Script's UPLOAD_SECRET
 *   UPLOAD_SCRIPT_URL  required  Insights upload Apps Script web app URL ending in /exec
 *
 * See ADMIN-UPLOAD.md for setup.
 */
import {
  MAX_BYTES, config, checkCredentials, issueSession, readSession, sessionCookie, clearCookie,
  buildFileName, issueTicket, json, sameOrigin, clientIp, lockedFor, recordFailure, clearFailures,
} from "../lib/admin-upload.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function GET(request) {
  const c = config();
  if (!c.ready) return json({ configured: false, missing: c.missing, authenticated: false, maxBytes: MAX_BYTES });
  const session = readSession(request, c);
  return json({
    configured: true,
    authenticated: !!session,
    user: session ? session.u : undefined,
    expiresAt: session ? new Date(session.e).toISOString() : undefined,
    maxBytes: MAX_BYTES,
  });
}

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);

  let body = {};
  try {
    const raw = await request.text();
    if (raw.length > 4000) return json({ error: "Request too large." }, 413);
    body = JSON.parse(raw || "{}");
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Invalid request." }, 400);

  if (body.action === "logout") return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });

  const c = config();
  if (!c.ready) return json({ error: "Uploads aren’t set up yet. Missing: " + c.missing.join(", ") + ".", code: "not_configured" }, 503);

  if (body.action === "login") {
    const ip = clientIp(request);
    const wait = lockedFor(ip);
    if (wait) return json({ error: "Too many sign-in attempts. Try again in " + Math.ceil(wait / 60) + " minutes.", code: "locked" }, 429, { "Retry-After": String(wait) });
    if (!checkCredentials(c, body.username, body.password)) {
      recordFailure(ip);
      await sleep(600 + Math.floor(Math.random() * 400));
      return json({ error: "That username and password don’t match.", code: "bad_credentials" }, 401);
    }
    clearFailures(ip);
    const session = issueSession(c);
    return json({ ok: true, user: c.user, expiresAt: new Date(session.exp).toISOString(), maxBytes: MAX_BYTES }, 200, { "Set-Cookie": sessionCookie(session.value) });
  }

  if (body.action === "ticket") {
    if (!readSession(request, c)) return json({ error: "Your session has ended. Please sign in again.", code: "signed_out" }, 401, { "Set-Cookie": clearCookie() });
    const named = buildFileName(body);
    if (named.error) return json({ error: named.error, code: "invalid_name" }, 400);
    const size = Number(body.size);
    if (!Number.isInteger(size) || size < 5) return json({ error: "That file is empty.", code: "invalid_file" }, 400);
    if (size > MAX_BYTES) return json({ error: "PDFs must be " + Math.round(MAX_BYTES / 1048576) + " MB or smaller.", code: "too_large" }, 413);
    const ticket = issueTicket(c, { name: named.name, size, replace: body.replace === true });
    return json({ ok: true, uploadUrl: c.scriptUrl, fileName: named.name, ...ticket });
  }

  return json({ error: "Unknown action." }, 400);
}
