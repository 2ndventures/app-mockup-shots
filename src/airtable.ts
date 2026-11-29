// A small Airtable client. It can only talk to the one test table named in config.ts.

import { AIRTABLE_BASE_ID, AIRTABLE_TABLE_ID, Config, FIELDS } from "./config";

export type AirtableFields = Record<string, unknown>;

export interface AirtableRecord {
  id: string;
  fields: AirtableFields;
}

/** An image to attach to a record. Airtable downloads it from the url. */
export interface AttachmentInput {
  url: string;
  filename: string;
}

/** An error whose message is safe and short enough to show in Airtable. */
export class AirtableError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export class Airtable {
  constructor(private config: Config) {}

  /** Makes one call to Airtable. Waits and retries if Airtable says "too many requests". */
  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const url = `${this.config.airtableApiUrl}${path}`;
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.airtableToken}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });

      if ((response.status === 429 || response.status >= 500) && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
        continue;
      }
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new AirtableError(explainAirtableError(response.status, text), response.status);
      }
      return response.json();
    }
  }

  private recordPath(recordId: string): string {
    return `/v0/${AIRTABLE_BASE_ID}/${AIRTABLE_TABLE_ID}/${recordId}`;
  }

  async getRecord(recordId: string): Promise<AirtableRecord> {
    return this.call("GET", this.recordPath(recordId));
  }

  /** Changes only the fields given. Every other field is left alone. */
  async updateRecord(recordId: string, fields: AirtableFields): Promise<AirtableRecord> {
    return this.call("PATCH", this.recordPath(recordId), { fields });
  }

  /**
   * Creates the fields this service writes to, if they are not in the table yet.
   * Runs once when the service starts. If it fails (for example the token is not
   * allowed to change the table layout) the service keeps running.
   */
  async ensureFields(): Promise<string[]> {
    const meta = await this.call("GET", `/v0/meta/bases/${AIRTABLE_BASE_ID}/tables`);
    const table = (meta.tables as any[]).find((t) => t.id === AIRTABLE_TABLE_ID);
    if (!table) throw new Error("The test table was not found in the base.");
    const existing = new Set((table.fields as any[]).map((f) => String(f.name).toLowerCase()));

    const dateTimeOptions = {
      dateFormat: { name: "us" },
      timeFormat: { name: "12hour" },
      timeZone: "America/Detroit",
    };
    const wanted: Array<{ name: string; type: string; options?: unknown }> = [
      { name: FIELDS.beforeImg, type: "multipleAttachments" },
      { name: FIELDS.emailImg, type: "multipleAttachments" },
      { name: FIELDS.emailImageUrl, type: "url" },
      { name: FIELDS.previewUrl, type: "url" },
      { name: FIELDS.opens, type: "number", options: { precision: 0 } },
      { name: FIELDS.firstOpened, type: "dateTime", options: dateTimeOptions },
      { name: FIELDS.lastOpened, type: "dateTime", options: dateTimeOptions },
      { name: FIELDS.clicks, type: "number", options: { precision: 0 } },
      { name: FIELDS.renderStatus, type: "singleLineText" },
    ];

    const created: string[] = [];
    for (const field of wanted) {
      if (existing.has(field.name.toLowerCase())) continue;
      await this.call("POST", `/v0/meta/bases/${AIRTABLE_BASE_ID}/tables/${AIRTABLE_TABLE_ID}/fields`, field);
      created.push(field.name);
    }
    return created;
  }
}

/** Turns an Airtable error into one short plain-English sentence. */
function explainAirtableError(status: number, body: string): string {
  if (status === 401) return "Airtable rejected the token. Check AIRTABLE_TOKEN in Railway.";
  if (status === 403) return "The Airtable token is not allowed to do this. Check its access to the base.";
  if (status === 404) return "Record not found in the test table.";
  if (status === 422) {
    let detail = "";
    try {
      detail = JSON.parse(body)?.error?.message ?? "";
    } catch {
      /* the body was not JSON, ignore it */
    }
    return `Airtable did not accept the update. ${detail}`.trim();
  }
  if (status === 429) return "Airtable is busy (too many requests). Try again in a minute.";
  return `Airtable returned an error (${status}).`;
}
