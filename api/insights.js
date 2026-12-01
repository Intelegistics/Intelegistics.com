import { listInsights, FOLDER_URL } from "../lib/insights.js";

export async function GET() {
  try {
    const {files,at,stale} = await listInsights();
    return Response.json({files,folderUrl:FOLDER_URL,updatedAt:new Date(at).toISOString(),stale}, {headers:{"Cache-Control":stale ? "no-store" : "public, s-maxage=300, stale-while-revalidate=300"}});
  } catch {
    return Response.json({error:"The archive is temporarily unavailable. You can still browse the PDF collection.",folderUrl:FOLDER_URL}, {status:503,headers:{"Cache-Control":"no-store"}});
  }
}

export function POST() {
  return new Response("Method Not Allowed", {status:405,headers:{Allow:"GET"}});
}
