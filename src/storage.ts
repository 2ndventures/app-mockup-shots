// Where image files are kept on disk (the Railway volume) and their public addresses.
//
// Layout:  <data folder>/records/<record id>/concept-1.png
//                                            concept-2.png
//                                            concept-3.png
//                                            before.png
//                                            email.jpg      (the before/after image)
//                                            meta.json      (which design won, business name)

import fs from "node:fs/promises";
import path from "node:path";
import { Config } from "./config";

/** The only file names that are ever stored or served. */
export const FILE_NAMES = ["concept-1.png", "concept-2.png", "concept-3.png", "before.png", "email.jpg"] as const;
export type FileName = (typeof FILE_NAMES)[number];

/** A few facts saved when the email image is built, so public pages never need to wait on Airtable. */
export interface RecordMeta {
  winner: 1 | 2 | 3;
  business: string;
  composedAt: string;
}

export class Storage {
  constructor(private config: Config) {}

  private recordDir(recordId: string): string {
    return path.join(this.config.dataDir, "records", recordId);
  }

  filePath(recordId: string, name: FileName): string {
    return path.join(this.recordDir(recordId), name);
  }

  async exists(recordId: string, name: FileName): Promise<boolean> {
    try {
      await fs.access(this.filePath(recordId, name));
      return true;
    } catch {
      return false;
    }
  }

  /** Saves a file. Writes to a temporary name first so a half-written file is never served. */
  async save(recordId: string, name: FileName, data: Buffer): Promise<void> {
    const target = this.filePath(recordId, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temp, data);
    await fs.rename(temp, target);
  }

  async saveMeta(recordId: string, meta: RecordMeta): Promise<void> {
    const target = path.join(this.recordDir(recordId), "meta.json");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(meta, null, 2));
  }

  async readMeta(recordId: string): Promise<RecordMeta | null> {
    try {
      const text = await fs.readFile(path.join(this.recordDir(recordId), "meta.json"), "utf8");
      const meta = JSON.parse(text);
      if (![1, 2, 3].includes(meta.winner)) return null;
      return meta as RecordMeta;
    } catch {
      return null;
    }
  }

  /**
   * Public address of a stored file. Airtable downloads attachments from here.
   * The "?v=" part changes on every render so Airtable never reuses an old copy.
   */
  fileUrl(recordId: string, name: FileName, version = Date.now()): string {
    return `${this.config.publicBaseUrl}/files/${recordId}/${name}?v=${version}`;
  }

  /** The permanent address of the before/after image, for use inside the email body. */
  emailImageUrl(recordId: string): string {
    return `${this.config.publicBaseUrl}/i/${recordId}.jpg`;
  }

  /** The permanent address of the page that shows the full winning design. */
  previewUrl(recordId: string): string {
    return `${this.config.publicBaseUrl}/p/${recordId}`;
  }
}
