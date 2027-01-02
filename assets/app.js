/* ============================================================================
 * CORPORATE LEGAL & COMPLIANCE LMS — CORE ENGINE (assets/app.js)
 * Modular App Shell + Generic 4-Tab Workspace Renderer + Two-Way Sheets Bridge
 * ============================================================================ */
(function() {
  'use strict';

  const STORAGE_KEY = 'clms_state_v2';
  const CATALOG = window.LMS_CATALOG || { meta: {}, modules: [], units: [] };

  // --------------------------------------------------------------------------
  // DEFAULT STATE & PERSISTENCE
  // --------------------------------------------------------------------------
  function getDefaultState() {
    return {
      theme: 'dark',
      settings: {
        sheetsUrl: '',
        sheetsToken: '',
        timerPreset: 'deep50',
        focusMinutes: 50,
        breakMinutes: 10,
        soundEnabled: true,
        autoStartTimer: false
      },
      syncedAt: '',
      spreadsheetName: '',
      kpiOverride: null,
      streak: {
        currentDays: 0,
        longestDays: 0,
        studiedToday: false,
        lastStudyDate: ''
      },
      referensi: (CATALOG.meta && CATALOG.meta.referensi) || {
        activities: ['Membaca Regulasi / Doktrin', 'Bedah Kasus / Putusan', 'Praktik Drafting / Audit', 'Active Recall / Glosarium', 'Review / Evaluasi', 'Lainnya'],
        statuses: ['Selesai', 'Sedang Dipelajari', 'Target Minggu Ini', 'Perlu Review', 'Backlog'],
        comprehensionScales: ['1 - Belum Paham', '2 - Paham Sebagian', '3 - Cukup Paham', '4 - Paham Baik', '5 - Sangat Paham / Siap Praktik']
      },
      syncedModules: null,
      units: (CATALOG.units || []).map(function(u) {
        return Object.assign({}, u, { status: 'Backlog', sessions: 0, minutes: 0, lastStudied: '' });
      }),
      recentLogs: [],
      unitProgress: {}
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getDefaultState();
      const parsed = JSON.parse(raw);
      const def = getDefaultState();
      return {
        ...def,
        ...parsed,
        settings: { ...def.settings, ...(parsed.settings || {}) },
        streak: { ...def.streak, ...(parsed.streak || {}) },
        referensi: { ...def.referensi, ...(parsed.referensi || {}) },
        units: Array.isArray(parsed.units) && parsed.units.length ? parsed.units : def.units,
        unitProgress: parsed.unitProgress || {}
      };
    } catch (e) {
      return getDefaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (window.LMS_CLOUD && window.LMS_CLOUD.onLocalSave) window.LMS_CLOUD.onLocalSave();
    } catch (e) {
      console.warn('Gagal menyimpan ke localStorage:', e);
    }
  }

  function getUnitState(code) {
    const key = String(code || '').toUpperCase();
    if (!state.unitProgress[key]) {
      state.unitProgress[key] = {
        activeTab: 'dialektis',
        visitedTabs: ['dialektis'],
        openPointers: { 'A-0': true },
        timelineChecks: {},
        timelineOpen: { 1: true },
        masteredCards: {},
        quizAnswers: {},
        quizSubmitted: false,
        quizScore: null,
        quizSeed: 1,
        caseAnswers: {},
        evalLink: '',
        artifact: '',
        logChecks: {},
        comprehension: '4 - Paham Baik',
        activity: 'Bedah Kasus / Putusan',
        durationMinutes: 60,
        completedGate: false,
        completedAt: '',
        annotations: []
      };
    }
    if (!Array.isArray(state.unitProgress[key].annotations)) state.unitProgress[key].annotations = [];
    return state.unitProgress[key];
  }

  // Runtime UI state (non-persistent)
  const ui = {
    route: { view: 'home', param: null },
    moduleFilter: 'Semua',
    moduleSearch: '',
    auditSearch: '',
    flashcardOrder: null,
    settingsTab: 'timer',
    syncing: false,
    activeUnitData: null,
    lastScrollY: 0,
    wsHeaderHidden: false,
    // Focus Timer runtime
    timer: {
      mode: 'focus', // 'focus' | 'break'
      running: false,
      secondsLeft: (state.settings.focusMinutes || 50) * 60,
      elapsedSessionSeconds: 0,
      intervalId: null
    }
  };

  // --------------------------------------------------------------------------
  // HELPERS
  // --------------------------------------------------------------------------
  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRupiah(num) {
    const n = Number(num) || 0;
    return 'Rp' + Math.round(n).toLocaleString('id-ID');
  }

  function formatTimer(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function isUnitReady(code) {
    const list = window.LMS_READY_UNITS || [];
    return list.indexOf(String(code || '').toUpperCase()) !== -1;
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s.indexOf('selesai') !== -1) return 'selesai';
    if (s.indexOf('sedang') !== -1) return 'sedang';
    if (s.indexOf('target') !== -1) return 'target';
    if (s.indexOf('review') !== -1) return 'review';
    return 'backlog';
  }

  function showToast(msg, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function() {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(function() { el.remove(); }, 260);
    }, 3400);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        showToast(successMsg || 'Berhasil disalin ke clipboard.', 'success');
      }).catch(function() {
        fallbackCopy(text, successMsg);
      });
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg || 'Berhasil disalin ke clipboard.', 'success');
    } catch (e) {
      showToast('Gagal menyalin otomatis. Salin manual.', 'warn');
    }
    ta.remove();
  }

  // Web Audio gentle chime
  function playChime() {
    if (!state.settings.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99];
      notes.forEach(function(freq, idx) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.14;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      });
    } catch (e) {}
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme === 'light' ? 'light' : 'dark');
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    saveState();
    render();
  }

  // --------------------------------------------------------------------------
  // STUDY DAY / STREAK (tumbuh dari kelulusan unit ATAU sesi fokus selesai)
  // --------------------------------------------------------------------------
  function isoLocalDate(d) {
    const dt = d || new Date();
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }

  function touchStudyDay() {
    if (!state.streak || typeof state.streak !== 'object') {
      state.streak = { currentDays: 0, longestDays: 0, studiedToday: false, lastStudyDate: '' };
    }
    const today = isoLocalDate();
    const yesterday = isoLocalDate(new Date(Date.now() - 86400000));
    const last = String(state.streak.lastStudyDate || '');
    if (last === today) {
      state.streak.studiedToday = true;
      return false;
    }
    // hari baru: lanjutkan rentetan hanya bila hari terakhir belajar adalah kemarin
    // (data lama tanpa lastStudyDate tapi studiedToday=true dianggap masih bersambung)
    const continues = last === yesterday || (!last && state.streak.studiedToday);
    if (!continues) state.streak.currentDays = 0;
    state.streak.currentDays = (Number(state.streak.currentDays) || 0) + 1;
    state.streak.studiedToday = true;
    state.streak.lastStudyDate = today;
    if (state.streak.currentDays > (Number(state.streak.longestDays) || 0)) state.streak.longestDays = state.streak.currentDays;
    saveState();
    return true;
  }

  function logStudySession(minutes) {
    const mins = Math.max(1, Math.round(Number(minutes) || 0));
    const ts = new Date().toISOString();
    const active = ui.activeUnitData;
    const entry = {
      ts: ts,
      date: isoLocalDate(),
      code: active ? active.code : 'SESI',
      title: active ? 'Sesi fokus — ' + (active.shortTitle || active.title) : 'Sesi fokus mandiri',
      activity: 'Focus Timer',
      minutes: mins,
      comprehension: '',
      quizScore: null
    };
    state.recentLogs = [entry].concat(state.recentLogs || []).slice(0, 300);
    saveState();
    if (window.LMS_CLOUD && typeof window.LMS_CLOUD.addLog === 'function') window.LMS_CLOUD.addLog(entry);
  }

  // --------------------------------------------------------------------------
  // FOCUS TIMER ENGINE
  // --------------------------------------------------------------------------
  function updateTimerPills() {
    const label = formatTimer(ui.timer.secondsLeft);
    document.querySelectorAll('[data-timer-display]').forEach(function(el) {
      el.textContent = (ui.timer.mode === 'break' ? 'Break ' : '') + label;
    });
    document.querySelectorAll('[data-timer-pill]').forEach(function(el) {
      el.classList.toggle('running', ui.timer.running);
    });
  }

  function toggleTimer() {
    if (ui.timer.running) {
      clearInterval(ui.timer.intervalId);
      ui.timer.intervalId = null;
      ui.timer.running = false;
      updateTimerPills();
      showToast('Focus Timer dijeda.', 'info');
      return;
    }
    ui.timer.running = true;
    updateTimerPills();
    ui.timer.intervalId = setInterval(function() {
      if (ui.timer.secondsLeft > 0) {
        ui.timer.secondsLeft--;
        if (ui.timer.mode === 'focus') {
          ui.timer.elapsedSessionSeconds++;
        }
        updateTimerPills();
      } else {
        clearInterval(ui.timer.intervalId);
        ui.timer.intervalId = null;
        ui.timer.running = false;
        playChime();
        if (ui.timer.mode === 'focus') {
          const sessionMinutes = Math.max(1, Math.round(ui.timer.elapsedSessionSeconds / 60) || state.settings.focusMinutes || 50);
          ui.timer.elapsedSessionSeconds = 0;
          touchStudyDay();
          logStudySession(sessionMinutes);
          showToast('Sesi fokus selesai! Istirahat ' + state.settings.breakMinutes + ' menit.', 'success');
          ui.timer.mode = 'break';
          ui.timer.secondsLeft = (state.settings.breakMinutes || 10) * 60;
        } else {
          showToast('Waktu istirahat selesai! Siap lanjut sesi fokus.', 'info');
          ui.timer.mode = 'focus';
          ui.timer.secondsLeft = (state.settings.focusMinutes || 50) * 60;
        }
        updateTimerPills();
      }
    }, 1000);
  }

  function resetTimer() {
    if (ui.timer.intervalId) clearInterval(ui.timer.intervalId);
    ui.timer.intervalId = null;
    ui.timer.running = false;
    ui.timer.mode = 'focus';
    ui.timer.secondsLeft = (state.settings.focusMinutes || 50) * 60;
    updateTimerPills();
  }

  // --------------------------------------------------------------------------
  // COMPUTED METRICS & AGGREGATION
  // --------------------------------------------------------------------------
  function getModulesSummary() {
    const baseModules = CATALOG.modules || [];
    const syncedById = {};
    if (Array.isArray(state.syncedModules)) {
      state.syncedModules.forEach(function(m) { syncedById[m.id] = m; });
    }

    return baseModules.map(function(mod) {
      const unitsInMod = state.units.filter(function(u) { return Number(u.moduleNum) === Number(mod.id); });
      const synced = syncedById[mod.id];

      const totalUnits = synced ? synced.totalUnits : Math.max(mod.totalUnits, unitsInMod.length);
      const completedFromUnits = unitsInMod.filter(function(u) { return u.status === 'Selesai'; }).length;
      const inProgFromUnits = unitsInMod.filter(function(u) { return u.status === 'Sedang Dipelajari'; }).length;
      const minutesFromUnits = unitsInMod.reduce(function(acc, u) { return acc + (Number(u.minutes) || 0); }, 0);
      const readyCount = unitsInMod.filter(function(u) { return isUnitReady(u.code); }).length;

      const completedUnits = synced ? Math.max(synced.completedUnits, completedFromUnits) : completedFromUnits;
      const totalMinutes = synced ? Math.max(synced.totalMinutes, minutesFromUnits) : minutesFromUnits;
      const totalHours = Number((totalMinutes / 60).toFixed(1));
      const pct = totalUnits > 0 ? Number(((completedUnits / totalUnits) * 100).toFixed(1)) : 0;
      const livePct = readyCount > 0 ? Number((Math.min(completedUnits, readyCount) / readyCount * 100).toFixed(1)) : 0;

      let status = 'Belum Mulai';
      if (completedUnits >= totalUnits && totalUnits > 0) status = 'Selesai';
      else if (completedUnits > 0 || inProgFromUnits > 0 || totalMinutes > 0) status = 'Sedang Dipelajari';

      return {
        ...mod,
        totalUnits: totalUnits,
        completedUnits: completedUnits,
        totalMinutes: totalMinutes,
        totalHours: totalHours,
        progressPct: pct,
        status: status,
        readyCount: readyCount,
        livePct: livePct,
        loadedUnitsCount: unitsInMod.length
      };
    });
  }

  function getGlobalKpi(modulesSummary) {
    const totalPlanned = state.kpiOverride ? state.kpiOverride.totalUnits : Math.max((CATALOG.meta && CATALOG.meta.totalPlannedUnits) || 220, state.units.length);
    const completed = modulesSummary.reduce(function(acc, m) { return acc + m.completedUnits; }, 0);
    const totalMinutes = modulesSummary.reduce(function(acc, m) { return acc + m.totalMinutes; }, 0);
    const targetCount = state.units.filter(function(u) {
      return u.status === 'Target Minggu Ini' || u.status === 'Sedang Dipelajari';
    }).length;
    const pct = totalPlanned > 0 ? Number(((completed / totalPlanned) * 100).toFixed(1)) : 0;

    return {
      totalUnits: totalPlanned,
      completedUnits: completed,
      totalHours: Number((totalMinutes / 60).toFixed(1)),
      targetWeekCount: state.kpiOverride ? Math.max(state.kpiOverride.activeFocusUnits || 0, targetCount) : targetCount,
      progressPct: pct
    };
  }

  function pickHeroUnit() {
    const activeReady = state.units.find(function(u) {
      return isUnitReady(u.code) && u.status === 'Sedang Dipelajari';
    });
    if (activeReady) return activeReady;
    const nextReady = state.units.find(function(u) {
      return isUnitReady(u.code) && u.status !== 'Selesai';
    });
    if (nextReady) return nextReady;
    const anyReady = state.units.find(function(u) { return isUnitReady(u.code); });
    if (anyReady) return anyReady;
    return state.units[0] || null;
  }

  // --------------------------------------------------------------------------
  // GOOGLE APPS SCRIPT TWO-WAY BRIDGE (MATCHING Code.gs CONTRACT)
  // --------------------------------------------------------------------------
  function isSheetsOwnerMode() {
    if (window.LMS_CLOUD && typeof window.LMS_CLOUD.isOwnerMode === 'function') return window.LMS_CLOUD.isOwnerMode();
    // sebelum modul cloud siap, anggap bukan pemilik (aman untuk tamu / perangkat bersama)
    return false;
  }

  function isSheetsConfigured() {
    if (!isSheetsOwnerMode()) return false;
    return Boolean(state.settings.sheetsUrl && state.settings.sheetsUrl.trim() && state.settings.sheetsToken && state.settings.sheetsToken.trim());
  }

  async function pingSheets(customUrl, customToken) {
    const url = (customUrl !== undefined ? customUrl : state.settings.sheetsUrl).trim();
    const token = (customToken !== undefined ? customToken : state.settings.sheetsToken).trim();
    if (!url || !token) throw new Error('URL Web App dan Secret Token wajib diisi.');
    const sep = url.indexOf('?') === -1 ? '?' : '&';
    const fullUrl = url + sep + 'action=ping&token=' + encodeURIComponent(token);
    const res = await fetch(fullUrl, { method: 'GET', redirect: 'follow' });
    const data = await res.json();
    if (!data || !data.ok) throw new Error((data && data.error) || 'Ping gagal.');
    return data;
  }

  // Impor katalog mentah dari Google Sheets (khusus pemilik, manual): hanya kode, judul, modul,
  // target, dan tautan sumber mentah (Google Docs). Status belajar, streak, pengaturan, dan Log
  // Harian TIDAK diimpor/ditimpa — semua data belajar bersumber dari Firestore akun.
  async function syncFromSheets(silent) {
    if (!isSheetsConfigured()) {
      if (!silent) {
        showToast('Atur URL Apps Script & Token terlebih dahulu di menu Settings.', 'warn');
        openSettingsModal('sheets');
      }
      return;
    }
    ui.syncing = true;
    renderTopSyncIndicators();
    try {
      const url = state.settings.sheetsUrl.trim();
      const token = state.settings.sheetsToken.trim();
      const sep = url.indexOf('?') === -1 ? '?' : '&';
      const fullUrl = url + sep + 'action=sync&token=' + encodeURIComponent(token);
      const res = await fetch(fullUrl, { method: 'GET', redirect: 'follow' });
      const data = await res.json();
      if (!data || !data.ok) {
        throw new Error((data && data.error) || 'Gagal membaca katalog dari Google Sheets.');
      }

      if (Array.isArray(data.units) && data.units.length) {
        const prevByCode = {};
        state.units.forEach(function(u) { prevByCode[String(u.code).toUpperCase()] = u; });
        state.units = data.units.map(function(row) {
          const prev = prevByCode[String(row.code || '').toUpperCase()] || {};
          return Object.assign({}, row, {
            code: row.code,
            moduleNum: row.moduleNum,
            module: row.module,
            title: row.title,
            target: row.target,
            materialLink: row.materialLink || prev.materialLink || '',
            workspaceLink: row.workspaceLink || prev.workspaceLink || '',
            // bidang belajar selalu milik lokal/Firestore, bukan Sheets
            status: prev.status || 'Backlog',
            sessions: Number(prev.sessions) || 0,
            minutes: Number(prev.minutes) || 0,
            lastStudied: prev.lastStudied || ''
          });
        });
      }
      if (data.referensi) state.referensi = data.referensi;
      state.spreadsheetName = data.spreadsheetName || '';
      state.syncedAt = new Date().toISOString();
      saveState();

      if (!silent) {
        showToast('Katalog diimpor: ' + state.units.length + ' baris (judul & tautan sumber) dari "' + (state.spreadsheetName || 'Google Sheets') + '". Status belajar tidak diubah.', 'success');
      }
    } catch (err) {
      if (!silent) showToast('Impor katalog gagal: ' + err.message, 'error');
    } finally {
      ui.syncing = false;
      render();
    }
  }

  function applySheetsCreds(url, token) {
    const nextUrl = String(url || '').trim();
    const nextToken = String(token || '').trim();
    if (state.settings.sheetsUrl === nextUrl && state.settings.sheetsToken === nextToken) return;
    state.settings.sheetsUrl = nextUrl;
    state.settings.sheetsToken = nextToken;
    saveState();
    renderTopSyncIndicators();
  }

  function clearSheetsCreds() {
    if (!state.settings.sheetsUrl && !state.settings.sheetsToken) return;
    state.settings.sheetsUrl = '';
    state.settings.sheetsToken = '';
    saveState();
    renderTopSyncIndicators();
  }

  function renderTopSyncIndicators() {
    document.querySelectorAll('.sync-dot').forEach(function(dot) {
      dot.classList.toggle('syncing', ui.syncing);
      dot.classList.toggle('online', !ui.syncing && isSheetsConfigured());
    });
  }

  // --------------------------------------------------------------------------
  // HASH ROUTER
  // --------------------------------------------------------------------------
  function parseHash() {
    const raw = (window.location.hash || '#/').replace(/^#/, '');
    const parts = raw.split('/').filter(Boolean);
    if (parts[0] === 'module' && parts[1]) {
      return { view: 'module', param: Number(parts[1]) };
    }
    if (parts[0] === 'unit' && parts[1]) {
      return { view: 'unit', param: String(parts[1]).toUpperCase() };
    }
    return { view: 'home', param: null };
  }

  function navigate(hash) {
    if (window.location.hash === hash) {
      handleRouteChange();
    } else {
      window.location.hash = hash;
    }
  }

  async function handleRouteChange() {
    ui.route = parseHash();
    ui.wsHeaderHidden = false;
    ui.lastScrollY = 0;
    window.scrollTo(0, 0);

    if (ui.route.view === 'unit') {
      const code = ui.route.param;
      if (!isUnitReady(code)) {
        showToast('Materi ' + code + ' berstatus Coming Soon. Buat file units/' + code + '.js terlebih dahulu.', 'warn');
        navigate('#/');
        return;
      }
      try {
        ui.activeUnitData = await window.loadUnitModule(code);
        ui.flashcardOrder = null;
        if (state.settings.autoStartTimer && !ui.timer.running) {
          toggleTimer();
        }
      } catch (err) {
        showToast(err.message, 'error');
        navigate('#/');
        return;
      }
    } else {
      ui.activeUnitData = null;
    }
    render();
  }

  // Smart Auto-Hide Header on Workspace Scroll
  window.addEventListener('scroll', function() {
    if (ui.route.view !== 'unit') return;
    const stack = document.getElementById('ws-sticky-stack');
    if (!stack) return;
    const y = window.scrollY || window.pageYOffset || 0;
    if (y > 90 && y > ui.lastScrollY + 6) {
      if (!ui.wsHeaderHidden) {
        ui.wsHeaderHidden = true;
        stack.classList.add('header-hidden');
      }
    } else if (y < ui.lastScrollY - 6 || y <= 40) {
      if (ui.wsHeaderHidden) {
        ui.wsHeaderHidden = false;
        stack.classList.remove('header-hidden');
      }
    }
    ui.lastScrollY = y;
  }, { passive: true });

  // --------------------------------------------------------------------------
  // RENDERERS: TOPBAR, HOMEPAGE, MODULE DETAIL
  // --------------------------------------------------------------------------
  // --------------------------------------------------------------------------
  // ACCOUNT CHIP & GUIDE PILL (topbar kanan atas; markup detail di cloud.js)
  // --------------------------------------------------------------------------
  function accountChipHtml() {
    if (window.LMS_CLOUD && typeof window.LMS_CLOUD.chipHtml === 'function') return window.LMS_CLOUD.chipHtml();
    return '<button type="button" class="nav-pill lms-acc-chip" data-lms-account-btn id="lms-account-btn" title="Masuk atau daftar untuk menyimpan progres" aria-label="Akun belajar">' +
      '<span class="lms-acc-avatar lms-acc-guest"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 20.5c0-3.8 3.6-6 8-6s8 2.2 8 6"></path></svg></span>' +
      '<span class="lms-acc-name">Masuk</span></button>';
  }

  function guidePillHtml() {
    return '<button type="button" class="nav-pill lms-guide-pill" data-lms-guide-btn title="Panduan cara pakai" aria-label="Buka panduan cara pakai">?</button>';
  }

  function currentAccount() {
    return (window.LMS_CLOUD && typeof window.LMS_CLOUD.currentUser === 'function') ? window.LMS_CLOUD.currentUser() : null;
  }

  function shortUnitLabel(u) {
    const raw = String(u.shortTitle || u.title || '').trim();
    const firstClause = raw.split(/[,;:—–(]/)[0].trim();
    if (firstClause && firstClause.length <= 62) return firstClause;
    const cut = raw.slice(0, 50);
    return cut.slice(0, Math.max(0, cut.lastIndexOf(' '))) + '…';
  }

  function renderGreeting(heroUnit) {
    const acc = currentAccount();
    const name = acc ? String(acc.nickname || acc.email || acc.username || '').trim() : '';
    const usableHero = heroUnit && isUnitReady(heroUnit.code) ? heroUnit : null;
    const unitRef = usableHero
      ? '<strong>' + esc(usableHero.code) + ' &mdash; ' + esc(shortUnitLabel(usableHero)) + '</strong>'
      : '';
    const question = unitRef ? 'sudah siap lanjut ' + unitRef + '?' : 'sudah siap lanjut belajar?';
    const line = name
      ? 'Halo, <strong>' + esc(name) + '</strong> &mdash; ' + question
      : 'Halo! ' + question.charAt(0).toUpperCase() + question.slice(1);
    const hint = name
      ? ''
      : '<span class="lms-greeting-hint">Kamu belajar sebagai tamu &middot; progres tersimpan di browser ini saja.</span>';
    return '<section class="lms-greeting" id="lms-greeting" aria-live="polite">' + hint + '<p class="lms-greeting-main">' + line + '</p></section>';
  }

  function renderGlobalTopbar(opts) {
    const backBtn = opts && opts.backHash
      ? '<button type="button" class="nav-pill" data-nav="' + esc(opts.backHash) + '">&larr; Kurikulum</button>'
      : '';
    const titleHtml = opts && opts.title
      ? '<span class="brand-title">' + esc(opts.title) + '</span>'
      : '<span class="brand-logo">&#9878;</span><span class="brand-title">Corporate Legal &amp; Compliance LMS</span><span class="brand-badge">Executive Suite</span>';

    const streakVal = (state.streak && state.streak.currentDays) || 0;
    const themeIcon = state.theme === 'dark' ? '&#9728; Light' : '&#9790; Dark';
    const dotCls = ui.syncing ? 'syncing' : (isSheetsConfigured() ? 'online' : '');

    return (
      '<header class="topbar">' +
        '<div class="topbar-inner">' +
          '<div class="brand-group">' + backBtn + titleHtml + '</div>' +
          '<button type="button" class="topbar-search" id="btn-open-spotlight">' +
            '<span>Cari modul, unit (M1-03), atau isi materi...</span>' +
            '<kbd class="kbd-chip">Ctrl K</kbd>' +
          '</button>' +
          '<div class="topbar-actions">' +
            '<span class="nav-pill streak-pill" title="Study Streak (WIB)">&#128293; ' + streakVal + ' Hari</span>' +
            '<button type="button" class="nav-pill timer-pill ' + (ui.timer.running ? 'running' : '') + '" data-timer-pill id="btn-toggle-timer" title="Klik untuk Mulai/Jeda Focus Timer">&#9201; <span data-timer-display>' + formatTimer(ui.timer.secondsLeft) + '</span></button>' +
            '<button type="button" class="nav-pill" id="btn-toggle-theme" title="Ganti Obsidian Dark / Editorial Warm Light">' + themeIcon + '</button>' +
            (isSheetsOwnerMode() ? '<button type="button" class="nav-pill sync-pill ' + (isSheetsConfigured() ? 'connected' : '') + '" id="btn-sync-sheets" title="Impor katalog mentah dari Google Sheets (khusus pemilik)"><span class="sync-dot ' + dotCls + '"></span><span class="nav-label">Impor Katalog</span></button>' : '') +
            '<button type="button" class="nav-pill" id="btn-open-settings" title="Pengaturan">&#9881;<span class="nav-label">Settings</span></button>' +
            guidePillHtml() +
            accountChipHtml() +
          '</div>' +
        '</div>' +
      '</header>'
    );
  }

  function renderHome() {
    const modules = getModulesSummary();
    const kpi = getGlobalKpi(modules);
    const liveCount = state.units.filter(function(u) { return isUnitReady(u.code); }).length;
    const heroUnit = pickHeroUnit();
    const heroUs = heroUnit ? getUnitState(heroUnit.code) : null;
    const heroTabPct = heroUs ? Math.round((heroUs.visitedTabs.length / 4) * 100) : 0;

    let heroHtml = '';
    if (heroUnit) {
      const heroReady = isUnitReady(heroUnit.code);
      heroHtml =
        '<div class="hero-main-card">' +
          '<div>' +
            '<div class="hero-chip-row">' +
              '<span class="hero-code-badge">' + esc(heroUnit.code) + '</span>' +
              '<span class="status-pill ' + statusClass(heroUnit.status) + '">' + esc(heroUnit.status) + '</span>' +
              '<span class="eyebrow">Modul ' + heroUnit.moduleNum + ' &middot; ' + esc(heroUnit.target || 'Sesi Berjalan') + '</span>' +
            '</div>' +
            '<h1 class="hero-title">' + esc(heroUnit.title) + '</h1>' +
            '<p class="hero-desc">Fokus sesi aktif Anda. Selesaikan seluruh tab belajar, lulus Kuis Presisi (&ge;80%), dan lengkapi rubrik analisis kasus pada Kunci 2 untuk membuka Completion Gate.</p>' +
          '</div>' +
          '<div class="hero-progress-wrap">' +
            '<div class="hero-progress-meta">' +
              '<span>Eksplorasi Workspace (' + (heroUs ? heroUs.visitedTabs.length : 0) + '/4 Tab)</span>' +
              '<strong>' + heroTabPct + '%</strong>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill" style="width:' + heroTabPct + '%"></div></div>' +
          '</div>' +
          '<div class="hero-cta-row">' +
            (heroReady
              ? '<button type="button" class="btn btn-primary" data-nav="#/unit/' + esc(heroUnit.code) + '">Lanjutkan Belajar &rarr;</button>'
              : '<button type="button" class="btn btn-primary" data-nav="#/module/' + heroUnit.moduleNum + '">Lihat Modul &rarr;</button>') +
            '<button type="button" class="btn btn-secondary" data-nav="#/module/' + heroUnit.moduleNum + '">Peta Modul ' + heroUnit.moduleNum + '</button>' +
          '</div>' +
        '</div>';
    }

    const kpiHtml =
      '<div class="hero-kpi-stack">' +
        '<div class="kpi-card">' +
          '<div class="kpi-icon-box green">&#10003;</div>' +
          '<div>' +
            '<div class="kpi-val">' + kpi.completedUnits + ' / ' + liveCount + '</div>' +
            '<div class="kpi-label">Unit Lulus Completion Gate</div>' +
            '<div class="kpi-sub">dari ' + liveCount + ' unit tersedia &middot; target kurikulum ' + kpi.totalUnits + ' (' + kpi.progressPct + '% dari target)</div>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-card">' +
          '<div class="kpi-icon-box blue">&#9200;</div>' +
          '<div>' +
            '<div class="kpi-val">' + kpi.totalHours.toFixed(1) + ' Jam</div>' +
            '<div class="kpi-label">Total Durasi Belajar</div>' +
            '<div class="kpi-sub">' + (state.syncedAt
              ? 'Katalog diimpor: ' + new Date(state.syncedAt).toLocaleString('id-ID')
              : (isSheetsOwnerMode() ? 'Mode lokal (belum impor katalog)' : 'Tersimpan di perangkat ini')) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-card">' +
          '<div class="kpi-icon-box amber">&#127919;</div>' +
          '<div>' +
            '<div class="kpi-val">' + kpi.targetWeekCount + ' Unit</div>' +
            '<div class="kpi-label">Target Minggu Ini &amp; Aktif</div>' +
            '<div class="kpi-sub">' + (window.LMS_READY_UNITS || []).length + ' Interactive Workspace siap dibuka</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const moduleCards = modules.map(function(m) {
      return (
        '<article class="module-card" style="--mod-accent:' + esc(m.accent) + '">' +
          '<div>' +
            '<div class="module-card-top">' +
              '<span class="module-num">Modul 0' + m.id + '</span>' +
              '<span class="status-pill ' + statusClass(m.status) + '">' + esc(m.status) + '</span>' +
            '</div>' +
            '<h3 class="module-card-title">' + esc(m.shortTitle) + '</h3>' +
            '<p class="module-card-desc">' + esc(m.description) + '</p>' +
          '</div>' +
          '<div class="module-metrics">' +
            '<div class="module-metrics-row">' +
              '<span class="module-metrics-left">' + (m.readyCount > 0
                ? m.completedUnits + '/' + m.readyCount + ' Unit tersedia'
                : 'Belum ada unit tersedia') + '</span>' +
              '<span class="module-metrics-right">' + m.totalHours.toFixed(1) + ' Jam</span>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill" style="width:' + m.livePct + '%;background:' + esc(m.accent) + '"></div></div>' +
            '<div class="kpi-sub" style="margin:4px 0 10px">Target modul ' + m.totalUnits + ' sub-materi</div>' +
            '<button type="button" class="module-card-btn" data-nav="#/module/' + m.id + '">Buka Modul &rarr;</button>' +
          '</div>' +
        '</article>'
      );
    }).join('');

    return (
      renderGlobalTopbar() +
      '<main class="page-container">' +
        renderGreeting(heroUnit) +
        '<section class="hero-bento">' + heroHtml + kpiHtml + '</section>' +
        '<section>' +
          '<div class="section-head">' +
            '<div>' +
              '<h2 class="section-title">Kurikulum 8 Modul Corporate Legal &amp; Compliance</h2>' +
              '<span class="eyebrow">8 Modul Mandiri &middot; ' + liveCount + ' dari target ' + kpi.totalUnits + ' sub-materi sudah tersedia &middot; Incremental Authoring</span>' +
            '</div>' +
          '</div>' +
          '<div class="modules-grid">' + moduleCards + '</div>' +
        '</section>' +
      '</main>'
    );
  }

  function renderModuleDetail(moduleId) {
    const modules = getModulesSummary();
    const mod = modules.find(function(m) { return Number(m.id) === Number(moduleId); });
    if (!mod) {
      navigate('#/');
      return '';
    }

    const allInMod = state.units.filter(function(u) { return Number(u.moduleNum) === Number(moduleId); });
    const filters = [
      { id: 'Semua', count: allInMod.length },
      { id: 'Siap Dibuka', count: allInMod.filter(function(u) { return isUnitReady(u.code); }).length },
      { id: 'Selesai', count: allInMod.filter(function(u) { return u.status === 'Selesai'; }).length },
      { id: 'Target Minggu Ini', count: allInMod.filter(function(u) { return u.status === 'Target Minggu Ini' || u.status === 'Sedang Dipelajari'; }).length },
      { id: 'Coming Soon', count: allInMod.filter(function(u) { return !isUnitReady(u.code); }).length }
    ];

    const q = ui.moduleSearch.trim().toLowerCase();
    const filtered = allInMod.filter(function(u) {
      if (ui.moduleFilter === 'Siap Dibuka' && !isUnitReady(u.code)) return false;
      if (ui.moduleFilter === 'Selesai' && u.status !== 'Selesai') return false;
      if (ui.moduleFilter === 'Target Minggu Ini' && u.status !== 'Target Minggu Ini' && u.status !== 'Sedang Dipelajari') return false;
      if (ui.moduleFilter === 'Coming Soon' && isUnitReady(u.code)) return false;
      if (q && (u.code + ' ' + u.title + ' ' + u.target).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });

    // Group by target week
    const groups = [];
    const groupMap = {};
    filtered.forEach(function(u) {
      const wk = u.target || 'Jadwal Belum Ditetapkan';
      if (!groupMap[wk]) {
        groupMap[wk] = { week: wk, items: [] };
        groups.push(groupMap[wk]);
      }
      groupMap[wk].items.push(u);
    });

    const groupsHtml = groups.length ? groups.map(function(g) {
      const rows = g.items.map(function(u) {
        const ready = isUnitReady(u.code);
        const hrs = ((Number(u.minutes) || 0) / 60).toFixed(1);
        const docBtn = u.materialLink
          ? '<a class="btn btn-secondary btn-sm" href="' + esc(u.materialLink) + '" target="_blank" rel="noopener">Docs &#8599;</a>'
          : '';
        const actionBtn = ready
          ? '<button type="button" class="btn btn-primary btn-sm" data-nav="#/unit/' + esc(u.code) + '">Buka Workspace &rarr;</button>'
          : '<span class="status-pill backlog">Coming Soon</span>';

        return (
          '<div class="unit-row ' + (ready ? 'is-ready' : '') + '">' +
            '<div class="unit-row-left">' +
              '<span class="unit-code-tag">' + esc(u.code) + '</span>' +
              '<div>' +
                '<p class="unit-row-title">' + esc(u.title) + '</p>' +
                '<div class="unit-row-meta">' +
                  '<span class="status-pill ' + statusClass(u.status) + '">' + esc(u.status) + '</span>' +
                  (ready ? '<span class="status-pill ready">Workspace Siap</span>' : '') +
                  '<span>' + (u.sessions || 0) + ' sesi &middot; ' + hrs + ' jam</span>' +
                  (u.lastStudied ? '<span>Terakhir: ' + esc(u.lastStudied) + '</span>' : '') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="unit-row-actions">' + docBtn + actionBtn + '</div>' +
          '</div>'
        );
      }).join('');

      return (
        '<section class="week-group">' +
          '<div class="week-group-head">' +
            '<span class="week-group-title">' + esc(g.week) + '</span>' +
            '<span class="eyebrow">' + g.items.length + ' Unit</span>' +
          '</div>' +
          '<div class="unit-list">' + rows + '</div>' +
        '</section>'
      );
    }).join('') : '<div class="sync-notice-box"><div><strong>Tidak ada unit pada filter ini.</strong><div class="kpi-sub">' +
      (isSheetsOwnerMode()
        ? 'Ubah filter di atas atau tekan Impor Katalog untuk menarik daftar mentah dari Spreadsheet Master_Silabus.'
        : 'Ubah filter di atas untuk melihat unit lain pada modul ini.') +
      '</div></div></div>';

    const missingCount = Math.max(0, mod.totalUnits - allInMod.length);
    const missingBanner = missingCount > 0
      ? (isSheetsOwnerMode()
          ? '<div class="sync-notice-box">' +
              '<div>' +
                '<strong>' + missingCount + ' sub-materi lain pada Modul ' + mod.id + ' belum tersedia.</strong>' +
                '<div class="kpi-sub">Katalog mentah (judul &amp; tautan sumber Google Docs) bisa diperbarui lewat Settings &rarr; Impor Katalog.</div>' +
              '</div>' +
              '<button type="button" class="btn btn-primary btn-sm" id="btn-sync-from-module">Impor Katalog</button>' +
            '</div>'
          : '<div class="sync-notice-box">' +
              '<div>' +
                '<strong>' + missingCount + ' sub-materi lain pada Modul ' + mod.id + ' belum tersedia.</strong>' +
                '<div class="kpi-sub">Materi disusun bertahap per unit; unit yang sudah siap selalu muncul di daftar ini dengan tombol Buka Workspace.</div>' +
              '</div>' +
            '</div>')
      : '';

    return (
      renderGlobalTopbar({ backHash: '#/', title: mod.name }) +
      '<main class="page-container">' +
        '<section class="module-banner" style="--mod-accent:' + esc(mod.accent) + '">' +
          '<div>' +
            '<span class="eyebrow">Modul 0' + mod.id + ' &middot; ' + (mod.readyCount > 0 ? mod.readyCount + ' unit tersedia dari target ' + mod.totalUnits : 'target ' + mod.totalUnits + ' sub-materi') + '</span>' +
            '<h1>' + esc(mod.shortTitle) + '</h1>' +
            '<p class="hero-desc">' + esc(mod.description) + '</p>' +
          '</div>' +
          '<div style="min-width:220px">' +
            '<div class="module-metrics-row" style="margin-bottom:6px">' +
              '<span>' + (mod.readyCount > 0 ? mod.completedUnits + ' / ' + mod.readyCount + ' Lulus (' + mod.livePct + '%)' : 'Belum ada unit') + '</span>' +
              '<span>' + mod.totalHours.toFixed(1) + ' Jam</span>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill" style="width:' + mod.livePct + '%;background:' + esc(mod.accent) + '"></div></div>' +
          '</div>' +
        '</section>' +
        '<div class="filter-bar">' +
          '<div class="filter-pills">' +
            filters.map(function(f) {
              return '<button type="button" class="filter-pill ' + (ui.moduleFilter === f.id ? 'active' : '') + '" data-mod-filter="' + esc(f.id) + '">' + esc(f.id) + ' (' + f.count + ')</button>';
            }).join('') +
          '</div>' +
          '<input type="text" class="inline-search" id="mod-inline-search" placeholder="Filter judul atau kode unit..." value="' + esc(ui.moduleSearch) + '" />' +
        '</div>' +
        groupsHtml +
        missingBanner +
      '</main>'
    );
  }

  // --------------------------------------------------------------------------
  // WORKSPACE RENDERER (MINIMAL FLUSH HEADER + SMART AUTO-HIDE + 4 TABS)
  // --------------------------------------------------------------------------
  function renderWorkspace(unit) {
    const us = getUnitState(unit.code);
    const tabs = unit.tabs || [
      { id: 'dialektis', num: '01', label: 'Dialektis' },
      { id: 'alur', num: '02', label: 'Alur & Tenggat' },
      { id: 'audit', num: '03', label: 'Audit & Glosarium' },
      { id: 'gate', num: '04', label: 'Uji Kritis & Gate' }
    ];

    if (us.visitedTabs.indexOf(us.activeTab) === -1) {
      us.visitedTabs.push(us.activeTab);
      saveState();
    }

    let bodyHtml = '';
    if (us.activeTab === 'dialektis') bodyHtml = renderTabDialektis(unit, us);
    else if (us.activeTab === 'alur') bodyHtml = renderTabAlur(unit, us);
    else if (us.activeTab === 'audit') bodyHtml = renderTabAudit(unit, us);
    else bodyHtml = renderTabGate(unit, us);

    return (
      '<div class="ws-shell">' +
        '<div id="ws-sticky-stack" class="ws-sticky-stack ' + (ui.wsHeaderHidden ? 'header-hidden' : '') + '">' +
          '<!-- Minimal Flush Header (No duration/activity/verification clutter; auto-hides on scroll down) -->' +
          '<div class="ws-header">' +
            '<div class="ws-header-inner">' +
              '<div class="ws-header-left">' +
                '<button type="button" class="nav-pill" data-nav="#/module/' + unit.moduleNum + '">&larr; Kurikulum</button>' +
                '<span class="ws-unit-code">' + esc(unit.code) + '</span>' +
                '<h1 class="ws-unit-title" title="' + esc(unit.title) + '">' + esc(unit.shortTitle || unit.title) + '</h1>' +
              '</div>' +
              '<div class="ws-header-right">' +
                '<button type="button" class="nav-pill timer-pill ' + (ui.timer.running ? 'running' : '') + '" data-timer-pill id="btn-toggle-timer" title="Focus Timer">&#9201; <span data-timer-display>' + formatTimer(ui.timer.secondsLeft) + '</span></button>' +
                '<span class="ws-progress-chip">' + us.visitedTabs.length + '/' + tabs.length + ' Tab</span>' +
                '<button type="button" class="nav-pill" id="btn-open-reg-drawer" title="Pustaka Regulasi">&#128214;<span class="nav-label">Pustaka Regulasi</span></button>' +
                '<button type="button" class="nav-pill" id="btn-open-anno" title="Sorotan &amp; catatan pribadimu di unit ini">&#128397; <span class="nav-label">Sorotan</span>' + (annoCountForHeader(us) ? ' (' + annoCountForHeader(us) + ')' : '') + '</button>' +
                '<button type="button" class="nav-pill" id="btn-toggle-theme" title="Dark / Light Mode">' + (state.theme === 'dark' ? '&#9728;' : '&#9790;') + '</button>' +
                guidePillHtml() +
                accountChipHtml() +
              '</div>' +
            '</div>' +
          '</div>' +
          '<!-- Always-Pinned 4-Tab Bar -->' +
          '<nav class="ws-tabs-bar" aria-label="Navigasi Tab Workspace">' +
            '<div class="ws-tabs-inner">' +
              tabs.map(function(t) {
                const isActive = us.activeTab === t.id;
                const isVisited = us.visitedTabs.indexOf(t.id) !== -1;
                return (
                  '<button type="button" class="ws-tab-btn ' + (isActive ? 'active' : '') + '" data-ws-tab="' + esc(t.id) + '">' +
                    '<span>' + esc(t.num) + '. ' + esc(t.label) + '</span>' +
                    (isVisited ? '<span class="tab-check">&#10003;</span>' : '') +
                  '</button>'
                );
              }).join('') +
            '</div>' +
          '</nav>' +
        '</div>' +
        '<main class="ws-content" id="ws-content" data-anno-tab="' + esc(us.activeTab) + '">' + bodyHtml + '</main>' +
      '</div>'
    );
  }

  // --- TAB 1: DIALEKTIS + SIMULATORS ---
  function renderTabDialektis(unit, us) {
    const pillarsHtml = (unit.pillars || []).map(function(p) {
      const pointersHtml = (p.pointers || []).map(function(ptr, idx) {
        const key = p.id + '-' + idx;
        const isOpen = Boolean(us.openPointers[key]);
        const layerLabel = ptr.layer === 'tesis' ? 'TESIS' : (ptr.layer === 'antitesis' ? 'ANTITESIS' : 'SINTESIS');
        const paras = (ptr.paragraphs || []).map(function(par) { return '<p>' + esc(par) + '</p>'; }).join('');
        const hl = (ptr.highlights && ptr.highlights.length)
          ? '<div class="pointer-highlights"><strong>Poin Kunci Terverifikasi</strong><ul>' +
              ptr.highlights.map(function(h) { return '<li>' + esc(h) + '</li>'; }).join('') +
            '</ul></div>'
          : '';
        return (
          '<div class="pointer-card type-' + esc(ptr.layer) + (isOpen ? ' open' : '') + '">' +
            '<button type="button" class="pointer-trigger" data-pointer-key="' + esc(key) + '" aria-expanded="' + isOpen + '">' +
              '<div>' +
                '<div class="pointer-meta-row">' +
                  '<span class="layer-tag ' + esc(ptr.layer) + '">' + layerLabel + '</span>' +
                  '<span class="statute-pill">' + esc(ptr.badge) + '</span>' +
                '</div>' +
                '<h3 class="pointer-headline">' + esc(ptr.headline) + '</h3>' +
                '<p class="pointer-summary">' + esc(ptr.summary) + '</p>' +
              '</div>' +
              '<span class="pointer-chevron">&#9662;</span>' +
            '</button>' +
            '<div class="pointer-body">' + paras + hl + '</div>' +
          '</div>'
        );
      }).join('');

      return (
        '<section class="pillar-block">' +
          '<div class="pillar-head">' +
            '<h2 class="pillar-title">' + esc(p.title) + '</h2>' +
            '<div style="display:flex;gap:6px">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-expand-pillar="' + esc(p.id) + '">Buka Semua</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-collapse-pillar="' + esc(p.id) + '">Lipat Semua</button>' +
            '</div>' +
          '</div>' +
          '<div class="pointer-list">' + pointersHtml + '</div>' +
        '</section>'
      );
    }).join('');

    let simsHtml = '';
    if (Array.isArray(unit.simulators) && unit.simulators.length) {
      simsHtml = '<section class="sim-grid">' +
        (unit.simulators.indexOf('capital_compliance') !== -1 ? renderCapitalSimulator() : '') +
        (unit.simulators.indexOf('inbreng_tax') !== -1 ? renderInbrengSimulator() : '') +
      '</section>';
    }

    return pillarsHtml + simsHtml;
  }

  function renderCapitalSimulator() {
    return (
      '<div class="sim-card">' +
        '<div>' +
          '<span class="eyebrow">Simulator 01 &middot; Pasal 32-33 UU PT &amp; Permeninveshil 7/2026</span>' +
          '<h3>Simulator Kepatuhan Struktur Modal (PMDN / PT PMA)</h3>' +
          '<p class="sim-sub">Uji rasio 25%, headroom Modal Dasar, batas modal disetor PT PMA Rp2,5M vs total investasi &gt;Rp10M OSS.</p>' +
        '</div>' +
        '<div class="form-grid">' +
          '<div class="field"><label>Jenis Perseroan</label><select id="sim-pt-type"><option value="PMDN">PT PMDN (Domestik)</option><option value="PMA">PT PMA (Asing)</option></select></div>' +
          '<div class="field"><label>Modal Dasar (Rp)</label><input type="number" id="sim-auth" value="10000000000" step="500000000" /></div>' +
          '<div class="field"><label>Modal Ditempatkan (Rp)</label><input type="number" id="sim-issued" value="2500000000" step="250000000" /></div>' +
          '<div class="field"><label>Modal Disetor Riil (Rp)</label><input type="number" id="sim-paid" value="2500000000" step="250000000" /></div>' +
          '<div class="field full"><label>Komitmen Total Investasi OSS per KBLI 5 Digit (Khusus PT PMA, Rp)</label><input type="number" id="sim-oss" value="11000000000" step="500000000" /></div>' +
        '</div>' +
        '<div id="sim-cap-output" class="sim-output"></div>' +
      '</div>'
    );
  }

  function renderInbrengSimulator() {
    return (
      '<div class="sim-card">' +
        '<div>' +
          '<span class="eyebrow">Simulator 02 &middot; PP 34/2016 · UU HKPD · UUPA · UU Perkawinan</span>' +
          '<h3>Kalkulator Dry Tax Charge &amp; Audit Syarat Inbreng Properti</h3>' +
          '<p class="sim-sub">Hitung estimasi kebutuhan kas PPh Final 2,5% (penyetor) &amp; BPHTB maks 5% (PT penerima) serta audit red flags agraria.</p>' +
        '</div>' +
        '<div class="form-grid">' +
          '<div class="field"><label>Nilai Pasar Wajar KJPP (Rp)</label><input type="number" id="sim-inb-val" value="2000000000" step="100000000" /></div>' +
          '<div class="field"><label>NJOPTKP Daerah (Rp)</label><input type="number" id="sim-inb-njoptkp" value="80000000" step="10000000" /></div>' +
          '<div class="field"><label>Status Sertifikat Awal</label><select id="sim-inb-cert"><option value="SHM">SHM (Milik Pribadi)</option><option value="HGB">HGB (Sudah Badan Hukum/Siap Balik Nama)</option></select></div>' +
          '<div class="field"><label>Harta Bersama Perkawinan?</label><select id="sim-inb-marital"><option value="ya">Ya (Tanpa Pisah Harta)</option><option value="tidak">Tidak / Ada Perjanjian Pisah Harta</option></select></div>' +
        '</div>' +
        '<div id="sim-inb-output" class="sim-output"></div>' +
      '</div>'
    );
  }

  function runCapitalSimulator() {
    const out = document.getElementById('sim-cap-output');
    if (!out) return;
    const type = document.getElementById('sim-pt-type').value;
    const auth = Number(document.getElementById('sim-auth').value) || 0;
    const issued = Number(document.getElementById('sim-issued').value) || 0;
    const paid = Number(document.getElementById('sim-paid').value) || 0;
    const oss = Number(document.getElementById('sim-oss').value) || 0;

    const issues = [];
    const notes = [];
    const ratio = auth > 0 ? (issued / auth) * 100 : 0;

    if (auth <= 0) issues.push('Modal Dasar harus lebih besar dari Rp0.');
    if (issued > auth) issues.push('Modal Ditempatkan tidak boleh melebihi plafon Modal Dasar.');
    if (ratio < 25) issues.push('Melanggar Pasal 33 ayat (1) UU PT: rasio Modal Ditempatkan baru ' + ratio.toFixed(1) + '% (wajib minimal 25%).');
    if (paid < issued) issues.push('Melanggar Pasal 33 ayat (2) UU PT & Putusan MA 213 PK/Pdt/2015: Modal Disetor (' + formatRupiah(paid) + ') kurang dari Modal Ditempatkan (partly paid shares dilarang).');

    if (type === 'PMA') {
      if (paid < 2500000000) issues.push('Melanggar Permeninveshil/BKPM 5/2025 jo. 7/2026: Modal Disetor PT PMA di AD minimal Rp2.500.000.000.');
      if (oss <= 10000000000) issues.push('Melanggar syarat OSS PT PMA: Total nilai investasi per KBLI 5 digit per lokasi (di luar tanah & bangunan) wajib > Rp10.000.000.000.');
      notes.push('Catatan PT PMA Eksisting: Penurunan modal Rp10M -> Rp2,5M wajib prosedur penuh Pasal 44-47 UU PT (RUPS 2/3, iklan koran 7 hari, keberatan kreditor 60 hari, persetujuan Menteri).');
    } else {
      notes.push('PT PMDN (non-sektor khusus): batas lama Rp50 juta sudah dihapus (Pasal 32 UU PT jo. PP 8/2021), namun wajib bukti setor elektronik maksimal 60 hari (Pasal 4 PP 8/2021).');
    }

    const headroom = Math.max(0, auth - issued);
    notes.push('Headroom (Saham dalam Portepel): ' + formatRupiah(headroom) + ' — selama penambahan modal dalam plafon ini, cukup Pemberitahuan Menteri via SABH (Pasal 8 Permenkum 24/2026).');

    out.className = 'sim-output ' + (issues.length ? 'fail' : 'ok');
    out.innerHTML =
      '<strong>' + (issues.length ? '&#9888; TERDETEKSI ' + issues.length + ' CACAT KEPATUHAN' : '&#10003; STRUKTUR MODAL MEMENUHI SYARAT KEPATUHAN') + '</strong>' +
      '<div>Rasio Ditempatkan/Dasar: <strong>' + ratio.toFixed(1) + '%</strong> &middot; Disetor: <strong>' + formatRupiah(paid) + '</strong></div>' +
      '<ul>' +
        issues.map(function(i) { return '<li><strong>[Cacat]</strong> ' + esc(i) + '</li>'; }).join('') +
        notes.map(function(n) { return '<li>' + esc(n) + '</li>'; }).join('') +
      '</ul>';
  }

  function runInbrengSimulator() {
    const out = document.getElementById('sim-inb-output');
    if (!out) return;
    const val = Number(document.getElementById('sim-inb-val').value) || 0;
    const njoptkp = Number(document.getElementById('sim-inb-njoptkp').value) || 0;
    const cert = document.getElementById('sim-inb-cert').value;
    const marital = document.getElementById('sim-inb-marital').value;

    const pphFinal = val * 0.025;
    const bphtbBase = Math.max(0, val - njoptkp);
    const bphtbMax = bphtbBase * 0.05;
    const totalDryTax = pphFinal + bphtbMax;

    const checks = [
      'PPh Final 2,5% (PP 34/2016) — Beban Penyetor: <strong>' + formatRupiah(pphFinal) + '</strong>',
      'BPHTB Maks 5% (Pasal 44 UU HKPD) — Beban PT Penerima: <strong>' + formatRupiah(bphtbMax) + '</strong> (dari NPOPKP ' + formatRupiah(bphtbBase) + ')',
      'Total Kebutuhan Kas Pajak (Dry Tax Charge): <strong>' + formatRupiah(totalDryTax) + '</strong> — wajib lunas & tervalidasi sebelum Akta Pemasukan PPAT ditandatangani.',
      'Bagi PT Penerima: nilai aset pengganti saham <strong>bukan objek PPh</strong> (Pasal 4 ayat (3) huruf c UU PPh); cek status PKP terkait pengecualian PPN (Pasal 1A ayat (2) huruf d UU PPN).'
    ];
    if (cert === 'SHM') {
      checks.push('<strong>[Wajib Agraria]</strong> PT biasa dilarang memegang SHM (Pasal 21 & 36 UUPA). Wajib proses penurunan hak SHM &rarr; HGB + Akta Pemasukan PPAT + pendaftaran BPN (7 hari kerja).');
    }
    if (marital === 'ya') {
      checks.push('<strong>[Wajib Perkawinan]</strong> Aset harta bersama (Pasal 35 UU Perkawinan) wajib persetujuan tertulis pasangan (suami/istri) di depan Notaris/PPAT.');
    }
    checks.push('<strong>[Wajib Publisitas]</strong> Iklan surat kabar maksimal <strong>14 hari kalender</strong> sejak keputusan RUPS/Akta Pendirian (Pasal 34 ayat (3) UU PT).');

    out.className = 'sim-output warn';
    out.innerHTML =
      '<strong>Proyeksi Dry Tax Charge &amp; Checklist Lintas-Rezim</strong>' +
      '<ul>' + checks.map(function(c) { return '<li>' + c + '</li>'; }).join('') + '</ul>';
  }

  // --- TAB 2: ALUR OPERASIONAL & RADAR TENGGAT ---
  function renderTabAlur(unit, us) {
    const radarHtml = (unit.deadlines || []).map(function(d) {
      return (
        '<div class="radar-card ' + esc(d.severity || 'warning') + '">' +
          '<div class="radar-num">' + esc(d.value) + '</div>' +
          '<div class="radar-label">' + esc(d.title) + '</div>' +
          '<p class="radar-desc">' + esc(d.desc) + '</p>' +
          '<span class="statute-pill">' + esc(d.statute) + '</span>' +
        '</div>'
      );
    }).join('');

    const steps = unit.timelineSteps || [];
    const doneSteps = steps.filter(function(s) { return us.timelineChecks[s.step]; }).length;
    const stepsHtml = steps.map(function(s) {
      const isChecked = Boolean(us.timelineChecks[s.step]);
      const isOpen = Boolean(us.timelineOpen[s.step]);
      return (
        '<div class="timeline-step ' + (isChecked ? 'checked' : '') + (isOpen ? ' open' : '') + '">' +
          '<div class="timeline-head" data-step-toggle="' + s.step + '">' +
            '<div style="display:flex;align-items:center;gap:12px;min-width:0">' +
              '<span class="step-badge">' + (isChecked ? '&#10003;' : s.step) + '</span>' +
              '<div>' +
                '<div style="font-weight:700;font-size:14.5px">' + esc(s.title) + '</div>' +
                '<div class="kpi-sub">' + esc(s.actor) + ' &middot; ' + esc(s.statute) + '</div>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
              '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer" data-stop-prop="1">' +
                '<input type="checkbox" data-step-check="' + s.step + '" ' + (isChecked ? 'checked' : '') + ' /> Paham' +
              '</label>' +
              '<span class="pointer-chevron">&#9662;</span>' +
            '</div>' +
          '</div>' +
          '<div class="timeline-body">' +
            '<p style="margin:0">' + esc(s.desc) + '</p>' +
            '<div class="timeline-meta-grid">' +
              '<div class="timeline-meta-box"><strong>Dokumen / Output Wajib</strong>' + esc(s.deliverable) + '</div>' +
              '<div class="timeline-meta-box"><strong>Risiko Jika Terlewat</strong>' + esc(s.risk) + '</div>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    return (
      '<section>' +
        '<div class="section-head"><h2 class="section-title">Radar Tenggat Kritis (Jangan Pernah Tertukar)</h2><span class="eyebrow">' + (unit.deadlines || []).length + ' Tenggat Wajib</span></div>' +
        '<div class="radar-grid">' + radarHtml + '</div>' +
      '</section>' +
      '<section>' +
        '<div class="section-head">' +
          '<h2 class="section-title">' + esc(unit.timelineTitle || 'Alur Kerja Operasional') + '</h2>' +
          '<span class="status-pill selesai">' + doneSteps + ' / ' + steps.length + ' Tahap Dipahami</span>' +
        '</div>' +
        '<div class="timeline-list">' + stepsHtml + '</div>' +
      '</section>'
    );
  }

  // --- TAB 3: AUDIT LDD, BLIND SPOTS, YURISPRUDENSI & FLASHCARDS ---
  function renderTabAudit(unit, us) {
    const q = ui.auditSearch.trim().toLowerCase();
    const rows = (unit.auditMatrix || []).filter(function(r) {
      if (!q) return true;
      return (r.area + ' ' + r.statute + ' ' + r.gap + ' ' + r.exposure + ' ' + r.mitigation).toLowerCase().indexOf(q) !== -1;
    });

    const tableRows = rows.length ? rows.map(function(r) {
      return (
        '<tr>' +
          '<td data-label="Area Risiko / Objek LDD"><strong>' + esc(r.area) + '</strong></td>' +
          '<td data-label="Ketentuan Hukum"><span class="statute-pill">' + esc(r.statute) + '</span></td>' +
          '<td data-label="Celah Praktik">' + esc(r.gap) + '</td>' +
          '<td data-label="Eksposur &amp; Sanksi">' + esc(r.exposure) + '</td>' +
          '<td data-label="Kontrol Mitigasi">' + esc(r.mitigation) + '</td>' +
        '</tr>'
      );
    }).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Tidak ada hasil matriks untuk kata kunci tersebut.</td></tr>';

    const blindSpotsHtml = (unit.blindSpots || []).map(function(b) {
      return (
        '<article class="blindspot-card">' +
          '<h4>&#9888; ' + esc(b.title) + '</h4>' +
          '<p>' + esc(b.trap) + '</p>' +
          '<div class="blindspot-solution"><strong>Solusi Praktisi:</strong> ' + esc(b.solution) + '</div>' +
        '</article>'
      );
    }).join('');

    const caseLawHtml = (unit.caseLaw && unit.caseLaw.length)
      ? '<section>' +
          '<div class="section-head"><h2 class="section-title">Bedah Yurisprudensi Terverifikasi Mahkamah Agung RI</h2></div>' +
          '<div class="case-law-grid">' +
            unit.caseLaw.map(function(c) {
              return (
                '<article class="case-law-card">' +
                  '<span class="statute-pill">' + esc(c.tag) + '</span>' +
                  '<h4>' + esc(c.number) + '</h4>' +
                  '<p>' + esc(c.summary) + '</p>' +
                '</article>'
              );
            }).join('') +
          '</div>' +
        '</section>'
      : '';

    const cards = unit.flashcards || [];
    if (!ui.flashcardOrder || ui.flashcardOrder.length !== cards.length) {
      ui.flashcardOrder = cards.map(function(_, i) { return i; });
    }
    const masteredCount = cards.filter(function(_, i) { return us.masteredCards[i]; }).length;
    const flashcardsHtml = ui.flashcardOrder.map(function(origIdx) {
      const fc = cards[origIdx];
      const isMastered = Boolean(us.masteredCards[origIdx]);
      return (
        '<div class="flashcard-wrap ' + (isMastered ? 'mastered' : '') + '" data-fc-flip="' + origIdx + '">' +
          '<div class="flashcard-inner">' +
            '<div class="flashcard-face front">' +
              '<div style="display:flex;justify-content:space-between;align-items:center">' +
                '<span class="eyebrow">Legal English</span>' +
                (isMastered ? '<span class="status-pill selesai">Dikuasai</span>' : '<span class="eyebrow">Klik Balik &rarr;</span>') +
              '</div>' +
              '<div>' +
                '<div class="flashcard-term">' + esc(fc.term) + '</div>' +
                '<div class="flashcard-id">' + esc(fc.indonesian) + '</div>' +
              '</div>' +
              '<div style="display:flex;justify-content:flex-end">' +
                '<button type="button" class="btn btn-secondary btn-sm" data-fc-master="' + origIdx + '">' + (isMastered ? 'Batal Kuasai' : 'Tandai Dikuasai') + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="flashcard-face back">' +
              '<span class="eyebrow" style="color:var(--sintesis-color)">' + esc(fc.term) + '</span>' +
              '<p style="font-size:13px;margin:8px 0 0;line-height:1.55">' + esc(fc.definition) + '</p>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    return (
      '<section>' +
        '<div class="section-head">' +
          '<h2 class="section-title">Matriks Risiko, Audit LDD &amp; Kontrol Kepatuhan</h2>' +
          '<input type="text" class="inline-search" id="audit-search-input" placeholder="Cari risiko, pasal, atau mitigasi..." value="' + esc(ui.auditSearch) + '" />' +
        '</div>' +
        '<div class="audit-table-wrap"><table class="audit-table"><thead><tr><th>Area Risiko / Objek LDD</th><th>Ketentuan Hukum</th><th>Celah Praktik</th><th>Eksposur &amp; Sanksi</th><th>Kontrol Mitigasi</th></tr></thead><tbody>' + tableRows + '</tbody></table></div>' +
      '</section>' +
      '<section>' +
        '<div class="section-head"><h2 class="section-title">Titik Rawan &amp; Jebakan Praktik (Blind Spots)</h2></div>' +
        '<div class="cards-2col">' + blindSpotsHtml + '</div>' +
      '</section>' +
      caseLawHtml +
      '<section>' +
        '<div class="section-head">' +
          '<div><h2 class="section-title">Glosarium Legal English &amp; Presisi Diksi</h2><span class="eyebrow">' + masteredCount + ' / ' + cards.length + ' Istilah Dikuasai</span></div>' +
          '<div style="display:flex;gap:8px">' +
            '<button type="button" class="btn btn-secondary btn-sm" id="btn-fc-shuffle">Acak Kartu</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="btn-fc-reset">Reset</button>' +
          '</div>' +
        '</div>' +
        '<div class="flashcard-grid">' + flashcardsHtml + '</div>' +
      '</section>'
    );
  }

  // --- TAB 4: COMPLETION GATE 2 KUNCI (OPSI B) ---
  // Rubrik Kunci 2: 4 kolom wajib per pertanyaan kasus (pengganti kotak 30 karakter yang mudah diisi asal-asalan)
  const RUBRIC_FIELDS = [
    { key: 'dasar', label: 'Dasar hukum & pasal', hint: 'Pasal/ayat dan peraturan yang menjadi sandaran, lengkap dengan rezimnya.' },
    { key: 'fakta', label: 'Fakta kunci & pihak', hint: 'Pilah fakta material dari yang tidak relevan; sebut pihak dan perbuatannya.' },
    { key: 'benturan', label: 'Benturan norma / risiko', hint: 'Titik konflik antar aturan, cela kepatuhan, atau konsekuensi hukumnya.' },
    { key: 'mitigasi', label: 'Langkah mitigasi', hint: 'Tindakan konkret, urutan, dan siapa yang harus mengeksekusi.' }
  ];
  const RUBRIC_MIN_CHARS = 12;

  function getRubricEntry(us, qid) {
    if (!us.caseRubric || typeof us.caseRubric !== 'object') us.caseRubric = {};
    let r = us.caseRubric[qid];
    if (!r || typeof r !== 'object') {
      r = {};
      const legacy = String((us.caseAnswers || {})[qid] || '').trim();
      if (legacy) r.dasar = legacy; // migrasi jawaban lama ke kolom pertama
      us.caseRubric[qid] = r;
    }
    RUBRIC_FIELDS.forEach(function(f) {
      if (typeof r[f.key] !== 'string') r[f.key] = r[f.key] ? String(r[f.key]) : '';
    });
    return r;
  }

  function rubricAnswered(us, qid) {
    const r = getRubricEntry(us, qid);
    return RUBRIC_FIELDS.every(function(f) { return r[f.key].trim().length >= RUBRIC_MIN_CHARS; });
  }

  // Artefak praktik (opsional): unit.taskSheet.artifact = { label, placeholder, minChars, required }
  function artifactCfg(unit) {
    const ts = unit && unit.taskSheet;
    const a = ts && ts.artifact;
    if (!a || typeof a !== 'object') return null;
    const min = Math.max(0, Math.floor(Number(a.minChars) || 0));
    if (!min) return null;
    return { label: String(a.label || 'Artefak').trim() || 'Artefak', placeholder: String(a.placeholder || 'Tulis artefak di sini...'), minChars: min, required: a.required !== false };
  }

  function artifactHtml(unit, us) {
    const a = artifactCfg(unit);
    if (!a) return '';
    const val = String((us && us.artifact) || '');
    const len = val.trim().length;
    const ok = len >= a.minChars;
    return (
      '<div class="rubric-card artifact-card' + (ok ? ' done' : '') + '" id="artifact-card" style="margin:16px 0">' +
        '<div class="rubric-head">' +
          '<strong>Lembar Artefak &mdash; ' + esc(a.label) + '</strong>' +
          '<span class="status-pill ' + (ok ? 'selesai' : 'target') + '" id="artifact-pill">' + (ok ? 'ARTEFAK LENGKAP' : 'BELUM LENGKAP') + '</span>' +
        '</div>' +
        '<div class="kpi-sub" style="margin-bottom:8px">Tulis <strong>' + esc(a.label) + '</strong> utuh di sini seperti mengirimkannya ke klien. Minimal ' + a.minChars + ' karakter' + (a.required ? '; artefak wajib memenuhi panjang ini sebelum Kunci 2 terbuka' : '') + '. Teks ini ikut dikirim ke AI dan dinilai terhadap rubrik lembar tugas. <span class="rubric-count' + (ok ? ' ok' : '') + '" id="artifact-count">(' + len + ' kar., min. ' + a.minChars + ')</span></div>' +
        '<textarea id="input-artifact" rows="14" style="width:100%;line-height:1.55" placeholder="' + esc(a.placeholder) + '">' + esc(val) + '</textarea>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-artifact">Salin Artefak</button>' +
        '</div>' +
      '</div>'
    );
  }

  function evaluateGateStatus(unit, us) {
    const key1Passed = Boolean(us.quizSubmitted && us.quizScore !== null && us.quizScore >= 80);
    const qs = (unit.caseStudy && unit.caseStudy.questions) || [];
    const answeredCases = qs.filter(function(q) { return rubricAnswered(us, q.id); }).length;
    const allCaseAnswered = qs.every(function(q) { return rubricAnswered(us, q.id); });
    const linkStr = String(us.evalLink || '').trim();
    const validLink = /^https?:\/\/.+/i.test(linkStr);
    const aiText = String((us.aiEval && us.aiEval.text) || '').trim();
    const aiDone = aiText.length >= 40;
    const art = artifactCfg(unit);
    const artLen = String(us.artifact || '').trim().length;
    const artifactNeeded = Boolean(art && art.required);
    const artifactDone = !artifactNeeded || (artLen >= art.minChars);
    const key2Passed = allCaseAnswered && (validLink || aiDone) && artifactDone;
    return { key1Passed: key1Passed, key2Passed: key2Passed, allCaseAnswered: allCaseAnswered, validLink: validLink, aiDone: aiDone, artifactNeeded: artifactNeeded, artifactDone: artifactDone, artifactLen: artLen, artifactMin: art ? art.minChars : 0, answeredCases: answeredCases, totalCases: qs.length };
  }

  function aiEvalHtml(text) {
    return esc(String(text || ''))
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^### (.+)$/gm, '<strong>$1</strong>');
  }

  // Lembar Tugas untuk unit praktik (key opsional `taskSheet` di file unit):
  // menampilkan keluaran yang diminta, langkah kerja, format, dan rubrik penilaiannya.
  function taskSheetHtml(unit) {
    const ts = unit && unit.taskSheet;
    if (!ts || typeof ts !== 'object') return '';
    const steps = (ts.steps || []).map(function(s) { return '<li>' + esc(s) + '</li>'; }).join('');
    const fmt = (ts.format || []).map(function(s) { return '<li>' + esc(s) + '</li>'; }).join('');
    const rub = (ts.rubric || []).map(function(r) {
      return '<tr><td>' + esc(r.criterion || '') + '</td><td style="white-space:nowrap">' + esc(r.weight || '') + '</td><td>' + esc(r.look || '') + '</td></tr>';
    }).join('');
    return (
      '<div class="dossier-box task-sheet" id="task-sheet" style="border-left-color:var(--accent-primary)">' +
        '<div class="eyebrow">Lembar Tugas</div>' +
        '<p style="margin:6px 0 8px"><strong>Yang harus kamu hasilkan:</strong> ' + esc(ts.deliverable || '') + '</p>' +
        (ts.goal ? '<p style="margin:0 0 10px">' + esc(ts.goal) + '</p>' : '') +
        (steps ? '<div class="eyebrow" style="margin:10px 0 4px">Langkah kerja</div><ol style="margin:0 0 10px;padding-left:22px">' + steps + '</ol>' : '') +
        (fmt ? '<div class="eyebrow" style="margin:10px 0 4px">Format keluaran</div><ul style="margin:0 0 10px;padding-left:22px">' + fmt + '</ul>' : '') +
        (rub ? '<div class="eyebrow" style="margin:10px 0 6px">Rubrik penilaian &mdash; dipakai AI dan pengajar</div><div class="audit-table-wrap"><table class="audit-table"><thead><tr><th>Kriteria</th><th>Bobot</th><th>Ciri jawaban kuat</th></tr></thead><tbody>' + rub + '</tbody></table></div>' : '') +
        '<p class="kpi-sub" style="margin:10px 0 0">Jawaban rubrik di bawah dinilai terhadap kriteria ini; umpan balik AI akan menyebut kriteria yang belum terpenuhi.</p>' +
      '</div>'
    );
  }

  function key2SubText(gate) {
    let s = (gate.allCaseAnswered ? 'Rubrik kasus lengkap (' + gate.answeredCases + '/' + gate.totalCases + ')' : 'Rubrik kasus ' + gate.answeredCases + '/' + gate.totalCases + ' soal lengkap');
    s += ' &middot; ' + (gate.aiDone ? 'Uji Kritis AI selesai' : (gate.validLink ? 'URL Evaluasi terverifikasi' : 'Nilai dengan AI atau tempel URL evaluasi'));
    if (gate.artifactNeeded) s += ' &middot; ' + (gate.artifactDone ? 'Artefak lengkap (' + gate.artifactLen + ' kar.)' : 'Artefak belum lengkap (' + gate.artifactLen + '/' + gate.artifactMin + ' kar.)');
    return s;
  }

  function renderTabGate(unit, us) {
    const gate = evaluateGateStatus(unit, us);
    const quizList = unit.quiz || [];
    const cs = unit.caseStudy || { title: '', intro: '', plans: [], questions: [] };
    const logPts = unit.logHarianPoints || [];
    const autoMins = Math.max(Number(us.durationMinutes) || 60, Math.round(ui.timer.elapsedSessionSeconds / 60));

    const quizHtml = quizList.map(function(q, idx) {
      const selected = us.quizAnswers[q.id];
      const optsHtml = q.options.map(function(opt, oIdx) {
        let cls = '';
        if (us.quizSubmitted) {
          if (oIdx === q.answer) cls = 'correct';
          else if (Number(selected) === oIdx && oIdx !== q.answer) cls = 'wrong';
        }
        return (
          '<label class="quiz-opt ' + cls + '">' +
            '<input type="radio" name="quiz_' + esc(q.id) + '" value="' + oIdx + '" ' + (Number(selected) === oIdx ? 'checked' : '') + ' ' + (us.quizSubmitted ? 'disabled' : '') + ' data-quiz-q="' + esc(q.id) + '" />' +
            '<span>' + esc(opt) + '</span>' +
          '</label>'
        );
      }).join('');

      const ratHtml = us.quizSubmitted
        ? '<div class="quiz-rationale"><strong>Rasional Hukum:</strong> ' + esc(q.rationale) + '</div>'
        : '';

      return (
        '<div class="quiz-item">' +
          '<p class="quiz-q">' + (idx + 1) + '. ' + esc(q.question) + '</p>' +
          '<div class="quiz-options">' + optsHtml + '</div>' +
          ratHtml +
        '</div>'
      );
    }).join('');

    const caseQuestionsHtml = (cs.questions || []).map(function(q, qIdx) {
      const r = getRubricEntry(us, q.id);
      const done = rubricAnswered(us, q.id);
      const fieldsHtml = RUBRIC_FIELDS.map(function(f) {
        const val = r[f.key] || '';
        const len = val.trim().length;
        const ok = len >= RUBRIC_MIN_CHARS;
        const fid = 'rubric-' + q.id + '-' + f.key;
        return (
          '<div class="rubric-field">' +
            '<label for="' + esc(fid) + '">' + esc(f.label) +
              ' <span class="rubric-count' + (ok ? ' ok' : '') + '" data-rubric-count="' + esc(q.id + '-' + f.key) + '">(' + len + ' kar., min. ' + RUBRIC_MIN_CHARS + ')</span></label>' +
            '<div class="kpi-sub" style="margin-bottom:4px">' + esc(f.hint) + '</div>' +
            '<textarea id="' + esc(fid) + '" rows="3" data-rubric-q="' + esc(q.id) + '" data-rubric-k="' + esc(f.key) + '" placeholder="' + esc(f.hint) + '">' + esc(val) + '</textarea>' +
          '</div>'
        );
      }).join('');
      return (
        '<div class="rubric-card' + (done ? ' done' : '') + '">' +
          '<div class="rubric-head">' +
            '<strong>' + (qIdx + 1) + '. ' + esc(q.label) + '</strong>' +
            '<span class="status-pill ' + (done ? 'selesai' : 'target') + '">' + (done ? 'RUBRIK LENGKAP' : 'BELUM LENGKAP') + '</span>' +
          '</div>' +
          '<div class="kpi-sub" style="margin-bottom:10px">' + esc(q.prompt) + '</div>' +
          '<div class="rubric-grid">' + fieldsHtml + '</div>' +
        '</div>'
      );
    }).join('');

    const logChecklistHtml = logPts.map(function(pt, i) {
      const ck = Boolean(us.logChecks[i]);
      return (
        '<label class="log-check-item">' +
          '<input type="checkbox" data-log-check="' + i + '" ' + (ck ? 'checked' : '') + ' />' +
          '<span>' + esc(pt) + '</span>' +
        '</label>'
      );
    }).join('');

    const actOpts = (state.referensi.activities || []).map(function(a) {
      return '<option value="' + esc(a) + '" ' + (us.activity === a ? 'selected' : '') + '>' + esc(a) + '</option>';
    }).join('');
    const compOpts = (state.referensi.comprehensionScales || []).map(function(c) {
      return '<option value="' + esc(c) + '" ' + (us.comprehension === c ? 'selected' : '') + '>' + esc(c) + '</option>';
    }).join('');

    return (
      '<div class="gate-banner">' +
        '<div class="gate-key-card ' + (gate.key1Passed ? 'unlocked' : '') + '">' +
          '<div>' +
            '<span class="eyebrow">Kunci 1 &middot; Auto-Graded</span>' +
            '<div style="font-weight:700">Kuis Presisi Norma &amp; Tenggat (&ge;80%)</div>' +
            '<div class="kpi-sub">' + (us.quizSubmitted ? 'Skor terakhir: ' + us.quizScore + '%' : 'Belum dikumpulkan (' + quizList.length + ' soal)') + '</div>' +
          '</div>' +
          '<span class="status-pill ' + (gate.key1Passed ? 'selesai' : 'target') + '">' + (gate.key1Passed ? 'TERBUKA' : 'TERKUNCI') + '</span>' +
        '</div>' +
        '<div class="gate-key-card ' + (gate.key2Passed ? 'unlocked' : '') + '" id="gate-key2-card">' +
          '<div>' +
            '<span class="eyebrow">Kunci 2 &middot; Rubrik Analisis Kasus' + (gate.artifactNeeded ? ' + Artefak' : '') + '</span>' +
            '<div style="font-weight:700">Rubrik 4 Kolom per Soal + Uji Kritis AI' + (gate.artifactNeeded ? ' + Lembar Artefak' : '') + '</div>' +
            '<div class="kpi-sub" id="gate-key2-sub">' + key2SubText(gate) + '</div>' +
          '</div>' +
          '<span class="status-pill ' + (gate.key2Passed ? 'selesai' : 'target') + '" id="gate-key2-pill">' + (gate.key2Passed ? 'TERBUKA' : 'TERKUNCI') + '</span>' +
        '</div>' +
      '</div>' +

      '<!-- BAGIAN 1: KUIS PRESISI -->' +
      '<section class="gate-section">' +
        '<div class="section-head">' +
          '<div><span class="eyebrow">Kunci 1 Completion Gate</span><h2 class="section-title">Kuis Presisi Norma, Tenggat &amp; Yurisprudensi</h2></div>' +
          (us.quizSubmitted ? '<span class="status-pill ' + (gate.key1Passed ? 'selesai' : 'review') + '">Skor: ' + us.quizScore + '%</span>' : '') +
        '</div>' +
        quizHtml +
        '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">' +
          (!us.quizSubmitted
            ? '<button type="button" class="btn btn-primary" id="btn-submit-quiz">Nilai Jawaban Kuis</button>'
            : '<button type="button" class="btn btn-secondary" id="btn-retry-quiz">Ulangi Kuis</button>') +
        '</div>' +
      '</section>' +

      '<!-- BAGIAN 2: ARENA UJI KRITIS SOKRATIK (OPSI B) -->' +
      '<section class="gate-section">' +
        '<div class="section-head">' +
          '<div><span class="eyebrow">Kunci 2 Completion Gate &middot; Tanpa Bocoran Kunci Jawaban</span><h2 class="section-title">' + esc(cs.title) + '</h2></div>' +
        '</div>' +
        '<div class="dossier-box">' +
          '<p style="margin:0 0 10px">' + esc(cs.intro) + '</p>' +
          (cs.plans || []).map(function(pl) { return '<p style="margin:0 0 8px">' + esc(pl) + '</p>'; }).join('') +
        '</div>' +
        taskSheetHtml(unit) +
        '<p class="kpi-sub" style="margin:0 0 12px">Isi keempat kolom untuk setiap pertanyaan (min. ' + RUBRIC_MIN_CHARS + ' karakter per kolom): dasar hukum, fakta kunci, benturan norma/risiko, dan langkah mitigasi. Kunci 2 terbuka bila seluruh kolom terisi' + (artifactCfg(unit) && artifactCfg(unit).required ? ' dan Lembar Artefak sudah memenuhi panjang minimal' : '') + ' lalu klik <strong>Nilai dengan AI</strong> (atau tempel tautan evaluasi manual yang valid).</p>' +
        '<details class="gate-guide" id="gate-guide">' +
          '<summary>Panduan Uji Kritis &mdash; cara menjawab, cara AI menilai, dan cadangan bila kuota AI penuh</summary>' +
          '<div class="gate-guide-body">' +
            '<p><strong>Apa yang ditulis di empat kolom.</strong> Jawab seperti menulis nasihat singkat ke klien: rujuk pasal dan peraturannya (bukan sekadar nama undang-undang), pisahkan fakta material dari yang tidak relevan, tunjuk titik benturan norma atau cela kepatuhannya, lalu sebut langkah konkret beserta urutan dan siapa pelaksananya. ' + RUBRIC_MIN_CHARS + ' karakter hanya batas teknis minimal &mdash; jawaban yang cuma satu kalimat akan dinilai rendah oleh AI maupun pengajar.</p>' +
            '<p><strong>Cara AI menilai.</strong> Setelah tombol diklik, seluruh jawaban rubrikmu dikirim ke Google Gemini (lewat Firebase AI Logic) untuk dibedah sebagai penguji kritis: skor kesiapan 1&ndash;5, tanda &#10003; / &#916; / &#10007; untuk tiap kolom, daftar kesalahan fatal, dan usulan revisi. Hasilnya muncul di kotak <em>Hasil Uji Kritis AI</em> dan tersimpan bersama progresmu. Umpan balik AI bersifat awal dan bisa keliru &mdash; perbaiki jawaban lalu nilai ulang sesering yang kamu mau; kata akhir tetap pada pengajar.</p>' +
            '<p><strong>Jalur utama.</strong> Isi rubrik semua soal &rarr; klik <em>&#129302; Nilai dengan AI (Gemini)</em> &rarr; tunggu sekitar 10&ndash;60 detik (panggilan pertama bisa lambat) &rarr; hasil tampil &rarr; Kunci 2 terbuka dan tombol kelulusan unit aktif.</p>' +
            '<p><strong>Bila kuota gratis Gemini sedang penuh.</strong> Kamu akan melihat pesan <em>&ldquo;Kuota gratis Gemini penuh atau terlalu cepat&hellip;&rdquo;</em>. Itu bukan kesalahanmu: kuota harian proyek gratis ini dipakai bersama semua peserta. Pakai jalur cadangan berikut &mdash; hasilnya sama-sama dihitung sah untuk Kunci 2:</p>' +
            '<ol>' +
              '<li>Klik tombol <strong>&#128203; Salin Paket Evaluasi Red-Team &amp; Buka Gemini</strong>. Paket berisi kasus, pertanyaan, dan keempat kolom jawabanmu tersalin ke clipboard, dan Gemini terbuka di tab baru.</li>' +
              '<li>Tempel (Ctrl+V) ke Gemini lalu kirim; tunggu sampai penilaian kritisnya selesai.</li>' +
              '<li>Jadikan percakapan itu tautan: klik ikon <em>Share</em>/bagikan di Gemini dan salin link-nya. Bila tautan tidak tersedia, salin seluruh balasan Gemini ke Google Docs lalu bagikan dengan akses &ldquo;Siapa saja yang memiliki link&rdquo; (cukup lihat).</li>' +
              '<li>Tempel URL <em>https://&hellip;</em> itu ke kolom <strong>Tautan Hasil Evaluasi</strong> di bawah kotak hasil.</li>' +
              '<li>Status Kunci 2 berubah menjadi &ldquo;URL Evaluasi terverifikasi&rdquo; dan langsung terbuka. Kamu tetap boleh mencoba tombol AI lagi beberapa menit kemudian &mdash; kedua jalur boleh dipakai bersamaan.</li>' +
            '</ol>' +
            '<p class="kpi-sub" style="margin:0">Pesan kuota penuh biasanya pulih sendiri setelah beberapa menit atau setelah pergantian hari (kuota direset tengah malam waktu Pasifik). Kalau yang muncul justru pesan verifikasi App Check atau permintaan ditolak server, muat ulang halaman lalu coba sekali lagi.</p>' +
          '</div>' +
        '</details>' +
        caseQuestionsHtml +
        artifactHtml(unit, us) +
        '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
          '<button type="button" class="btn btn-primary" id="btn-ai-eval">&#129302; Nilai dengan AI (Gemini)</button>' +
          '<button type="button" class="btn btn-secondary" id="btn-copy-gemini-bridge">&#128203; Salin Paket Evaluasi Red-Team &amp; Buka Gemini</button>' +
          '<button type="button" class="btn btn-secondary" id="btn-copy-analysis-only">Salin Analisis Saja</button>' +
        '</div>' +
        '<div class="kpi-sub" id="ai-eval-status" style="margin:0 0 10px">Tombol AI menilai keempat kolom rubrikmu langsung di halaman ini. Jawaban dikirim ke Google Gemini; umpan baliknya bersifat awal dan bisa keliru &mdash; tinjau ulang secara kritis. Bila kuota AI gratis habis, lihat <em>Panduan Uji Kritis</em> di atas rubrik untuk jalur cadangan.</div>' +
        '<div class="dossier-box" id="ai-eval-box" style="' + (gate.aiDone ? '' : 'display:none;') + 'margin-bottom:16px">' +
          '<div class="eyebrow" style="margin-bottom:6px">Hasil Uji Kritis AI' + (gate.aiDone && us.aiEval && us.aiEval.at ? ' &middot; ' + new Date(us.aiEval.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '') + '</div>' +
          '<div id="ai-eval-text" style="white-space:pre-wrap;line-height:1.55">' + (gate.aiDone ? aiEvalHtml(us.aiEval.text) : '') + '</div>' +
        '</div>' +
        '<div class="form-grid">' +
          '<div class="field full">' +
            '<label>Tautan Hasil Evaluasi Gemini / Google Docs Portofolio (opsional bila sudah dinilai AI; bila diisi, wajib URL https://...)</label>' +
            '<input type="url" id="input-eval-link" placeholder="https://gemini.google.com/share/... atau https://docs.google.com/document/d/..." value="' + esc(us.evalLink) + '" />' +
          '</div>' +
          '<div class="field"><label>Jenis Aktivitas (Log_Harian)</label><select id="input-log-activity">' + actOpts + '</select></div>' +
          '<div class="field"><label>Skala Pemahaman (Log_Harian)</label><select id="input-log-comp">' + compOpts + '</select></div>' +
          '<div class="field"><label>Durasi Belajar (Menit)</label><input type="number" id="input-log-duration" min="5" value="' + autoMins + '" /></div>' +
        '</div>' +
      '</section>' +

      '<!-- BAGIAN 3: LOG HARIAN & TOMBOL KELULUSAN FINAL -->' +
      '<section class="gate-section">' +
        '<div class="section-head">' +
          '<div><span class="eyebrow">Output / Catatan Kunci</span><h2 class="section-title">Checklist Log_Harian &amp; Finalisasi Kelulusan</h2></div>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-log-notes">Salin Ringkasan Log_Harian</button>' +
        '</div>' +
        '<div class="log-checklist">' + logChecklistHtml + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:18px;padding-top:16px;border-top:1px solid var(--border-subtle)">' +
          '<div class="kpi-sub">' +
            (gate.key1Passed && gate.key2Passed
              ? 'Kedua kunci terbuka! Klik tombol di kanan untuk menandai unit Selesai &amp; mencatatnya di Log Harian.'
              : 'Lengkapi Kunci 1 (Kuis &ge;80%) dan Kunci 2 (Rubrik 4 kolom tiap kasus + penilaian AI atau tautan evaluasi https://...) untuk membuka tombol kelulusan.') +
          '</div>' +
          '<button type="button" class="btn btn-success" id="btn-complete-unit" ' + (gate.key1Passed && gate.key2Passed ? '' : 'disabled') + '>' +
            (us.completedGate ? '&#10003; Unit Sudah Lulus' : '&#10003; Tandai Unit Selesai &amp; Catat di Log Harian') +
          '</button>' +
        '</div>' +
      '</section>'
    );
  }

  // --------------------------------------------------------------------------
  // DRAWER & MODALS (PUSTAKA REGULASI, SETTINGS, SPOTLIGHT)
  // --------------------------------------------------------------------------
  function openRegDrawer() {
    const unit = ui.activeUnitData;
    if (!unit) return;
    document.getElementById('reg-drawer-title').textContent = unit.code + ' — Sumber Hukum Primer';
    const body = document.getElementById('reg-drawer-body');
    body.innerHTML = (unit.references || []).map(function(grp) {
      return (
        '<div class="reg-group">' +
          '<h3>' + esc(grp.category) + '</h3>' +
          (grp.items || []).map(function(it) {
            return '<div class="reg-item"><strong>' + esc(it.title) + '</strong><span>' + esc(it.detail) + '</span></div>';
          }).join('') +
        '</div>'
      );
    }).join('');
    document.getElementById('reg-drawer-backdrop').classList.remove('hidden');
    document.getElementById('reg-drawer').classList.remove('hidden');
  }

  function closeRegDrawer() {
    document.getElementById('reg-drawer-backdrop').classList.add('hidden');
    document.getElementById('reg-drawer').classList.add('hidden');
  }

  function openSettingsModal(tabName) {
    ui.settingsTab = tabName || ui.settingsTab || 'timer';
    document.querySelectorAll('[data-settings-tab]').forEach(function(b) {
      b.classList.toggle('active', b.dataset.settingsTab === ui.settingsTab);
    });
    renderSettingsBody();
    document.getElementById('settings-modal-backdrop').classList.remove('hidden');
  }

  function closeSettingsModal() {
    document.getElementById('settings-modal-backdrop').classList.add('hidden');
  }

  function renderSettingsBody() {
    const body = document.getElementById('settings-modal-body');
    const s = state.settings;
    if (ui.settingsTab === 'timer') {
      body.innerHTML =
        '<div class="form-grid">' +
          '<div class="field full">' +
            '<label>Preset Focus Timer</label>' +
            '<select id="set-timer-preset">' +
              '<option value="pomo25" ' + (s.timerPreset === 'pomo25' ? 'selected' : '') + '>Pomodoro Klasik (25 mnt fokus / 5 mnt istirahat)</option>' +
              '<option value="deep50" ' + (s.timerPreset === 'deep50' ? 'selected' : '') + '>Deep Work Hukum (50 mnt fokus / 10 mnt istirahat)</option>' +
              '<option value="case60" ' + (s.timerPreset === 'case60' ? 'selected' : '') + '>Bedah Kasus Intensif (60 mnt fokus / 15 mnt istirahat)</option>' +
              '<option value="custom" ' + (s.timerPreset === 'custom' ? 'selected' : '') + '>Custom</option>' +
            '</select>' +
          '</div>' +
          '<div class="field"><label>Durasi Fokus (Menit)</label><input type="number" id="set-focus-min" min="5" max="180" value="' + s.focusMinutes + '" /></div>' +
          '<div class="field"><label>Durasi Istirahat (Menit)</label><input type="number" id="set-break-min" min="1" max="60" value="' + s.breakMinutes + '" /></div>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:10px;margin:16px 0">' +
          '<label style="display:flex;align-items:center;gap:8px;font-size:13.5px"><input type="checkbox" id="set-sound" ' + (s.soundEnabled ? 'checked' : '') + ' /> Bunyikan nada lembut saat timer selesai</label>' +
          '<label style="display:flex;align-items:center;gap:8px;font-size:13.5px"><input type="checkbox" id="set-autostart" ' + (s.autoStartTimer ? 'checked' : '') + ' /> Otomatis mulai Focus Timer saat membuka Workspace materi</label>' +
        '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px">' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-save-timer">Simpan &amp; Terapkan</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-reset-timer">Reset Timer</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-test-chime">&#128266; Tes Suara</button>' +
        '</div>';
    } else if (ui.settingsTab === 'sheets') {
      body.innerHTML =
        '<p class="sim-sub" style="margin-bottom:14px">Impor <strong>katalog mentah</strong> dari Spreadsheet Master_Silabus melalui Google Apps Script (<code>apps-script/Code.gs</code>): kode unit, judul, modul, target, dan tautan sumber Google Docs. Status belajar, streak, dan Log Harian tidak diambil dari Sheets — semuanya tersimpan di akun ini. Kredensial disimpan di dokumen akunmu (hanya terlihat saat kamu masuk sebagai pemilik).</p>' +
        '<div class="form-grid">' +
          '<div class="field full"><label>Web App URL Apps Script</label><input type="url" id="set-sheets-url" placeholder="https://script.google.com/macros/s/.../exec" value="' + esc(s.sheetsUrl) + '" /></div>' +
          '<div class="field full"><label>Secret Token (CLMS-...)</label><input type="password" id="set-sheets-token" placeholder="Tempel token dari setupGenerateAndSaveToken()" value="' + esc(s.sheetsToken) + '" /></div>' +
        '</div>' +
        '<div id="sheets-test-result" class="kpi-sub" style="margin:12px 0"></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px">' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-save-sheets">Simpan Kredensial</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-ping-sheets">Uji Koneksi (Ping)</button>' +
          '<button type="button" class="btn btn-success btn-sm" id="btn-sync-now-modal">Impor Katalog Sekarang</button>' +
        '</div>';
    } else if (ui.settingsTab === 'log') {
      const logs = (state.recentLogs || []).slice().sort(function(a, b) {
        return String(b.ts || '').localeCompare(String(a.ts || ''));
      });
      const acc = currentAccount();
      const rows = logs.length
        ? logs.map(function(l) {
            const meta = [
              esc(l.date || String(l.ts || '').slice(0, 10)),
              (Number(l.minutes) || 0) + ' mnt',
              esc(l.activity || ''),
              (l.quizScore !== null && l.quizScore !== undefined && l.quizScore !== '') ? 'Kuis ' + esc(String(l.quizScore)) + '%' : ''
            ].filter(Boolean).join(' · ');
            return (
              '<div class="log-row">' +
                '<div class="log-row-main"><span class="log-code">' + esc(l.code || '') + '</span>' + esc(l.title || '') + '</div>' +
                '<div class="log-row-meta">' + meta + '</div>' +
              '</div>'
            );
          }).join('')
        : '<p class="kpi-sub" style="margin:6px 0 0">Belum ada catatan. Log muncul otomatis setiap kali sebuah unit lulus Completion Gate.</p>';
      body.innerHTML =
        '<p class="sim-sub" style="margin-bottom:12px">Catatan setiap unit yang lulus: tanggal, durasi, jenis aktivitas, dan skor kuis. ' +
          (acc ? 'Tersimpan di akun <strong>' + esc(acc.email || acc.username) + '</strong> dan tersinkron antarperangkat.' : 'Kamu belum masuk — log ini hanya tersimpan di browser ini. <strong>Masuk</strong> lewat chip akun di kanan atas agar ikut tersimpan di akunmu.') +
        '</p>' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">' +
          '<span class="kpi-sub">' + logs.length + ' catatan tersimpan</span>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-log-export-csv"' + (logs.length ? '' : ' disabled') + '>&#11015; Unduh CSV</button>' +
        '</div>' +
        '<div class="log-list">' + rows + '</div>';
    } else {
      body.innerHTML =
        '<p class="sim-sub" style="margin-bottom:14px">Ekspor seluruh progres lokal (jawaban kuis, analisis kasus, checklist, dan pengaturan) ke file JSON atau pulihkan cadangan di perangkat lain.</p>' +
        '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px">' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-export-json">&#11015; Unduh Backup JSON</button>' +
          '<label class="btn btn-secondary btn-sm" style="cursor:pointer">&#11014; Impor Backup JSON<input type="file" id="input-import-json" accept="application/json" style="display:none" /></label>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-clear-local" style="color:var(--danger-color)">Reset Cache Lokal</button>' +
        '</div>' +
        '<div class="kpi-sub">Total unit tersimpan di cache browser saat ini: <strong>' + state.units.length + ' unit</strong>.</div>';
    }
    bindSettingsEvents();
  }

  function bindSettingsEvents() {
    const presetEl = document.getElementById('set-timer-preset');
    if (presetEl) {
      presetEl.addEventListener('change', function() {
        const map = { pomo25: [25, 5], deep50: [50, 10], case60: [60, 15] };
        if (map[presetEl.value]) {
          document.getElementById('set-focus-min').value = map[presetEl.value][0];
          document.getElementById('set-break-min').value = map[presetEl.value][1];
        }
      });
    }
    const saveTimerBtn = document.getElementById('btn-save-timer');
    if (saveTimerBtn) {
      saveTimerBtn.addEventListener('click', function() {
        state.settings.timerPreset = document.getElementById('set-timer-preset').value;
        state.settings.focusMinutes = Math.max(5, Number(document.getElementById('set-focus-min').value) || 50);
        state.settings.breakMinutes = Math.max(1, Number(document.getElementById('set-break-min').value) || 10);
        state.settings.soundEnabled = document.getElementById('set-sound').checked;
        state.settings.autoStartTimer = document.getElementById('set-autostart').checked;
        saveState();
        resetTimer();
        showToast('Pengaturan Focus Timer disimpan.', 'success');
      });
    }
    const resetTimerBtn = document.getElementById('btn-reset-timer');
    if (resetTimerBtn) {
      resetTimerBtn.addEventListener('click', function() {
        resetTimer();
        showToast('Focus Timer direset.', 'info');
      });
    }
    const chimeBtn = document.getElementById('btn-test-chime');
    if (chimeBtn) {
      chimeBtn.addEventListener('click', function() {
        const prev = state.settings.soundEnabled;
        state.settings.soundEnabled = true;
        playChime();
        state.settings.soundEnabled = prev;
      });
    }

    const saveSheetsBtn = document.getElementById('btn-save-sheets');
    if (saveSheetsBtn) {
      saveSheetsBtn.addEventListener('click', function() {
        state.settings.sheetsUrl = document.getElementById('set-sheets-url').value.trim();
        state.settings.sheetsToken = document.getElementById('set-sheets-token').value.trim();
        saveState();
        renderTopSyncIndicators();
        showToast('Kredensial impor katalog disimpan ke akunmu.', 'success');
      });
    }
    const pingBtn = document.getElementById('btn-ping-sheets');
    if (pingBtn) {
      pingBtn.addEventListener('click', async function() {
        const resBox = document.getElementById('sheets-test-result');
        const url = document.getElementById('set-sheets-url').value.trim();
        const token = document.getElementById('set-sheets-token').value.trim();
        resBox.textContent = 'Menghubungi Google Apps Script...';
        try {
          const data = await pingSheets(url, token);
          resBox.innerHTML = '<span style="color:var(--sintesis-color)"><strong>&#10003; Terhubung!</strong> Spreadsheet: ' + esc(data.spreadsheetName) + ' (' + data.totalUnits + ' unit terdeteksi).</span>';
        } catch (err) {
          resBox.innerHTML = '<span style="color:var(--danger-color)"><strong>&#9888; Gagal:</strong> ' + esc(err.message) + '</span>';
        }
      });
    }
    const syncModalBtn = document.getElementById('btn-sync-now-modal');
    if (syncModalBtn) {
      syncModalBtn.addEventListener('click', async function() {
        state.settings.sheetsUrl = document.getElementById('set-sheets-url').value.trim();
        state.settings.sheetsToken = document.getElementById('set-sheets-token').value.trim();
        saveState();
        closeSettingsModal();
        await syncFromSheets(false);
      });
    }

    const logCsvBtn = document.getElementById('btn-log-export-csv');
    if (logCsvBtn) {
      logCsvBtn.addEventListener('click', function() {
        const logs = (state.recentLogs || []).slice().sort(function(a, b) {
          return String(a.ts || '').localeCompare(String(b.ts || ''));
        });
        if (!logs.length) return;
        const cell = function(v) { return '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'; };
        const header = ['ts', 'date', 'code', 'title', 'activity', 'minutes', 'comprehension', 'quizScore'];
        const lines = [header.join(',')].concat(logs.map(function(l) {
          return header.map(function(k) { return cell(l[k]); }).join(',');
        }));
        const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'log-harian-corplms-' + new Date().toISOString().slice(0, 10) + '.csv';
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('Log harian diunduh sebagai CSV.', 'success');
      });
    }

    const exportBtn = document.getElementById('btn-export-json');
    if (exportBtn) {
      exportBtn.addEventListener('click', function() {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'corp-legal-lms-backup-' + new Date().toISOString().slice(0, 10) + '.json';
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('Backup JSON berhasil diunduh.', 'success');
      });
    }
    const importInput = document.getElementById('input-import-json');
    if (importInput) {
      importInput.addEventListener('change', function(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function() {
          try {
            const parsed = JSON.parse(reader.result);
            if (!parsed || typeof parsed !== 'object') throw new Error('Format JSON tidak valid.');
            state = { ...getDefaultState(), ...parsed };
            saveState();
            applyTheme();
            closeSettingsModal();
            render();
            showToast('Backup JSON berhasil dipulihkan.', 'success');
          } catch (err) {
            showToast('Gagal impor backup: ' + err.message, 'error');
          }
        };
        reader.readAsText(file);
      });
    }
    const clearBtn = document.getElementById('btn-clear-local');
    if (clearBtn) {
      clearBtn.addEventListener('click', function() {
        if (!confirm('Hapus seluruh cache lokal di browser ini? Progres di akun tidak akan terhapus.')) return;
        localStorage.removeItem(STORAGE_KEY);
        state = getDefaultState();
        applyTheme();
        closeSettingsModal();
        navigate('#/');
        showToast('Cache lokal berhasil direset.', 'info');
      });
    }
  }

  // Spotlight Search
  function openSpotlight() {
    const backdrop = document.getElementById('search-modal-backdrop');
    const input = document.getElementById('spotlight-input');
    backdrop.classList.remove('hidden');
    input.value = '';
    renderSpotlightResults('');
    setTimeout(function() { input.focus(); }, 30);
  }

  function closeSpotlight() {
    document.getElementById('search-modal-backdrop').classList.add('hidden');
  }

  function snippetAround(text, q, radius) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    const i = t.toLowerCase().indexOf(q);
    if (i === -1) return t.slice(0, 150) + (t.length > 150 ? '…' : '');
    const r = radius || 70;
    const start = Math.max(0, i - r);
    const end = Math.min(t.length, i + q.length + r + 10);
    return (start > 0 ? '…' : '') + t.slice(start, end).trim() + (end < t.length ? '…' : '');
  }

  // Cari isi materi pada unit yang sudah termuat (window.LMS_UNITS): prosa dialektis, poin kunci,
  // alur, matriks audit, blind spot, yurisprudensi, glosarium, referensi.
  function collectContentMatches(q, excludeCodes) {
    const out = [];
    const loaded = window.LMS_UNITS || {};
    if (!q || q.length < 3) return out;
    Object.keys(loaded).forEach(function(code) {
      if (excludeCodes[code]) return;
      const u = loaded[code];
      if (!u) return;
      const hits = [];
      const push = function(where, text) { if (text) hits.push({ where: where, text: String(text) }); };
      (u.pillars || []).forEach(function(p) {
        (p.pointers || []).forEach(function(ptr) {
          (ptr.paragraphs || []).forEach(function(par) {
            if (String(par).toLowerCase().indexOf(q) !== -1) push('Dialektis — ' + (p.title || ''), par);
          });
          (ptr.highlights || []).forEach(function(h) {
            if (String(h).toLowerCase().indexOf(q) !== -1) push('Poin kunci', h);
          });
        });
      });
      (u.timelineSteps || []).forEach(function(st) {
        const blob = [st.title, st.actor, st.statute, st.desc, st.deliverable, st.risk].join(' · ');
        if (blob.toLowerCase().indexOf(q) !== -1) push('Alur & tenggat', blob);
      });
      (u.auditMatrix || []).forEach(function(r) {
        const blob = [r.area, r.statute, r.gap, r.exposure, r.mitigation].join(' · ');
        if (blob.toLowerCase().indexOf(q) !== -1) push('Matriks audit', blob);
      });
      (u.blindSpots || []).forEach(function(b) {
        const blob = [b.title, b.trap, b.solution].join(' · ');
        if (blob.toLowerCase().indexOf(q) !== -1) push('Blind spot', blob);
      });
      (u.caseLaw || []).forEach(function(c) {
        const blob = [c.number, c.tag, c.summary].join(' · ');
        if (blob.toLowerCase().indexOf(q) !== -1) push('Yurisprudensi', blob);
      });
      (u.flashcards || []).forEach(function(fc) {
        const blob = [fc.term, fc.indonesian, fc.definition].join(' · ');
        if (blob.toLowerCase().indexOf(q) !== -1) push('Glosarium', blob);
      });
      (u.references || []).forEach(function(grp) {
        (grp.items || []).forEach(function(it) {
          const blob = [it.title, it.detail].join(' — ');
          if (blob.toLowerCase().indexOf(q) !== -1) push('Referensi', blob);
        });
      });
      if (hits.length) out.push({ code: code, unit: u, hits: hits.slice(0, 3), total: hits.length });
    });
    return out;
  }

  function renderSpotlightResults(query) {
    const container = document.getElementById('spotlight-results');
    const q = String(query || '').trim().toLowerCase();
    const matches = state.units.filter(function(u) {
      if (!q) return isUnitReady(u.code) || u.status === 'Sedang Dipelajari' || u.status === 'Target Minggu Ini';
      return (u.code + ' ' + u.title + ' ' + u.module + ' ' + u.target).toLowerCase().indexOf(q) !== -1;
    }).slice(0, q ? 8 : 14);

    const exclude = {};
    matches.forEach(function(u) { exclude[String(u.code).toUpperCase()] = true; });
    const contentMatches = q ? collectContentMatches(q, exclude).slice(0, 8) : [];

    if (!matches.length && !contentMatches.length) {
      container.innerHTML = '<div style="padding:18px;text-align:center;color:var(--text-muted)">Tidak ditemukan unit atau isi materi untuk "' + esc(q) + '".</div>';
      return;
    }

    let html = matches.map(function(u) {
      const ready = isUnitReady(u.code);
      const targetHash = ready ? ('#/unit/' + u.code) : ('#/module/' + u.moduleNum);
      return (
        '<button type="button" class="spotlight-item" data-spot-nav="' + esc(targetHash) + '">' +
          '<div style="min-width:0">' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:3px">' +
              '<span class="unit-code-tag">' + esc(u.code) + '</span>' +
              '<span class="status-pill ' + statusClass(u.status) + '">' + esc(u.status) + '</span>' +
              (ready ? '<span class="status-pill ready">Siap Dibuka</span>' : '') +
            '</div>' +
            '<div style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(u.title) + '</div>' +
          '</div>' +
          '<span style="color:var(--text-muted)">&rarr;</span>' +
        '</button>'
      );
    }).join('');

    if (contentMatches.length) {
      html += '<div class="spotlight-section-label">Isi materi (unit yang sudah dimuat)</div>' + contentMatches.map(function(cm) {
        const u = cm.unit;
        const ready = isUnitReady(cm.code);
        const hash = ready ? ('#/unit/' + cm.code) : ('#/module/' + u.moduleNum);
        return (
          '<button type="button" class="spotlight-item spotlight-content" data-spot-nav="' + esc(hash) + '">' +
            '<div style="min-width:0">' +
              '<div style="display:flex;align-items:center;gap:8px;margin-bottom:3px;flex-wrap:wrap">' +
                '<span class="unit-code-tag">' + esc(cm.code) + '</span>' +
                '<span class="spotlight-where">' + esc(cm.hits[0].where) + '</span>' +
                (cm.total > 1 ? '<span class="spotlight-more">+' + (cm.total - 1) + ' temuan lain</span>' : '') +
              '</div>' +
              '<div class="spotlight-snippet">' + esc(snippetAround(cm.hits[0].text, q, 70)) + '</div>' +
              '<div class="spotlight-unit-title">' + esc(u.shortTitle || u.title) + '</div>' +
            '</div>' +
            '<span style="color:var(--text-muted)">&rarr;</span>' +
          '</button>'
        );
      }).join('');
    }

    container.innerHTML = html;

    container.querySelectorAll('[data-spot-nav]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        closeSpotlight();
        navigate(btn.dataset.spotNav);
      });
    });
  }

  // --------------------------------------------------------------------------
  // MASTER RENDER & EVENT BINDING
  // --------------------------------------------------------------------------
  function render() {
    const app = document.getElementById('app');
    if (!app) return;

    if (ui.route.view === 'module') {
      app.innerHTML = renderModuleDetail(ui.route.param);
    } else if (ui.route.view === 'unit' && ui.activeUnitData) {
      app.innerHTML = renderWorkspace(ui.activeUnitData);
    } else {
      app.innerHTML = renderHome();
    }

    linkifyStatutes(app);
    annoApplyToWorkspace();
    bindGlobalEvents();
    if (ui.route.view === 'module') bindModuleEvents();
    if (ui.route.view === 'unit' && ui.activeUnitData) bindWorkspaceEvents(ui.activeUnitData);
  }

  function bindGlobalEvents() {
    document.querySelectorAll('[data-nav]').forEach(function(el) {
      el.addEventListener('click', function() { navigate(el.dataset.nav); });
    });
    const themeBtn = document.getElementById('btn-toggle-theme');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    const timerBtn = document.getElementById('btn-toggle-timer');
    if (timerBtn) timerBtn.addEventListener('click', toggleTimer);

    const syncBtn = document.getElementById('btn-sync-sheets');
    if (syncBtn) syncBtn.addEventListener('click', function() { syncFromSheets(false); });

    const setBtn = document.getElementById('btn-open-settings');
    if (setBtn) setBtn.addEventListener('click', function() { openSettingsModal('timer'); });

    const spotBtn = document.getElementById('btn-open-spotlight');
    if (spotBtn) spotBtn.addEventListener('click', openSpotlight);
  }

  function bindModuleEvents() {
    document.querySelectorAll('[data-mod-filter]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        ui.moduleFilter = btn.dataset.modFilter;
        render();
      });
    });
    const searchInput = document.getElementById('mod-inline-search');
    if (searchInput) {
      searchInput.addEventListener('input', function() {
        ui.moduleSearch = searchInput.value;
        const pos = searchInput.selectionStart;
        render();
        const next = document.getElementById('mod-inline-search');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }
    const syncModBtn = document.getElementById('btn-sync-from-module');
    if (syncModBtn) syncModBtn.addEventListener('click', function() { syncFromSheets(false); });
  }

  function bindWorkspaceEvents(unit) {
    const us = getUnitState(unit.code);

    const drawerBtn = document.getElementById('btn-open-reg-drawer');
    if (drawerBtn) drawerBtn.addEventListener('click', openRegDrawer);

    const annoBtn = document.getElementById('btn-open-anno');
    if (annoBtn) annoBtn.addEventListener('click', openAnnoPanel);

    document.querySelectorAll('[data-ws-tab]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        us.activeTab = btn.dataset.wsTab;
        if (us.visitedTabs.indexOf(us.activeTab) === -1) us.visitedTabs.push(us.activeTab);
        saveState();
        window.scrollTo(0, 0);
        render();
      });
    });

    // Tab 1: Dialectical Pointers & Simulators
    document.querySelectorAll('[data-pointer-key]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        const k = btn.dataset.pointerKey;
        us.openPointers[k] = !us.openPointers[k];
        saveState();
        const card = btn.closest('.pointer-card');
        if (card) card.classList.toggle('open', us.openPointers[k]);
        btn.setAttribute('aria-expanded', String(Boolean(us.openPointers[k])));
      });
    });

    document.querySelectorAll('[data-expand-pillar]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        const pid = btn.dataset.expandPillar;
        const pil = (unit.pillars || []).find(function(x) { return x.id === pid; });
        if (pil) (pil.pointers || []).forEach(function(_, i) { us.openPointers[pid + '-' + i] = true; });
        saveState();
        render();
      });
    });

    document.querySelectorAll('[data-collapse-pillar]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        const pid = btn.dataset.collapsePillar;
        const pil = (unit.pillars || []).find(function(x) { return x.id === pid; });
        if (pil) (pil.pointers || []).forEach(function(_, i) { us.openPointers[pid + '-' + i] = false; });
        saveState();
        render();
      });
    });

    if (document.getElementById('sim-cap-output')) {
      ['sim-pt-type', 'sim-auth', 'sim-issued', 'sim-paid', 'sim-oss'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', runCapitalSimulator);
      });
      runCapitalSimulator();
    }
    if (document.getElementById('sim-inb-output')) {
      ['sim-inb-val', 'sim-inb-njoptkp', 'sim-inb-cert', 'sim-inb-marital'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', runInbrengSimulator);
      });
      runInbrengSimulator();
    }

    // Tab 2: Timeline
    document.querySelectorAll('[data-stop-prop]').forEach(function(el) {
      el.addEventListener('click', function(e) { e.stopPropagation(); });
    });
    document.querySelectorAll('[data-step-toggle]').forEach(function(head) {
      head.addEventListener('click', function() {
        const st = head.dataset.stepToggle;
        us.timelineOpen[st] = !us.timelineOpen[st];
        saveState();
        const wrap = head.closest('.timeline-step');
        if (wrap) wrap.classList.toggle('open', us.timelineOpen[st]);
      });
    });
    document.querySelectorAll('[data-step-check]').forEach(function(cb) {
      cb.addEventListener('change', function() {
        us.timelineChecks[cb.dataset.stepCheck] = cb.checked;
        saveState();
        render();
      });
    });

    // Tab 3: Audit Search & 3D Flashcards
    const auditInput = document.getElementById('audit-search-input');
    if (auditInput) {
      auditInput.addEventListener('input', function() {
        ui.auditSearch = auditInput.value;
        const pos = auditInput.selectionStart;
        render();
        const next = document.getElementById('audit-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }
    document.querySelectorAll('[data-fc-flip]').forEach(function(card) {
      card.addEventListener('click', function(e) {
        if (e.target.closest('[data-fc-master]')) return;
        card.classList.toggle('flipped');
      });
    });
    document.querySelectorAll('[data-fc-master]').forEach(function(btn) {
      btn.addEventListener('click', function(e) {
        e.stopPropagation();
        const idx = btn.dataset.fcMaster;
        us.masteredCards[idx] = !us.masteredCards[idx];
        saveState();
        render();
      });
    });
    const shufBtn = document.getElementById('btn-fc-shuffle');
    if (shufBtn) {
      shufBtn.addEventListener('click', function() {
        const arr = (unit.flashcards || []).map(function(_, i) { return i; });
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        }
        ui.flashcardOrder = arr;
        render();
      });
    }
    const rstFcBtn = document.getElementById('btn-fc-reset');
    if (rstFcBtn) {
      rstFcBtn.addEventListener('click', function() {
        us.masteredCards = {};
        ui.flashcardOrder = null;
        saveState();
        render();
      });
    }

    // Tab 4: Completion Gate 2 Kunci (Opsi B)
    document.querySelectorAll('[data-quiz-q]').forEach(function(radio) {
      radio.addEventListener('change', function() {
        us.quizAnswers[radio.dataset.quizQ] = Number(radio.value);
        saveState();
      });
    });

    const submitQuizBtn = document.getElementById('btn-submit-quiz');
    if (submitQuizBtn) {
      submitQuizBtn.addEventListener('click', function() {
        const list = unit.quiz || [];
        const unanswered = list.filter(function(q) { return us.quizAnswers[q.id] === undefined; }).length;
        if (unanswered > 0) {
          showToast('Masih ada ' + unanswered + ' soal kuis yang belum dijawab.', 'warn');
          return;
        }
        let correct = 0;
        list.forEach(function(q) {
          if (Number(us.quizAnswers[q.id]) === Number(q.answer)) correct++;
        });
        us.quizScore = Math.round((correct / list.length) * 100);
        us.quizSubmitted = true;
        saveState();
        if (us.quizScore >= 80) {
          playChime();
          showToast('Kunci 1 Terbuka! Skor Kuis Presisi: ' + us.quizScore + '% (' + correct + '/' + list.length + ').', 'success');
        } else {
          showToast('Skor ' + us.quizScore + '% (di bawah ambang 80%). Pelajari rasional hukumnya lalu ulangi kuis.', 'warn');
        }
        render();
      });
    }

    const retryQuizBtn = document.getElementById('btn-retry-quiz');
    if (retryQuizBtn) {
      retryQuizBtn.addEventListener('click', function() {
        us.quizAnswers = {};
        us.quizSubmitted = false;
        us.quizScore = null;
        saveState();
        render();
      });
    }

    document.querySelectorAll('[data-rubric-q]').forEach(function(ta) {
      ta.addEventListener('input', function() {
        const qid = ta.dataset.rubricQ;
        const key = ta.dataset.rubricK;
        const r = getRubricEntry(us, qid);
        r[key] = ta.value;
        // cermin ke caseAnswers lama agar prompt red-team & data lama tetap sinkron
        us.caseAnswers[qid] = RUBRIC_FIELDS.map(function(f) { return (getRubricEntry(us, qid)[f.key] || '').trim(); }).filter(Boolean).join('\n\n');
        saveState();
        refreshGateUnlockButton(unit, us);
        const len = ta.value.trim().length;
        const count = ta.parentElement ? ta.parentElement.querySelector('.rubric-count') : null;
        if (count) {
          count.textContent = '(' + len + ' kar., min. ' + RUBRIC_MIN_CHARS + ')';
          count.classList.toggle('ok', len >= RUBRIC_MIN_CHARS);
        }
        const card = ta.closest ? ta.closest('.rubric-card') : null;
        if (card) {
          const done = rubricAnswered(us, qid);
          card.classList.toggle('done', done);
          const badge = card.querySelector('.status-pill');
          if (badge) {
            badge.className = 'status-pill ' + (done ? 'selesai' : 'target');
            badge.textContent = done ? 'RUBRIK LENGKAP' : 'BELUM LENGKAP';
          }
        }
      });
    });

    const artInput = document.getElementById('input-artifact');
    if (artInput) {
      artInput.addEventListener('input', function() {
        us.artifact = artInput.value;
        saveState();
        refreshGateUnlockButton(unit, us);
        const a = artifactCfg(unit);
        const len = artInput.value.trim().length;
        const ok = Boolean(a && len >= a.minChars);
        const cnt = document.getElementById('artifact-count');
        if (cnt && a) { cnt.textContent = '(' + len + ' kar., min. ' + a.minChars + ')'; cnt.classList.toggle('ok', ok); }
        const pill = document.getElementById('artifact-pill');
        if (pill) { pill.className = 'status-pill ' + (ok ? 'selesai' : 'target'); pill.textContent = ok ? 'ARTEFAK LENGKAP' : 'BELUM LENGKAP'; }
        const card = document.getElementById('artifact-card');
        if (card) card.classList.toggle('done', ok);
      });
    }
    const artCopy = document.getElementById('btn-copy-artifact');
    if (artCopy) {
      artCopy.addEventListener('click', function() {
        copyText(String(us.artifact || ''), 'Artefak berhasil disalin.');
      });
    }

    const evalInput = document.getElementById('input-eval-link');
    if (evalInput) {
      evalInput.addEventListener('input', function() {
        us.evalLink = evalInput.value;
        saveState();
        refreshGateUnlockButton(unit, us);
      });
    }

    const actSel = document.getElementById('input-log-activity');
    if (actSel) actSel.addEventListener('change', function() { us.activity = actSel.value; saveState(); });

    const compSel = document.getElementById('input-log-comp');
    if (compSel) compSel.addEventListener('change', function() { us.comprehension = compSel.value; saveState(); });

    const durInput = document.getElementById('input-log-duration');
    if (durInput) durInput.addEventListener('input', function() { us.durationMinutes = Math.max(1, Number(durInput.value) || 60); saveState(); });

    document.querySelectorAll('[data-log-check]').forEach(function(cb) {
      cb.addEventListener('change', function() {
        us.logChecks[cb.dataset.logCheck] = cb.checked;
        saveState();
      });
    });

    const bridgeBtn = document.getElementById('btn-copy-gemini-bridge');
    if (bridgeBtn) {
      bridgeBtn.addEventListener('click', function() {
        const promptText = buildGeminiRedTeamPrompt(unit, us);
        copyText(promptText, 'Paket Evaluasi Red-Team disalin! Tempelkan di Gemini Pro untuk bedah kritis.');
        window.open('https://gemini.google.com/app', '_blank', 'noopener');
      });
    }

    const copyOnlyBtn = document.getElementById('btn-copy-analysis-only');
    if (copyOnlyBtn) {
      copyOnlyBtn.addEventListener('click', function() {
        copyText(buildGeminiRedTeamPrompt(unit, us), 'Analisis kasus berhasil disalin.');
      });
    }

    const aiBtn = document.getElementById('btn-ai-eval');
    if (aiBtn) {
      aiBtn.addEventListener('click', async function() {
        const gateNow = evaluateGateStatus(unit, us);
        if (!gateNow.allCaseAnswered) {
          showToast('Lengkapi keempat kolom rubrik untuk setiap soal dulu (min. ' + RUBRIC_MIN_CHARS + ' karakter per kolom).', 'warn');
          return;
        }
        if (!window.LMS_CLOUD || typeof window.LMS_CLOUD.evaluateWithAI !== 'function') {
          showToast('Lapisan cloud belum termuat. Muat ulang halaman lalu coba lagi.', 'warn');
          return;
        }
        const statusEl = document.getElementById('ai-eval-status');
        aiBtn.disabled = true;
        aiBtn.textContent = 'Menilai...';
        if (statusEl) statusEl.textContent = 'Mengirim jawaban ke Gemini, tunggu beberapa detik...';
        try {
          const res = await window.LMS_CLOUD.evaluateWithAI(buildGeminiRedTeamPrompt(unit, us));
          if (res && res.ok) {
            us.aiEval = { text: res.text, model: res.model || '', at: Date.now() };
            saveState();
            showToast('Uji Kritis AI selesai — tinjau hasilnya di halaman ini.', 'success');
            render();
            return;
          }
          const errMsg = (res && res.error) || 'Gagal.';
          if (statusEl) statusEl.textContent = errMsg;
          if (/kuota/i.test(errMsg)) {
            const guide = document.getElementById('gate-guide');
            if (guide && !guide.open) {
              guide.open = true;
              guide.scrollIntoView({ block: 'start' });
              window.scrollBy(0, -140); // sisakan ruang untuk header tab yang menempel
            }
          }
          showToast('AI gagal: ' + errMsg, 'warn');
        } catch (e) {
          const msg = (e && e.message) || String(e);
          if (statusEl) statusEl.textContent = 'Gagal: ' + msg;
          showToast('AI gagal dipanggil.', 'warn');
        }
        aiBtn.disabled = false;
        aiBtn.textContent = '\u{1F916} Nilai dengan AI (Gemini)';
      });
    }

    const copyLogBtn = document.getElementById('btn-copy-log-notes');
    if (copyLogBtn) {
      copyLogBtn.addEventListener('click', function() {
        const text = (unit.logHarianPoints || []).map(function(p) { return '- ' + p; }).join('\n');
        copyText(text, 'Ringkasan 3 poin Log_Harian disalin.');
      });
    }

    const completeBtn = document.getElementById('btn-complete-unit');
    if (completeBtn) {
      completeBtn.addEventListener('click', async function() {
        const gate = evaluateGateStatus(unit, us);
        if (!gate.key1Passed || !gate.key2Passed) {
          showToast('Lengkapi Kunci 1 & Kunci 2 terlebih dahulu.', 'warn');
          return;
        }
        completeBtn.disabled = true;
        completeBtn.textContent = 'Menyimpan...';

        const dur = Math.max(1, Number((document.getElementById('input-log-duration') || {}).value) || us.durationMinutes || 60);

        // Update local state immediately
        us.completedGate = true;
        us.completedAt = new Date().toISOString();
        us.durationMinutes = dur;
        const unitRow = state.units.find(function(u) { return u.code.toUpperCase() === unit.code.toUpperCase(); });
        if (unitRow) {
          unitRow.status = 'Selesai';
          unitRow.sessions = (Number(unitRow.sessions) || 0) + 1;
          unitRow.minutes = (Number(unitRow.minutes) || 0) + dur;
          unitRow.lastStudied = new Date().toISOString().slice(0, 10);
        }
        touchStudyDay();
        // Log harian: cermin lokal selalu; akun (Firestore subcollection users/{uid}/logs) lewat cloud.js
        const logEntry = {
          ts: us.completedAt,
          date: us.completedAt.slice(0, 10),
          code: unit.code,
          title: unit.shortTitle || unit.title,
          activity: us.activity || unit.defaultActivity || 'Bedah Kasus / Putusan',
          minutes: dur,
          comprehension: us.comprehension || '4 - Paham Baik',
          quizScore: (us.quizScore === null || us.quizScore === undefined) ? null : us.quizScore
        };
        state.recentLogs = [logEntry].concat(state.recentLogs || []).slice(0, 300);
        saveState();
        if (window.LMS_CLOUD && typeof window.LMS_CLOUD.addLog === 'function') window.LMS_CLOUD.addLog(logEntry);

        playChime();
        const acc = currentAccount();
        showToast('Unit ' + unit.code + ' LULUS. ' + (acc ? 'Tercatat di Log Harian akunmu.' : 'Tersimpan di browser ini — masuk agar log ikut tersimpan di akunmu.'), 'success');
        render();
      });
    }
  }

  function refreshGateUnlockButton(unit, us) {
    const gate = evaluateGateStatus(unit, us);
    const btn = document.getElementById('btn-complete-unit');
    if (btn) btn.disabled = !(gate.key1Passed && gate.key2Passed);
    const sub = document.getElementById('gate-key2-sub');
    if (sub) sub.innerHTML = key2SubText(gate);
    const pill = document.getElementById('gate-key2-pill');
    if (pill) {
      pill.className = 'status-pill ' + (gate.key2Passed ? 'selesai' : 'target');
      pill.textContent = gate.key2Passed ? 'TERBUKA' : 'TERKUNCI';
    }
    const card = document.getElementById('gate-key2-card');
    if (card) card.classList.toggle('unlocked', gate.key2Passed);
  }

  function buildGeminiRedTeamPrompt(unit, us) {
    const cs = unit.caseStudy || { title: '', questions: [] };
    const ts = unit.taskSheet && typeof unit.taskSheet === 'object' ? unit.taskSheet : null;
    const answersBlock = (cs.questions || []).map(function(q, idx) {
      const r = getRubricEntry(us, q.id);
      const blocks = RUBRIC_FIELDS.map(function(f) {
        return '- ' + f.label + ': ' + ((r[f.key] || '').trim() || '(Belum diisi)');
      }).join('\n');
      return '### ' + (idx + 1) + '. ' + q.label + '\n' + blocks;
    }).join('\n\n');

    const artCfg = artifactCfg(unit);
    const artText = artCfg ? String(us.artifact || '').trim() : '';
    const artBlock = artCfg ? [
      '',
      '**Artefak saya — ' + artCfg.label + ':**',
      artText || '(Belum ditulis)',
      (artText ? 'Nilai artefak ini terhadap rubrik lembar tugas di atas: periksa struktur, kelengkapan tiap kriteria, dan sebut kriteria yang belum terpenuhi sebelum memberi revisi.' : '')
    ].filter(Boolean).join('\n') : '';

    const taskBlock = ts ? [
      '',
      '**Lembar tugas unit.** Keluaran yang diminta: ' + (ts.deliverable || '-') + (ts.goal ? '\nTujuan tugas: ' + ts.goal : ''),
      ((ts.rubric || []).length
        ? '**Rubrik penilaian resmi unit — nilai jawaban terhadap kriteria ini dan sebut kriteria mana yang belum terpenuhi:**\n' + ts.rubric.map(function(r) {
            return '- ' + (r.criterion || '') + (r.weight ? ' (' + r.weight + ')' : '') + (r.look ? ': ' + r.look : '');
          }).join('\n')
        : '')
    ].filter(Boolean).join('\n') : '';

    return [
      'Rene, tolong jalankan **Mode Red-Team (Evaluasi Kritis Tanpa Ampun)** atas jawaban rubrik analisis kasus saya untuk modul **' + unit.code + ' (' + unit.shortTitle + ')**.',
      'Koreksi setiap lompatan logika, pasal yang terlewat, benturan lintas-rezim yang kurang tajam, atau celah prosedural dari rekomendasi saya. Jangan beri validasi dangkal; berikan skor kesiapan praktik (1-5) serta revisi kritis jika masih ada cacat.',
      '',
      '**Kasus:** ' + cs.title,
      '**Skor Kuis Presisi Kunci 1:** ' + (us.quizScore !== null ? us.quizScore + '%' : 'Belum dikerjakan') +
      taskBlock +
      artBlock,
      '',
      answersBlock
    ].join('\n');
  }

  // --------------------------------------------------------------------------
  // STATIC SHELL LISTENERS & BOOTSTRAP
  // --------------------------------------------------------------------------
  document.getElementById('reg-drawer-close').addEventListener('click', closeRegDrawer);
  document.getElementById('reg-drawer-backdrop').addEventListener('click', closeRegDrawer);

  document.getElementById('settings-modal-close').addEventListener('click', closeSettingsModal);
  document.getElementById('settings-modal-backdrop').addEventListener('click', function(e) {
    if (e.target.id === 'settings-modal-backdrop') closeSettingsModal();
  });
  document.querySelectorAll('[data-settings-tab]').forEach(function(btn) {
    btn.addEventListener('click', function() {
      ui.settingsTab = btn.dataset.settingsTab;
      document.querySelectorAll('[data-settings-tab]').forEach(function(b) {
        b.classList.toggle('active', b.dataset.settingsTab === ui.settingsTab);
      });
      renderSettingsBody();
    });
  });

  document.getElementById('search-modal-backdrop').addEventListener('click', function(e) {
    if (e.target.id === 'search-modal-backdrop') closeSpotlight();
  });
  document.getElementById('spotlight-input').addEventListener('input', function(e) {
    renderSpotlightResults(e.target.value);
  });

  // Keyboard shortcuts (Ctrl/Cmd+K & Escape)
  window.addEventListener('keydown', function(e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSpotlight();
    } else if (e.key === 'Escape') {
      closeSpotlight();
      closeSettingsModal();
      closeRegDrawer();
    }
  });

  window.addEventListener('hashchange', handleRouteChange);

  // --- Cloud bridge (assets/cloud.js) -------------------------------------
  function applyRemoteState(remote) {
    if (!remote || typeof remote !== 'object') return;
    if (Array.isArray(remote.unitStats)) {
      remote.unitStats.forEach(function(stat) {
        if (!stat || !stat.code) return;
        const row = state.units.find(function(u) { return String(u.code).toUpperCase() === String(stat.code).toUpperCase(); });
        if (!row) return;
        row.status = stat.status || row.status;
        row.sessions = Number(stat.sessions) || 0;
        row.minutes = Number(stat.minutes) || 0;
        if (stat.lastStudied) row.lastStudied = stat.lastStudied;
      });
    }
    if (remote.progress && typeof remote.progress === 'object') {
      Object.keys(remote.progress).forEach(function(code) {
        state.unitProgress[code] = Object.assign({}, state.unitProgress[code] || {}, remote.progress[code]);
      });
    }
    if (remote.streak && typeof remote.streak === 'object') {
      state.streak = Object.assign({}, state.streak, remote.streak);
    }
    if (remote.timer && typeof remote.timer === 'object') {
      state.settings = Object.assign({}, state.settings, remote.timer);
    }
    saveState();
    render();
  }

  function resetLocalProgress() {
    state.unitProgress = {};
    state.streak = { currentDays: 0, longestDays: 0, studiedToday: false, lastStudyDate: '' };
    state.recentLogs = [];
    state.kpiOverride = null;
    // kredensial Apps Script pemilik tidak boleh tertinggal di browser bersama setelah logout
    state.settings.sheetsUrl = '';
    state.settings.sheetsToken = '';
    saveState();
    render();
  }

  // Gabungkan log harian dari akun (Firestore) dengan cermin lokal; kunci dedupe: ts|code.
  function mergeLogs(list) {
    if (!Array.isArray(list) || !list.length) return;
    const byKey = {};
    (state.recentLogs || []).forEach(function(l) {
      if (l && l.code) byKey[String(l.ts || '') + '|' + String(l.code)] = l;
    });
    list.forEach(function(l) {
      if (!l || !l.code) return;
      const key = String(l.ts || '') + '|' + String(l.code);
      byKey[key] = Object.assign({}, byKey[key] || {}, l);
    });
    state.recentLogs = Object.keys(byKey).map(function(k) { return byKey[k]; })
      .sort(function(a, b) { return String(b.ts || '').localeCompare(String(a.ts || '')); })
      .slice(0, 300);
    saveState();
    const backdrop = document.getElementById('settings-modal-backdrop');
    if (ui.settingsTab === 'log' && backdrop && !backdrop.classList.contains('hidden')) renderSettingsBody();
  }


  // ---------------------------------------------------------------------------
  // SOROTAN & CATATAN PRIBADI (per akun)
  // Tersimpan di unitProgress[code].annotations sehingga ikut tersinkron ke
  // dokumen Firestore milik masing-masing pengguna (tidak dibagi antarpengguna).
  // ---------------------------------------------------------------------------
  const HL_COLORS = [
    { id: 'yellow', label: 'Kuning' },
    { id: 'green', label: 'Hijau' },
    { id: 'blue', label: 'Biru' },
    { id: 'pink', label: 'Merah muda' }
  ];
  const ANNO_SKIP_SEL = 'textarea,input,select,option,script,style,button,a,code,pre,[contenteditable="true"],.no-anno';
  const ANNO_DEFAULT_TABS = [
    { id: 'dialektis', label: 'Dialektis' },
    { id: 'alur', label: 'Alur & Tenggat' },
    { id: 'audit', label: 'Audit & Glosarium' },
    { id: 'gate', label: 'Uji Kritis & Gate' }
  ];
  let hlToolbarEl = null, hlPopEl = null, hlPanelEl = null;
  let hlPending = null, hlEditingId = '', hlEditingColor = 'yellow';

  function annoUnit() {
    if (ui.route.view !== 'unit' || !ui.activeUnitData) return null;
    return ui.activeUnitData;
  }

  function annoGetList(code) {
    const us = getUnitState(code);
    if (!Array.isArray(us.annotations)) us.annotations = [];
    return us.annotations;
  }

  function annoCountForHeader(us) {
    return (us && Array.isArray(us.annotations)) ? us.annotations.length : 0;
  }

  function updateAnnoBadge() {
    const unit = annoUnit();
    const btn = document.getElementById('btn-open-anno');
    if (!btn || !unit) return;
    const n = annoGetList(unit.code).length;
    btn.innerHTML = '&#128397; <span class="nav-label">Sorotan</span>' + (n ? ' (' + n + ')' : '');
  }

  function annoTabLabel(unit, tabId) {
    const tabs = (unit && unit.tabs && unit.tabs.length) ? unit.tabs : ANNO_DEFAULT_TABS;
    for (let i = 0; i < tabs.length; i++) if (tabs[i].id === tabId) return tabs[i].label;
    return tabId || 'Dialektis';
  }

  function annoNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    const out = [];
    let n;
    while ((n = walker.nextNode())) {
      const par = n.parentElement;
      if (!par) continue;
      if (par.closest && par.closest(ANNO_SKIP_SEL)) continue;
      if (!n.nodeValue) continue;
      out.push(n);
    }
    return out;
  }

  function annoStream(nodes) {
    let text = '';
    const list = [];
    const byNode = new Map();
    nodes.forEach(function(node) {
      const st = text.length;
      text += node.nodeValue;
      const item = { node: node, start: st, end: text.length };
      list.push(item);
      byNode.set(node, item);
    });
    return { text: text, list: list, byNode: byNode };
  }

  function annoCommonPrefix(a, b) {
    let i = 0;
    const max = Math.min(a.length, b.length);
    while (i < max && a[i] === b[i]) i++;
    return i;
  }

  function annoCommonSuffix(a, b) {
    let i = 0;
    const max = Math.min(a.length, b.length);
    while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
    return i;
  }

  function annoFindInStream(streamText, anno) {
    const q = anno.quote || '';
    if (!q) return -1;
    let idx = streamText.indexOf(q);
    let best = -1, bestScore = -1, guard = 0;
    while (idx !== -1 && guard < 400) {
      let score = 0;
      if (anno.prefix) score += annoCommonSuffix(streamText.slice(Math.max(0, idx - anno.prefix.length), idx), anno.prefix);
      if (anno.suffix) score += annoCommonPrefix(streamText.slice(idx + q.length, idx + q.length + anno.suffix.length), anno.suffix);
      if (score > bestScore) { bestScore = score; best = idx; }
      idx = streamText.indexOf(q, idx + 1);
      guard++;
    }
    return best;
  }

  function annoSegments(st, start, end) {
    const segs = [];
    st.list.forEach(function(m) {
      if (m.end <= start || m.start >= end) return;
      const from = Math.max(0, start - m.start);
      const to = Math.min(m.node.nodeValue.length, end - m.start);
      if (to > from) segs.push({ node: m.node, from: from, to: to });
    });
    return segs;
  }

  function annoUnwrap(root) {
    root.querySelectorAll('mark.hl').forEach(function(m) {
      const parent = m.parentNode;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
    });
    try { root.normalize(); } catch (e) {}
  }

  function annoApply(root, annos, tab) {
    if (!root) return 0;
    annoUnwrap(root);
    const items = (annos || []).filter(function(a) { return a && a.id && a.quote && (!a.tab || a.tab === tab); });
    if (!items.length) return 0;
    const st = annoStream(annoNodes(root));
    if (!st.text) return 0;
    const occ = new Map();
    const jobs = [];
    items.forEach(function(anno) {
      const pos = annoFindInStream(st.text, anno);
      if (pos < 0) return;
      const segs = annoSegments(st, pos, pos + anno.quote.length);
      if (!segs.length) return;
      let ok = true;
      segs.forEach(function(seg) {
        const arr = occ.get(seg.node) || [];
        for (let i = 0; i < arr.length; i++) {
          if (seg.from < arr[i][1] && seg.to > arr[i][0]) { ok = false; break; }
        }
      });
      if (!ok) return;
      segs.forEach(function(seg) {
        const arr = occ.get(seg.node) || [];
        arr.push([seg.from, seg.to]);
        occ.set(seg.node, arr);
        jobs.push({ node: seg.node, from: seg.from, to: seg.to, anno: anno });
      });
    });
    const byNode = new Map();
    jobs.forEach(function(j) {
      const arr = byNode.get(j.node) || [];
      arr.push(j);
      byNode.set(j.node, arr);
    });
    byNode.forEach(function(segs, node) {
      const txt = node.nodeValue;
      segs.sort(function(a, b) { return a.from - b.from; });
      const frag = document.createDocumentFragment();
      let pos = 0;
      segs.forEach(function(seg) {
        if (seg.from > pos) frag.appendChild(document.createTextNode(txt.slice(pos, seg.from)));
        const mk = document.createElement('mark');
        mk.className = 'hl hl-' + (seg.anno.color || 'yellow');
        mk.setAttribute('data-anno-id', seg.anno.id);
        mk.title = seg.anno.note ? ('Catatan: ' + seg.anno.note) : 'Klik untuk menulis catatan / mengubah sorotan';
        mk.textContent = txt.slice(seg.from, seg.to);
        frag.appendChild(mk);
        pos = seg.to;
      });
      if (pos < txt.length) frag.appendChild(document.createTextNode(txt.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    });
    return jobs.length;
  }

  function annoApplyToWorkspace() {
    const root = document.getElementById('ws-content');
    const unit = annoUnit();
    if (!root || !unit) return;
    const us = getUnitState(unit.code);
    let tab = root.getAttribute('data-anno-tab') || us.activeTab;
    annoApply(root, annoGetList(unit.code), tab);
  }

  function annoOffsetForPoint(st, container, offset, isEnd) {
    if (!container) return -1;
    if (container.nodeType === 3) {
      const m = st.byNode.get(container);
      if (m) return m.start + Math.max(0, Math.min(offset, container.nodeValue.length));
      // titik di dalam elemen yang dilewati (mis. dalam tautan pasal)
      if (!isEnd) {
        for (let i = 0; i < st.list.length; i++) {
          const x = st.list[i];
          if (container.compareDocumentPosition(x.node) & Node.DOCUMENT_POSITION_FOLLOWING) return x.start;
        }
        return st.text.length;
      }
      for (let i = st.list.length - 1; i >= 0; i--) {
        const x = st.list[i];
        if (x.node.compareDocumentPosition(container) & Node.DOCUMENT_POSITION_FOLLOWING) return x.end;
      }
      return 0;
    }
    let pt;
    try {
      pt = document.createRange();
      pt.setStart(container, offset);
      pt.collapse(true);
    } catch (e) { return -1; }
    for (let i = 0; i < st.list.length; i++) {
      const m = st.list[i];
      const c0 = pt.comparePoint(m.node, 0);
      if (c0 >= 0) return m.start;
      const len = m.node.nodeValue.length;
      const c1 = pt.comparePoint(m.node, len);
      if (c1 >= 0) {
        if (c1 === 0) return m.end;
        try {
          const tmp = document.createRange();
          tmp.setStart(m.node, 0);
          tmp.setEnd(container, offset);
          const inside = tmp.toString().length;
          if (inside >= 0 && inside <= len) return m.start + inside;
        } catch (e) {}
        return m.end;
      }
    }
    return st.text.length;
  }

  function ensureHlToolbar() {
    if (hlToolbarEl) return hlToolbarEl;
    hlToolbarEl = document.createElement('div');
    hlToolbarEl.id = 'hl-toolbar';
    hlToolbarEl.className = 'hl-toolbar is-hidden';
    hlToolbarEl.setAttribute('role', 'toolbar');
    hlToolbarEl.setAttribute('aria-label', 'Tandai sorotan');
    hlToolbarEl.innerHTML = '<span class="hl-toolbar-tip">Tandai:</span>' +
      HL_COLORS.map(function(c) {
        return '<button type="button" class="hl-swatch hl-bg-' + c.id + '" data-hl-color="' + c.id + '" title="Sorot ' + c.label + '" aria-label="Sorot ' + c.label + '"></button>';
      }).join('');
    document.body.appendChild(hlToolbarEl);
    return hlToolbarEl;
  }

  function showHlToolbar(rect) {
    const tb = ensureHlToolbar();
    tb.classList.remove('is-hidden');
    const w = tb.offsetWidth || 175, h = tb.offsetHeight || 40;
    let left = rect.left + (rect.width / 2) - (w / 2);
    left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
    let top = rect.top - h - 8;
    if (top < 8) top = rect.bottom + 8;
    tb.style.left = Math.round(left) + 'px';
    tb.style.top = Math.round(top) + 'px';
  }

  function hideHlToolbar() {
    if (hlToolbarEl) hlToolbarEl.classList.add('is-hidden');
  }

  function handleHlMouseUp(ev) {
    if (ev.target && ev.target.closest && ev.target.closest('#hl-toolbar, #hl-popover, .hl-panel-overlay')) return;
    setTimeout(function() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { hideHlToolbar(); return; }
      const root = document.getElementById('ws-content');
      const unit = annoUnit();
      if (!root || !unit) { hideHlToolbar(); return; }
      const range = sel.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) { hideHlToolbar(); return; }
      const st = annoStream(annoNodes(root));
      let s = annoOffsetForPoint(st, range.startContainer, range.startOffset, false);
      let e = annoOffsetForPoint(st, range.endContainer, range.endOffset, true);
      if (s < 0 || e < 0) { hideHlToolbar(); return; }
      if (s > e) { const tmp = s; s = e; e = tmp; }
      let quote = st.text.slice(s, e);
      const lead = quote.length - quote.replace(/^\s+/, '').length;
      const trail = quote.length - quote.replace(/\s+$/, '').length;
      s += lead; e -= trail;
      quote = st.text.slice(s, e);
      if (quote.length < 3) { hideHlToolbar(); return; }
      if (quote.length > 600) { hideHlToolbar(); alert('Pilihan terlalu panjang untuk disorot (maksimal 600 karakter).'); return; }
      hlPending = {
        tab: root.getAttribute('data-anno-tab') || getUnitState(unit.code).activeTab,
        quote: quote,
        prefix: st.text.slice(Math.max(0, s - 40), s),
        suffix: st.text.slice(e, e + 40)
      };
      showHlToolbar(range.getBoundingClientRect());
    }, 0);
  }

  function flashAnno(id) {
    if (!id) return;
    const el = document.querySelector('mark.hl[data-anno-id="' + id + '"]');
    if (!el) return;
    try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    el.classList.add('hl-flash');
    setTimeout(function() { el.classList.remove('hl-flash'); }, 1400);
  }

  function createAnnotationFromSelection(color) {
    const unit = annoUnit();
    if (!hlPending || !unit) return;
    const list = annoGetList(unit.code);
    const id = 'hl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const anno = {
      id: id,
      tab: hlPending.tab,
      quote: hlPending.quote,
      prefix: hlPending.prefix,
      suffix: hlPending.suffix,
      color: color || 'yellow',
      note: '',
      createdAt: new Date().toISOString()
    };
    list.push(anno);
    hlPending = null;
    hideHlToolbar();
    const sel = window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
    saveState();
    annoApplyToWorkspace();
    updateAnnoBadge();
    flashAnno(id);
    // langsung tawarkan menulis catatan
    const mk = document.querySelector('mark.hl[data-anno-id="' + id + '"]');
    if (mk) openAnnoPopover(id, mk);
  }

  function ensureHlPopover() {
    if (hlPopEl) return hlPopEl;
    hlPopEl = document.createElement('div');
    hlPopEl.id = 'hl-popover';
    hlPopEl.className = 'hl-popover is-hidden';
    hlPopEl.innerHTML =
      '<div class="hl-pop-quote"></div>' +
      '<div class="hl-pop-colors">' + HL_COLORS.map(function(c) {
        return '<button type="button" class="hl-swatch hl-bg-' + c.id + '" data-hl-pop-color="' + c.id + '" title="' + c.label + '" aria-label="Warna ' + c.label + '"></button>';
      }).join('') + '</div>' +
      '<textarea id="hl-note-input" class="hl-pop-note" rows="3" maxlength="1200" placeholder="Catatan pribadimu untuk sorotan ini (opsional)..."></textarea>' +
      '<div class="hl-pop-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" id="hl-save">Simpan</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" id="hl-delete">Hapus</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" id="hl-close">Tutup</button>' +
      '</div>';
    document.body.appendChild(hlPopEl);
    hlPopEl.querySelectorAll('[data-hl-pop-color]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        hlEditingColor = btn.getAttribute('data-hl-pop-color');
        hlPopEl.querySelectorAll('[data-hl-pop-color]').forEach(function(b) { b.classList.toggle('is-active', b === btn); });
      });
    });
    hlPopEl.querySelector('#hl-save').addEventListener('click', saveAnnoPopover);
    hlPopEl.querySelector('#hl-delete').addEventListener('click', deleteAnnoPopover);
    hlPopEl.querySelector('#hl-close').addEventListener('click', closeAnnoPopover);
    return hlPopEl;
  }

  function annoById(id) {
    const unit = annoUnit();
    if (!unit || !id) return null;
    const list = annoGetList(unit.code);
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function openAnnoPopover(id, anchorEl) {
    const anno = annoById(id);
    if (!anno) return;
    const pop = ensureHlPopover();
    hlEditingId = id;
    hlEditingColor = anno.color || 'yellow';
    pop.querySelector('.hl-pop-quote').textContent = anno.quote;
    pop.querySelector('#hl-note-input').value = anno.note || '';
    pop.querySelectorAll('[data-hl-pop-color]').forEach(function(b) {
      b.classList.toggle('is-active', b.getAttribute('data-hl-pop-color') === hlEditingColor);
    });
    pop.classList.remove('is-hidden');
    const rect = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : { left: 80, top: 120, bottom: 140, width: 0 };
    const w = pop.offsetWidth || 340, h = pop.offsetHeight || 220;
    let left = rect.left;
    left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
    let top = rect.bottom + 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 8);
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    setTimeout(function() {
      const ta = pop.querySelector('#hl-note-input');
      if (ta) ta.focus();
    }, 30);
  }

  function closeAnnoPopover() {
    if (hlPopEl) hlPopEl.classList.add('is-hidden');
    hlEditingId = '';
  }

  function saveAnnoPopover() {
    const anno = annoById(hlEditingId);
    if (!anno) { closeAnnoPopover(); return; }
    const ta = hlPopEl.querySelector('#hl-note-input');
    anno.note = (ta.value || '').trim().slice(0, 1200);
    anno.color = hlEditingColor;
    anno.updatedAt = new Date().toISOString();
    saveState();
    closeAnnoPopover();
    annoApplyToWorkspace();
  }

  function deleteAnnoPopover() {
    const unit = annoUnit();
    if (!unit || !hlEditingId) return;
    const list = annoGetList(unit.code);
    const idx = list.findIndex(function(a) { return a.id === hlEditingId; });
    if (idx !== -1) {
      list.splice(idx, 1);
      saveState();
    }
    closeAnnoPopover();
    annoApplyToWorkspace();
    updateAnnoBadge();
    if (hlPanelEl && !hlPanelEl.classList.contains('is-hidden')) renderAnnoPanel();
  }

  function ensureAnnoPanel() {
    if (hlPanelEl) return hlPanelEl;
    hlPanelEl = document.createElement('div');
    hlPanelEl.id = 'anno-panel';
    hlPanelEl.className = 'hl-panel-overlay is-hidden';
    hlPanelEl.innerHTML =
      '<div class="hl-panel" role="dialog" aria-modal="true" aria-label="Sorotan dan catatan pribadi">' +
        '<div class="hl-panel-head">' +
          '<h3 class="hl-panel-title">&#128397; Sorotan &amp; Catatan Pribadiku</h3>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="hl-panel-close">Tutup</button>' +
        '</div>' +
        '<p class="hl-panel-sub">Hanya tersimpan di akunmu dan tersinkron khusus untukmu. Klik teks pelajaran untuk menyorot, lalu klik sorotannya untuk menulis catatan.</p>' +
        '<div class="hl-panel-list" id="hl-panel-list"></div>' +
      '</div>';
    document.body.appendChild(hlPanelEl);
    hlPanelEl.addEventListener('click', function(ev) { if (ev.target === hlPanelEl) closeAnnoPanel(); });
    hlPanelEl.querySelector('#hl-panel-close').addEventListener('click', closeAnnoPanel);
    return hlPanelEl;
  }

  function openAnnoPanel() {
    const unit = annoUnit();
    if (!unit) return;
    ensureAnnoPanel();
    hlPanelEl.classList.remove('is-hidden');
    renderAnnoPanel();
  }

  function closeAnnoPanel() {
    if (hlPanelEl) hlPanelEl.classList.add('is-hidden');
  }

  function renderAnnoPanel() {
    const unit = annoUnit();
    if (!unit || !hlPanelEl) return;
    const list = annoGetList(unit.code);
    const box = hlPanelEl.querySelector('#hl-panel-list');
    if (!list.length) {
      box.innerHTML = '<div class="hl-empty">Belum ada sorotan di unit ini. Blok teks pelajaran mana pun, lalu pilih warna di tooltip kecil yang muncul.</div>';
      return;
    }
    const sorted = list.slice().sort(function(a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
    box.innerHTML = sorted.map(function(a) {
      const note = a.note ? '<div class="hl-item-note">' + esc(a.note) + '</div>' : '';
      return '<article class="hl-item" data-anno-item="' + esc(a.id) + '">' +
        '<div class="hl-item-top">' +
          '<span class="hl-item-dot hl-bg-' + esc(a.color || 'yellow') + '"></span>' +
          '<span class="hl-item-tab">' + esc(annoTabLabel(unit, a.tab)) + '</span>' +
          '<span class="hl-item-date">' + esc(String(a.createdAt || '').slice(0, 10)) + '</span>' +
        '</div>' +
        '<blockquote class="hl-item-quote">' + esc(a.quote) + '</blockquote>' + note +
        '<div class="hl-item-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-anno-goto="' + esc(a.id) + '">Buka &amp; sorot</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-anno-remove="' + esc(a.id) + '">Hapus</button>' +
        '</div>' +
      '</article>';
    }).join('');
    box.querySelectorAll('[data-anno-goto]').forEach(function(btn) {
      btn.addEventListener('click', function() { gotoAnno(btn.getAttribute('data-anno-goto')); });
    });
    box.querySelectorAll('[data-anno-remove]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        const id = btn.getAttribute('data-anno-remove');
        const idx = list.findIndex(function(a) { return a.id === id; });
        if (idx !== -1) { list.splice(idx, 1); saveState(); }
        renderAnnoPanel();
        annoApplyToWorkspace();
        updateAnnoBadge();
      });
    });
  }

  function gotoAnno(id) {
    const unit = annoUnit();
    if (!unit) return;
    const anno = annoById(id);
    if (!anno) return;
    const us = getUnitState(unit.code);
    closeAnnoPanel();
    const targetTab = anno.tab || us.activeTab;
    if (us.activeTab !== targetTab) {
      us.activeTab = targetTab;
      if (us.visitedTabs.indexOf(targetTab) === -1) us.visitedTabs.push(targetTab);
      saveState();
      render();
    }
    setTimeout(function() { flashAnno(id); }, 120);
  }

  window.LMS_APP = {
    getState: function() { return state; },
    applyRemote: applyRemoteState,
    mergeLogs: mergeLogs,
    resetProgress: resetLocalProgress,
    touchStudyDay: touchStudyDay,
    isUnitReady: isUnitReady,
    applySheetsCreds: applySheetsCreds,
    clearSheetsCreds: clearSheetsCreds,
    hasSheetsCreds: function() {
      return Boolean(state.settings.sheetsUrl && state.settings.sheetsUrl.trim() && state.settings.sheetsToken && state.settings.sheetsToken.trim());
    },
    rerender: function() { render(); },
    linkifyStatutes: linkifyStatutes
  };

  // Prefetch unit yang tersedia di latar (idle): melengkapi indeks pencarian isi materi,
  // membuat perpindahan unit instan, dan mengisi cache offline service worker.
  function prefetchReadyUnits() {
    const loaded = window.LMS_UNITS || {};
    const list = (window.LMS_READY_UNITS || []).filter(function(code) { return !loaded[code]; });
    if (!list.length || typeof window.loadUnitModule !== 'function') return;
    let i = 0;
    const next = function() {
      if (i >= list.length) return;
      window.loadUnitModule(list[i++]).catch(function() {}).then(function() { setTimeout(next, 350); });
    };
    next();
  }

  // ------------------------- BANK PASAL (lihat bunyi pasal) -------------------------
  // Teks pasal disimpan terpisah di data/pasal/<id>.json (diparse dari PDF resmi peraturan.go.id)
  // dan baru dimuat saat sebuah rujukan pasal diklik.
  // Daftar bank pasal (UU/PP/Perpres/Permen/POJK): sumber utama data/pasal/index.json.
  // Fallback dipakai bila index belum/tidak bisa dimuat (mis. offline pada kunjungan pertama).
  const STATUTE_INDEX_FILE = 'data/pasal/index.json';
  const STATUTE_FALLBACK = [
    { id: 'uu-40-2007', file: 'data/pasal/uu-40-2007.json', maxPasal: 161, letterPasal: false,
      aliases: ['UU PT', 'UU Perseroan Terbatas', 'UU 40/2007', 'UU No. 40 Tahun 2007', 'UU Nomor 40 Tahun 2007', 'UUPT'] }
  ];
  let STATUTE_LAWS = [];
  const BROAD_LAW_RE = /(?:POJK|Peraturan\s+OJK|KUH\s*Perdata|Permenkum\w*|Permen\w+|Perpres|Peraturan\s+Pemerintah|Keppres|UU|Undang[- ]Undang)\b/i;
  const PASAL_REF_RE = /\bPasal\s+(\d+[A-Z]?)(?:\s+ayat\s*\((\d+[a-zA-Z]?)\))?(?:\s+huruf\s+([a-z])(?:\s*(?:s\.?\s?d\.?|sampai\s+dengan|[-–—])\s*([a-z]))?)?/g;
  const pasalBankCache = {};
  const pasalBankLoading = {};

  function escRegex(str) { return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function setStatuteLaws(list) {
    STATUTE_LAWS = (list || []).map(function(raw) {
      const alts = (raw.aliases || []).map(escRegex).sort(function(a, b) { return b.length - a.length; });
      return {
        id: raw.id,
        file: raw.file || ('data/pasal/' + raw.id + '.json'),
        maxPasal: Number(raw.maxPasal) || 0,
        letterPasal: Boolean(raw.letterPasal),
        re: new RegExp('(?:' + alts.join('|') + ')', 'i')
      };
    }).filter(function(x) { return x.re.source !== '(?:)'; });
  }

  let statuteIndexLoaded = false;
  function loadStatuteIndex() {
    if (statuteIndexLoaded) return;
    statuteIndexLoaded = true;
    fetch(STATUTE_INDEX_FILE).then(function(r) { return r.ok ? r.json() : null; }).then(function(list) {
      if (!list || !list.length) return;
      setStatuteLaws(list);
      const app = document.getElementById('app');
      if (app && app.children.length) linkifyStatutes(app);
    }).catch(function() {});
  }

  setStatuteLaws(STATUTE_FALLBACK);

  function loadPasalBank(law) {
    if (pasalBankCache[law.id] !== undefined) return Promise.resolve(pasalBankCache[law.id]);
    if (pasalBankLoading[law.id]) return pasalBankLoading[law.id];
    pasalBankLoading[law.id] = fetch(law.file).then(function(r) { return r.ok ? r.json() : null; }).catch(function() { return null; })
      .then(function(data) { pasalBankCache[law.id] = data; return data; });
    return pasalBankLoading[law.id];
  }

  function detectLawForPasal(text, start, end) {
    // Jendela depan: potong pada rujukan "Pasal" berikutnya / titik koma / baris baru.
    let rest = text.slice(end, end + 90);
    const stop = rest.search(/\bPasal\b/);
    if (stop > -1) rest = rest.slice(0, stop);
    rest = rest.split(/[;\n]/)[0];
    let best = null;
    STATUTE_LAWS.forEach(function(law) {
      const m = law.re.exec(rest);
      if (m && (best === null || m.index < best.index)) best = { law: law, index: m.index, len: m[0].length };
    });
    const other = BROAD_LAW_RE.exec(rest);
    // Di antara "Pasal ..." dan nama peraturan hanya boleh tanda baca/spasi - mencegah
    // "Pasal 5 dan dalam UU PT" (UU PT milik rujukan lain) ikut tertaut.
    const gapOk = Boolean(best) && /^[\s,()\-\u2013]*$/.test(rest.slice(0, best.index));
    if (best && gapOk && (!other || best.index <= other.index)) {
      return { law: best.law, aliasStart: end + best.index, aliasEnd: end + best.index + best.len };
    }
    // Jendela belakang: "UU PT Pasal 97" / "dalam UU PT, Pasal 97" (tidak menyeberang titik koma).
    let back = text.slice(Math.max(0, start - 55), start);
    const cut = Math.max(back.lastIndexOf(';'), back.lastIndexOf('\n'));
    if (cut > -1) back = back.slice(cut + 1);
    const lastPasal = back.lastIndexOf('Pasal');
    if (lastPasal > -1) back = back.slice(lastPasal + 5);
    let bbest = null;
    STATUTE_LAWS.forEach(function(law) {
      const m = law.re.exec(back);
      if (m) {
        const tail = back.slice(m.index + m[0].length);
        // Pola terbalik hanya sah bila di antara nama peraturan dan "Pasal" tidak ada kata lain
        // ("UU PT Pasal 97", "PP 8/2021 (Pasal 5)"); "Pasal 44 UU HKPD), ... Pasal 4" ditolak.
        const onlyPunct = /^[\s,()\/\u2013\u2014.-]*$/.test(tail);
        if (onlyPunct && (bbest === null || m.index > bbest.index)) bbest = { law: law, index: m.index };
      }
    });
    return bbest ? { law: bbest.law, aliasStart: -1, aliasEnd: -1 } : null;
  }

  function linkifyStatutes(root) {
    if (!root || !document.createTreeWalker) return 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    const targets = [];
    let n;
    while ((n = walker.nextNode())) {
      const p = n.parentElement;
      if (!p) continue;
      if (p.closest && p.closest('textarea,input,select,option,script,style,button,a,code,pre,[contenteditable="true"],.no-pasal')) continue;
      if (n.nodeValue && n.nodeValue.indexOf('Pasal') > -1) targets.push(n);
    }
    let count = 0;
    targets.forEach(function(node) {
      const text = node.nodeValue;
      const nextTxt = (node.nextSibling && node.nextSibling.nodeType === 3) ? node.nextSibling.nodeValue : '';
      const ctx = text + nextTxt;
      PASAL_REF_RE.lastIndex = 0;
      let m, last = 0, frag = null;
      while ((m = PASAL_REF_RE.exec(text))) {
        const hit = detectLawForPasal(ctx, m.index, m.index + m[0].length);
        if (!hit) continue;
        const law = hit.law;
        if (!law.letterPasal && /[A-Za-z]/.test(m[1])) continue;
        if (law.maxPasal && (!/^\d+$/.test(m[1]) || Number(m[1]) > law.maxPasal)) continue;
        let linkEnd = m.index + m[0].length;
        if (hit.aliasEnd > linkEnd && hit.aliasEnd <= text.length) linkEnd = hit.aliasEnd;
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'statute-ref';
        btn.setAttribute('data-law', law.id);
        btn.setAttribute('data-pasal', m[1]);
        if (m[2]) btn.setAttribute('data-ayat', m[2]);
        if (m[3]) btn.setAttribute('data-huruf', m[3]);
        const label = text.slice(m.index, linkEnd);
        btn.title = 'Lihat bunyi ' + label.replace(/\s+/g, ' ');
        btn.textContent = label;
        frag.appendChild(btn);
        last = linkEnd;
        count++;
      }
      if (frag) {
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    });
    return count;
  }

  let pasalModalEl = null;
  let pasalCurrent = null;

  function ensurePasalModal() {
    if (pasalModalEl) return pasalModalEl;
    const el = document.createElement('div');
    el.id = 'pasal-overlay';
    el.className = 'pasal-overlay is-hidden';
    el.innerHTML =
      '<div class="pasal-card" role="dialog" aria-modal="true" aria-labelledby="pasal-title">' +
        '<div class="pasal-head">' +
          '<div><div class="eyebrow" id="pasal-law"></div><h3 id="pasal-title" class="pasal-title"></h3></div>' +
          '<button type="button" class="pasal-close" id="pasal-close" aria-label="Tutup bunyi pasal">&times;</button>' +
        '</div>' +
        '<div class="pasal-body" id="pasal-body"></div>' +
        '<div class="pasal-foot">' +
          '<span class="pasal-note" id="pasal-note"></span>' +
          '<div class="pasal-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" id="pasal-copy">Salin Bunyi Pasal</button>' +
            '<a class="btn btn-secondary btn-sm" id="pasal-source" target="_blank" rel="noopener">Sumber PDF</a>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    el.addEventListener('click', function(ev) { if (ev.target === el) closePasalModal(); });
    el.querySelector('#pasal-close').addEventListener('click', closePasalModal);
    document.addEventListener('keydown', function(ev) { if (ev.key === 'Escape' && !el.classList.contains('is-hidden')) closePasalModal(); });
    el.querySelector('#pasal-copy').addEventListener('click', function() {
      if (!pasalCurrent) return;
      copyText(pasalCurrent.title + '\n' + pasalCurrent.text, 'Bunyi pasal disalin.');
    });
    pasalModalEl = el;
    return el;
  }

  function closePasalModal() {
    if (pasalModalEl) pasalModalEl.classList.add('is-hidden');
    document.body.classList.remove('pasal-open');
  }

  function openPasalModal(lawId, pasal, ayat, huruf) {
    const law = STATUTE_LAWS.filter(function(x) { return x.id === lawId; })[0];
    if (!law) return;
    const el = ensurePasalModal();
    el.classList.remove('is-hidden');
    document.body.classList.add('pasal-open');
    const lawEl = el.querySelector('#pasal-law');
    const titleEl = el.querySelector('#pasal-title');
    const bodyEl = el.querySelector('#pasal-body');
    const noteEl = el.querySelector('#pasal-note');
    const srcEl = el.querySelector('#pasal-source');
    pasalCurrent = null;
    lawEl.textContent = 'Memuat bank pasal...';
    titleEl.textContent = 'Pasal ' + pasal + (ayat ? ' ayat (' + ayat + ')' : '') + (huruf ? ' huruf ' + huruf : '');
    bodyEl.innerHTML = '<p class="pasal-loading">Memuat bunyi pasal...</p>';
    loadPasalBank(law).then(function(data) {
      if (!data) {
        lawEl.textContent = '';
        bodyEl.innerHTML = '<p class="pasal-loading">Bank bunyi pasal gagal dimuat. Periksa koneksi lalu coba lagi.</p>';
        return;
      }
      lawEl.textContent = data.short + ' — ' + data.title;
      noteEl.textContent = data.note || '';
      if (data.source) { srcEl.href = data.source; srcEl.classList.remove('is-hidden'); } else { srcEl.classList.add('is-hidden'); }
      const art = data.articles && data.articles[pasal];
      if (!art) {
        bodyEl.innerHTML = '<p class="pasal-loading">Bunyi Pasal ' + esc(pasal) + ' belum ada di bank ini.</p>';
        return;
      }
      const hitPrefix = ayat ? ('(' + ayat + ')') : (huruf ? (huruf + '.') : '');
      const blocks = (art.blok || []).map(function(b) {
        return { b: b, hit: Boolean(hitPrefix && b.indexOf(hitPrefix) === 0) };
      });
      bodyEl.innerHTML = blocks.map(function(x) {
        return '<p class="pasal-ayat' + (x.hit ? ' is-hit' : '') + '">' + esc(x.b) + '</p>';
      }).join('') +
        ((art.penjelasan && art.penjelasan.length)
          ? '<details class="pasal-penjelasan"><summary>Penjelasan Pasal ' + esc(pasal) + '</summary>' +
            (art.penjelasan || []).map(function(b) { return '<p>' + esc(b) + '</p>'; }).join('') + '</details>'
          : '');
      bodyEl.scrollTop = 0;
      const hitEl = bodyEl.querySelector('.pasal-ayat.is-hit');
      if (hitEl) hitEl.scrollIntoView({ block: 'nearest' });
      pasalCurrent = {
        title: 'Pasal ' + pasal + (ayat ? ' ayat (' + ayat + ')' : '') + (huruf ? ' huruf ' + huruf : '') + ' — ' + data.title,
        text: (art.blok || []).join('\n')
      };
    });
  }

  document.addEventListener('click', function(ev) {
    const ref = ev.target && ev.target.closest ? ev.target.closest('.statute-ref') : null;
    if (ref) openPasalModal(ref.getAttribute('data-law'), ref.getAttribute('data-pasal'), ref.getAttribute('data-ayat') || '', ref.getAttribute('data-huruf') || '');
  });

  document.addEventListener('mouseup', handleHlMouseUp);
  document.addEventListener('mousedown', function(ev) {
    if (ev.target && ev.target.closest) {
      if (ev.target.closest('#hl-toolbar')) { ev.preventDefault(); return; }
      if (ev.target.closest('#hl-popover, .hl-panel-overlay, mark.hl')) return;
    }
    hideHlToolbar();
    closeAnnoPopover();
  });
  window.addEventListener('scroll', function() { hideHlToolbar(); }, true);
  document.addEventListener('keydown', function(ev) {
    if (ev.key === 'Escape') { hideHlToolbar(); closeAnnoPopover(); closeAnnoPanel(); }
  });
  document.addEventListener('click', function(ev) {
    const t = ev.target;
    if (!t || !t.closest) return;
    const sw = t.closest('[data-hl-color]');
    if (sw) { ev.preventDefault(); createAnnotationFromSelection(sw.getAttribute('data-hl-color')); return; }
    const mk = t.closest('mark.hl');
    if (mk) { ev.preventDefault(); openAnnoPopover(mk.getAttribute('data-anno-id'), mk); return; }
  });

  // Boot
  // Migrasi 31 Des: Sheets bukan lagi sumber status/kpi/streak — bersihkan sisa data tracker.
  if (state.syncedModules || state.kpiOverride) {
    state.syncedModules = null;
    state.kpiOverride = null;
    saveState();
  }
  applyTheme();
  loadStatuteIndex();
  handleRouteChange();
  if (navigator.onLine !== false) {
    const startPrefetch = function() { setTimeout(prefetchReadyUnits, 2500); };
    if (window.requestIdleCallback) window.requestIdleCallback(startPrefetch, { timeout: 6000 });
    else startPrefetch();
  }
})();
