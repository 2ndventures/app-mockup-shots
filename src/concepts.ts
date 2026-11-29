// Splits the "Agents Response" text into the three HTML pages.
//
// The text looks like this:
//   ===== CONCEPT 1 START =====
//   (a full HTML page)
//   ===== CONCEPT 1 END =====
//   ...and the same for 2 and 3.
//
// One wrinkle: "Agents Response" is a rich text field in Airtable. Rich text treats
// some characters as formatting, so HTML saved there can come back slightly changed
// (for example "*" turned into "_" or "-", and "\" added before "_").
// HTML wrapped in a code block (three backticks) comes back untouched.
// So: if the page is in a code block we use it as is. If not, we undo the changes
// we can recognise and report that a repair was needed.

export interface ConceptPages {
  /** The three pages, in order: concept 1, 2, 3. */
  pages: [string, string, string];
  /** True when at least one page was not in a code block and had to be repaired. */
  repaired: boolean;
}

/** An error with a message that is fine to show to the owner in Airtable. */
export class ConceptError extends Error {}

export function splitConcepts(agentsResponse: string): ConceptPages {
  if (!agentsResponse || !agentsResponse.trim()) {
    throw new ConceptError("Agents Response is empty.");
  }

  const pages: string[] = [];
  let repaired = false;

  for (const n of [1, 2, 3]) {
    const start = new RegExp(`=+\\s*CONCEPT\\s*${n}\\s*START\\s*=+`, "i");
    const end = new RegExp(`=+\\s*CONCEPT\\s*${n}\\s*END\\s*=+`, "i");
    const startMatch = start.exec(agentsResponse);
    if (!startMatch) throw new ConceptError(`Could not find the "CONCEPT ${n} START" marker in Agents Response.`);
    const afterStart = startMatch.index + startMatch[0].length;
    const endMatch = end.exec(agentsResponse.slice(afterStart));
    if (!endMatch) throw new ConceptError(`Could not find the "CONCEPT ${n} END" marker in Agents Response.`);

    const raw = agentsResponse.slice(afterStart, afterStart + endMatch.index).trim();
    const cleaned = cleanPage(raw);
    if (!/<[a-z!][\s\S]*>/i.test(cleaned.html)) {
      throw new ConceptError(`Concept ${n} does not contain an HTML page.`);
    }
    pages.push(cleaned.html);
    repaired = repaired || cleaned.repaired;
  }

  return { pages: pages as [string, string, string], repaired };
}

/** Removes a surrounding code block, or repairs rich-text damage when there is none. */
function cleanPage(raw: string): { html: string; repaired: boolean } {
  // Case 1: the page is inside a code block. Take what is inside, untouched.
  const fenced = /^```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(raw);
  if (fenced) return { html: fenced[1], repaired: false };

  // Case 2: no code block. Undo what rich text is known to do.
  const repairedHtml = repairRichText(raw);
  return { html: repairedHtml, repaired: repairedHtml !== raw };
}

/**
 * Best-effort repair of HTML that went through a rich text field.
 * This cannot be perfect (some information is lost when Airtable saves the text),
 * which is why the code-block route above is preferred.
 */
export function repairRichText(text: string): string {
  // Fix the CSS inside <style> ... </style>, where "*" matters most.
  let result = text.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open, css: string, close) => {
    let fixed = css;
    // Comments: "/_ note _/" was "/* note */".
    fixed = fixed.replace(/\/_/g, "/*").replace(/_\//g, "*/");
    // A line starting with "- " was a line starting with "* " (the "everything" selector).
    fixed = fixed.replace(/^([ \t]*)- /gm, "$1* ");
    // A lone "_" where a selector belongs was "*". Example: "_, _::before {".
    fixed = fixed.replace(/(^|[\s,>+~(])_(?=[\s,{:.\[#>+~)])/gm, "$1*");
    return open + fixed + close;
  });

  // Remove the backslashes rich text adds in front of formatting characters ("\_" -> "_").
  result = result.replace(/\\([\\`*_{}\[\]()#+\-.!>~|=<])/g, "$1");
  return result;
}
