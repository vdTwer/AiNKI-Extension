/**
 * What the popup edits, and the card it becomes. Pure functions, so the
 * rules are tested without a browser.
 */

export interface Source {
  title: string;
  url: string;
}

export interface Draft {
  front: string;
  back: string;
  /** The page text it started from. */
  selection?: string;
  image?: { src: string; side: "front" | "back" };
  source?: Source;
  /** Just made from a right-click; beats a saved draft. */
  fresh?: boolean;
  /** The tags as typed: words split by spaces or commas. */
  tags?: string;
}

export interface CardBody {
  front: string;
  back: string;
  front_image_id?: string;
  back_image_id?: string;
  tags?: string[];
}

/** The page a draft comes from. Firefox leaves either field out where it has none. */
export interface Page {
  title?: string | undefined;
  url?: string | undefined;
}

/** A new draft from a page. */
export function newDraft(tab: Page, from: { selection?: string | undefined; imageSrc?: string | undefined } = {}): Draft {
  const selection = (from.selection ?? "").trim();
  const d: Draft = { front: "", back: selection, selection };
  if (from.imageSrc) d.image = { src: from.imageSrc, side: "front" };
  if (tab.url && /^https?:/.test(tab.url)) d.source = { title: (tab.title ?? "").trim(), url: tab.url };
  return d;
}

/**
 * Which draft the popup opens with. A right-click always wins. Otherwise a
 * new selection starts a new draft, and without one the unsaved draft
 * comes back (the popup closes when it loses focus, so nothing is lost).
 * @param selection  What is selected on the page now.
 */
export function pickDraft(saved: Draft | undefined, selection: string, tab: Page): Draft {
  if (saved?.fresh) return { ...saved, fresh: false };
  const sel = selection.trim();
  if (sel && sel !== saved?.selection) return newDraft(tab, { selection: sel });
  return saved ?? newDraft(tab);
}

/** The source as a Markdown link, kept at the end of the back. */
export function sourceLink(source: Source): string {
  const title = (source.title || new URL(source.url).hostname).replace(/[[\]\\]/g, "\\$&");
  const url = source.url.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`);
  return `Source: [${title}](${url})`;
}

/** Why the draft can't be saved yet, or null. */
export function problem(d: Draft): string | null {
  if (!d.front.trim() && d.image?.side !== "front") return "Write a front first.";
  return null;
}

/**
 * The request body for POST /cards.
 * @param imageId  The uploaded image, if the draft has one.
 */
export function cardBody(d: Draft, imageId?: string): CardBody {
  const back = [d.back.trim(), d.source ? sourceLink(d.source) : ""].filter(Boolean).join("\n\n");
  const body: CardBody = { front: d.front.trim(), back };
  const tags = parseTags(d.tags ?? "");
  if (tags.length) body.tags = tags;
  if (imageId && d.image) body[d.image.side === "front" ? "front_image_id" : "back_image_id"] = imageId;
  return body;
}

/** One typed word as AiNKI compares tags: lower case, no leading #. */
function tagWord(w: string): string {
  return w.replace(/^#+/, "").toLowerCase();
}

/**
 * The tags in what was typed, in order and without repeats. AiNKI checks
 * each one and says which word isn't a tag.
 */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map(tagWord).filter(Boolean))];
}

/**
 * What the tags field can complete to: the text with its last word
 * finished as each known tag that starts with it and isn't written yet.
 */
export function tagChoices(text: string, known: readonly string[]): string[] {
  const cut = text.search(/[^\s,]*$/);
  const before = text.slice(0, cut);
  const word = tagWord(text.slice(cut));
  const written = new Set(parseTags(before));
  return known.filter((t) => t.startsWith(word) && !written.has(t)).map((t) => before + t);
}
