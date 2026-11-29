// All settings for the service live here.
// Secrets come from environment variables only (set them in Railway, never in code).

import path from "node:path";

// The ONE Airtable table this service is allowed to touch.
// These are fixed on purpose so the service can never write to the real "Prospects" table.
export const AIRTABLE_BASE_ID = "appNu2gN0suaVpC1o";
export const AIRTABLE_TABLE_ID = "tblg2nuor3grGXV7b"; // "Prospects (App test)"

// Field names in that table, kept in one place so they are easy to find.
export const FIELDS = {
  business: "Business",
  currentWebsite: "Current website",
  agentsResponse: "Agents Response",
  img1: "1_Img",
  img2: "2_Img",
  img3: "3_Img",
  winner: "Winner",
  beforeImg: "Before_Img",
  emailImg: "Email_Img",
  emailImageUrl: "Email image URL",
  previewUrl: "Preview URL",
  opens: "Opens",
  firstOpened: "First opened",
  lastOpened: "Last opened",
  clicks: "Clicks",
  renderStatus: "Render status",
} as const;

// Where the "Reply to Adam" button on the preview page sends mail.
export const REPLY_EMAIL = "adam@kortechnologies.ai";

// Image sizes.
export const PAGE_WIDTH = 1440; // width used to screenshot the designs and the current website
export const MAX_PAGE_HEIGHT = 12000; // very tall pages are cut off here so images stay a sane size
export const EMAIL_IMAGE_WIDTH = 1200; // width of the before/after image
export const EMAIL_IMAGE_MAX_BYTES = 1_000_000; // the before/after JPEG must stay under 1 MB

export interface Config {
  port: number;
  airtableToken: string;
  appSecret: string;
  publicBaseUrl: string;
  sentryDsn: string;
  dataDir: string;
  airtableApiUrl: string;
  /** Names of required settings that are not set yet. Empty when everything is ready. */
  missing: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const airtableToken = (env.AIRTABLE_TOKEN ?? "").trim();
  const appSecret = (env.APP_SECRET ?? "").trim();

  // PUBLIC_BASE_URL is the service's own web address, for example https://my-app.up.railway.app
  // If it is not set, fall back to the address Railway gives the service automatically.
  let publicBaseUrl = (env.PUBLIC_BASE_URL ?? "").trim();
  if (!publicBaseUrl && env.RAILWAY_PUBLIC_DOMAIN) {
    publicBaseUrl = `https://${env.RAILWAY_PUBLIC_DOMAIN.trim()}`;
  }
  if (publicBaseUrl && !/^https?:\/\//i.test(publicBaseUrl)) {
    publicBaseUrl = `https://${publicBaseUrl}`;
  }
  publicBaseUrl = publicBaseUrl.replace(/\/+$/, "");

  const missing: string[] = [];
  if (!airtableToken) missing.push("AIRTABLE_TOKEN");
  if (!appSecret) missing.push("APP_SECRET");
  if (!publicBaseUrl) missing.push("PUBLIC_BASE_URL");

  return {
    port: Number(env.PORT) || 3000,
    airtableToken,
    appSecret,
    publicBaseUrl,
    sentryDsn: (env.SENTRY_DSN ?? "").trim(),
    // On Railway, attach a volume and mount it at /data so images survive restarts.
    dataDir: path.resolve(env.DATA_DIR ?? env.RAILWAY_VOLUME_MOUNT_PATH ?? "/data"),
    airtableApiUrl: (env.AIRTABLE_API_URL ?? "https://api.airtable.com").replace(/\/+$/, ""),
    missing,
  };
}
