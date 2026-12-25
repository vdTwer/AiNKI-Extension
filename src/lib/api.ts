/**
 * The AiNKI REST API (/api/v1), with the OAuth session kept fresh.
 */
import type { CardBody } from "./card.js";
import { refresh, TokenError, type Fetch, type Session } from "./oauth.js";

/** Where the session lives: `browser.storage.local` in the extension, a map in tests. */
export interface SessionStore {
  load: () => Promise<Session | undefined>;
  save: (s: Session) => Promise<void>;
  clear: () => Promise<void>;
}

/** The user has to connect (again) on the options page. */
export class NotConnected extends Error {
  constructor(message = "Connect the extension to AiNKI first.") {
    super(message);
  }
}

/** Refresh this long before the access token runs out. */
const MARGIN_MS = 60_000;

export class Api {
  readonly store: SessionStore;
  readonly fetchFn: Fetch;
  readonly now: () => number;

  constructor({ store, fetchFn, now = Date.now }: { store: SessionStore; fetchFn: Fetch; now?: () => number }) {
    this.store = store;
    this.fetchFn = fetchFn;
    this.now = now;
  }

  async session(): Promise<Session> {
    const s = await this.store.load();
    if (!s) throw new NotConnected();
    return s;
  }

  /**
   * A session with a usable access token, refreshed if it is (nearly) out.
   * @param force  Refresh even if it looks valid.
   */
  async fresh(force = false): Promise<Session> {
    const s = await this.session();
    if (!force && s.expiresAt - MARGIN_MS > this.now()) return s;
    try {
      const next = await refresh(this.fetchFn, s, this.now());
      await this.store.save(next);
      return next;
    } catch (e) {
      if (e instanceof TokenError && e.status < 500) {
        // Revoked under Agent access, or unused for 90 days.
        await this.store.clear();
        throw new NotConnected("The connection to AiNKI ended. Connect again.");
      }
      throw e;
    }
  }

  /** @param path  Below /api/v1. */
  async call<T>(method: string, path: string, body: { json?: unknown; blob?: Blob } = {}): Promise<T> {
    const send = (s: Session) => {
      const headers: Record<string, string> = { Authorization: `Bearer ${s.access}` };
      let payload: BodyInit | null = null;
      if (body.json !== undefined) {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body.json);
      } else if (body.blob) {
        headers["Content-Type"] = body.blob.type || "application/octet-stream";
        payload = body.blob;
      }
      return this.fetchFn(`${s.server}/api/v1${path}`, { method, headers, body: payload });
    };
    let res = await send(await this.fresh());
    // The token can end early (server restart, clock skew): retry once.
    if (res.status === 401) res = await send(await this.fresh(true));
    if (!res.ok) {
      let msg = `AiNKI answered ${res.status}.`;
      try {
        const e: { error?: string } = await res.json();
        if (e.error) msg = e.error.charAt(0).toUpperCase() + e.error.slice(1);
      } catch {
        // Not JSON (a proxy's error page): keep the status.
      }
      throw new Error(res.status === 403 ? `${msg}. Connect again and allow it to add cards.` : msg);
    }
    return res.json();
  }

  /** Every tag the token sees, with what carries it. */
  tags(): Promise<{ tag: string; questions: number; open_questions: number; docs: number; paused: boolean }[]> {
    return this.call("GET", "/tags");
  }

  createCard(card: CardBody): Promise<unknown> {
    return this.call("POST", "/cards", { json: card });
  }

  uploadImage(blob: Blob): Promise<{ image_id: string }> {
    return this.call("POST", "/images", { blob });
  }
}

/** A session store on `browser.storage.local`. */
export function storageStore(area: browser.storage.StorageArea): SessionStore {
  return {
    load: async () => (await area.get("session"))["session"] as Session | undefined,
    save: (s) => area.set({ session: s }),
    clear: () => area.remove("session"),
  };
}
