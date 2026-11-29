// The two background jobs: "render" (make the images) and "compose" (make the before/after image).
// Both reply to Airtable straight away and do their work afterwards, because an
// Airtable script gives up after 30 seconds.

import { Airtable, AirtableError, AirtableFields, AttachmentInput } from "./airtable";
import { composeBeforeAfter, renderConcept, RenderError, screenshotWebsite, withBrowser } from "./browser";
import { ConceptError, splitConcepts } from "./concepts";
import { FIELDS } from "./config";
import { logError, logInfo } from "./log";
import { isPublicUrl } from "./safety";
import { FileName, Storage } from "./storage";

export class Jobs {
  // Jobs run one at a time, in the order they arrive, so the browser never
  // uses more memory than one job needs.
  private queue: Promise<void> = Promise.resolve();
  private waiting = new Set<string>();

  constructor(
    private airtable: Airtable,
    private storage: Storage,
  ) {}

  /** Puts a job in line. Returns false if the same job for the same record is already waiting. */
  enqueue(kind: "render" | "compose", recordId: string): boolean {
    const key = `${kind}:${recordId}`;
    if (this.waiting.has(key)) return false;
    this.waiting.add(key);
    this.queue = this.queue.then(async () => {
      this.waiting.delete(key);
      const started = Date.now();
      try {
        if (kind === "render") await this.render(recordId);
        else await this.compose(recordId);
        logInfo(`${kind} finished`, { recordId, seconds: Math.round((Date.now() - started) / 1000) });
      } catch (error) {
        // Tell the owner what went wrong, in the Render status field.
        logError(`${kind} failed`, error, { recordId });
        await this.writeStatus(recordId, plainError(error));
      }
    });
    return true;
  }

  /** Resolves when every job in line has finished. Used by tests. */
  idle(): Promise<void> {
    return this.queue;
  }

  private async writeStatus(recordId: string, status: string): Promise<void> {
    try {
      await this.airtable.updateRecord(recordId, { [FIELDS.renderStatus]: status.slice(0, 250) });
    } catch (error) {
      logError("could not write Render status", error, { recordId });
    }
  }

  // ---------------------------------------------------------------- render

  private async render(recordId: string): Promise<void> {
    // a. Read the record and split Agents Response into the three pages.
    const record = await this.airtable.getRecord(recordId);
    await this.writeStatus(recordId, "working...");
    const concepts = splitConcepts(String(record.fields[FIELDS.agentsResponse] ?? ""));

    const update: AirtableFields = {};
    const problems: string[] = [];
    const version = Date.now();
    const attach = (name: FileName, filename: string): AttachmentInput[] => [
      { url: this.storage.fileUrl(recordId, name, version), filename },
    ];

    await withBrowser(async (browser) => {
      // b. Render each design and attach it to 1_Img, 2_Img, 3_Img.
      const imageFields = [FIELDS.img1, FIELDS.img2, FIELDS.img3];
      for (let i = 0; i < 3; i++) {
        const name = `concept-${i + 1}.png` as FileName;
        try {
          const png = await renderConcept(browser, concepts.pages[i]);
          await this.storage.save(recordId, name, png);
          update[imageFields[i]] = attach(name, `${i + 1}_img.png`);
        } catch (error) {
          logError("concept render failed", error, { recordId, concept: i + 1 });
          problems.push(`Design ${i + 1} could not be rendered.`);
        }
      }

      // c. Screenshot the current website and attach it to Before_Img.
      try {
        const png = await screenshotWebsite(browser, String(record.fields[FIELDS.currentWebsite] ?? ""));
        await this.storage.save(recordId, "before.png", png);
        update[FIELDS.beforeImg] = attach("before.png", "before.png");
      } catch (error) {
        logError("website screenshot failed", error, { recordId });
        problems.push(plainError(error));
      }
    });

    // d. Write the result.
    let status = "done";
    if (problems.length > 0) status = problems.join(" ");
    else if (concepts.repaired) status = "done (the HTML was not in a code block and had to be repaired - check the designs)";
    update[FIELDS.renderStatus] = status.slice(0, 250);
    await this.airtable.updateRecord(recordId, update);
  }

  // --------------------------------------------------------------- compose

  private async compose(recordId: string): Promise<void> {
    const record = await this.airtable.getRecord(recordId);

    // Winner is "1_Img", "2_Img" or "3_Img".
    const winnerMatch = /^([123])_Img$/i.exec(String(record.fields[FIELDS.winner] ?? "").trim());
    if (!winnerMatch) throw new RenderError("Pick a Winner first (1_Img, 2_Img or 3_Img).");
    const winner = Number(winnerMatch[1]) as 1 | 2 | 3;
    const winnerFile = `concept-${winner}.png` as FileName;
    const winnerField = [FIELDS.img1, FIELDS.img2, FIELDS.img3][winner - 1];

    // The two pictures should already be on disk from the render step.
    // If one is not (for example it was attached by hand), fetch it from Airtable.
    await this.ensureLocalCopy(recordId, winnerFile, record.fields[winnerField], `${winnerField} is empty. Run the render step first.`);
    await this.ensureLocalCopy(recordId, "before.png", record.fields[FIELDS.beforeImg], "Before_Img is empty. Run the render step first.");

    const jpeg = await withBrowser((browser) =>
      composeBeforeAfter(browser, this.storage.filePath(recordId, "before.png"), this.storage.filePath(recordId, winnerFile)),
    );
    await this.storage.save(recordId, "email.jpg", jpeg);
    await this.storage.saveMeta(recordId, {
      winner,
      business: String(record.fields[FIELDS.business] ?? "").trim(),
      composedAt: new Date().toISOString(),
    });

    await this.airtable.updateRecord(recordId, {
      // Attached from /files/... (not /i/...) so Airtable fetching it does not count as an open.
      [FIELDS.emailImg]: [{ url: this.storage.fileUrl(recordId, "email.jpg"), filename: "before_after.jpg" }],
      [FIELDS.emailImageUrl]: this.storage.emailImageUrl(recordId),
      [FIELDS.previewUrl]: this.storage.previewUrl(recordId),
      [FIELDS.renderStatus]: "email image ready",
    });
  }

  /** Makes sure a picture is on disk, downloading the Airtable attachment if needed. */
  private async ensureLocalCopy(recordId: string, name: FileName, attachments: unknown, messageIfMissing: string): Promise<void> {
    if (await this.storage.exists(recordId, name)) return;
    const first = Array.isArray(attachments) ? (attachments[0] as { url?: string } | undefined) : undefined;
    if (!first?.url || !(await isPublicUrl(first.url))) throw new RenderError(messageIfMissing);

    const response = await fetch(first.url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new RenderError(messageIfMissing);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length === 0 || data.length > 30_000_000) throw new RenderError(messageIfMissing);
    await this.storage.save(recordId, name, data);
  }
}

/** Turns any error into one short sentence that makes sense to a non-programmer. */
function plainError(error: unknown): string {
  if (error instanceof ConceptError || error instanceof RenderError || error instanceof AirtableError) {
    return error.message;
  }
  return "Something unexpected went wrong. Try again; if it keeps happening, check the service logs.";
}
