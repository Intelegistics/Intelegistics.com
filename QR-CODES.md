# QR codes

Printed QR codes point to a short address that names where the code was printed:

| Printed piece                  | QR address                          |
|--------------------------------|-------------------------------------|
| Business cards (Larry, Alex)   | `https://intelegistics.com/q/card`     |
| 4 × 6 postcard                 | `https://intelegistics.com/q/postcard` |

## How it works

1. `vercel.json` redirects `/q/<source>` to the home page as `/?qr=<source>`
   (a temporary 307 redirect, so it can be changed later). A bare `/q` goes to `/?qr=direct`.
2. `assets/js/track.js` logs the home-page visit as usual. The **URL** column of the
   visitor Sheet keeps the tag, e.g. `https://intelegistics.com/?qr=postcard`.
   The page's exit row (time on page) carries the same URL.
3. The tag is then removed from the address bar, so a visitor who copies or bookmarks
   the page doesn't log another "scan" later.

To count scans, filter the Sheet's URL column for `qr=` (or `qr=card`, `qr=postcard`).
Visits from your own browser are skipped if you've opted out with `?notrack=1`.

## Adding a new printed piece

No code change is needed: print a QR for `https://intelegistics.com/q/<name>`
(letters, numbers and dashes, e.g. `/q/booth-sign`) and it shows up as `qr=<name>`.
Test-scan one before a print run.
