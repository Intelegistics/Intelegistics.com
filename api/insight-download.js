import { listInsights } from "../lib/insights.js";

export async function GET(request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[\w-]{10,}$/.test(id)) return new Response("Invalid file", {status:400});
  try {
    const {files} = await listInsights();
    // Serve links only for PDFs in the configured public archive, never arbitrary Drive IDs.
    if (!files.some(file => file.id === id)) return new Response("Insight not found", {status:404});
    return new Response(null, {status:302, headers:{Location:"https://drive.google.com/uc?export=download&id=" + encodeURIComponent(id),"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
  } catch {
    return new Response("The PDF collection is temporarily unavailable. Please return to Insights and use Browse the PDF collection.", {status:503,headers:{"Cache-Control":"no-store"}});
  }
}
