// The web routes.
//
//   POST /render   {recordId}   (needs the x-app-secret header)  make the four images
//   POST /compose  {recordId}   (needs the x-app-secret header)  make the before/after image
//   GET  /i/<recordId>.jpg      public: the before/after image, counts an open
//   GET  /p/<recordId>          public: page with the full winning design, counts a click
//   GET  /files/<recordId>/<name>  public: the stored images (Airtable downloads attachments here)
//   GET  /healthz               "is the service up?"

import crypto from "node:crypto";
import express, { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { Airtable } from "./airtable";
import { Config } from "./config";
import { Jobs } from "./jobs";
import { logError } from "./log";
import { previewPage } from "./pages";
import { FILE_NAMES, Storage } from "./storage";
import { Tracker } from "./tracking";

// Airtable record ids always look like "rec" followed by 14 letters or digits.
const recordIdSchema = z.string().regex(/^rec[A-Za-z0-9]{14}$/);
const jobBodySchema = z.object({ recordId: recordIdSchema }).strict();
const fileParamsSchema = z.object({ recordId: recordIdSchema, name: z.enum(FILE_NAMES) });

export function createApp(config: Config) {
  const airtable = new Airtable(config);
  const storage = new Storage(config);
  const jobs = new Jobs(airtable, storage);
  const tracker = new Tracker(airtable);

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Railway sits in front of the app; this makes visitor addresses correct
  app.use(express.json({ limit: "10kb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });

  // Rate limits. The image limit is generous on purpose: mail services such as Gmail
  // load pictures for many readers from the same few addresses.
  const limit = (perMinute: number) =>
    rateLimit({ windowMs: 60_000, limit: perMinute, standardHeaders: true, legacyHeaders: false });
  const jobLimit = limit(30);
  const imageLimit = limit(600);
  const pageLimit = limit(120);

  /** Only lets a request through if it carries the right x-app-secret header. */
  function requireSecret(req: Request, res: Response, next: NextFunction) {
    if (config.missing.length > 0) {
      return res.status(503).json({ error: "The service is not set up yet.", missing: config.missing });
    }
    const given = Buffer.from(String(req.header("x-app-secret") ?? ""));
    const expected = Buffer.from(config.appSecret);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      return res.status(401).json({ error: "Wrong or missing x-app-secret header." });
    }
    next();
  }

  /** Shared by /render and /compose: check the input, queue the job, answer 202 at once. */
  function startJob(kind: "render" | "compose") {
    return (req: Request, res: Response) => {
      const parsed = jobBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Send JSON like {"recordId":"recXXXXXXXXXXXXXX"}.' });
      }
      const queued = jobs.enqueue(kind, parsed.data.recordId);
      res.status(202).json({
        accepted: true,
        recordId: parsed.data.recordId,
        note: queued ? "Started. Watch the Render status field." : "Already in progress for this record.",
      });
    };
  }

  app.get("/healthz", (_req, res) => {
    // Shows which settings are missing (names only, never values).
    res.json({ ok: true, ready: config.missing.length === 0, missing: config.missing });
  });

  app.post("/render", jobLimit, requireSecret, startJob("render"));
  app.post("/compose", jobLimit, requireSecret, startJob("compose"));

  // The before/after image for the email body. Each load counts as an open.
  app.get("/i/:recordId.jpg", imageLimit, async (req, res) => {
    const parsed = recordIdSchema.safeParse(req.params.recordId);
    if (!parsed.success || !(await storage.exists(parsed.data, "email.jpg"))) {
      return res.status(404).type("text/plain").send("Not found");
    }
    const recordId = parsed.data;
    // "no-store" asks mail apps to load the picture again each time, so repeat opens are counted.
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.type("image/jpeg").sendFile(storage.filePath(recordId, "email.jpg"));
    // Logging happens on the side. If it fails, the picture is still sent.
    if (req.method === "GET") tracker.recordOpen(recordId);
  });

  // The page with the full winning design. Each visit counts as a click.
  app.get("/p/:recordId", pageLimit, async (req, res) => {
    const parsed = recordIdSchema.safeParse(req.params.recordId);
    const meta = parsed.success ? await storage.readMeta(parsed.data) : null;
    if (!parsed.success || !meta) return res.status(404).type("text/plain").send("Not found");
    const recordId = parsed.data;
    // The page may only show pictures from this service and use its own built-in styles.
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.type("html").send(previewPage(meta.business, `/files/${recordId}/concept-${meta.winner}.png`));
    if (req.method === "GET") tracker.recordClick(recordId);
  });

  // The stored pictures themselves. Airtable downloads its attachments from here.
  app.get("/files/:recordId/:name", imageLimit, async (req, res) => {
    const parsed = fileParamsSchema.safeParse(req.params);
    if (!parsed.success || !(await storage.exists(parsed.data.recordId, parsed.data.name))) {
      return res.status(404).type("text/plain").send("Not found");
    }
    res.setHeader("Cache-Control", "public, max-age=300");
    res.sendFile(storage.filePath(parsed.data.recordId, parsed.data.name));
  });

  app.use((_req, res) => res.status(404).type("text/plain").send("Not found"));

  // Anything unexpected ends up here. Never leak details to the visitor.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number })?.status;
    if (status && status >= 400 && status < 500) return res.status(status).json({ error: "Bad request." });
    logError("request failed", error);
    res.status(500).json({ error: "Something went wrong." });
  });

  return { app, airtable, jobs, tracker, storage };
}
