function setNativeValue(el, value) {
  if (!el || !value) return false;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function attachResumePdf(pdfBase64) {
  if (!pdfBase64) return false;
  const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
  if (!fileInputs.length) return false;

  const byteChars = atob(pdfBase64);
  const byteNums = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
  const blob = new Blob([new Uint8Array(byteNums)], { type: "application/pdf" });
  const file = new File([blob], "Resume.pdf", { type: "application/pdf" });

  const dt = new DataTransfer();
  dt.items.add(file);

  let attached = false;
  for (const input of fileInputs) {
    const hint = `${input.name} ${input.id} ${input.getAttribute("aria-label") || ""}`.toLowerCase();
    if (!hint.includes("cover") || fileInputs.length === 1) {
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      attached = true;
    }
  }
  return attached;
}

function runAutoFill(profile, pdfBase64) {
  if (!profile) return "No profile synced yet.";
  let filled = 0;

  const inputs = Array.from(document.querySelectorAll("input:not([type='hidden']):not([type='file']):not([type='submit']):not([type='checkbox']):not([type='radio'])"));
  for (const el of inputs) {
    if (el.value && el.value.trim().length > 0) continue;
    const labelText = el.labels?.[0]?.innerText || "";
    const meta = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""} ${labelText}`.toLowerCase();

    if (meta.includes("email") || el.type === "email") {
      if (setNativeValue(el, profile.email)) filled++;
    } else if (meta.includes("first name") || meta.includes("fname")) {
      if (setNativeValue(el, (profile.full_name || "").split(" ")[0])) filled++;
    } else if (meta.includes("last name") || meta.includes("lname")) {
      const parts = (profile.full_name || "").split(" ");
      if (parts.length > 1 && setNativeValue(el, parts.slice(1).join(" "))) filled++;
    } else if (meta.includes("name") && !meta.includes("company") && !meta.includes("user")) {
      if (setNativeValue(el, profile.full_name)) filled++;
    } else if (meta.includes("phone") || meta.includes("mobile") || el.type === "tel") {
      if (setNativeValue(el, profile.phone)) filled++;
    } else if (meta.includes("github")) {
      if (setNativeValue(el, profile.github || "https://github.com/tumuljii-ops")) filled++;
    } else if (meta.includes("linkedin")) {
      if (setNativeValue(el, profile.linkedin)) filled++;
    } else if (meta.includes("college") || meta.includes("university") || meta.includes("school")) {
      if (setNativeValue(el, profile.university || "NIT Kurukshetra")) filled++;
    }
  }

  const pdfOk = attachResumePdf(pdfBase64);
  return `Filled ${filled} field(s)${pdfOk ? " + attached Resume.pdf!" : "."}`;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "AUTOFILL_NOW") {
    chrome.storage.local.get(["profile", "pdfBase64"], ({ profile, pdfBase64 }) => {
      sendResponse({ message: runAutoFill(profile, pdfBase64) });
    });
    return true;
  }
});

// Auto-run automatically on standard ATS job portals
const atsHosts = ["lever.co", "greenhouse.io", "ashbyhq.com", "workday", "smartrecruiters.com", "wellfound.com", "docs.google.com/forms"];
if (atsHosts.some((h) => window.location.href.toLowerCase().includes(h))) {
  setTimeout(() => {
    chrome.storage.local.get(["profile", "pdfBase64"], ({ profile, pdfBase64 }) => {
      if (profile) runAutoFill(profile, pdfBase64);
    });
  }, 1500);
}