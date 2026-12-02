/* The only archive source is this intentionally public folder. No visitor OAuth. */
export const FOLDER_ID = "1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf";
export const FOLDER_URL = "https://drive.google.com/drive/folders/" + FOLDER_ID;
let cached;
let pending;
const TTL = 5 * 60 * 1000;

function decodeHTML(text) {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#39|#x[0-9a-f]+|#\d+);/gi, function (entity) {
    const named = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'" };
    if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
    const number = entity.slice(2,-1);
    const code = /^x/i.test(number) ? parseInt(number.slice(1),16) : parseInt(number,10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

export function issueDate(name) {
  const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
  // Uploader format, checked first so a year inside the title can't win: "December - 2026 - Title.pdf"
  let m = name.match(/^\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*[-–—]\s*(20\d{2})\s*[-–—]/i);
  if (m) return m[2] + "-" + String(months.indexOf(m[1].slice(0,3).toLowerCase())+1).padStart(2,"0") + "-01";
  m = name.match(/\b(20\d{2})[-_ .](0?[1-9]|1[0-2])(?:[-_ .](0?[1-9]|[12]\d|3[01]))?\b/);
  if (m) return m[1] + "-" + m[2].padStart(2,"0") + "-" + (m[3] || "01").padStart(2,"0");
  m = name.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:(\d{1,2})(?:st|nd|rd|th)?[, ]+)?(20\d{2})\b/i);
  if (!m) return null;
  return m[3] + "-" + String(months.indexOf(m[1].slice(0,3).toLowerCase())+1).padStart(2,"0") + "-" + (m[2] || "01").padStart(2,"0");
}

function normalize(files) {
  return files.filter(f => /^[\w-]{10,}$/.test(f.id) && f.name).map(f => ({
    id: f.id,
    name: f.name.slice(0,400),
    date: issueDate(f.name),
    modifiedTime: f.modifiedTime || null,
    size: Number(f.size) > 0 ? Number(f.size) : null,
    viewUrl: "https://drive.google.com/file/d/" + f.id + "/view",
    downloadUrl: "/api/insight-download?id=" + encodeURIComponent(f.id),
  })).sort((a,b) => (b.date || b.modifiedTime || "").localeCompare(a.date || a.modifiedTime || "") || b.name.localeCompare(a.name));
}

export function parsePublicFolder(markup) {
  // Google's public, embeddable folder view contains file anchors, not private app state.
  // Reject login/error pages so a sharing failure is never reported as an empty archive.
  if (!/\bflip-entries\b/.test(markup)) throw new Error("Public folder listing unavailable");
  const files = [];
  const seen = new Set();
  for (const match of markup.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    let url;
    try { url = new URL(decodeHTML(href[1]), "https://drive.google.com"); } catch { continue; }
    if (url.hostname !== "drive.google.com") continue;
    const id = url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1] || (url.pathname === "/open" ? url.searchParams.get("id") : null);
    const title = match[2].match(/<[^>]+class=["'][^"']*\bflip-entry-title\b[^"']*["'][^>]*>([\s\S]*?)<\//i);
    const name = decodeHTML((title ? title[1] : match[2]).replace(/<[^>]*>/g, "")).trim();
    if (!id || seen.has(id) || (!/\.pdf$/i.test(name) && !/[_/-]pdf[_./-]/i.test(match[2]))) continue;
    seen.add(id);
    files.push({id,name});
  }
  // A nonempty document with unmatched entries means Google's format changed.
  const entries = (markup.match(/\bid=["']entry-/g) || []).length;
  if (entries && !files.length && /\.pdf\b/i.test(markup)) throw new Error("Public folder format changed");
  return normalize(files);
}

async function fromAPI(key) {
  const files = [];
  let token;
  do {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.search = new URLSearchParams({ key, q: "'" + FOLDER_ID + "' in parents and trashed = false and mimeType = 'application/pdf'", fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime)", pageSize: "1000", orderBy: "modifiedTime desc", ...(token ? {pageToken:token} : {}) });
    const response = await fetch(url, {signal: AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error("Drive API unavailable");
    const data = await response.json();
    if (!Array.isArray(data.files)) throw new Error("Invalid Drive response");
    files.push(...data.files);
    token = data.nextPageToken;
    if (files.length > 20000) throw new Error("Archive exceeds listing limit");
  } while (token);
  return normalize(files);
}

async function refresh() {
  if (process.env.GOOGLE_DRIVE_API_KEY) {
    try { return await fromAPI(process.env.GOOGLE_DRIVE_API_KEY); }
    catch { /* Public-folder fallback keeps the archive available if the key expires. */ }
  }
  const response = await fetch("https://drive.google.com/embeddedfolderview?id=" + FOLDER_ID, {signal: AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error("Public folder unavailable");
  return parsePublicFolder(await response.text());
}

export async function listInsights() {
  if (cached && Date.now() - cached.at < TTL) return {...cached, stale:false};
  if (!pending) {
    pending = refresh().then(files => { cached = {files, at:Date.now()}; return {...cached, stale:false}; }).catch(error => {
      if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) return {...cached, stale:true};
      throw error;
    }).finally(() => { pending = null; });
  }
  return pending;
}
