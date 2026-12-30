/* ============================================================================
 * CLOUD LAYER — akun username/password + sinkron progres ke Firestore
 * assets/cloud.js — dimuat sebagai ES module setelah assets/app.js.
 * Tamu tetap bisa belajar (progres di localStorage). Login = sinkron ke users/{uid}.
 * ============================================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCokDihwCrn_61JzrNqAnwBBHmSUiAv2jc",
  authDomain: "corp-legal-lms.firebaseapp.com",
  projectId: "corp-legal-lms",
  storageBucket: "corp-legal-lms.firebasestorage.app",
  messagingSenderId: "195183463291",
  appId: "1:195183463291:web:8d7479ae2bf559c5498bde"
};

/* Username yang dianggap pemilik (boleh melihat Settings → Google Sheets Sync).
   Tambahkan username Fikri di sini setelah ia mendaftar. */
const OWNER_USERNAMES = ["fikri", "fikriadhi"];
const EMAIL_DOMAIN = "clms.invalid";
const LAST_UID_KEY = "clms_cloud_last_uid";
const SAVE_DEBOUNCE_MS = 2200;
const TIMER_KEYS = ["timerPreset", "focusMinutes", "breakMinutes", "soundEnabled", "autoStartTimer"];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let me = null;            // { uid, username } | null
let saveTimer = null;
let lastStatus = "tamu";
let authReady = false;

/* ------------------------------ helpers ---------------------------------- */
function normUsername(u) { return String(u || "").trim().toLowerCase(); }
function validUsername(u) { return /^[a-z0-9._-]{3,20}$/.test(u); }
function emailFor(u) { return normUsername(u) + "@" + EMAIL_DOMAIN; }
function appState() { return window.LMS_APP && window.LMS_APP.getState ? window.LMS_APP.getState() : null; }
function pickTimer(settings) {
  const out = {};
  TIMER_KEYS.forEach(function (k) { if (settings && settings[k] !== undefined) out[k] = settings[k]; });
  return out;
}

function isOwnerMode() {
  if (me) return OWNER_USERNAMES.indexOf(me.username) !== -1;
  // sebelum login: anggap pemilik hanya jika browser ini sudah menyimpan kredensial Sheets
  return !!(window.LMS_APP && window.LMS_APP.hasSheetsCreds && window.LMS_APP.hasSheetsCreds());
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
    await setDoc(doc(db, "users", me.uid), {
      schemaVersion: 1,
      username: me.username,
      updatedAt: new Date().toISOString(),
      progress: st.unitProgress || {},
      unitStats: (st.units || []).filter(function (u) {
        return u && (u.status !== 'Backlog' || Number(u.minutes) > 0 || Number(u.sessions) > 0 || u.lastStudied);
      }).map(function (u) {
        return { code: u.code, status: u.status || 'Backlog', sessions: Number(u.sessions) || 0, minutes: Number(u.minutes) || 0, lastStudied: u.lastStudied || '' };
      }),
      streak: st.streak || {},
      timer: pickTimer(st.settings)
    });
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
      if (window.LMS_APP && window.LMS_APP.applyRemote) window.LMS_APP.applyRemote(data);
      setStatus("sinkron");
      // kalau ada unit lokal yang belum ada di akun, kirim naik
      if (localCount) scheduleSave();
    } else if (localCount > 0) {
      const ok = window.confirm(
        "Akun \"" + username + "\" belum punya progres tersimpan.\n\n" +
        "Pindahkan progres di browser ini (" + localCount + " unit) ke akunmu?\n" +
        "Klik OK untuk memindahkan, Cancel untuk mulai kosong (progres lokal akan dihapus)."
      );
      if (ok) { await pushNow(); }
      else if (window.LMS_APP && window.LMS_APP.resetProgress) window.LMS_APP.resetProgress();
    } else {
      setStatus("sinkron");
    }
  } catch (e) {
    console.warn("[cloud] gagal tarik:", e && e.message || e);
    setStatus("gagal");
  }
}

/* ------------------------------- auth ------------------------------------ */
function loginErrorMessage(code) {
  switch (code) {
    case "auth/email-already-in-use": return "Username sudah dipakai. Coba username lain.";
    case "auth/weak-password": return "Password minimal 6 karakter.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found": return "Username atau password salah.";
    case "auth/too-many-requests": return "Terlalu banyak percobaan. Coba lagi beberapa saat.";
    case "auth/network-request-failed": return "Koneksi gagal. Periksa internet lalu coba lagi.";
    default: return "Gagal: " + (code || "kesalahan tidak dikenal");
  }
}

async function doRegister(username, password, confirm) {
  const u = normUsername(username);
  if (!validUsername(u)) return "Username harus 3–20 karakter, hanya huruf kecil, angka, titik, minus, garis bawah.";
  if (password.length < 6) return "Password minimal 6 karakter.";
  if (confirm !== undefined && password !== confirm) return "Ulangi password tidak sama.";
  try {
    await createUserWithEmailAndPassword(auth, emailFor(u), password);
    return null;
  } catch (e) {
    return loginErrorMessage(e && e.code ? e.code : String(e));
  }
}

async function doLogin(username, password) {
  const u = normUsername(username);
  if (!validUsername(u)) return "Username tidak valid.";
  if (!password) return "Password belum diisi.";
  try {
    await signInWithEmailAndPassword(auth, emailFor(u), password);
    return null;
  } catch (e) {
    return loginErrorMessage(e && e.code ? e.code : String(e));
  }
}

onAuthStateChanged(auth, async function (user) {
  authReady = true;
  if (user) {
    const username = String(user.email || "").split("@")[0];
    const prevUid = localStorage.getItem(LAST_UID_KEY);
    if (prevUid && prevUid !== user.uid && window.LMS_APP && window.LMS_APP.resetProgress) {
      // browser dipakai akun berbeda → jangan bawa progres akun sebelumnya
      window.LMS_APP.resetProgress();
    }
    localStorage.setItem(LAST_UID_KEY, user.uid);
    me = { uid: user.uid, username: username };
    closeModal();
    await pullAndMerge(user.uid, username);
    refreshOwnerUi();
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
    "#lms-cloud-widget{position:fixed;right:18px;bottom:18px;z-index:9000;font-family:inherit}" +
    "#lms-account-btn{border:1px solid #3b4252;background:#1b2130;color:#e5e9f0;border-radius:999px;padding:10px 16px;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.35)}" +
    "#lms-account-btn:hover{background:#232b3d}" +
    "#lms-account-btn .lms-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#64748b;margin-right:7px;vertical-align:middle}" +
    "#lms-account-btn.lms-on .lms-dot{background:#34d399}" +
    "#lms-cloud-modal{position:fixed;inset:0;background:rgba(8,11,18,.72);display:flex;align-items:center;justify-content:center;z-index:9001;padding:16px}" +
    "#lms-cloud-modal.lms-hidden{display:none}" +
    ".lms-card{width:100%;max-width:400px;background:#161b26;color:#e5e9f0;border:1px solid #2a3242;border-radius:14px;padding:22px 22px 18px;box-shadow:0 18px 50px rgba(0,0,0,.5)}" +
    ".lms-card h3{margin:0 0 4px;font-size:18px}" +
    ".lms-card p.lms-sub{margin:0 0 14px;font-size:12.5px;color:#9aa5b8;line-height:1.5}" +
    ".lms-tabs{display:flex;gap:6px;margin-bottom:14px}" +
    ".lms-tabs button{flex:1;padding:8px 10px;border-radius:8px;border:1px solid #2a3242;background:transparent;color:#9aa5b8;font-weight:600;font-size:13px;cursor:pointer}" +
    ".lms-tabs button.lms-active{background:#243044;color:#e5e9f0;border-color:#3b4a63}" +
    ".lms-card label{display:block;font-size:12px;color:#9aa5b8;margin:10px 0 4px}" +
    ".lms-card input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:9px;border:1px solid #2f3a4d;background:#0f141d;color:#e5e9f0;font-size:14px}" +
    ".lms-card input:focus{outline:2px solid #4c7dff;outline-offset:1px}" +
    ".lms-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}" +
    ".lms-btn{border-radius:9px;padding:10px 14px;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #2f3a4d;background:transparent;color:#c8d1e0}" +
    ".lms-btn.lms-primary{background:#3b6ef5;border-color:#3b6ef5;color:#fff}" +
    ".lms-msg{min-height:18px;font-size:12.5px;margin-top:10px;color:#f87171}" +
    ".lms-hint{font-size:11.5px;color:#7c8798;margin-top:10px;line-height:1.45}" +
    ".lms-profile{font-size:13px;color:#c8d1e0;line-height:1.6}" +
    "@media (max-width:480px){#lms-cloud-widget{right:10px;bottom:10px}.lms-card{padding:18px}}";
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
}

function buildWidget() {
  const wrap = document.createElement("div");
  wrap.id = "lms-cloud-widget";
  wrap.innerHTML =
    '<button type="button" id="lms-account-btn"><span class="lms-dot"></span><span id="lms-account-label">Masuk</span></button>' +
    '<div id="lms-cloud-modal" class="lms-hidden" role="dialog" aria-modal="true" aria-label="Akun belajar"></div>';
  document.body.appendChild(wrap);
  document.getElementById("lms-account-btn").addEventListener("click", function () {
    if (me) openProfile(); else openAuth("login");
  });
  const modal = document.getElementById("lms-cloud-modal");
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
}

let modalMode = "login";

function renderModal() {
  const modal = document.getElementById("lms-cloud-modal");
  if (!modal) return;
  if (me) {
    modal.innerHTML =
      '<div class="lms-card">' +
        '<h3>Akunmu</h3>' +
        '<p class="lms-sub">Progresmu tersimpan di akun ini dan disinkronkan antarperangkat.</p>' +
        '<div class="lms-profile"><strong>' + escapeHtml(me.username) + '</strong><br>' +
          'Status: <span id="lms-cloud-status">' + (lastStatus === "sinkron" ? "Tersinkron" : lastStatus === "menyimpan" ? "Menyimpan…" : lastStatus === "gagal" ? "Gagal sinkron" : "Tamu") + '</span></div>' +
        '<p class="lms-hint">Tidak ada pemulihan kata sandi. Simpan username dan passwordmu baik-baik.</p>' +
        '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-logout">Keluar</button>' +
        '<button type="button" class="lms-btn lms-primary" id="lms-btn-close2">Tutup</button></div>' +
      '</div>';
    document.getElementById("lms-btn-close2").addEventListener("click", closeModal);
    document.getElementById("lms-btn-logout").addEventListener("click", async function () {
      await signOut(auth);
      if (window.LMS_APP && window.LMS_APP.resetProgress) window.LMS_APP.resetProgress();
      closeModal();
    });
    return;
  }
  const isLogin = modalMode === "login";
  modal.innerHTML =
    '<div class="lms-card">' +
      '<h3>' + (isLogin ? "Masuk ke akunmu" : "Buat akun baru") + '</h3>' +
      '<p class="lms-sub">' + (isLogin
        ? "Masuk agar progresmu tersimpan dan bisa dilanjutkan dari perangkat lain."
        : "Cukup username dan password sendiri. Tidak perlu email.") + '</p>' +
      '<div class="lms-tabs">' +
        '<button type="button" data-lms-tab="login" class="' + (isLogin ? "lms-active" : "") + '">Masuk</button>' +
        '<button type="button" data-lms-tab="register" class="' + (!isLogin ? "lms-active" : "") + '">Daftar</button>' +
      '</div>' +
      '<label for="lms-username">Username</label>' +
      '<input id="lms-username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="mis. fikri" maxlength="20" />' +
      '<label for="lms-password">Password</label>' +
      '<input id="lms-password" type="password" autocomplete="' + (isLogin ? "current-password" : "new-password") + '" placeholder="minimal 6 karakter" />' +
      (isLogin ? "" :
        '<label for="lms-password2">Ulangi password</label>' +
        '<input id="lms-password2" type="password" autocomplete="new-password" placeholder="ketik ulang password" />') +
      '<div class="lms-msg" id="lms-msg"></div>' +
      '<p class="lms-hint">' + (isLogin
        ? "Lupa password tidak bisa dipulihkan — tidak ada reset."
        : "Tidak ada lupa password. Buat yang mudah kamu ingat (mis. dua kata digabung) dan catat.") + '</p>' +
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
}

let submitting = false;
async function submitAuth() {
  if (submitting) return;
  const msg = document.getElementById("lms-msg");
  if (msg) msg.textContent = "";
  const u = document.getElementById("lms-username").value;
  const p = document.getElementById("lms-password").value;
  const p2el = document.getElementById("lms-password2");
  submitting = true;
  try {
    const err = modalMode === "login" ? await doLogin(u, p) : await doRegister(u, p, p2el ? p2el.value : undefined);
    if (err) { if (msg) msg.textContent = err; }
    else { closeModal(); }
  } finally {
    submitting = false;
  }
}

function openAuth(mode) { modalMode = mode || "login"; renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
function openProfile() { renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
function closeModal() { const m = document.getElementById("lms-cloud-modal"); if (m) m.classList.add("lms-hidden"); }

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function renderWidget() {
  const btn = document.getElementById("lms-account-btn");
  const label = document.getElementById("lms-account-label");
  if (!btn || !label) return;
  btn.classList.toggle("lms-on", !!me);
  label.textContent = me ? me.username : "Masuk";
  btn.title = me ? "Akun: " + me.username + " · klik untuk detail" : "Masuk atau daftar untuk menyimpan progres";
}

/* ----------------------------- public API -------------------------------- */
window.LMS_CLOUD = {
  isOwnerMode: isOwnerMode,
  onLocalSave: function () { scheduleSave(); },
  currentUser: function () { return me; }
};

/* ------------------------------- boot ------------------------------------ */
injectStyles();
buildWidget();
renderWidget();
refreshOwnerUi();
