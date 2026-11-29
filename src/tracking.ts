// Counts email opens and preview-page clicks in Airtable.
// Nothing in here is ever allowed to break the image or the page: every failure is
// logged and then ignored.

import { Airtable } from "./airtable";
import { FIELDS } from "./config";
import { logError } from "./log";

export class Tracker {
  // Airtable has no "add 1" command, so we read the number and write it back plus one.
  // Updates for the same record wait for each other so two opens are not counted as one.
  private lines = new Map<string, Promise<void>>();

  constructor(private airtable: Airtable) {}

  /** Adds 1 to Opens, sets First opened once, and updates Last opened. */
  recordOpen(recordId: string): void {
    this.inLine(recordId, async () => {
      const record = await this.airtable.getRecord(recordId);
      const now = new Date().toISOString();
      const update: Record<string, unknown> = {
        [FIELDS.opens]: toNumber(record.fields[FIELDS.opens]) + 1,
        [FIELDS.lastOpened]: now,
      };
      if (!record.fields[FIELDS.firstOpened]) update[FIELDS.firstOpened] = now;
      await this.airtable.updateRecord(recordId, update);
    });
  }

  /** Adds 1 to Clicks. */
  recordClick(recordId: string): void {
    this.inLine(recordId, async () => {
      const record = await this.airtable.getRecord(recordId);
      await this.airtable.updateRecord(recordId, { [FIELDS.clicks]: toNumber(record.fields[FIELDS.clicks]) + 1 });
    });
  }

  /** Resolves when all pending updates are written. Used by tests. */
  async idle(): Promise<void> {
    await Promise.all([...this.lines.values()]);
  }

  private inLine(recordId: string, work: () => Promise<void>): void {
    const previous = this.lines.get(recordId) ?? Promise.resolve();
    const next = previous.then(work).catch((error) => logError("tracking update failed", error, { recordId }));
    this.lines.set(recordId, next);
    // Tidy up once this record has nothing left waiting.
    void next.then(() => {
      if (this.lines.get(recordId) === next) this.lines.delete(recordId);
    });
  }
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
