// RemoteChrome popup — saves creds, starts/stops session, shows status.

const $ = (id) => document.getElementById(id);

async function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

function uuid() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

async function refreshStatus() {
  const res = await send({ type: "status" });
  if (!res?.ok) return;
  const { firebaseUrl, sessionId, active } = res.cfg || {};
  if (firebaseUrl) $("firebaseUrl").value = firebaseUrl;
  if (sessionId) $("sessionId").value = sessionId;
  if (active) {
    $("status").textContent = "ACTIVE — polling Firebase every second.";
    $("status").classList.add("active");
    $("startBtn").style.display = "none";
    $("stopBtn").style.display = "block";
  } else {
    $("status").textContent = "Not connected.";
    $("status").classList.remove("active");
    $("startBtn").style.display = "block";
    $("stopBtn").style.display = "none";
  }
}

$("genBtn").addEventListener("click", () => {
  $("sessionId").value = uuid();
});

$("saveBtn").addEventListener("click", async () => {
  const firebaseUrl = $("firebaseUrl").value.trim();
  const sessionId = $("sessionId").value.trim();
  if (!firebaseUrl || !sessionId) {
    $("status").textContent = "Fill in both fields first.";
    return;
  }
  const res = await send({ type: "setCreds", firebaseUrl, sessionId });
  $("status").textContent = res?.ok ? "Credentials saved." : "Save failed.";
});

$("startBtn").addEventListener("click", async () => {
  const firebaseUrl = $("firebaseUrl").value.trim();
  const sessionId = $("sessionId").value.trim();
  if (!firebaseUrl || !sessionId) {
    $("status").textContent = "Save credentials first.";
    return;
  }
  await send({ type: "setCreds", firebaseUrl, sessionId });
  const res = await send({ type: "start" });
  if (res?.ok) {
    refreshStatus();
  } else {
    $("status").textContent = "Start failed: " + (res?.error || "unknown");
  }
});

$("stopBtn").addEventListener("click", async () => {
  await send({ type: "stop" });
  refreshStatus();
});

refreshStatus();
