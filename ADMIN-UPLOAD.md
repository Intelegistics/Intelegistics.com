# Insights uploader

**URL:** https://www.intelegistics.com/admin/upload

The page is unlisted. No page links to it, it isn't in the sitemap, and it sends `noindex`.

The uploader adds a PDF to the public Insights Google Drive folder. The Insights page already lists that folder, so the PDF appears under **Previous Insights** with no other changes to the site.

```
Browser ──sign in──▶ /api/admin (Vercel)      checks UPLOAD_USERNAME / UPLOAD_PASSWORD
        ◀─session cookie + signed ticket──    ticket = exact file name + size, 15 min, single use
Browser ──PDF + ticket──▶ Apps Script (/exec) checks the ticket with UPLOAD_SECRET,
                                              saves to the Insights folder as larryworden@gmail.com
```

The PDF goes straight from the browser to Google, so Vercel's 4.5 MB request limit doesn't apply. Vercel never holds Google credentials. The Apps Script URL is public, but it rejects anything without a valid ticket.

## File name format

`Month - Year - Title.pdf`, for example `December - 2026 - Africa Used Smartphone Market Insights.pdf`.

The page builds the name from a Month menu, a Year menu and a Title box. The uploader therefore can't get the format wrong. Some characters aren't allowed in file names (`/ \ : * ? " < > |`), and the page removes them. If the chosen PDF's own name already contains a month and year, such as `Dec 1st 2026 - Title.pdf`, `December - 2026 - Title.pdf` or `2026-12 - Title.pdf`, the fields fill in automatically.

On the Insights page, an edition with this format shows as its **title**, with "December 2026" underneath.

## One-time setup

### 1. Make a secret

Create a random string of 32 or more characters. It is used in two places below. On a Mac, run this in Terminal:

```
openssl rand -hex 32
```

Any password generator also works if you set it to 40+ letters and numbers.

### 2. Apps Script (signed in as larryworden@gmail.com, the Insights folder owner)

1. Go to https://script.google.com → **New project**, and name it `Intelegistics Insights Upload`.
2. Replace everything in `Code.gs` with the provided `Code.gs`, then click **Save**.
3. Open **Project Settings** (gear icon) → **Script properties** → **Add script property**.
   - `UPLOAD_SECRET` = the secret from step 1.
   - `FOLDER_ID` is optional. It defaults to the Insights folder `1ONkUw6IOaDPPO5oaEi9CySq5jRMnmeyf`.
4. Back in the editor, select the `authorize` function and click **Run**. Accept the Google Drive permission. The execution log should show the folder name and `UPLOAD_SECRET is set.`
5. Go to **Deploy → New deployment → Select type: Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**

   Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

### 3. Vercel environment variables

Go to Project → Settings → Environment Variables and add these for **Production**. Also add them for Preview if you test on preview deployments.

| Name | Value |
|---|---|
| `UPLOAD_USERNAME` | the sign-in name |
| `UPLOAD_PASSWORD` | a long password, 16+ characters |
| `UPLOAD_SECRET` | the same secret as the Apps Script |
| `UPLOAD_SCRIPT_URL` | the Web app URL ending in `/exec` |

Environment variables only apply to new deployments, so **redeploy** after adding them.

### 4. Deploy and test

Push these files to the main repository. The GitHub Pages test repos (Intelegistics-alpha / -beta) can show the page, but they can't run `/api` functions. Test sign-in and upload only on a Vercel deployment.

1. Open `/admin/upload` and sign in.
2. Upload a test PDF and confirm it appears in the Drive folder.
3. Confirm it appears on `/insights` under Previous Insights. This can take up to about 5 minutes because the archive listing is cached.
4. Delete the test file from Drive.

## Using it

1. Open https://www.intelegistics.com/admin/upload and sign in.
2. Drag the PDF onto the box, or click **Choose a file**.
3. Check the **Month**, **Year** and **Title**. The box under them shows the exact file name.
4. Click **Upload to Google Drive**.

If that name is already in the archive, the page asks before replacing it. The replaced copy goes to the Google Drive trash, where it can be recovered for 30 days.

Sign-in lasts 8 hours on that browser. Use **Sign out** on a shared computer.

## Security notes

- The username and password exist only in Vercel environment variables. The session cookie is HttpOnly, Secure, SameSite=Strict, and scoped to `/api/admin`.
- Changing `UPLOAD_USERNAME`, `UPLOAD_PASSWORD` or `UPLOAD_SECRET` signs out every browser.
- After 5 wrong passwords, sign-in is blocked for 15 minutes. Each wrong attempt is also delayed. This limit is kept in memory per server instance, so a long password is the real protection.
- Upload tickets are signed with `UPLOAD_SECRET`. Each one covers a single file name and size, expires after 15 minutes and works only once. The Apps Script checks the signature, the name format, the size and the PDF header.
- The admin page has a strict Content-Security-Policy and doesn't load the visitor tracker.
- Everything uploaded is **public**: anyone can view and download it from the Insights page.

## Limits

- 20 MB per PDF. To change this, set `MAX_BYTES` in both `lib/admin-upload.js` and the Apps Script.
- New uploads reach the Insights page within about 5 minutes.
- Upload progress can't show a percentage. Apps Script doesn't accept the extra browser request that progress reporting needs, so the page shows an activity bar instead.

## Changing the Apps Script later

After editing the code, go to **Deploy → Manage deployments**, click the pencil icon, choose **Version: New version**, then **Deploy**. The `/exec` URL stays the same.

## Troubleshooting

| Message | Cause |
|---|---|
| "Uploads aren't set up yet. Missing: …" | The listed Vercel variable is missing, or the site wasn't redeployed after adding it. |
| "Google Drive couldn't be reached" | The Apps Script isn't deployed with **Who has access: Anyone**, or `UPLOAD_SCRIPT_URL` is wrong. A `/dev` URL won't work. |
| "Upload not authorized. Please sign in again." | `UPLOAD_SECRET` is different in Vercel and in the Script properties. |
| "Google Drive could not save the file." | Check the Apps Script **Executions** log. The deploying account must be able to edit the folder. |
