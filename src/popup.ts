/**
 * The add-card popup. It opens from the toolbar, the shortcut or a
 * right-click, and creates a card only on "Add card" or Ctrl+Enter. The
 * tags field starts empty with each new draft, as on AiNKI's Add page.
 */
import { Api, NotConnected, storageStore } from "./lib/api.js";
import { cardBody, parseTags, pickDraft, problem, tagChoices, type Draft } from "./lib/card.js";

/** The element with this id, which popup.html must have, as the kind it must be. */
function $<T extends HTMLElement>(id: string, kind: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error(`popup.html has no ${kind.name} #${id}.`);
  return el;
}

const card = $("card", HTMLFormElement);
const connectBox = $("connect", HTMLElement);
const connectWhy = $("connect-why", HTMLElement);
const front = $("front", HTMLTextAreaElement);
const back = $("back", HTMLTextAreaElement);
const tags = $("tags", HTMLInputElement);
const tagList = $("tag-list", HTMLDataListElement);
const imageBox = $("image", HTMLElement);
const imagePreview = $("image-preview", HTMLImageElement);
const source = $("source", HTMLElement);
const add = $("add", HTMLButtonElement);
const statusLine = $("status", HTMLElement);
const sides = [...document.querySelectorAll<HTMLInputElement>('input[name="side"]')];

const api = new Api({ store: storageStore(browser.storage.local), fetchFn: (u, i) => fetch(u, i) });

let draft: Draft;
let busy = false;
/** The tags AiNKI knows, for completion. */
let known: string[] = [];

function status(text: string, kind: "" | "ok" | "error" = ""): void {
  statusLine.textContent = text;
  statusLine.className = kind;
}

function showConnect(why?: string): void {
  card.hidden = true;
  connectBox.hidden = false;
  if (why) connectWhy.textContent = why;
}

/** What is selected in the tab, or "" where scripts can't run (about: pages). */
async function selectionIn(tabId: number | undefined): Promise<string> {
  if (tabId === undefined) return "";
  try {
    const [r] = await browser.scripting.executeScript({ target: { tabId }, func: () => String(getSelection() ?? "") });
    return typeof r?.result === "string" ? r.result : "";
  } catch {
    return "";
  }
}

function keep(): void {
  browser.storage.session.set({ draft });
}

function render(): void {
  front.value = draft.front;
  back.value = draft.back;
  tags.value = draft.tags ?? "";
  offerTags();
  imageBox.hidden = !draft.image;
  if (draft.image) {
    imagePreview.src = draft.image.src;
    for (const r of sides) r.checked = r.value === draft.image.side;
  }
  source.hidden = !draft.source;
  if (draft.source) source.textContent = `Source: ${draft.source.title || draft.source.url}`;
}

/** The datalist offers the known tags that finish the word being typed. */
function offerTags(): void {
  tagList.replaceChildren(
    ...tagChoices(tags.value, known).map((v) => Object.assign(document.createElement("option"), { value: v })),
  );
}

async function loadTags(): Promise<void> {
  known = (await api.tags()).map((t) => t.tag);
  offerTags();
}

async function imageBlob(src: string): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(src, { credentials: "include" });
  } catch (e) {
    throw new Error(`Could not load the image: ${(e as Error).message}`);
  }
  if (!res.ok) throw new Error(`Could not load the image (HTTP ${res.status}).`);
  return uploadable(await res.blob());
}

/** AiNKI reads PNG, JPEG, GIF and WebP. Anything else (SVG, AVIF) is redrawn as a PNG. */
const READABLE = ["image/png", "image/jpeg", "image/gif", "image/webp"];

async function uploadable(blob: Blob): Promise<Blob> {
  if (READABLE.includes(blob.type)) return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || 1200;
    canvas.height = img.naturalHeight || 800;
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("empty");
    return png;
  } catch {
    throw new Error("This picture's format can't be read. Try another image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function save(): Promise<void> {
  if (busy) return;
  const why = problem(draft);
  if (why) {
    status(why, "error");
    front.focus();
    return;
  }
  busy = true;
  add.disabled = true;
  status("Adding…");
  try {
    const imageId = draft.image ? (await api.uploadImage(await imageBlob(draft.image.src))).image_id : undefined;
    await api.createCard(cardBody(draft, imageId));
    await browser.storage.session.remove("draft");
    const tagged = parseTags(draft.tags ?? "");
    status(tagged.length ? `Added, tagged ${tagged.join(" ")}.` : "Added.", "ok");
    setTimeout(() => window.close(), 1200);
  } catch (e) {
    // The draft stays saved, so nothing typed is lost.
    if (e instanceof NotConnected) showConnect(e.message);
    else status((e as Error).message, "error");
    busy = false;
    add.disabled = false;
  }
}

function wire(): void {
  front.addEventListener("input", () => ((draft.front = front.value), keep()));
  back.addEventListener("input", () => ((draft.back = back.value), keep()));
  tags.addEventListener("input", () => {
    draft.tags = tags.value;
    keep();
    offerTags();
  });
  for (const r of sides) {
    r.addEventListener("change", () => {
      if (draft.image) draft.image.side = r.value === "back" ? "back" : "front";
      keep();
    });
  }
  $("image-remove", HTMLButtonElement).addEventListener("click", () => {
    delete draft.image;
    keep();
    render();
  });
  card.addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  });
  $("settings", HTMLButtonElement).addEventListener("click", () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
  $("open-options", HTMLButtonElement).addEventListener("click", () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
}

async function main(): Promise<void> {
  wire();
  const { session } = await browser.storage.local.get("session");
  if (!session) return showConnect();
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const pending: Draft | null = await browser.runtime.sendMessage("take-pending");
  const saved = (await browser.storage.session.get("draft"))["draft"] as Draft | undefined;
  draft = pickDraft(pending ?? saved, pending ? "" : await selectionIn(tab?.id), tab ?? {});
  keep();
  render();
  card.hidden = false;
  front.focus();
  // Decks are gone from AiNKI; forget the one this popup used to remember.
  await browser.storage.local.remove("lastDeck");
  try {
    await loadTags();
  } catch (e) {
    // Adding still works without completion.
    if (e instanceof NotConnected) showConnect(e.message);
    else status(`Could not load your tags: ${(e as Error).message}`, "error");
  }
}

main().catch((e) => {
  card.hidden = false;
  status(String(e?.message ?? e), "error");
});
