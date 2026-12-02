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

    // Fetch structured profile + resume PDF bytes
    const [profRes, pdfRes] = await Promise.all([
      fetch(`${apiUrl}/resume/profile`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
      fetch(`${apiUrl}/resume/file`, { headers: { Authorization: `Bearer ${token}` } }),
    ]);

    const profile = profRes && profRes.ok
      ? await profRes.json()
      : { full_name: email.split("@")[0].replace(/[._-]+/g, " "), email, github: "https://github.com/tumuljii-ops" };

    let pdfBase64 = null;
    if (pdfRes && pdfRes.ok) {
      const buf = await pdfRes.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      pdfBase64 = btoa(binary);
    }

    await chrome.storage.local.set({ apiUrl, email, profile, pdfBase64 });
    statusEl.textContent = pdfBase64
      ? `Ready! Synced ${profile.email} + Resume.pdf.`
      : `Synced ${profile.email} (upload PDF in My Resume tab to attach automatically).`;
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