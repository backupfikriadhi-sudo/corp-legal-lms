/* ============================================================================
 * CLOUD LAYER — akun email/password (Firebase Auth) + sinkron progres ke Firestore
 * assets/cloud.js — dimuat sebagai ES module setelah assets/app.js.
 * Tamu tetap bisa belajar (progres di localStorage). Login = sinkron ke users/{uid}.
 * ============================================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, updateProfile,
  sendEmailVerification, sendPasswordResetEmail, verifyBeforeUpdateEmail, EmailAuthProvider, reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";
import { getAI, getGenerativeModel, GoogleAIBackend } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-ai.js";

const firebaseConfig = {
  apiKey: "AIzaSyCokDihwCrn_61JzrNqAnwBBHmSUiAv2jc",
  authDomain: "corp-legal-lms.firebaseapp.com",
  projectId: "corp-legal-lms",
  storageBucket: "corp-legal-lms.firebasestorage.app",
  messagingSenderId: "195183463291",
  appId: "1:195183463291:web:8d7479ae2bf559c5498bde"
};

/* Username yang dianggap pemilik (boleh melihat Settings → Impor Katalog).
   Bootstrap saja: peran resmi ada di dokumen users/{uid}.role. */
const OWNER_USERNAMES = ["fikri", "fikriadhi"];
const LEGACY_DOMAIN = "clms.invalid"; // akun lama: username@clms.invalid (sebelum migrasi ke email asli)
const LAST_UID_KEY = "clms_cloud_last_uid";
const SAVE_DEBOUNCE_MS = 2200;
const TIMER_KEYS = ["timerPreset", "focusMinutes", "breakMinutes", "soundEnabled", "autoStartTimer"];

const app = initializeApp(firebaseConfig);
/* App Check (Fraud Defense / reCAPTCHA Enterprise) — wajib untuk Firebase AI Logic.
   Site key bersifat publik (dipasang di browser); secret tidak dipakai di klien. */
const APP_CHECK_SITE_KEY = "6LeCZVQuAAAAAITtLjC7xvC0YUxAnWZG8GZn-irM";
try {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
    isTokenAutoRefreshEnabled: true
  });
} catch (e) {
  console.warn("[cloud] App Check gagal diinisialisasi:", e && e.message || e);
}
const auth = getAuth(app);
const db = getFirestore(app);

/* Firebase AI Logic (Gemini Developer API, free tier) — dipakai untuk Uji Kritis Kunci 2. */
const AI_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
const AI_SYSTEM_PROMPT = [
  "Kamu adalah penguji kritis hukum korporasi Indonesia (mode red-team) untuk sebuah LMS.",
  "Kamu menerima jawaban rubrik analisis kasus seorang peserta. Nilailah dengan keras, jujur, dan spesifik.",
  "Format jawaban (Bahasa Indonesia, markdown ringkas, maksimal sekitar 400 kata):",
  "1) Baris pertama: **Skor Kesiapan Praktik: X/5** — X bilangan bulat 1-5.",
  "2) Untuk setiap soal bernomor: '### Soal N', lalu empat butir: Dasar hukum, Fakta kunci, Benturan norma/risiko, Langkah mitigasi.",
  "2b) Bila prompt memuat 'Rubrik penilaian resmi unit', nilai juga jawaban terhadap kriteria rubrik itu dan sebut kriteria yang belum terpenuhi. Bila memuat 'Artefak saya', tambahkan '### Penilaian Artefak' — nilai artefak itu terhadap rubrik: struktur, kelengkapan tiap kriteria, konsistensi dengan analisis rubrik, dan revisi konkret.",
  "   Setiap butir diawali penanda ✓ (kuat), Δ (perlu dipertajam), atau ✗ (salah/kosong) lalu satu-dua kalimat koreksi konkret.",
  "3) '### Kesalahan fatal & pasal terlewat' — daftar ringkas bila ada.",
  "4) '### Revisi konkret' — maksimal 3 langkah perbaikan.",
  "Aturan: jangan memuji tanpa dasar; jangan mengarang nomor pasal, ayat, atau putusan — bila ragu tulis 'perlu verifikasi'.",
  "Jawab langsung tanpa pembuka basa-basi."
].join(" ");
let aiInstance = null;
function getAiModelInstance(modelName) {
  if (!aiInstance) aiInstance = getAI(app, { backend: new GoogleAIBackend() });
  return getGenerativeModel(aiInstance, { model: modelName, systemInstruction: AI_SYSTEM_PROMPT });
}
async function evaluateWithAI(promptText) {
  const prompt = String(promptText || "").trim();
  if (!prompt) return { ok: false, error: "Teks jawaban kosong." };
  let lastErr = null;
  for (let i = 0; i < AI_MODELS.length; i++) {
    const modelName = AI_MODELS[i];
    try {
      const model = getAiModelInstance(modelName);
      const result = await model.generateContent(prompt);
      const text = result && result.response && result.response.text ? result.response.text() : "";
      if (!String(text || "").trim()) { lastErr = new Error("Balasan model kosong."); continue; }
      return { ok: true, text: String(text).trim(), model: modelName };
    } catch (e) {
      lastErr = e;
      const msg = (e && e.message) || String(e);
      console.warn("[cloud] AI Logic gagal (" + modelName + "):", msg);
      if (!/not found|NOT_FOUND|is not found|model/i.test(msg)) break; // error selain nama model: berhenti
    }
  }
  const cause = (lastErr && lastErr.message) || String(lastErr || "unknown");
  let friendly = "Gagal menghubungi AI: " + cause;
  if (/app-check|appcheck|attestation|recaptcha/i.test(cause)) friendly = "Gagal verifikasi App Check. Muat ulang halaman lalu coba lagi. (" + cause + ")";
  else if (/RESOURCE_EXHAUSTED|429|quota|rate limit|too many requests/i.test(cause)) friendly = "Kuota gratis Gemini penuh atau terlalu cepat. Coba lagi beberapa menit lagi, atau pakai jalur cadangan: klik \"Salin Paket Evaluasi Red-Team & Buka Gemini\", tempel di Gemini, lalu tempel link hasilnya di kolom Tautan Hasil Evaluasi (langkah lengkap ada di \"Panduan Uji Kritis\" pada tab ini).";
  else if (/permission|403|unauthorized|api key/i.test(cause)) friendly = "Permintaan AI ditolak server. (" + cause + ")";
  return { ok: false, error: friendly };
}

let me = null;            // { uid, email, username, nickname, role, emailVerified, legacy } | null
let saveTimer = null;
let lastStatus = "tamu";
let authReady = false;
let pendingNickname = "";
const NICK_MAX = 24;

/* ------------------------------ helpers ---------------------------------- */
function normUsername(u) { return String(u || "").trim().toLowerCase(); }
function normEmail(e) { return String(e || "").trim().toLowerCase(); }
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e); }
function normNickname(n) { return String(n || "").replace(/\s+/g, " ").trim().slice(0, NICK_MAX); }
function legacyEmailFor(name) { return normUsername(name) + "@" + LEGACY_DOMAIN; }
function isLegacyEmail(e) { return String(e || "").toLowerCase().endsWith("@" + LEGACY_DOMAIN); }
function displayNameOf(acc) { return acc ? (acc.nickname || acc.email || "") : ""; }
function appState() { return window.LMS_APP && window.LMS_APP.getState ? window.LMS_APP.getState() : null; }
function pickTimer(settings) {
  const out = {};
  TIMER_KEYS.forEach(function (k) { if (settings && settings[k] !== undefined) out[k] = settings[k]; });
  return out;
}

function isOwnerMode() {
  // Peran pemilik hanya berlaku untuk akun yang login dengan role 'owner' di Firestore
  // (atau username bootstrap OWNER_USERNAMES). Tamu tidak pernah dianggap pemilik,
  // meski browser ini masih menyimpan kredensial Sheets lama.
  if (!me) return false;
  return me.role === "owner" || OWNER_USERNAMES.indexOf(me.username) !== -1;
}

function hasMeaningfulProgress(us) {
  if (!us || typeof us !== 'object') return false;
  if (us.quizSubmitted || us.completedGate) return true;
  if (Array.isArray(us.visitedTabs) && us.visitedTabs.some(function (t) { return t !== 'dialektis'; })) return true;
  if (Object.keys(us.masteredCards || {}).length > 0) return true;
  if (Object.keys(us.timelineChecks || {}).length > 0) return true;
  if (us.quizAnswers && Object.keys(us.quizAnswers).length > 0) return true;
  if (us.evalLink) return true;
  return false;
}

function countMeaningful(progress) {
  const out = [];
  Object.keys(progress || {}).forEach(function (code) { if (hasMeaningfulProgress(progress[code])) out.push(code); });
  return out;
}

/* ------------------------------- sync ------------------------------------ */
function setStatus(s) {
  lastStatus = s;
  const el = document.getElementById("lms-cloud-status");
  if (el) el.textContent = s === "sinkron" ? "Tersinkron" : (s === "menyimpan" ? "Menyimpan…" : (s === "gagal" ? "Gagal sinkron" : ""));
  renderWidget();
}

function scheduleSave() {
  if (!me) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(function () { pushNow(); }, SAVE_DEBOUNCE_MS);
}

async function pushNow() {
  if (!me) return;
  const st = appState();
  if (!st) return;
  try {
    setStatus("menyimpan");
    const payload = {
      schemaVersion: 2,
      email: me.email || "",
      username: me.username || "",
      nickname: me.nickname || me.email || me.username || "",
      role: (me.role === "owner" || OWNER_USERNAMES.indexOf(me.username) !== -1) ? "owner" : "learner",
      updatedAt: new Date().toISOString(),
      progress: st.unitProgress || {},
      unitStats: (st.units || []).filter(function (u) {
        return u && (u.status !== 'Backlog' || Number(u.minutes) > 0 || Number(u.sessions) > 0 || u.lastStudied);
      }).map(function (u) {
        return { code: u.code, status: u.status || 'Backlog', sessions: Number(u.sessions) || 0, minutes: Number(u.minutes) || 0, lastStudied: u.lastStudied || '' };
      }),
      streak: st.streak || {},
      timer: pickTimer(st.settings)
    };
    // Kredensial Apps Script hanya untuk pemilik, disimpan di dokumen akun (bukan localStorage bersama)
    if (payload.role === "owner" && st.settings) {
      payload.sheets = {
        url: String(st.settings.sheetsUrl || "").trim(),
        token: String(st.settings.sheetsToken || "").trim()
      };
    }
    await setDoc(doc(db, "users", me.uid), payload);
    setStatus("sinkron");
  } catch (e) {
    console.warn("[cloud] gagal simpan:", e && e.message || e);
    setStatus("gagal");
  }
}

async function pullAndMerge(uid, username) {
  try {
    const snap = await getDoc(doc(db, "users", uid));
    const st = appState();
    const localCount = countMeaningful(st ? st.unitProgress : null).length;
    if (snap.exists()) {
      const data = snap.data() || {};
      const docNick = normNickname(data.nickname);
      if (docNick) me.nickname = docNick;
      if (data.role === "owner" || data.role === "learner") me.role = data.role;
      // Sinkronkan email dokumen bila berbeda (mis. setelah tautan verifikasi email baru diklik)
      if (me.email && data.email && data.email !== me.email) {
        try { await setDoc(doc(db, "users", me.uid), { email: me.email, pendingEmail: "", updatedAt: new Date().toISOString() }, { merge: true }); }
        catch (e) { console.warn("[cloud] gagal sinkron email dokumen:", e && e.message || e); }
      }
      if (me.role === "owner") {
        if (data.sheets && window.LMS_APP && window.LMS_APP.applySheetsCreds) {
          window.LMS_APP.applySheetsCreds(data.sheets.url || "", data.sheets.token || "");
        }
      } else if (window.LMS_APP && window.LMS_APP.clearSheetsCreds) {
        window.LMS_APP.clearSheetsCreds();
      }
      if (window.LMS_APP && window.LMS_APP.applyRemote) window.LMS_APP.applyRemote(data);
      setStatus("sinkron");
      // kalau ada unit lokal yang belum ada di akun, kirim naik
      if (localCount) scheduleSave();
    } else if (localCount > 0) {
      const ok = window.confirm(
        "Akun \"" + (me.email || username) + "\" belum punya progres tersimpan.\n\n" +
        "Pindahkan progres di browser ini (" + localCount + " unit) ke akunmu?\n" +
        "Klik OK untuk memindahkan, Cancel untuk mulai kosong (progres lokal akan dihapus)."
      );
      if (ok) { await pushNow(); }
      else if (window.LMS_APP && window.LMS_APP.resetProgress) window.LMS_APP.resetProgress();
    } else {
      setStatus("sinkron");
    }
    if (!me.nickname) me.nickname = me.email || me.username;
    if (me.role !== "owner" && window.LMS_APP && window.LMS_APP.clearSheetsCreds) {
      window.LMS_APP.clearSheetsCreds();
    }
    refreshChips();
    await pullLogs();
    if (window.LMS_APP && window.LMS_APP.rerender) window.LMS_APP.rerender();
  } catch (e) {
    console.warn("[cloud] gagal tarik:", e && e.message || e);
    setStatus("gagal");
  }
}

/* ------------------------------- auth ------------------------------------ */
function loginErrorMessage(code) {
  switch (code) {
    case "auth/email-already-in-use": return "Email sudah terdaftar. Silakan masuk, atau pakai Lupa password bila lupa.";
    case "auth/invalid-email": return "Alamat email tidak valid.";
    case "auth/missing-email": return "Email belum diisi.";
    case "auth/weak-password": return "Password minimal 6 karakter.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found": return "Username atau password salah.";
    case "auth/too-many-requests": return "Terlalu banyak percobaan. Coba lagi beberapa saat.";
    case "auth/network-request-failed": return "Koneksi gagal. Periksa internet lalu coba lagi.";
    default: return "Gagal: " + (code || "kesalahan tidak dikenal");
  }
}

async function addLog(entry) {
  if (!me || !entry) return;
  try {
    const ts = entry.ts || new Date().toISOString();
    await addDoc(collection(db, "users", me.uid, "logs"), {
      ts: ts,
      date: entry.date || ts.slice(0, 10),
      code: String(entry.code || ""),
      title: String(entry.title || ""),
      activity: String(entry.activity || ""),
      minutes: Number(entry.minutes) || 0,
      comprehension: String(entry.comprehension || ""),
      quizScore: (entry.quizScore === null || entry.quizScore === undefined) ? null : Number(entry.quizScore),
      updatedAt: new Date().toISOString()
    });
  } catch (e) {
    console.warn("[cloud] gagal simpan log harian:", e && e.message || e);
  }
}

async function pullLogs() {
  if (!me) return;
  try {
    const snap = await getDocs(query(collection(db, "users", me.uid, "logs"), orderBy("ts", "desc"), limit(200)));
    const remoteKeys = {};
    const list = [];
    snap.forEach(function (d) {
      const v = d.data() || {};
      if (!v.code) return;
      list.push({
        ts: v.ts || "", date: v.date || "", code: v.code, title: v.title || "",
        activity: v.activity || "", minutes: Number(v.minutes) || 0,
        comprehension: v.comprehension || "",
        quizScore: (v.quizScore === null || v.quizScore === undefined) ? null : v.quizScore
      });
      remoteKeys[(v.ts || "") + "|" + v.code] = true;
    });
    if (list.length && window.LMS_APP && window.LMS_APP.mergeLogs) window.LMS_APP.mergeLogs(list);
    // Unggah log lokal yang belum ada di akun (mis. progres tamu sebelum masuk akun)
    const st = appState();
    const local = (st && Array.isArray(st.recentLogs)) ? st.recentLogs : [];
    const missing = local.filter(function (l) {
      return l && l.code && l.ts && !remoteKeys[String(l.ts) + "|" + String(l.code)];
    }).slice(0, 50);
    for (let i = 0; i < missing.length; i++) await addLog(missing[i]);
  } catch (e) {
    console.warn("[cloud] gagal tarik log harian:", e && e.message || e);
  }
}

async function doRegister(email, password, confirm, nickname) {
  const em = normEmail(email);
  const nick = normNickname(nickname);
  if (!validEmail(em)) return "Masukkan alamat email yang valid (mis. nama@gmail.com).";
  if (password.length < 6) return "Password minimal 6 karakter.";
  if (confirm !== undefined && password !== confirm) return "Ulangi password tidak sama.";
  try {
    pendingNickname = nick;
    const cred = await createUserWithEmailAndPassword(auth, em, password);
    try {
      await updateProfile(cred.user, { displayName: nick || em });
    } catch (e) { console.warn("[cloud] gagal set displayName:", e && e.message || e); }
    try {
      await sendEmailVerification(cred.user);
    } catch (e) { console.warn("[cloud] gagal kirim email verifikasi:", e && e.message || e); }
    try {
      await setDoc(doc(db, "users", cred.user.uid), {
        schemaVersion: 2, email: em, username: "", nickname: nick, role: "learner", updatedAt: new Date().toISOString()
      }, { merge: true });
    } catch (e) { console.warn("[cloud] gagal simpan profil awal:", e && e.message || e); }
    return null;
  } catch (e) {
    pendingNickname = "";
    return loginErrorMessage(e && e.code ? e.code : String(e));
  }
}

async function doLogin(emailOrLegacyUsername, password) {
  const raw = String(emailOrLegacyUsername || "").trim();
  if (!raw) return "Email belum diisi.";
  if (!password) return "Password belum diisi.";
  // Login pakai email; kalau tidak ada '@', anggap akun lama (username@clms.invalid)
  const target = raw.indexOf("@") === -1 ? legacyEmailFor(raw) : normEmail(raw);
  try {
    await signInWithEmailAndPassword(auth, target, password);
    return null;
  } catch (e) {
    return loginErrorMessage(e && e.code ? e.code : String(e));
  }
}

async function requestPasswordReset(emailInput) {
  const em = normEmail(emailInput);
  if (!validEmail(em)) return { ok: false, message: "Masukkan alamat email yang valid." };
  try {
    await sendPasswordResetEmail(auth, em);
  } catch (e) {
    // Jangan bocorkan apakah email terdaftar atau tidak
    console.warn("[cloud] reset password:", e && e.code || e);
  }
  return { ok: true, message: "Kalau email itu terdaftar, link reset password sudah dikirim oleh Firebase (cek inbox/spam). Link berlaku sekitar 1 jam." };
}

async function resendVerificationEmail() {
  if (!auth.currentUser) return { ok: false, message: "Belum ada akun yang masuk." };
  if (auth.currentUser.emailVerified) return { ok: true, message: "Email sudah terverifikasi." };
  try {
    await sendEmailVerification(auth.currentUser);
    return { ok: true, message: "Email verifikasi dikirim ulang. Cek inbox/spam." };
  } catch (e) {
    return { ok: false, message: loginErrorMessage(e && e.code ? e.code : String(e)).replace("Gagal: ", "Gagal kirim: ") };
  }
}

// Migrasi akun lama (username@clms.invalid) ke email asli. Perlu password saat ini sebagai re-auth.
async function migrateLegacyAccount(newEmail, password) {
  const em = normEmail(newEmail);
  if (!validEmail(em)) return "Masukkan alamat email yang valid.";
  if (em.endsWith("@" + LEGACY_DOMAIN)) return "Gunakan email asli, bukan alamat internal.";
  const user = auth.currentUser;
  if (!user) return "Belum ada akun yang masuk.";
  if (!user.email || !isLegacyEmail(user.email)) return "Akun ini sudah memakai email asli.";
  if (!password) return "Ketik password saat ini untuk konfirmasi.";
  try {
    const cred = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, cred);
  } catch (e) {
    return "Password saat ini salah. " + loginErrorMessage(e && e.code ? e.code : String(e));
  }
  try {
    // verifyBeforeUpdateEmail: Firebase kirim tautan konfirmasi ke email baru; email Auth baru berubah setelah diklik.
    await verifyBeforeUpdateEmail(user, em);
  } catch (e) {
    if (e && e.code === "auth/email-already-in-use") return "Email itu sudah dipakai akun lain.";
    return loginErrorMessage(e && e.code ? e.code : String(e)).replace("Gagal: ", "Gagal kirim konfirmasi email: ");
  }
  try {
    await setDoc(doc(db, "users", me.uid), {
      pendingEmail: em,
      role: (me.role === "owner" || OWNER_USERNAMES.indexOf(me.username) !== -1) ? "owner" : "learner",
      updatedAt: new Date().toISOString()
    }, { merge: true });
  } catch (e) { console.warn("[cloud] gagal simpan pendingEmail:", e && e.message || e); }
  setStatus("sinkron");
  return null;
}

onAuthStateChanged(auth, async function (user) {
  authReady = true;
  if (user) {
    const email = String(user.email || "");
    const legacy = isLegacyEmail(email);
    const legacyName = legacy ? email.split("@")[0] : "";
    const prevUid = localStorage.getItem(LAST_UID_KEY);
    if (prevUid && prevUid !== user.uid && window.LMS_APP && window.LMS_APP.resetProgress) {
      // browser dipakai akun berbeda → jangan bawa progres akun sebelumnya
      window.LMS_APP.resetProgress();
    }
    localStorage.setItem(LAST_UID_KEY, user.uid);
    const nickFromAuth = normNickname(user.displayName);
    const bootstrapRole = legacy && OWNER_USERNAMES.indexOf(legacyName) !== -1 ? "owner" : "learner";
    me = {
      uid: user.uid, email: email, username: legacyName,
      nickname: nickFromAuth || normNickname(pendingNickname) || (legacy ? legacyName : email),
      role: bootstrapRole, emailVerified: Boolean(user.emailVerified), legacy: legacy
    };
    pendingNickname = "";
    if (legacy) {
      // akun lama wajib migrasi ke email asli; tampilkan layar migrasi, jangan langsung tutup modal
      openMigrate();
      await pullAndMerge(user.uid, legacyName);
      refreshOwnerUi();
    } else {
      closeModal();
      await pullAndMerge(user.uid, legacyName);
      refreshOwnerUi();
    }
  } else {
    me = null;
    setStatus("tamu");
    refreshOwnerUi();
  }
  renderWidget();
});

/* --------------------------- owner gating -------------------------------- */
function refreshOwnerUi() {
  const tab = document.querySelector('[data-settings-tab="sheets"]');
  const owner = isOwnerMode();
  if (tab) tab.style.display = owner ? "" : "none";
  if (window.LMS_CLOUD) window.LMS_CLOUD.isOwnerMode = isOwnerMode;
  if (window.LMS_APP && window.LMS_APP.rerender) window.LMS_APP.rerender();
}

/* ------------------------------ widget UI -------------------------------- */
function injectStyles() {
  const css =
    "#lms-cloud-modal{position:fixed;inset:0;background:rgba(8,11,18,.72);display:flex;align-items:center;justify-content:center;z-index:9001;padding:16px}" +
    "#lms-cloud-modal.lms-hidden{display:none}" +
    ".lms-acc-chip{padding:0 10px 0 6px;gap:7px}" +
    ".lms-acc-chip .lms-acc-avatar{width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:800;flex-shrink:0}" +
    ".lms-acc-chip .lms-acc-avatar.lms-acc-guest{background:rgba(148,163,184,.22);color:#cbd5e1}" +
    ".lms-acc-chip.on .lms-acc-avatar{background:linear-gradient(135deg,#34d399,#0ea371);color:#04231a}" +
    ".lms-acc-chip .lms-acc-name{max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".lms-guide-pill{width:34px;padding:0;justify-content:center;font-size:13.5px;font-weight:800;color:#cbd5e1}" +
    ".lms-role-badge{display:inline-block;font-size:10.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:rgba(52,211,153,.18);color:#6ee7b7;border:1px solid rgba(52,211,153,.4);margin-left:6px}" +
    ".lms-card{width:100%;max-width:400px;background:#161b26;color:#e5e9f0;border:1px solid #2a3242;border-radius:14px;padding:22px 22px 18px;box-shadow:0 18px 50px rgba(0,0,0,.5)}" +
    ".lms-card h3{margin:0 0 4px;font-size:18px}" +
    ".lms-card p.lms-sub{margin:0 0 14px;font-size:12.5px;color:#9aa5b8;line-height:1.5}" +
    ".lms-tabs{display:flex;gap:6px;margin-bottom:14px}" +
    ".lms-tabs button{flex:1;padding:8px 10px;border-radius:8px;border:1px solid #2a3242;background:transparent;color:#9aa5b8;font-weight:600;font-size:13px;cursor:pointer}" +
    ".lms-tabs button.lms-active{background:#243044;color:#e5e9f0;border-color:#3b4a63}" +
    ".lms-card label{display:block;font-size:12px;color:#9aa5b8;margin:10px 0 4px}" +
    ".lms-card input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:9px;border:1px solid #2f3a4d;background:#0f141d;color:#e5e9f0;font-size:14px}" +
    ".lms-card input:focus{outline:2px solid #4c7dff;outline-offset:1px}" +
    ".lms-nick-row{display:flex;gap:8px;align-items:center;margin:4px 0 12px}" +
    ".lms-nick-row input{flex:1;min-width:0}" +
    ".lms-nick-row button{white-space:nowrap}" +
    ".lms-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}" +
    ".lms-btn{border-radius:9px;padding:10px 14px;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #2f3a4d;background:transparent;color:#c8d1e0}" +
    ".lms-btn.lms-primary{background:#3b6ef5;border-color:#3b6ef5;color:#fff}" +
    ".lms-msg{min-height:18px;font-size:12.5px;margin-top:10px;color:#f87171}" +
    ".lms-msg.lms-ok{color:#34d399}" +
    ".lms-hint{font-size:11.5px;color:#7c8798;margin-top:10px;line-height:1.45}" +
    ".lms-profile{font-size:13px;color:#c8d1e0;line-height:1.6}" +
    "@media (max-width:480px){.lms-card{padding:18px}.lms-acc-chip .lms-acc-name{max-width:90px}}";
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
}

function buildWidget() {
  // Chip akun hidup di topbar app.js (data-lms-account-btn); di sini hanya modal + delegasi klik.
  const modal = document.createElement("div");
  modal.id = "lms-cloud-modal";
  modal.className = "lms-hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", "Akun belajar");
  document.body.appendChild(modal);
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener("click", function (e) {
    const btn = e.target && e.target.closest ? e.target.closest("[data-lms-account-btn]") : null;
    if (!btn) return;
    if (me) openProfile(); else openAuth("login");
  });
}

function chipHtml() {
  const name = displayNameOf(me);
  const initial = String(name || "?").trim().charAt(0).toUpperCase() || "?";
  const inner = me
    ? '<span class="lms-acc-avatar">' + escapeHtml(initial) + '</span><span class="lms-acc-name">' + escapeHtml(name) + '</span>'
    : '<span class="lms-acc-avatar lms-acc-guest"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 20.5c0-3.8 3.6-6 8-6s8 2.2 8 6"></path></svg></span><span class="lms-acc-name">Masuk</span>';
  const title = me
    ? "Akun: " + name + (me.email && me.email !== name ? " (" + me.email + ")" : "") + " · klik untuk detail"
    : "Masuk atau daftar untuk menyimpan progres";
  return '<button type="button" class="nav-pill lms-acc-chip' + (me ? ' on' : '') + '" data-lms-account-btn id="lms-account-btn" title="' + escapeHtml(title) + '" aria-label="Akun belajar">' + inner + '</button>';
}

let modalMode = "login";

function statusText(s) {
  return s === "sinkron" ? "Tersinkron" : (s === "menyimpan" ? "Menyimpan…" : (s === "gagal" ? "Gagal sinkron" : "Tamu"));
}

function renderModal() {
  const modal = document.getElementById("lms-cloud-modal");
  if (!modal) return;
  if (me && modalMode !== "migrate" && modalMode !== "reset") {
    const verifiedLine = me.legacy
      ? '<br><span style="color:#f59e0b">Akun lama (username). Migrasikan ke email agar bisa reset password.</span>'
      : (me.emailVerified
          ? '<br>Verifikasi email: <span style="color:#34d399">terverifikasi</span>'
          : '<br>Verifikasi email: <span style="color:#f59e0b">belum terverifikasi</span> ' +
            '<button type="button" class="lms-btn" id="lms-btn-resend-verify" style="padding:4px 8px;font-size:11.5px;margin-left:6px">Kirim ulang</button>');
    modal.innerHTML =
      '<div class="lms-card">' +
        '<h3>Akunmu</h3>' +
        '<p class="lms-sub">Progresmu tersimpan di akun ini dan disinkronkan antarperangkat.</p>' +
        '<div class="lms-profile">Email: <strong>' + escapeHtml(me.email) + '</strong>' +
          (isOwnerMode() ? ' <span class="lms-role-badge">Pemilik</span>' : '') +
          verifiedLine + '<br>' +
          'Status: <span id="lms-cloud-status">' + statusText(lastStatus) + '</span></div>' +
        (me.legacy ? '<div class="lms-actions" style="justify-content:flex-start;margin-top:12px"><button type="button" class="lms-btn lms-primary" id="lms-btn-open-migrate">Migrasikan ke Email</button></div>' : '') +
        '<label for="lms-nickname">Nama panggilan</label>' +
        '<div class="lms-nick-row">' +
          '<input id="lms-nickname" type="text" maxlength="' + NICK_MAX + '" placeholder="mis. Fikri" value="' + escapeHtml(me.nickname || "") + '" />' +
          '<button type="button" class="lms-btn lms-primary" id="lms-btn-save-nick">Simpan</button>' +
        '</div>' +
        '<div class="lms-msg" id="lms-nick-msg"></div>' +
        '<p class="lms-hint">Nama panggilan dipakai untuk sapaan di beranda. Kalau dikosongkan, sapaan memakai email.</p>' +
        '<p class="lms-hint">Lupa password? Keluar lalu pakai tautan "Lupa password?" di layar masuk — link reset dikirim ke emailmu oleh Firebase.</p>' +
        '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-logout">Keluar</button>' +
        '<button type="button" class="lms-btn lms-primary" id="lms-btn-close2">Tutup</button></div>' +
      '</div>';
    document.getElementById("lms-btn-close2").addEventListener("click", closeModal);
    document.getElementById("lms-btn-save-nick").addEventListener("click", saveNickname);
    const nickInput = document.getElementById("lms-nickname");
    if (nickInput) nickInput.addEventListener("keydown", function (e) { if (e.key === "Enter") saveNickname(); });
    const resendBtn = document.getElementById("lms-btn-resend-verify");
    if (resendBtn) resendBtn.addEventListener("click", async function () {
      resendBtn.disabled = true;
      const r = await resendVerificationEmail();
      const msg = document.getElementById("lms-nick-msg");
      if (msg) { msg.textContent = r.message; msg.classList.toggle("lms-ok", r.ok); }
      resendBtn.disabled = false;
    });
    const migrateBtn = document.getElementById("lms-btn-open-migrate");
    if (migrateBtn) migrateBtn.addEventListener("click", openMigrate);
    document.getElementById("lms-btn-logout").addEventListener("click", async function () {
      await signOut(auth);
      if (window.LMS_APP && window.LMS_APP.resetProgress) window.LMS_APP.resetProgress();
      closeModal();
    });
    return;
  }

  if (modalMode === "migrate") {
    modal.innerHTML =
      '<div class="lms-card">' +
        '<h3>Pindah ke email asli</h3>' +
        '<p class="lms-sub">Akun ini masih memakai username lama (<strong>' + escapeHtml(me ? me.email : '') + '</strong>). ' +
          'Masukkan email aslimu untuk dipakai login dan menerima link reset password.</p>' +
        '<label for="lms-migrate-email">Email baru</label>' +
        '<input id="lms-migrate-email" type="email" autocomplete="email" placeholder="nama@gmail.com" />' +
        '<label for="lms-migrate-pass">Password saat ini</label>' +
        '<input id="lms-migrate-pass" type="password" autocomplete="current-password" placeholder="password akun lama" />' +
        '<div class="lms-msg" id="lms-msg"></div>' +
        '<p class="lms-hint">Setelah berhasil, kami kirim email verifikasi ke alamat baru. Login berikutnya memakai email tersebut.</p>' +
        '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-cancel">Nanti saja</button>' +
        '<button type="button" class="lms-btn lms-primary" id="lms-btn-migrate">Migrasikan</button></div>' +
      '</div>';
    document.getElementById("lms-btn-cancel").addEventListener("click", closeModal);
    document.getElementById("lms-btn-migrate").addEventListener("click", submitMigrate);
    const mp = document.getElementById("lms-migrate-pass");
    if (mp) mp.addEventListener("keydown", function (e) { if (e.key === "Enter") submitMigrate(); });
    return;
  }

  if (modalMode === "reset") {
    modal.innerHTML =
      '<div class="lms-card">' +
        '<h3>Lupa password</h3>' +
        '<p class="lms-sub">Masukkan email akunmu. Firebase (Google) akan mengirim link untuk membuat password baru.</p>' +
        '<label for="lms-reset-email">Email</label>' +
        '<input id="lms-reset-email" type="email" autocomplete="email" placeholder="nama@gmail.com" />' +
        '<div class="lms-msg" id="lms-msg"></div>' +
        '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-back-login">&larr; Kembali</button>' +
        '<button type="button" class="lms-btn lms-primary" id="lms-btn-reset">Kirim link reset</button></div>' +
      '</div>';
    document.getElementById("lms-btn-back-login").addEventListener("click", function () { modalMode = "login"; renderModal(); });
    document.getElementById("lms-btn-reset").addEventListener("click", submitReset);
    const re = document.getElementById("lms-reset-email");
    if (re) re.addEventListener("keydown", function (e) { if (e.key === "Enter") submitReset(); });
    return;
  }

  const isLogin = modalMode === "login";
  modal.innerHTML =
    '<div class="lms-card">' +
      '<h3>' + (isLogin ? "Masuk ke akunmu" : "Buat akun baru") + '</h3>' +
      '<p class="lms-sub">' + (isLogin
        ? "Masuk agar progresmu tersimpan dan bisa dilanjutkan dari perangkat lain."
        : "Daftar dengan email dan password. Email dipakai untuk verifikasi dan reset password.") + '</p>' +
      '<div class="lms-tabs">' +
        '<button type="button" data-lms-tab="login" class="' + (isLogin ? "lms-active" : "") + '">Masuk</button>' +
        '<button type="button" data-lms-tab="register" class="' + (!isLogin ? "lms-active" : "") + '">Daftar</button>' +
      '</div>' +
      '<label for="lms-email">Email</label>' +
      '<input id="lms-email" type="email" autocomplete="' + (isLogin ? "username" : "email") + '" autocapitalize="none" spellcheck="false" placeholder="' + (isLogin ? "nama@gmail.com — atau username akun lama" : "nama@gmail.com") + '" />' +
      (isLogin ? "" :
        '<label for="lms-nickname-reg">Nama panggilan (opsional)</label>' +
        '<input id="lms-nickname-reg" type="text" autocomplete="nickname" maxlength="' + NICK_MAX + '" placeholder="mis. Fikri — dipakai untuk sapaan" />') +
      '<label for="lms-password">Password</label>' +
      '<input id="lms-password" type="password" autocomplete="' + (isLogin ? "current-password" : "new-password") + '" placeholder="minimal 6 karakter" />' +
      (isLogin ? "" :
        '<label for="lms-password2">Ulangi password</label>' +
        '<input id="lms-password2" type="password" autocomplete="new-password" placeholder="ketik ulang password" />') +
      '<div class="lms-msg" id="lms-msg"></div>' +
      '<p class="lms-hint">' + (isLogin
        ? 'Lupa password? <button type="button" id="lms-link-forgot" style="background:none;border:none;color:#7aa7ff;cursor:pointer;padding:0;font-size:inherit;text-decoration:underline">Kirim link reset ke email</button>'
        : "Kami kirim email verifikasi dari Firebase (Google) ke alamat ini setelah daftar.") + '</p>' +
      '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-cancel">Batal</button>' +
      '<button type="button" class="lms-btn lms-primary" id="lms-btn-submit">' + (isLogin ? "Masuk" : "Daftar & Masuk") + '</button></div>' +
    '</div>';

  modal.querySelectorAll("[data-lms-tab]").forEach(function (b) {
    b.addEventListener("click", function () { modalMode = b.dataset.lmsTab; renderModal(); });
  });
  document.getElementById("lms-btn-cancel").addEventListener("click", closeModal);
  document.getElementById("lms-btn-submit").addEventListener("click", submitAuth);
  document.getElementById("lms-password").addEventListener("keydown", function (e) { if (e.key === "Enter" && isLogin) submitAuth(); });
  const p2 = document.getElementById("lms-password2");
  if (p2) p2.addEventListener("keydown", function (e) { if (e.key === "Enter") submitAuth(); });
  const forgot = document.getElementById("lms-link-forgot");
  if (forgot) forgot.addEventListener("click", function () { modalMode = "reset"; renderModal(); });
}

let submitting = false;
async function submitAuth() {
  if (submitting) return;
  const msg = document.getElementById("lms-msg");
  if (msg) { msg.textContent = ""; msg.classList.remove("lms-ok"); }
  const emailEl = document.getElementById("lms-email");
  const email = emailEl ? emailEl.value : "";
  const p = document.getElementById("lms-password").value;
  const p2el = document.getElementById("lms-password2");
  const nickEl = document.getElementById("lms-nickname-reg");
  submitting = true;
  try {
    const err = modalMode === "login" ? await doLogin(email, p) : await doRegister(email, p, p2el ? p2el.value : undefined, nickEl ? nickEl.value : "");
    if (err) { if (msg) msg.textContent = err; }
    else { closeModal(); }
  } finally {
    submitting = false;
  }
}

async function submitReset() {
  const msg = document.getElementById("lms-msg");
  const input = document.getElementById("lms-reset-email");
  if (msg) { msg.textContent = ""; msg.classList.remove("lms-ok"); }
  const btn = document.getElementById("lms-btn-reset");
  if (btn) btn.disabled = true;
  const r = await requestPasswordReset(input ? input.value : "");
  if (msg) { msg.textContent = r.message; msg.classList.toggle("lms-ok", r.ok); }
  if (btn) btn.disabled = false;
}

async function submitMigrate() {
  const msg = document.getElementById("lms-msg");
  if (msg) { msg.textContent = ""; msg.classList.remove("lms-ok"); }
  const emEl = document.getElementById("lms-migrate-email");
  const pwEl = document.getElementById("lms-migrate-pass");
  const btn = document.getElementById("lms-btn-migrate");
  if (btn) btn.disabled = true;
  const err = await migrateLegacyAccount(emEl ? emEl.value : "", pwEl ? pwEl.value : "");
  if (btn) btn.disabled = false;
  if (err) {
    if (msg) msg.textContent = err;
    return;
  }
  if (msg) {
    msg.textContent = "Tautan verifikasi sudah dikirim ke " + normEmail(emEl ? emEl.value : "") + ". Buka email itu, klik tautannya, lalu keluar dan masuk lagi memakai email baru.";
    msg.classList.add("lms-ok");
  }
}

async function saveNickname() {
  if (!me) return;
  const input = document.getElementById("lms-nickname");
  const msg = document.getElementById("lms-nick-msg");
  if (msg) { msg.textContent = ""; msg.classList.remove("lms-ok"); }
  const typed = normNickname(input ? input.value : "");
  const nick = typed || me.email || me.username;
  try {
    me.nickname = nick;
    if (auth.currentUser) {
      try { await updateProfile(auth.currentUser, { displayName: nick }); }
      catch (e) { console.warn("[cloud] gagal set displayName:", e && e.message || e); }
    }
    await setDoc(doc(db, "users", me.uid), { nickname: nick, updatedAt: new Date().toISOString() }, { merge: true });
    refreshChips();
    if (window.LMS_APP && window.LMS_APP.rerender) window.LMS_APP.rerender();
    if (msg) { msg.textContent = "Nama panggilan tersimpan."; msg.classList.add("lms-ok"); }
    if (input) input.value = nick;
  } catch (e) {
    if (msg) msg.textContent = "Gagal menyimpan nama panggilan: " + (e && e.message || e);
  }
}

function openAuth(mode) { modalMode = mode || "login"; renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
function openProfile() { modalMode = "profile"; renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
function openMigrate() { modalMode = "migrate"; renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
function closeModal() { const m = document.getElementById("lms-cloud-modal"); if (m) m.classList.add("lms-hidden"); }

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function refreshChips() {
  document.querySelectorAll("[data-lms-account-btn]").forEach(function (btn) {
    const html = chipHtml();
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    const fresh = tmp.firstChild;
    if (!fresh) return;
    btn.className = fresh.className;
    const t = fresh.getAttribute("title");
    if (t) btn.setAttribute("title", t); else btn.removeAttribute("title");
    btn.innerHTML = fresh.innerHTML;
  });
}

// Nama lama dipertahankan agar pemanggil lama (setStatus) tetap jalan.
function renderWidget() { refreshChips(); }

/* ----------------------------- public API -------------------------------- */
window.LMS_CLOUD = {
  isOwnerMode: isOwnerMode,
  onLocalSave: function () { scheduleSave(); },
  currentUser: function () { return me; },
  chipHtml: chipHtml,
  refreshChips: refreshChips,
  addLog: addLog,
  evaluateWithAI: evaluateWithAI
};

/* ------------------------------- boot ------------------------------------ */
injectStyles();
buildWidget();
renderWidget();
refreshOwnerUi();
