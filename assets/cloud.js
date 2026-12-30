/* ============================================================================
 * CLOUD LAYER — akun username/password + sinkron progres ke Firestore
 * assets/cloud.js — dimuat sebagai ES module setelah assets/app.js.
 * Tamu tetap bisa belajar (progres di localStorage). Login = sinkron ke users/{uid}.
 * ============================================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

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

let me = null;            // { uid, username, nickname, role } | null
let saveTimer = null;
let lastStatus = "tamu";
let authReady = false;
let pendingNickname = "";
const NICK_MAX = 24;

/* ------------------------------ helpers ---------------------------------- */
function normUsername(u) { return String(u || "").trim().toLowerCase(); }
function normNickname(n) { return String(n || "").replace(/\s+/g, " ").trim().slice(0, NICK_MAX); }
function validUsername(u) { return /^[a-z0-9._-]{3,20}$/.test(u); }
function emailFor(u) { return normUsername(u) + "@" + EMAIL_DOMAIN; }
function displayNameOf(acc) { return acc ? (acc.nickname || acc.username || "") : ""; }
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
      schemaVersion: 1,
      username: me.username,
      nickname: me.nickname || me.username,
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
        "Akun \"" + username + "\" belum punya progres tersimpan.\n\n" +
        "Pindahkan progres di browser ini (" + localCount + " unit) ke akunmu?\n" +
        "Klik OK untuk memindahkan, Cancel untuk mulai kosong (progres lokal akan dihapus)."
      );
      if (ok) { await pushNow(); }
      else if (window.LMS_APP && window.LMS_APP.resetProgress) window.LMS_APP.resetProgress();
    } else {
      setStatus("sinkron");
    }
    if (!me.nickname) me.nickname = me.username;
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

async function doRegister(username, password, confirm, nickname) {
  const u = normUsername(username);
  const nick = normNickname(nickname);
  if (!validUsername(u)) return "Username harus 3–20 karakter, hanya huruf kecil, angka, titik, minus, garis bawah.";
  if (password.length < 6) return "Password minimal 6 karakter.";
  if (confirm !== undefined && password !== confirm) return "Ulangi password tidak sama.";
  try {
    pendingNickname = nick;
    const cred = await createUserWithEmailAndPassword(auth, emailFor(u), password);
    try {
      await updateProfile(cred.user, { displayName: nick || u });
    } catch (e) { console.warn("[cloud] gagal set displayName:", e && e.message || e); }
    if (nick) {
      try {
        await setDoc(doc(db, "users", cred.user.uid), {
          schemaVersion: 1, username: u, nickname: nick, updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (e) { console.warn("[cloud] gagal simpan nickname:", e && e.message || e); }
    }
    return null;
  } catch (e) {
    pendingNickname = "";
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
    const nickFromAuth = normNickname(user.displayName);
    const bootstrapRole = OWNER_USERNAMES.indexOf(username) !== -1 ? "owner" : "learner";
    me = { uid: user.uid, username: username, nickname: nickFromAuth || normNickname(pendingNickname) || username, role: bootstrapRole };
    pendingNickname = "";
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
    ? "Akun: " + name + (me.username && me.username !== name ? " (" + me.username + ")" : "") + " · klik untuk detail"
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
  if (me) {
    modal.innerHTML =
      '<div class="lms-card">' +
        '<h3>Akunmu</h3>' +
        '<p class="lms-sub">Progresmu tersimpan di akun ini dan disinkronkan antarperangkat.</p>' +
        '<div class="lms-profile">Username: <strong>' + escapeHtml(me.username) + '</strong>' +
          (isOwnerMode() ? ' <span class="lms-role-badge">Pemilik</span>' : '') + '<br>' +
          'Status: <span id="lms-cloud-status">' + statusText(lastStatus) + '</span></div>' +
        '<label for="lms-nickname">Nama panggilan</label>' +
        '<div class="lms-nick-row">' +
          '<input id="lms-nickname" type="text" maxlength="' + NICK_MAX + '" placeholder="mis. Fikri" value="' + escapeHtml(me.nickname || me.username) + '" />' +
          '<button type="button" class="lms-btn lms-primary" id="lms-btn-save-nick">Simpan</button>' +
        '</div>' +
        '<div class="lms-msg" id="lms-nick-msg"></div>' +
        '<p class="lms-hint">Nama panggilan dipakai untuk sapaan di beranda. Kalau dikosongkan, sapaan memakai username.</p>' +
        '<p class="lms-hint">Tidak ada pemulihan kata sandi. Simpan username dan passwordmu baik-baik.</p>' +
        '<div class="lms-actions"><button type="button" class="lms-btn" id="lms-btn-logout">Keluar</button>' +
        '<button type="button" class="lms-btn lms-primary" id="lms-btn-close2">Tutup</button></div>' +
      '</div>';
    document.getElementById("lms-btn-close2").addEventListener("click", closeModal);
    document.getElementById("lms-btn-save-nick").addEventListener("click", saveNickname);
    const nickInput = document.getElementById("lms-nickname");
    if (nickInput) nickInput.addEventListener("keydown", function (e) { if (e.key === "Enter") saveNickname(); });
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
  const nickEl = document.getElementById("lms-nickname-reg");
  submitting = true;
  try {
    const err = modalMode === "login" ? await doLogin(u, p) : await doRegister(u, p, p2el ? p2el.value : undefined, nickEl ? nickEl.value : "");
    if (err) { if (msg) msg.textContent = err; }
    else { closeModal(); }
  } finally {
    submitting = false;
  }
}

async function saveNickname() {
  if (!me) return;
  const input = document.getElementById("lms-nickname");
  const msg = document.getElementById("lms-nick-msg");
  if (msg) { msg.textContent = ""; msg.classList.remove("lms-ok"); }
  const typed = normNickname(input ? input.value : "");
  const nick = typed || me.username;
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
function openProfile() { renderModal(); document.getElementById("lms-cloud-modal").classList.remove("lms-hidden"); }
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
  addLog: addLog
};

/* ------------------------------- boot ------------------------------------ */
injectStyles();
buildWidget();
renderWidget();
refreshOwnerUi();
