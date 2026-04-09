// RemoteChrome — remote control page (phone + laptop).
// Sends commands to Firebase, extension polls and executes them.

const $ = (id) => document.getElementById(id);
const state = {
  firebaseUrl: localStorage.getItem("rc_firebaseUrl") || "",
  sessionId: localStorage.getItem("rc_sessionId") || "",
  connected: false,
  lastCommandId: 0,
};

// Populate saved creds.
$("firebaseUrl").value = state.firebaseUrl;
$("sessionId").value = state.sessionId;

// ---------- Firebase REST helpers ----------
function path(sub) {
  return `${state.firebaseUrl.replace(/\/$/, "")}/sessions/${encodeURIComponent(state.sessionId)}/${sub}.json`;
}

async function fbPut(sub, data) {
  const res = await fetch(path(sub), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Firebase PUT " + res.status);
  return res.json();
}

async function fbGet(sub) {
  const res = await fetch(path(sub));
  if (!res.ok) throw new Error("Firebase GET " + res.status);
  return res.json();
}

// ---------- Logging ----------
function log(msg, cls = "") {
  const line = document.createElement("div");
  line.className = cls;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  $("log").prepend(line);
  while ($("log").childElementCount > 30) $("log").lastChild.remove();
}

// ---------- Command dispatch ----------
async function sendCommand(action, payload = {}) {
  if (!state.connected) { log("Not connected", "err"); return null; }
  const id = ++state.lastCommandId;
  try {
    await fbPut("command", { id, action, payload, consumed: false, ts: Date.now() });
    log(`→ ${action}`);
    // Wait for result
    const result = await waitForResult(id, 8000);
    if (result?.ok) {
      log(`← ${action} ok`, "ok");
      return result.result;
    } else {
      log(`← ${action} fail: ${result?.error || "timeout"}`, "err");
      return null;
    }
  } catch (e) {
    log(`× ${action}: ${e.message}`, "err");
    return null;
  }
}

async function waitForResult(id, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fbGet("result");
      if (r && r.id === id) return r;
    } catch {}
    await sleep(300);
  }
  return { ok: false, error: "timeout" };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---------- Connect / disconnect ----------
$("connectBtn").addEventListener("click", async () => {
  const firebaseUrl = $("firebaseUrl").value.trim();
  const sessionId = $("sessionId").value.trim();
  if (!firebaseUrl || !sessionId) { alert("Fill in both fields."); return; }
  state.firebaseUrl = firebaseUrl;
  state.sessionId = sessionId;
  localStorage.setItem("rc_firebaseUrl", firebaseUrl);
  localStorage.setItem("rc_sessionId", sessionId);
  state.connected = true;
  $("setup").hidden = true;
  $("control").hidden = false;
  $("sessionLabel").textContent = sessionId.slice(0, 10) + "…";
  log("Connected");
  // Ping to verify extension is listening
  const res = await sendCommand("ping");
  if (!res) log("No response from extension. Is it running?", "err");
});

$("disconnectBtn").addEventListener("click", () => {
  state.connected = false;
  $("setup").hidden = false;
  $("control").hidden = true;
});

// ---------- URL bar ----------
$("goBtn").addEventListener("click", () => {
  let url = $("urlInput").value.trim();
  if (!url) return;
  if (!/^https?:\/\//.test(url)) url = "https://" + url;
  sendCommand("navigate", { url });
});
$("urlInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("goBtn").click(); });

$("backBtn").addEventListener("click", () => sendCommand("back"));
$("fwdBtn").addEventListener("click", () => sendCommand("forward"));
$("reloadBtn").addEventListener("click", () => sendCommand("reload"));

// ---------- Screenshot view ----------
$("refreshBtn").addEventListener("click", async () => {
  const res = await sendCommand("screenshot");
  if (res?.dataUrl) {
    const img = $("screen");
    img.src = res.dataUrl;
    img.classList.add("visible");
    $("screenPlaceholder").style.display = "none";
    if (res.url) $("urlInput").value = res.url;
  }
});

// Click on screenshot → translate to normalized coords → send click.
$("screen").addEventListener("click", (e) => {
  const img = e.target;
  const rect = img.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  sendCommand("click", { nx, ny });
  // Auto-refresh view after a short delay so user sees effect.
  setTimeout(() => $("refreshBtn").click(), 600);
});

// ---------- Scrolling ----------
$("scrollUpBtn").addEventListener("click", () => sendCommand("scroll", { dx: 0, dy: -400 }));
$("scrollDnBtn").addEventListener("click", () => sendCommand("scroll", { dx: 0, dy: 400 }));

// ---------- Typing ----------
$("typeBtn").addEventListener("click", async () => {
  const text = $("typeInput").value;
  if (!text) return;
  await sendCommand("type", { text });
  $("typeInput").value = "";
});
$("typeInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("typeBtn").click(); });

$("enterBtn").addEventListener("click", () => sendCommand("key", { key: "Enter" }));
$("tabKeyBtn").addEventListener("click", () => sendCommand("key", { key: "Tab" }));
$("escBtn").addEventListener("click", () => sendCommand("key", { key: "Escape" }));

// ---------- Tabs ----------
$("tabsBtn").addEventListener("click", async () => {
  const tabs = await sendCommand("tabs");
  if (!tabs) return;
  const choice = prompt(
    "Tabs:\n" + tabs.map((t, i) => `${i + 1}. ${t.title}`).join("\n") + "\n\nEnter number to switch:"
  );
  const idx = parseInt(choice, 10) - 1;
  if (tabs[idx]) sendCommand("switchtab", { tabId: tabs[idx].id });
});
$("newTabBtn").addEventListener("click", () => {
  const url = prompt("New tab URL?", "https://");
  if (url) sendCommand("newtab", { url });
});
$("closeTabBtn").addEventListener("click", () => {
  if (confirm("Close current tab?")) sendCommand("closetab");
});

// Auto-connect if creds already saved.
if (state.firebaseUrl && state.sessionId) {
  $("connectBtn").click();
}
