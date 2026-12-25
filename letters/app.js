const letterSelect = document.getElementById("letter-select");
const activeLetterLabel = document.getElementById("active-letter-label");
const stampNumberEl = document.querySelector(".envelope-stamp strong");

const envelopeVisual = document.getElementById("envelope-visual");
const insideLetter = document.getElementById("inside-letter");
const authSection = document.getElementById("auth-section");

const passphraseInput = document.getElementById("passphrase-input");
const togglePasswordBtn = document.getElementById("toggle-password-btn");
const unlockBtn = document.getElementById("unlock-btn");
const resealBtn = document.getElementById("reseal-btn");
const statusMsg = document.getElementById("status-msg");

const letterTitleEl = document.getElementById("letter-title");
const letterBodyEl = document.getElementById("letter-body");

const audioBlock = document.getElementById("audio-block");
const letterAudio = document.getElementById("letter-audio");
const audioHint = document.getElementById("audio-hint");

const photoBlock = document.getElementById("photo-block");
const photoFrame = document.getElementById("photo-frame");
const letterCanvas = document.getElementById("letter-canvas");

const MAX_LETTERS_TO_SCAN = 30;
const SEAL_ITERATIONS = 250000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const CACHE_KEY = "sealed_letters_cache_v2";

// চিঠি আনলক হলে একবার বাজার সাউন্ড (ভুল পাসওয়ার্ডে বাজবে না, লুপ হবে না)
const unlockSound = new Audio("./audio.mp3");
unlockSound.preload = "auto";
unlockSound.loop = false;

// ক্লিক/Enter-এর মুহূর্তেই ব্রাউজারের অডিও-অনুমতি নেওয়া হয়, নইলে ডিক্রিপ্টের পর বাজতে চায় না
function primeUnlockSound() {
  try {
    unlockSound.muted = true;
    const p = unlockSound.play();
    const reset = () => {
      unlockSound.pause();
      unlockSound.currentTime = 0;
      unlockSound.muted = false;
    };
    if (p && p.then) p.then(reset).catch(() => { unlockSound.muted = false; });
    else reset();
  } catch (_) {
    unlockSound.muted = false;
  }
}

function playUnlockSound() {
  try {
    unlockSound.currentTime = 0;
    unlockSound.muted = false;
    const p = unlockSound.play();
    if (p && p.catch) p.catch(() => {});
  } catch (_) {}
}

function stopUnlockSound() {
  try {
    unlockSound.pause();
    unlockSound.currentTime = 0;
  } catch (_) {}
}

const bundleCache = new Map();
let availableLetterFiles = new Map([["01", "01.enc"]]);

function getSelectedLetterId() {
  return letterSelect && letterSelect.value ? letterSelect.value : "01";
}

function getSelectedFileName() {
  const id = getSelectedLetterId();
  return availableLetterFiles.get(id) || `${id}.enc`;
}

function clearDecryptedMedia() {
  if (letterAudio) {
    letterAudio.pause();
    letterAudio.removeAttribute("src");
    letterAudio.load();
  }
  if (audioHint) {
    audioHint.textContent = "";
    audioHint.classList.add("hidden");
  }
  if (audioBlock) {
    audioBlock.classList.add("hidden");
  }

  if (letterCanvas) {
    const ctx = letterCanvas.getContext("2d");
    if (ctx && letterCanvas.width > 0 && letterCanvas.height > 0) {
      ctx.clearRect(0, 0, letterCanvas.width, letterCanvas.height);
    }
    letterCanvas.width = 0;
    letterCanvas.height = 0;
  }
  if (photoBlock) {
    photoBlock.classList.add("hidden");
  }
}

function closeEnvelopeView(clearPassphrase = false) {
  stopUnlockSound();
  clearDecryptedMedia();
  if (letterTitleEl) letterTitleEl.textContent = "চিঠি";
  if (letterBodyEl) letterBodyEl.textContent = "";

  if (insideLetter) insideLetter.classList.add("hidden");
  if (envelopeVisual) envelopeVisual.classList.remove("is-open");
  if (authSection) authSection.classList.remove("hidden");

  if (clearPassphrase && passphraseInput) {
    passphraseInput.value = "";
  }
  if (statusMsg) {
    statusMsg.textContent = "";
  }
}

function syncLetterSelectionUI() {
  const id = getSelectedLetterId();
  if (!id) {
    if (activeLetterLabel) activeLetterLabel.textContent = "(--)";
    if (stampNumberEl) stampNumberEl.textContent = "--";
    return;
  }

  if (activeLetterLabel) {
    activeLetterLabel.textContent = `(Letter ${id})`;
  }
  if (stampNumberEl) {
    stampNumberEl.textContent = id;
  }
}

async function probeFile(fileName) {
  try {
    const res = await fetch(`./${encodeURIComponent(fileName)}?t=${Date.now()}`, {
      method: "HEAD",
      cache: "no-store"
    });
    if (res.ok) return true;
    if (res.status === 405) {
      const getRes = await fetch(`./${encodeURIComponent(fileName)}?t=${Date.now()}`, {
        cache: "no-store"
      });
      return getRes.ok;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function applyFoundEntries(entries, preferredId = "") {
  availableLetterFiles = new Map(entries);
  const ids = entries.map(([id]) => id);

  if (!ids.length) {
    letterSelect.innerHTML = `<option value="">কোনো চিঠি নেই</option>`;
    letterSelect.disabled = true;
    syncLetterSelectionUI();
    return;
  }

  letterSelect.disabled = false;
  letterSelect.innerHTML = ids
    .map((id) => `<option value="${id}">Letter ${id}</option>`)
    .join("");

  if (preferredId && ids.includes(preferredId)) {
    letterSelect.value = preferredId;
  } else {
    letterSelect.value = ids[0];
  }

  syncLetterSelectionUI();
}

async function fastScanLetters() {
  if (!letterSelect) return;

  const currentSelection = letterSelect.value || "01";

  try {
    const cachedRaw = sessionStorage.getItem(CACHE_KEY);
    if (cachedRaw) {
      const cachedEntries = JSON.parse(cachedRaw);
      if (Array.isArray(cachedEntries) && cachedEntries.length > 0) {
        applyFoundEntries(cachedEntries, currentSelection);
      }
    }
  } catch (_) {}

  const tasks = [];
  for (let i = 1; i <= MAX_LETTERS_TO_SCAN; i += 1) {
    const id = String(i).padStart(2, "0");
    tasks.push(
      (async () => {
        const numbered = `${id}.enc`;
        if (await probeFile(numbered)) return [id, numbered];
        const prefixed = `letter-${id}.enc`;
        if (await probeFile(prefixed)) return [id, prefixed];
        return null;
      })()
    );
  }

  const results = await Promise.all(tasks);
  const foundEntries = results.filter(Boolean);

  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(foundEntries));
  } catch (_) {}

  applyFoundEntries(foundEntries, currentSelection);
}

function base64ToBytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase, saltBytes, iterations = SEAL_ITERATIONS) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
}

async function decryptJsonBundle(bundleJson, passphrase) {
  const saltB64 = bundleJson.salt || bundleJson.s;
  const ivB64 = bundleJson.iv || bundleJson.nonce || bundleJson.n;
  const dataB64 = bundleJson.data || bundleJson.ciphertext || bundleJson.ct || bundleJson.payload;

  if (!saltB64 || !ivB64 || !dataB64) {
    throw new Error("Unsupported JSON bundle fields");
  }

  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(ivB64);
  const cipherBytes = base64ToBytes(dataB64);
  const iterations = Number(bundleJson.iterations || bundleJson.iter) || SEAL_ITERATIONS;

  const key = await deriveAesKey(passphrase, salt, iterations);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    cipherBytes
  );

  return JSON.parse(new TextDecoder().decode(plainBuffer));
}

async function decryptBinaryBundle(arrayBuffer, passphrase) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length < SALT_LENGTH + IV_LENGTH + 16) {
    throw new Error(`Bundle too short (${bytes.length}B)`);
  }

  const salt = bytes.slice(0, SALT_LENGTH);
  const iv = bytes.slice(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const cipherBytes = bytes.slice(SALT_LENGTH + IV_LENGTH);

  const key = await deriveAesKey(passphrase, salt, SEAL_ITERATIONS);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    cipherBytes
  );

  return JSON.parse(new TextDecoder().decode(plainBuffer));
}

async function decryptBundle(rawBuffer, passphrase) {
  const text = new TextDecoder().decode(rawBuffer).trim();
  if (text.startsWith("{")) {
    return decryptJsonBundle(JSON.parse(text), passphrase);
  }
  return decryptBinaryBundle(rawBuffer, passphrase);
}

function renderPhotoToCanvas(photoSrc) {
  if (!photoSrc || !letterCanvas || !photoBlock) return;

  const ctx = letterCanvas.getContext("2d");
  const img = new Image();

  img.onload = () => {
    letterCanvas.width = img.naturalWidth || img.width;
    letterCanvas.height = img.naturalHeight || img.height;
    ctx.clearRect(0, 0, letterCanvas.width, letterCanvas.height);
    ctx.drawImage(img, 0, 0);
    photoBlock.classList.remove("hidden");
  };

  img.onerror = () => {
    photoBlock.classList.add("hidden");
  };

  img.src = photoSrc;
}

function setupAudioPlayer(audioSrc) {
  if (!audioSrc || !letterAudio || !audioBlock) return;

  audioBlock.classList.remove("hidden");
  letterAudio.src = audioSrc;
  letterAudio.load();

  if (audioSrc.startsWith("data:audio/amr") || audioSrc.includes(".amr")) {
    audioHint.textContent = "AMR ফরম্যাট এই ব্রাউজারে সাপোর্ট নাও করতে পারে; M4A বা MP3 ফাইল ব্যবহার করলে সবচেয়ে ভালো চলবে।";
    audioHint.classList.remove("hidden");
  }

  letterAudio.addEventListener(
    "error",
    () => {
      audioHint.textContent = "অডিও ফাইলটি এই ডিভাইস/ব্রাউজারে প্লে করা যাচ্ছে না (M4A বা MP3 ব্যবহার করুন)।";
      audioHint.classList.remove("hidden");
    },
    { once: true }
  );
}

function openInsideEnvelope(payload) {
  clearDecryptedMedia();
  const letterId = getSelectedLetterId();

  const title = payload.title || `Letter ${letterId}`;
  const bodyText = payload.body || payload.text || payload.letter || payload.message || payload.note || "";
  const audioSrc = payload.audioDataUrl || payload.audio || payload.voice || "";
  const photoSrc = payload.photoDataUrl || payload.photo || payload.image || "";

  if (letterTitleEl) letterTitleEl.textContent = title;
  if (letterBodyEl) {
    letterBodyEl.textContent = bodyText;
    letterBodyEl.classList.toggle("hidden", !bodyText);
  }

  if (audioSrc) {
    setupAudioPlayer(audioSrc);
  }

  if (photoSrc) {
    renderPhotoToCanvas(photoSrc);
  }

  if (envelopeVisual) envelopeVisual.classList.add("is-open");
  if (insideLetter) insideLetter.classList.remove("hidden");
  if (authSection) authSection.classList.add("hidden");

  if (envelopeVisual) {
    envelopeVisual.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function getBundleBuffer(letterId, fileName) {
  const cacheKey = `${letterId}:${fileName}`;
  if (bundleCache.has(cacheKey)) {
    return bundleCache.get(cacheKey);
  }

  const response = await fetch(`./${encodeURIComponent(fileName)}?v=${Date.now()}`, {
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} (${fileName} পাওয়া যায়নি)`);
  }

  const buf = await response.arrayBuffer();
  bundleCache.set(cacheKey, buf);
  return buf;
}

async function handleUnlock() {
  const letterId = getSelectedLetterId();
  const fileName = getSelectedFileName();
  const passphrase = passphraseInput ? passphraseInput.value : "";

  if (!letterId) {
    statusMsg.textContent = "কোনো চিঠি পাওয়া যায়নি।";
    return;
  }

  if (!passphrase.trim()) {
    statusMsg.textContent = "অনুগ্রহ করে চিঠির পাসওয়ার্ড লিখুন।";
    return;
  }

  if (!window.isSecureContext || !window.crypto || !window.crypto.subtle) {
    statusMsg.textContent = "নিরাপদ HTTPS সংযোগ প্রয়োজন।";
    return;
  }

  primeUnlockSound();
  unlockBtn.disabled = true;
  statusMsg.textContent = "খামের সিল খোলা হচ্ছে...";

  try {
    const rawBuffer = await getBundleBuffer(letterId, fileName);
    const decryptedPayload = await decryptBundle(rawBuffer, passphrase);

    statusMsg.textContent = "";
    openInsideEnvelope(decryptedPayload);
    playUnlockSound();
  } catch (err) {
    closeEnvelopeView(false);
    const errName = err && err.name ? err.name : "Error";
    const errMsg = err && err.message ? err.message : "ডিক্রিপ্ট ত্রুটি";
    const cachedBuf = bundleCache.get(`${letterId}:${fileName}`);
    const byteInfo = cachedBuf ? ` · ${cachedBuf.byteLength}B` : "";
    statusMsg.textContent = `খোলা যায়নি (${errName}: ${errMsg}${byteInfo})। পাসওয়ার্ড যাচাই করুন।`;
  } finally {
    unlockBtn.disabled = false;
  }
}

if (letterSelect) {
  letterSelect.addEventListener("change", () => {
    syncLetterSelectionUI();
    closeEnvelopeView(true);
  });
}

if (togglePasswordBtn && passphraseInput) {
  togglePasswordBtn.addEventListener("click", () => {
    const isPassword = passphraseInput.type === "password";
    passphraseInput.type = isPassword ? "text" : "password";
    togglePasswordBtn.textContent = isPassword ? "লুকান" : "দেখান";
  });
}

if (passphraseInput) {
  passphraseInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      handleUnlock();
    }
  });
}

if (unlockBtn) {
  unlockBtn.addEventListener("click", handleUnlock);
}

if (resealBtn) {
  resealBtn.addEventListener("click", () => {
    closeEnvelopeView(true);
  });
}

if (letterAudio) {
  letterAudio.controlsList = "nodownload noplaybackrate";
  letterAudio.disablePictureInPicture = true;
  letterAudio.addEventListener("contextmenu", (e) => e.preventDefault());
  // চিঠির নিজের ভয়েস চালালে আনলক সাউন্ড থেমে যাবে
  letterAudio.addEventListener("play", stopUnlockSound);
}

if (photoFrame) {
  photoFrame.addEventListener("contextmenu", (e) => e.preventDefault());
  photoFrame.addEventListener("dragstart", (e) => e.preventDefault());
}

syncLetterSelectionUI();
fastScanLetters();
