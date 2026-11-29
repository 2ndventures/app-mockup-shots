# app-mockup-shots

A small always-on web service for the Airtable table **Prospects (App test)**.

What it does:

1. Turns the three homepage designs in **Agents Response** into images (1_Img, 2_Img, 3_Img).
2. Takes a picture of the prospect's **Current website** (Before_Img).
3. After a **Winner** is picked, builds one before/after image for the email (Email_Img).
4. Hosts that image at a permanent address (**Email image URL**) so it shows inside an email body.
5. Counts **Opens** (each time the image loads) and **Clicks** (each visit to the **Preview URL** page).

It never sends email, and it can only touch the one test table
(base `appNu2gN0suaVpC1o`, table `tblg2nuor3grGXV7b`). That is fixed in `src/config.ts`.

## Setting it up on Railway (checklist, no coding)

1. In Railway: **New Project -> Deploy from GitHub repo ->** pick `2ndventures/app-mockup-shots`.
2. Open the service -> **Settings -> Networking -> Generate Domain**. This is the live URL.
3. Right-click the service -> **Attach Volume** -> mount path `/data`.
4. Open **Variables** and add:

   | Name | Value |
   | --- | --- |
   | `AIRTABLE_TOKEN` | An Airtable personal access token (see below) |
   | `APP_SECRET` | The long random secret you were given. Keep it private. |
   | `PUBLIC_BASE_URL` | The live URL from step 2, for example `https://something.up.railway.app` |
   | `SENTRY_DSN` | Optional. Leave out if you do not use Sentry. |

5. Railway redeploys by itself. Open `<live URL>/healthz` in a browser.
   `"ready": true` means everything is set. If something is missing it lists the names.

### The Airtable token

Create it at https://airtable.com/create/tokens with:

- Scopes: `data.records:read`, `data.records:write`, `schema.bases:read`
  (add `schema.bases:write` only if you want the service to create missing fields by itself)
- Access: only the base that contains **Prospects (App test)**

## How Airtable calls it

Both calls need the header `x-app-secret: <APP_SECRET>` and a JSON body `{"recordId": "rec..."}`.
Both answer straight away (`202`) and do the work in the background. Watch **Render status**.

| Call | When | Result |
| --- | --- | --- |
| `POST /render` | After Agents Response is filled in | Fills 1_Img, 2_Img, 3_Img, Before_Img. Render status becomes `done` or a short explanation. |
| `POST /compose` | After Winner is picked | Fills Email_Img, Email image URL, Preview URL. Render status becomes `email image ready`. |

Public addresses (no secret needed):

| Address | What it is |
| --- | --- |
| `GET /i/<recordId>.jpg` | The before/after image. Adds 1 to Opens, sets First opened once, updates Last opened. |
| `GET /p/<recordId>` | Page showing the full winning design with a "Reply to Adam" button. Adds 1 to Clicks. |
| `GET /files/<recordId>/<name>` | The stored images. Airtable downloads its attachments from here. |
| `GET /healthz` | Is the service up, and is anything missing? |

## Things worth knowing

- **Put each design in a code block.** Agents Response is a *rich text* field, and rich text
  quietly changes some characters in HTML (for example `*` becomes `_`). HTML inside a code
  block (three backticks before and after) is stored untouched. The service repairs what it
  can when there is no code block and says so in Render status, but the repair cannot be perfect.
- **Opens are approximate.** Gmail and Apple Mail load images through their own servers.
  Apple Mail may load the image without the person reading the email, and some mail apps
  hide images until the reader allows them.
- **Safety.** Designs are rendered with JavaScript switched off, cannot navigate anywhere,
  can only load pictures, fonts and style sheets from public addresses, and have time limits.
- Very tall pages are cut off at 12,000 pixels.

## Where things are in the code

| File | What it holds |
| --- | --- |
| `src/config.ts` | Settings, the table and field names |
| `src/server.ts` | The web routes, input checks, rate limits |
| `src/jobs.ts` | The render and compose steps |
| `src/browser.ts` | Everything that uses the headless browser |
| `src/concepts.ts` | Splitting Agents Response into three pages |
| `src/airtable.ts` | Reading and writing the Airtable record |
| `src/tracking.ts` | Counting opens and clicks |
| `src/storage.ts` | Where image files live on disk |
| `src/safety.ts` | Blocking private/internal web addresses |
| `src/pages.ts` | The preview page |

## For developers

```bash
npm install
npm test        # unit tests plus a full run against a pretend Airtable (needs Chromium + internet)
npm run build
npm start
```
