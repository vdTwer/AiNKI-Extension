/** Connect to (or disconnect from) an AiNKI server. */
import { connect, normalizeServer, revoke, type Session } from "./lib/oauth.js";

/** The element with this id, which options.html must have, as the kind it must be. */
function $<T extends HTMLElement>(id: string, kind: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof kind)) throw new Error(`options.html has no ${kind.name} #${id}.`);
  return el;
}

const form = $("connect", HTMLFormElement);
const serverInput = $("server", HTMLInputElement);
const connected = $("connected", HTMLElement);
const serverName = $("server-name", HTMLElement);
const shortcut = $("shortcut", HTMLElement);
const statusLine = $("status", HTMLElement);

function status(text: string, kind: "" | "ok" | "error" = ""): void {
  statusLine.textContent = text;
  statusLine.className = kind;
}

async function render(): Promise<void> {
  const stored = await browser.storage.local.get(["session", "server"]);
  const session = stored["session"] as Session | undefined;
  const server = stored["server"] as string | undefined;
  form.hidden = Boolean(session);
  connected.hidden = !session;
  if (session) serverName.textContent = session.server;
  else if (server) serverInput.value = server;
  const command = (await browser.commands.getAll()).find((c) => c.name === "_execute_action");
  if (command?.shortcut) shortcut.textContent = command.shortcut;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const server = normalizeServer(serverInput.value);
    await browser.storage.local.set({ server });
    status("Allow the extension in the AiNKI window that just opened…");
    const session = await connect({
      server,
      fetchFn: (u, i) => fetch(u, i),
      redirectUri: browser.identity.getRedirectURL(),
      authorize: (url) => browser.identity.launchWebAuthFlow({ url, interactive: true }),
    });
    await browser.storage.local.set({ session });
    status("Connected.", "ok");
  } catch (err) {
    status((err as Error).message, "error");
  }
  render();
});

$("disconnect", HTMLButtonElement).addEventListener("click", async () => {
  const session = (await browser.storage.local.get("session"))["session"] as Session | undefined;
  if (session) await revoke((u, i) => fetch(u, i), session);
  await browser.storage.local.remove("session");
  status("Disconnected.");
  render();
});

render();
