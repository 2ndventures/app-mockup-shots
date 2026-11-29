// Runs the whole service against a pretend Airtable:
// render -> compose -> open the image -> visit the preview page.
// Needs Chromium and internet access (it screenshots example.com as the "current website").

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AIRTABLE_BASE_ID, AIRTABLE_TABLE_ID, loadConfig } from "../src/config";
import { createApp } from "../src/server";

const RECORD_ID = "recTESTtest123456";
const SECRET = "test-secret";

const page = (title: string, color: string) => `<!DOCTYPE html><html><head><style>
* { margin: 0; } body { font-family: Arial; background: ${color}; }
h1 { font-size: 90px; padding: 200px 80px; } .tall { height: 1800px; }
</style></head><body><h1>${title}</h1><div class="tall"></div>
<script>document.body.innerHTML = "JAVASCRIPT RAN";</script>
<meta http-equiv="refresh" content="0; url=https://example.org/"></body></html>`;

/** A tiny stand-in for Airtable that keeps one record in memory. */
function startFakeAirtable(fields: Record<string, unknown>) {
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      calls.push(`${req.method} ${req.url}`);
      const expected = `/v0/${AIRTABLE_BASE_ID}/${AIRTABLE_TABLE_ID}/${RECORD_ID}`;
      if (req.headers.authorization !== "Bearer fake-token" || req.url !== expected) {
        res.writeHead(404).end("{}");
        return;
      }
      if (req.method === "PATCH") Object.assign(fields, JSON.parse(body).fields);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: RECORD_ID, fields }));
    });
  });
  return new Promise<{ server: http.Server; url: string; calls: string[] }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls }),
    ),
  );
}

test("render, compose, open and click", { timeout: 240_000 }, async () => {
  const fields: Record<string, unknown> = {
    Business: "Test <Shop> & Sons",
    "Current website": "http://example.com/",
    "Agents Response": [1, 2, 3]
      .map((n) => `===== CONCEPT ${n} START =====\n\`\`\`html\n${page(`Concept ${n}`, ["#fde", "#def", "#efd"][n - 1])}\n\`\`\`\n===== CONCEPT ${n} END =====`)
      .join("\n\n"),
  };
  const fake = await startFakeAirtable(fields);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shots-"));

  // Start the service on a free port.
  const listener = http.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  const config = loadConfig({
    AIRTABLE_TOKEN: "fake-token",
    APP_SECRET: SECRET,
    PUBLIC_BASE_URL: base,
    DATA_DIR: dataDir,
    AIRTABLE_API_URL: fake.url,
  });
  const { app, jobs, tracker } = createApp(config);
  listener.on("request", app);

  const post = (route: string, body: unknown, secret = SECRET) =>
    fetch(base + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-app-secret": secret },
      body: JSON.stringify(body),
    });

  try {
    // Health and input checks.
    assert.deepEqual(await (await fetch(base + "/healthz")).json(), { ok: true, ready: true, missing: [] });
    assert.equal((await post("/render", { recordId: RECORD_ID }, "wrong")).status, 401);
    assert.equal((await post("/render", { recordId: "not-a-record" })).status, 400);
    assert.equal((await post("/render", { recordId: RECORD_ID, extra: 1 })).status, 400);
    assert.equal((await fetch(`${base}/i/${RECORD_ID}.jpg`)).status, 404);
    assert.equal((await fetch(`${base}/files/${RECORD_ID}/..%2Fmeta.json`)).status, 404);

    // Render: answers 202 straight away, then works in the background.
    const started = Date.now();
    const renderReply = await post("/render", { recordId: RECORD_ID });
    assert.equal(renderReply.status, 202);
    assert.ok(Date.now() - started < 2000, "render must answer at once");
    await jobs.idle();

    assert.equal(fields["Render status"], "done");
    for (const [field, file] of [["1_Img", "concept-1.png"], ["2_Img", "concept-2.png"], ["3_Img", "concept-3.png"], ["Before_Img", "before.png"]]) {
      const attachment = (fields[field] as Array<{ url: string }>)[0];
      assert.ok(attachment.url.startsWith(`${base}/files/${RECORD_ID}/${file}`), field);
      const image = Buffer.from(await (await fetch(attachment.url)).arrayBuffer());
      assert.equal(image.subarray(1, 4).toString(), "PNG", `${field} is a PNG`);
      assert.equal(image.readUInt32BE(16), 1440, `${field} is 1440px wide`);
    }
    // Full page: the designs are taller than one screen.
    const concept1 = fs.readFileSync(path.join(dataDir, "records", RECORD_ID, "concept-1.png"));
    assert.ok(concept1.readUInt32BE(20) > 2000, "full-page screenshot");

    // Compose needs a Winner.
    await post("/compose", { recordId: RECORD_ID });
    await jobs.idle();
    assert.match(String(fields["Render status"]), /Pick a Winner/);

    fields.Winner = "2_Img";
    assert.equal((await post("/compose", { recordId: RECORD_ID })).status, 202);
    await jobs.idle();
    assert.equal(fields["Render status"], "email image ready");
    assert.equal(fields["Email image URL"], `${base}/i/${RECORD_ID}.jpg`);
    assert.equal(fields["Preview URL"], `${base}/p/${RECORD_ID}`);
    assert.ok((fields["Email_Img"] as Array<{ url: string }>)[0].url.includes("/files/"));
    assert.equal(fields.Opens, undefined, "nothing counted yet");

    // Opening the image: a JPEG, 1200 wide, under 1 MB, and Opens goes up.
    const imageReply = await fetch(String(fields["Email image URL"]));
    assert.equal(imageReply.headers.get("content-type"), "image/jpeg");
    const jpeg = Buffer.from(await imageReply.arrayBuffer());
    assert.ok(jpeg.length < 1_000_000 && jpeg.length > 5000, `jpeg size ${jpeg.length}`);
    fs.writeFileSync(path.join(dataDir, "email-check.jpg"), jpeg);
    await tracker.idle();
    assert.equal(fields.Opens, 1);
    const firstOpened = fields["First opened"];
    assert.ok(firstOpened && fields["Last opened"]);

    await Promise.all([fetch(String(fields["Email image URL"])), fetch(String(fields["Email image URL"]))]);
    await tracker.idle();
    assert.equal(fields.Opens, 3, "two opens at the same moment are both counted");
    assert.equal(fields["First opened"], firstOpened, "First opened is set only once");

    // The preview page.
    const pageReply = await fetch(String(fields["Preview URL"]));
    const html = await pageReply.text();
    assert.equal(pageReply.status, 200);
    assert.ok(html.includes("mailto:adam@kortechnologies.ai"));
    assert.ok(html.includes("Test &lt;Shop&gt; &amp; Sons"), "business name is escaped");
    assert.ok(html.includes(`/files/${RECORD_ID}/concept-2.png`), "shows the winner");
    await tracker.idle();
    assert.equal(fields.Clicks, 1);

    // If Airtable is down, the image is still served.
    await new Promise((resolve) => fake.server.close(resolve));
    fake.server.closeAllConnections();
    assert.equal((await fetch(String(fields["Email image URL"]))).status, 200);
    await tracker.idle();

    console.log("data folder kept for inspection:", dataDir);
  } finally {
    listener.close();
    listener.closeAllConnections();
    fake.server.close();
  }
});
