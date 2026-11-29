// Everything that uses the headless browser (Chromium, via Playwright) to make images.

import fs from "node:fs/promises";
import { Browser, BrowserContext, chromium, Page, Route } from "playwright";
import { EMAIL_IMAGE_MAX_BYTES, EMAIL_IMAGE_WIDTH, MAX_PAGE_HEIGHT, PAGE_WIDTH } from "./config";
import { isPublicUrl } from "./safety";

/** An error with a message that is fine to show to the owner in Airtable. */
export class RenderError extends Error {}

/** Starts a browser, runs the work, and always closes the browser afterwards. */
export async function withBrowser<T>(work: (browser: Browser) => Promise<T>): Promise<T> {
  // If the machine sends web traffic through a proxy, tell the browser about it.
  const proxyServer = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({
    proxy: proxyServer ? { server: proxyServer } : undefined,
  });
  try {
    return await work(browser);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** Stops the work with a clear error if it takes longer than the time limit. */
async function withTimeLimit<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new RenderError(`${what} took too long and was stopped.`)), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Takes a full-page PNG, cut off at MAX_PAGE_HEIGHT so the image never gets enormous. */
async function fullPagePng(page: Page): Promise<Buffer> {
  let height = MAX_PAGE_HEIGHT;
  try {
    const measured = await page.evaluate(() =>
      Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    );
    if (Number.isFinite(measured) && measured > 0) height = Math.min(measured, MAX_PAGE_HEIGHT);
  } catch {
    /* could not measure, use the limit */
  }
  height = Math.max(height, 600);
  return page.screenshot({
    type: "png",
    fullPage: true,
    clip: { x: 0, y: 0, width: PAGE_WIDTH, height },
    animations: "disabled",
    timeout: 30_000,
  });
}

/**
 * Renders one of the agent's HTML pages to a PNG.
 * The HTML is untrusted, so:
 *  - JavaScript is switched off,
 *  - the page cannot navigate anywhere (links, redirects and frames are blocked),
 *  - it may only load pictures, fonts and style sheets from public web addresses,
 *  - there is a time limit.
 */
export async function renderConcept(browser: Browser, html: string): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: { width: PAGE_WIDTH, height: 900 },
    javaScriptEnabled: false,
    acceptDownloads: false,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    await context.route("**/*", async (route: Route) => {
      const request = route.request();
      const allowedTypes = ["image", "font", "stylesheet"];
      // Any attempt to go to another page is answered with "nothing here" (204),
      // which makes the browser stay on the design instead of showing a blank page.
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        return route.fulfill({ status: 204, body: "" });
      }
      if (request.isNavigationRequest() || !allowedTypes.includes(request.resourceType())) {
        return route.abort();
      }
      if (request.method() !== "GET" || !(await isPublicUrl(request.url()))) return route.abort();
      return route.continue();
    });

    const work = (async () => {
      try {
        await page.setContent(removeRedirects(html), { waitUntil: "load", timeout: 15_000 });
      } catch {
        // A slow picture or font should not stop us. Screenshot what has loaded so far.
      }
      return fullPagePng(page);
    })();
    return await withTimeLimit(work, 45_000, "Rendering the design");
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** Removes "send the visitor to another page" tags, which a design never needs. */
function removeRedirects(html: string): string {
  return html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "");
}

/**
 * Screenshots a live website at 1440px wide.
 * Tries the address as given. If an http address fails, tries the same address with https.
 */
export async function screenshotWebsite(browser: Browser, rawUrl: string): Promise<Buffer> {
  let address = (rawUrl ?? "").trim();
  if (!address) throw new RenderError("Current website is empty.");
  if (!/^https?:\/\//i.test(address)) address = `http://${address}`;

  const attempts = [address];
  if (/^http:\/\//i.test(address)) attempts.push(address.replace(/^http:/i, "https:"));

  let lastProblem = "";
  for (const url of attempts) {
    if (!(await isPublicUrl(url))) {
      lastProblem = "the address is not a public website";
      continue;
    }
    const context = await browser.newContext({
      viewport: { width: PAGE_WIDTH, height: 900 },
      acceptDownloads: false,
      serviceWorkers: "block",
    });
    try {
      return await withTimeLimit(visitAndCapture(context, url), 60_000, "Loading the current website");
    } catch (error) {
      lastProblem = shortBrowserError(error);
    } finally {
      await context.close().catch(() => undefined);
    }
  }
  throw new RenderError(`Could not load the current website (${lastProblem}).`);
}

async function visitAndCapture(context: BrowserContext, url: string): Promise<Buffer> {
  // Even a real website must not make our browser reach private addresses.
  await context.route("**/*", async (route: Route) => {
    if (!(await isPublicUrl(route.request().url()))) return route.abort();
    return route.continue();
  });

  const page = await context.newPage();
  let response;
  try {
    response = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
  } catch (error) {
    // If the page is showing but something slow never finished, carry on with what is there.
    const loadedSomething = page.url().startsWith("http") && /Timeout/i.test(String(error));
    if (!loadedSomething) throw error;
  }
  if (response && response.status() >= 400) {
    throw new RenderError(`the site answered with error ${response.status()}`);
  }
  await page.waitForTimeout(1500); // give late pictures and fonts a moment
  return fullPagePng(page);
}

/** Shortens a browser error to a few plain words. */
function shortBrowserError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/ERR_NAME_NOT_RESOLVED/.test(text)) return "the website address does not exist";
  if (/ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/.test(text)) return "the site refused the connection";
  if (/ERR_CERT|ERR_SSL/.test(text)) return "the site has a security certificate problem";
  if (/Timeout|took too long|ERR_TIMED_OUT/i.test(text)) return "the site took too long to answer";
  if (error instanceof RenderError) return text;
  return "the site could not be opened";
}

/**
 * Builds the before/after image for the email: "Before" on top, "After" underneath,
 * each showing only the top part of the page. Returns a JPEG under 1 MB.
 * (Stacked rather than side by side, so it stays readable in a narrow email or on a phone.)
 */
export async function composeBeforeAfter(browser: Browser, beforePngPath: string, afterPngPath: string): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: { width: EMAIL_IMAGE_WIDTH, height: 900 },
    javaScriptEnabled: false,
    deviceScaleFactor: 1,
  });
  try {
    // The page below asks for two pictures. Hand it our two files and nothing else.
    const files: Record<string, string> = { "/before.png": beforePngPath, "/after.png": afterPngPath };
    await context.route("**/*", async (route: Route) => {
      const file = files[new URL(route.request().url()).pathname];
      if (!file) return route.abort();
      return route.fulfill({ contentType: "image/png", body: await fs.readFile(file) });
    });

    const page = await context.newPage();

    // Start with a generous crop and good quality, then step down until the file fits.
    const attempts = [
      { cropHeight: 750, quality: 82 },
      { cropHeight: 750, quality: 70 },
      { cropHeight: 700, quality: 60 },
      { cropHeight: 620, quality: 50 },
      { cropHeight: 540, quality: 40 },
      { cropHeight: 460, quality: 30 },
    ];
    let jpeg: Buffer = Buffer.alloc(0);
    for (const attempt of attempts) {
      await page.setContent(beforeAfterHtml(attempt.cropHeight), { waitUntil: "load", timeout: 20_000 });
      jpeg = await page.screenshot({ type: "jpeg", quality: attempt.quality, fullPage: true, timeout: 20_000 });
      if (jpeg.length < EMAIL_IMAGE_MAX_BYTES) return jpeg;
    }
    throw new RenderError("Could not get the before/after image under 1 MB.");
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** The little page that lays out the before/after image. */
function beforeAfterHtml(cropHeight: number): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: ${EMAIL_IMAGE_WIDTH}px; background: #ffffff; font-family: Arial, Helvetica, sans-serif; }
  .label { height: 64px; display: flex; align-items: center; padding: 0 28px; color: #fff;
           font-size: 30px; font-weight: 700; letter-spacing: 1px; }
  .label.before { background: #5b6470; }
  .label.after { background: #12805c; }
  /* Each picture is scaled to the full width and only its top part is shown. */
  .shot { width: ${EMAIL_IMAGE_WIDTH}px; height: ${cropHeight}px; overflow: hidden; background: #fff;
          border-left: 2px solid #d5d9de; border-right: 2px solid #d5d9de; }
  .shot img { display: block; width: 100%; height: auto; }
  .gap { height: 20px; }
  .end { height: 2px; background: #d5d9de; }
</style></head><body>
  <div class="label before">Before</div>
  <div class="shot"><img src="http://assets.invalid/before.png" alt=""></div>
  <div class="end"></div>
  <div class="gap"></div>
  <div class="label after">After</div>
  <div class="shot"><img src="http://assets.invalid/after.png" alt=""></div>
  <div class="end"></div>
</body></html>`;
}
