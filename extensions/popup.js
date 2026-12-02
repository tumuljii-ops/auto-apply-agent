const statusEl = document.getElementById("status");
const apiInput = document.getElementById("apiUrl");
const emailInput = document.getElementById("email");
const passInput = document.getElementById("password");

chrome.storage.local.get(["apiUrl", "email", "profile"], (res) => {
  apiInput.value = res.apiUrl || "https://auto-apply-agent.onrender.com";
  if (res.email) emailInput.value = res.email;
  if (res.profile) statusEl.textContent = `Synced: ${res.profile.full_name || res.email} (Resume cached)`;
});

document.getElementById("syncBtn").addEventListener("click", async () => {
  const apiUrl = apiInput.value.trim().replace(/\/$/, "");
  const email = emailInput.value.trim();
  const password = passInput.value;
  if (!apiUrl || !email || !password) {
    statusEl.textContent = "Enter Backend URL, email, and password.";
    return;
  }
  statusEl.textContent = "Logging in & downloading Resume.pdf...";
  try {
    const loginRes = await fetch(`${apiUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const loginData = await loginRes.json();
    if (!loginRes.ok) throw new Error(loginData.detail || "Login failed");
    const token = loginData.access_token;

    const [profRes, pdfRes] = await Promise.all([
      fetch(`${apiUrl}/resume/profile`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
      fetch(`${apiUrl}/resume/file`, { headers: { Authorization: `Bearer ${token}` } }),
    ]);

    const profile = profRes && profRes.ok
      ? await profRes.json()
      : { full_name: email.split("@")[0].replace(/[._-]+/g, " "), email };

    let pdfBase64 = null;
    if (pdfRes && pdfRes.ok) {
      const buf = await pdfRes.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      pdfBase64 = btoa(binary);
    }

    await chrome.storage.local.set({ apiUrl, email, token, profile, pdfBase64 });
    statusEl.textContent = pdfBase64
      ? `Ready! Synced ${profile.email} + Resume.pdf.`
      : `Synced ${profile.email} (upload PDF in My Resume tab first).`;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
  }
});

document.getElementById("queueBtn").addEventListener("click", async () => {
  const { apiUrl, token } = await chrome.storage.local.get(["apiUrl", "token"]);
  if (!apiUrl || !token) {
    statusEl.textContent = "Click '1. Sync Profile & Resume.pdf' first.";
    return;
  }
  statusEl.textContent = "Loading queued portals...";
  try {
    const res = await fetch(`${apiUrl}/applications/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const apps = await res.json();
    const portals = apps.filter(
      (a) => a.status === "PORTAL_READY" && a.apply_target?.startsWith("http")
    );
    const batch = portals.slice(0, 5);
    if (!batch.length) {
      statusEl.textContent = "No queued portal links found.";
      return;
    }
    for (const app of batch) {
      chrome.tabs.create({ url: app.apply_target, active: false });
    }
    statusEl.textContent = `Opened ${batch.length} tab(s) quietly in background & auto-filled!`;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
  }
});

document.getElementById("fillBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { action: "AUTOFILL_NOW" }, (resp) => {
    statusEl.textContent = resp?.message || "Auto-fill triggered on page!";
  });
});