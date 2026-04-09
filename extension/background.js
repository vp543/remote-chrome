// RemoteChrome — background service worker
// Polls Firebase Realtime Database for commands and executes them on the active tab.

const POLL_INTERVAL_SEC = 1; // how often to poll Firebase (seconds)
const ALARM_NAME = "remote-chrome-poll";

// ---------- Storage helpers ----------
async function getConfig() {
  const { firebaseUrl, sessionId, active, targetTabId } = await chrome.storage.local.get([
    "firebaseUrl",
    "sessionId",
    "active",
    "targetTabId",
  ]);
  return { firebaseUrl, sessionId, active: !!active, targetTabId };
}

async function setConfig(patch) {
  await chrome.storage.local.set(patch);
}

// ---------- Session lifecycle ----------
async function startSession() {
  const tab = await getActiveTab();
  if (!tab) throw new Error("No active tab found.");
  await setConfig({ active: true, targetTabId: tab.id });
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: POLL_INTERVAL_SEC / 60 });
  // Do an immediate first poll so it feels snappy.
  pollOnce().catch(console.error);
  // Announce tab info to the remote.
  await pushStatus({ event: "session_started", tab: describeTab(tab) });
}

async function stopSession() {
  await setConfig({ active: false, targetTabId: null });
  await chrome.alarms.clear(ALARM_NAME);
  await pushStatus({ event: "session_stopped" });
}

function describeTab(tab) {
  return { id: tab.id, url: tab.url, title: tab.title };
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function getTargetTab() {
  const { targetTabId } = await getConfig();
  if (!targetTabId) return null;
  try {
    return await chrome.tabs.get(targetTabId);
  } catch (e) {
    return null;
  }
}

// ---------- Firebase REST helpers ----------
function sessionPath(cfg, sub) {
  // Path: /sessions/{sessionId}/{sub}.json
  return `${cfg.firebaseUrl.replace(/\/$/, "")}/sessions/${encodeURIComponent(cfg.sessionId)}/${sub}.json`;
}

async function fbGet(cfg, sub) {
  const res = await fetch(sessionPath(cfg, sub));
  if (!res.ok) throw new Error(`Firebase GET failed: ${res.status}`);
  return res.json();
}

async function fbPut(cfg, sub, data) {
  const res = await fetch(sessionPath(cfg, sub), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Firebase PUT failed: ${res.status}`);
  return res.json();
}

async function fbDelete(cfg, sub) {
  await fetch(sessionPath(cfg, sub), { method: "DELETE" });
}

async function pushStatus(status) {
  const cfg = await getConfig();
  if (!cfg.firebaseUrl || !cfg.sessionId) return;
  await fbPut(cfg, "status", { ...status, ts: Date.now() });
}

// ---------- Polling & command execution ----------
async function pollOnce() {
  const cfg = await getConfig();
  if (!cfg.active || !cfg.firebaseUrl || !cfg.sessionId) return;

  let command;
  try {
    command = await fbGet(cfg, "command");
  } catch (e) {
    console.warn("Poll failed", e);
    return;
  }
  if (!command || command.consumed) return;

  // Mark consumed immediately so we don't execute it twice.
  await fbPut(cfg, "command", { ...command, consumed: true });

  try {
    const result = await executeCommand(command);
    await fbPut(cfg, "result", { id: command.id, ok: true, result, ts: Date.now() });
  } catch (err) {
    console.error("Command failed", err);
    await fbPut(cfg, "result", { id: command.id, ok: false, error: String(err), ts: Date.now() });
  }
}

async function executeCommand(command) {
  const { action, payload = {} } = command;
  const tab = await getTargetTab();
  if (!tab && action !== "newtab" && action !== "tabs" && action !== "ping") {
    throw new Error("Target tab is gone. Start a new session.");
  }

  switch (action) {
    case "ping":
      return { pong: true, ts: Date.now() };

    case "screenshot": {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 });
      return { dataUrl, url: tab.url, title: tab.title };
    }

    case "info":
      return describeTab(tab);

    case "navigate":
      await chrome.tabs.update(tab.id, { url: payload.url });
      return { ok: true };

    case "back":
      await chrome.tabs.goBack(tab.id);
      return { ok: true };

    case "forward":
      await chrome.tabs.goForward(tab.id);
      return { ok: true };

    case "reload":
      await chrome.tabs.reload(tab.id);
      return { ok: true };

    case "newtab": {
      const t = await chrome.tabs.create({ url: payload.url || "chrome://newtab/" });
      await setConfig({ targetTabId: t.id });
      return { ok: true, tab: describeTab(t) };
    }

    case "closetab":
      await chrome.tabs.remove(tab.id);
      return { ok: true };

    case "tabs": {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      return tabs.map(describeTab);
    }

    case "switchtab":
      await chrome.tabs.update(payload.tabId, { active: true });
      await setConfig({ targetTabId: payload.tabId });
      return { ok: true };

    case "scroll":
      await runInTab(tab.id, (dx, dy) => window.scrollBy(dx, dy), [payload.dx || 0, payload.dy || 0]);
      return { ok: true };

    case "scrollto":
      await runInTab(tab.id, (y) => window.scrollTo(0, y), [payload.y || 0]);
      return { ok: true };

    case "click": {
      // Click at normalized coordinates (0..1) relative to current viewport.
      const { nx, ny, selector } = payload;
      if (selector) {
        await runInTab(tab.id, (sel) => {
          const el = document.querySelector(sel);
          if (!el) throw new Error("Element not found: " + sel);
          el.scrollIntoView({ block: "center" });
          el.click();
        }, [selector]);
      } else {
        await runInTab(tab.id, (nx, ny) => {
          const x = Math.round(nx * window.innerWidth);
          const y = Math.round(ny * window.innerHeight);
          const el = document.elementFromPoint(x, y);
          if (!el) throw new Error("No element at point");
          const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
          el.dispatchEvent(new MouseEvent("mousedown", opts));
          el.dispatchEvent(new MouseEvent("mouseup", opts));
          el.dispatchEvent(new MouseEvent("click", opts));
          if (typeof el.focus === "function") el.focus();
        }, [nx, ny]);
      }
      return { ok: true };
    }

    case "type": {
      // Type text into currently focused input.
      await runInTab(tab.id, (text) => {
        const el = document.activeElement;
        if (!el) throw new Error("No focused element");
        const tag = (el.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea") {
          const setter = Object.getOwnPropertyDescriptor(el.__proto__, "value").set;
          setter.call(el, (el.value || "") + text);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (el.isContentEditable) {
          document.execCommand("insertText", false, text);
        } else {
          throw new Error("Focused element is not editable");
        }
      }, [payload.text || ""]);
      return { ok: true };
    }

    case "key": {
      // Dispatch a key event (e.g. Enter, Escape, Tab, ArrowDown).
      await runInTab(tab.id, (key) => {
        const el = document.activeElement || document.body;
        const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        el.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
      }, [payload.key]);
      return { ok: true };
    }

    case "clear": {
      // Clear focused input.
      await runInTab(tab.id, () => {
        const el = document.activeElement;
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(el.__proto__, "value")?.set;
        if (setter) {
          setter.call(el, "");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }, []);
      return { ok: true };
    }

    default:
      throw new Error("Unknown action: " + action);
  }
}

async function runInTab(tabId, func, args) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args,
    world: "MAIN",
  });
  return res?.result;
}

// ---------- Event listeners ----------
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) pollOnce().catch(console.error);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "start") {
        await startSession();
        sendResponse({ ok: true });
      } else if (msg.type === "stop") {
        await stopSession();
        sendResponse({ ok: true });
      } else if (msg.type === "status") {
        const cfg = await getConfig();
        sendResponse({ ok: true, cfg });
      } else if (msg.type === "setCreds") {
        await setConfig({ firebaseUrl: msg.firebaseUrl, sessionId: msg.sessionId });
        sendResponse({ ok: true });
      }
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
  })();
  return true; // keep channel open for async response
});
