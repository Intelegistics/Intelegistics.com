# Insights maintenance

The site is a static Vercel site with four server functions (the fourth, `api/admin.js`,
backs the Insights uploader; see `ADMIN-UPLOAD.md`). No build step or new
JavaScript dependency is required for deployment. Deploy the complete folder,
including `lib`, `api` and `assets/insights`.

The Vercel configuration enables extensionless URLs. The homepage is `/`,
Insights is `/insights`, and other pages follow the same pattern. Existing
`.html` addresses permanently redirect to the clean address. Both `/index` and
`/index.html` redirect to `/`; trailing slashes are removed from other pages.
Keep the actual HTML filenames in the deployment folder. Internal links and the
photo preloader use clean URLs. Routing changes become active after deployment.

## Current edition

`insights.html` contains the complete reconstructed report as accessible HTML,
including its 13 tables and references. The original PDF is served from
`assets/insights`. The page works without JavaScript; the live archive and reading
activity need JavaScript.

## Publishing the next edition

The page is rebuilt when Alex supplies the next PDF. There is no monthly schedule.

1. Add the outgoing edition's PDF to the public Google Drive archive below if it
   is not already there. Its sharing must allow website visitors to download it.
2. Put the new PDF in `assets/insights` using a distinct filename. Keep previous
   PDF assets so links already shared with customers continue to work.
3. Update `assets/insights/current.json` with the new title, issue date, author,
   original filename, PDF path, cover path, description and headline statistics.
   The issue date is the newsletter edition date; `reportDate` preserves the date
   printed in the report. Statistics must come from that edition.
4. Reconstruct and visually review the new report. For PDFs with the same layout,
   `python scripts/build-insights.py` generates the full article and navigation
   from the PDF and current configuration. The helper requires `pdfplumber` and
   Pillow in the Python environment. Render the new PDF's first page to a 600px
   wide WebP at the configured cover path. For a different report layout, adapt
   the extractor or author the HTML, preserving the shared header, archive and
   tracking attributes. Review headings, paragraphs and every table against the
   PDF before deployment.
5. Deploy the updated folder to the existing Vercel project.

## Google Drive archive

Folder: https://drive.google.com/drive/folders/1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf

`GET /api/insights` reads PDF links from the public folder's embeddable listing.
Only direct children are listed. Non-PDF files and subfolders are omitted. The
browser omits the current edition by its original filename or deployed PDF name.
Older editions therefore appear without edits to the website after they are put
in the folder. The folder was empty when this page was implemented.

The listing is cached for five minutes. Temporary failures retain a previously
successful listing for up to 24 hours; fresh instances show a retry message and
a direct folder link. The page's article and current PDF remain available.

For a large archive or a stable API-backed listing, optionally set
`GOOGLE_DRIVE_API_KEY` in Vercel to a server-side Google Cloud API key with Google
Drive API enabled and the API restriction limited to Google Drive API. The key
never goes to the browser. The official API paginates; without it the public
embedded listing is best effort and can change or limit the number of files.
Neither option reads private files or requires visitors to sign in.

Use the uploader at `/admin/upload` (see `ADMIN-UPLOAD.md`). It names files
`Month - Year - Title.pdf`, e.g. `December - 2026 - Newsletter Title.pdf`; the archive
shows the title with the month and year beneath it. Issue dates are also read from
older filenames such as `2026-11`, `November 2026` or `Dec 1st 2026`. Missing dates are
not invented. API results fall back to modified date for sorting only.

`GET /api/insight-download?id=...` checks membership in this folder before
redirecting to Google's download endpoint. Large PDFs may trigger Google's own
download confirmation. The permanently visible folder link remains a fallback.

## Visitor tracker

The existing `TRACKER_URL`, `TRACKER_KEY` and optional `IPINFO_TOKEN` environment
variables remain unchanged. The page records its load and exit time using the
existing tracker and reports these additional actions:

* Report section navigation and the first visit to each section.
* Reading depth at 25%, 50%, 75% and 100% (scroll depth, not proof of reading).
* Current and archived PDF views and download clicks, with issue and filename.
* Archive navigation, searches (without the typed query), folder opens and
  contact clicks originating from Insights.

Each action gets a separate row ID. For compatibility with the existing Apps
Script, actions are sent as `load` rows with a URL fragment such as
`#insight_event=pdf_download&issue=...&label=...&source=archive`. The Referrer column
contains the Insights page URL. This avoids requiring changes to the Sheet or
overwriting the actual page view's exit duration. Extra `action`, `label`,
`target`, `issue`, `origin` and `pageVid` fields are also forwarded for future
tracker versions; older Apps Scripts can ignore them.

These are download requests and click activity. Browsers and Google Drive do not
allow the site to confirm that the visitor finished saving a PDF, or to observe
activity after leaving the site for Drive. Tracking is best effort; blockers,
JavaScript being disabled and the owner's `?notrack=1` setting are respected.

## Verification

JavaScript syntax, full report content, all local links and navigation placement
were checked. Archive listing/parsing, pagination, caching, download membership,
tracker forwarding and tracker opt-out were exercised with controlled fixtures.
The public folder's empty listing was verified in the browser. Test fixtures and
the local preview server are not included in the production site.

Live tracker delivery requires the existing deployment's environment variables;
it cannot be confirmed from a local preview without sending production rows.
