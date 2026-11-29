// The public preview page: shows the full winning design with a "Reply to Adam" button.

import { REPLY_EMAIL } from "./config";

/** Makes text safe to place inside HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

export function previewPage(business: string, designImageUrl: string): string {
  const name = business || "your business";
  const subject = encodeURIComponent(`Homepage concept for ${name}`);
  const mailLink = `mailto:${REPLY_EMAIL}?subject=${subject}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Homepage concept for ${escapeHtml(name)}</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font-family: Arial, Helvetica, sans-serif; background: #f2f4f6; color: #1c2430; }
  header { position: sticky; top: 0; z-index: 1; background: #ffffff; border-bottom: 1px solid #d9dee4;
           display: flex; gap: 16px; align-items: center; justify-content: space-between; padding: 14px 24px; }
  header h1 { font-size: 18px; font-weight: 700; }
  header p { font-size: 13px; color: #5b6470; margin-top: 2px; }
  .button { display: inline-block; white-space: nowrap; background: #12805c; color: #ffffff; text-decoration: none;
            font-weight: 700; font-size: 16px; padding: 12px 22px; border-radius: 8px; }
  main { max-width: 1440px; margin: 24px auto; padding: 0 16px; }
  main img { display: block; width: 100%; height: auto; background: #fff; border: 1px solid #d9dee4;
             border-radius: 8px; box-shadow: 0 6px 24px rgba(20, 30, 45, 0.08); }
  footer { text-align: center; padding: 28px 16px 48px; }
  footer p { font-size: 13px; color: #5b6470; margin-top: 14px; }
</style>
</head>
<body>
<header>
  <div>
    <h1>A new homepage concept for ${escapeHtml(name)}</h1>
    <p>This is a design preview, not a live website.</p>
  </div>
  <a class="button" href="${escapeHtml(mailLink)}">Reply to Adam</a>
</header>
<main>
  <img src="${escapeHtml(designImageUrl)}" alt="Homepage design concept for ${escapeHtml(name)}">
</main>
<footer>
  <a class="button" href="${escapeHtml(mailLink)}">Reply to Adam</a>
  <p>Design concept by KOR Technologies LLC</p>
</footer>
</body>
</html>`;
}
