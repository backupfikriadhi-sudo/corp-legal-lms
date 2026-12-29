/**
 * ============================================================================
 * CORPORATE LEGAL & COMPLIANCE LMS — GOOGLE APPS SCRIPT BRIDGE (Code.gs)
 * ============================================================================
 * Arsitektur: Single Source of Truth (Google Sheets Akun Utama <-> GitHub Pages LMS)
 * Fitur Utama:
 * 1. GET  (?action=ping | ?action=sync)
 *    - Menarik seluruh 220 baris Master_Silabus secara live
 *    - Membaca Referensi dropdown & menghitung Study Streak (WIB / Asia/Jakarta)
 *    - Mengembalikan metrik KPI & 25 log belajar terbaru
 * 2. POST (Content-Type: text/plain;charset=utf-8 — bebas CORS preflight)
 *    - action: "complete_unit" -> Update Status Master_Silabus + Append Log_Harian
 *    - action: "log_session"   -> Catat sesi Focus Timer + auto-set "Sedang Dipelajari"
 *    - action: "update_status" -> Ubah status unit (Target Minggu Ini / Perlu Review / dll.)
 *
 * Perlindungan Formula:
 * - Tidak pernah menimpa sel yang berisi rumus (COUNTIFS/SUMIFS/MAXIFS) di Master_Silabus.
 * - Menggunakan teks kanonis Modul & Sub-Materi langsung dari Master_Silabus agar
 *   rumus agregasi otomatis di Spreadsheet selalu cocok 100%.
 * - Menggunakan LockService untuk mencegah tabrakan penulisan antar-perangkat.
 * ============================================================================
 */

const CONFIG = {
  // GANTI token ini dengan string acak yang kuat (minimal 24 karakter),
  // ATAU simpan di Project Settings -> Script Properties dengan key: LMS_API_TOKEN
  // (Script Properties diprioritaskan jika diisi).
  FALLBACK_SECRET_TOKEN: 'GANTI-DENGAN-TOKEN-RAHASIA-ANDA-MIN-24-KARAKTER',

  TIMEZONE: 'Asia/Jakarta',
  SHEET_SILABUS: 'Master_Silabus',
  SHEET_LOG: 'Log_Harian',
  SHEET_REFERENSI: 'Referensi',
  RECENT_LOG_LIMIT: 25
};

/**
 * Mengambil token aktif (prioritas: Script Properties -> FALLBACK_SECRET_TOKEN).
 */
function getActiveToken_() {
  const propToken = PropertiesService.getScriptProperties().getProperty('LMS_API_TOKEN');
  if (propToken && propToken.trim().length > 0) {
    return propToken.trim();
  }
  return CONFIG.FALLBACK_SECRET_TOKEN;
}

/**
 * Validasi token keamanan (constant-time-like comparison sederhana).
 */
function isValidToken_(incomingToken) {
  const expected = getActiveToken_();
  if (!expected || expected === 'GANTI-DENGAN-TOKEN-RAHASIA-ANDA-MIN-24-KARAKTER') {
    return false; // Paksa pengguna mengganti token default demi keamanan
  }
  if (!incomingToken || typeof incomingToken !== 'string') return false;
  const a = incomingToken.trim();
  if (a.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Helper: Buat respons JSON standar.
 */
function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * ============================================================================
 * ENDPOINT GET: Ping & Live Sync 220 Unit Silabus + Log + Streak
 * ============================================================================
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const token = params.token || '';
    const action = (params.action || 'sync').toLowerCase();

    if (!isValidToken_(token)) {
      return jsonResponse_({
        ok: false,
        code: 401,
        error: 'Token tidak valid atau masih menggunakan token default. Periksa pengaturan token di Apps Script dan LMS.'
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === 'ping') {
      const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
      const totalRows = silabusSheet ? Math.max(0, countNonEmptyCodes_(silabusSheet)) : 0;
      return jsonResponse_({
        ok: true,
        action: 'ping',
        spreadsheetName: ss.getName(),
        totalUnits: totalRows,
        timezone: CONFIG.TIMEZONE,
        timestamp: new Date().toISOString()
      });
    }

    // Default: action === 'sync'
    const syncData = buildFullSyncPayload_(ss);
    return jsonResponse_(syncData);

  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: 500,
      error: 'Server error (doGet): ' + (err && err.message ? err.message : String(err))
    });
  }
}

/**
 * ============================================================================
 * ENDPOINT POST: Complete Unit (Gate 2 Kunci), Log Session, Update Status
 * Catatan CORS: Frontend WAJIB mengirim Content-Type: text/plain;charset=utf-8
 * ============================================================================
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, code: 400, error: 'Body POST kosong.' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, code: 400, error: 'Format JSON tidak valid.' });
    }

    if (!isValidToken_(payload.token)) {
      return jsonResponse_({
        ok: false,
        code: 401,
        error: 'Token POST tidak valid atau masih default.'
      });
    }

    // Kunci eksekusi maksimal 15 detik agar aman dari race condition
    if (!lock.tryLock(15000)) {
      return jsonResponse_({
        ok: false,
        code: 429,
        error: 'Spreadsheet sedang diproses sesi lain. Coba klik Sync beberapa detik lagi.'
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = (payload.action || '').toLowerCase();
    let result;

    if (action === 'complete_unit') {
      result = handleCompleteUnit_(ss, payload);
    } else if (action === 'log_session') {
      result = handleLogSession_(ss, payload);
    } else if (action === 'update_status') {
      result = handleUpdateStatus_(ss, payload);
    } else {
      return jsonResponse_({
        ok: false,
        code: 400,
        error: 'Action POST tidak dikenal: ' + action
      });
    }

    // Paksa Spreadsheet menghitung ulang seluruh rumus COUNTIFS/SUMIFS/MAXIFS
    SpreadsheetApp.flush();

    // Lampirkan snapshot KPI & streak terbaru agar UI langsung terbarui tanpa fetch ulang
    const freshSync = buildFullSyncPayload_(ss);
    return jsonResponse_({
      ok: true,
      action: action,
      result: result,
      sync: {
        kpi: freshSync.kpi,
        streak: freshSync.streak,
        modules: freshSync.modules,
        updatedUnit: findUnitInList_(freshSync.units, payload.code)
      }
    });

  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: 500,
      error: 'Server error (doPost): ' + (err && err.message ? err.message : String(err))
    });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/**
 * ============================================================================
 * HANDLER OPERASI TULIS
 * ============================================================================
 */

/**
 * Menandai unit selesai (lolos Completion Gate 2 Kunci) & menulis baris Log_Harian.
 */
function handleCompleteUnit_(ss, payload) {
  const code = String(payload.code || '').trim().toUpperCase();
  if (!code) throw new Error('Parameter "code" wajib diisi (misal: M1-03).');

  const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
  const logSheet = ss.getSheetByName(CONFIG.SHEET_LOG);
  if (!silabusSheet || !logSheet) {
    throw new Error('Sheet Master_Silabus atau Log_Harian tidak ditemukan.');
  }

  const unitRow = findSilabusRowByCode_(silabusSheet, code);
  if (!unitRow) {
    throw new Error('Kode unit "' + code + '" tidak ditemukan di Master_Silabus.');
  }

  const refOptions = readReferensi_(ss);
  const todayStr = payload.date ? normalizeDateStr_(payload.date) : getTodayWibStr_();
  const targetStatus = sanitizeFromList_(payload.status || 'Selesai', refOptions.statuses, 'Selesai');
  const activity = sanitizeFromList_(payload.activity || 'Bedah Kasus / Putusan', refOptions.activities, 'Bedah Kasus / Putusan');
  const comprehension = sanitizeFromList_(payload.comprehension || '4 - Paham Baik', refOptions.comprehensionScales, '4 - Paham Baik');
  const durationMinutes = Math.max(0, Math.round(Number(payload.durationMinutes || 0)));

  // Susun catatan kunci dengan stempel skor kuis Gate jika dikirim
  let notes = String(payload.notes || '').trim();
  if (payload.quizScore !== undefined && payload.quizScore !== null && payload.quizScore !== '') {
    const scoreTag = '[Gate Lulus: Kuis ' + payload.quizScore + '%]';
    if (notes.indexOf(scoreTag) === -1) {
      notes = notes ? (scoreTag + ' ' + notes) : scoreTag;
    }
  }
  const portfolioLink = String(payload.portfolioLink || '').trim();

  // 1. Update Status di Master_Silabus (Kolom E = 5)
  silabusSheet.getRange(unitRow.rowIndex, 5).setValue(targetStatus);

  // 2. Opsional: Update Link Workspace di Kolom J (= 10) jika diberikan & masih kosong
  if (payload.workspaceUrl) {
    const wsCell = silabusSheet.getRange(unitRow.rowIndex, 10);
    if (!String(wsCell.getValue() || '').trim()) {
      wsCell.setValue(String(payload.workspaceUrl).trim());
    }
  }

  // 3. Tambah baris baru ke Log_Harian memakai teks kanonis Modul & Sub-Materi
  const logRowIdx = appendLogRowSafe_(logSheet, [
    todayStr,
    unitRow.canonicalModule,
    unitRow.canonicalTitle,
    activity,
    durationMinutes,
    comprehension,
    notes,
    portfolioLink
  ]);

  // 4. Fallback cerdas: Hanya update Kolom F/G/H jika sel BUKAN formula
  updateManualFallbackMetrics_(silabusSheet, unitRow.rowIndex, durationMinutes, todayStr);

  return {
    code: code,
    silabusRow: unitRow.rowIndex,
    logRow: logRowIdx,
    statusSet: targetStatus,
    loggedDate: todayStr,
    durationMinutes: durationMinutes
  };
}

/**
 * Mencatat sesi belajar sementara (misal setelah Focus Timer selesai) tanpa menandai Selesai.
 */
function handleLogSession_(ss, payload) {
  const code = String(payload.code || '').trim().toUpperCase();
  if (!code) throw new Error('Parameter "code" wajib diisi.');

  const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
  const logSheet = ss.getSheetByName(CONFIG.SHEET_LOG);
  if (!silabusSheet || !logSheet) {
    throw new Error('Sheet Master_Silabus atau Log_Harian tidak ditemukan.');
  }

  const unitRow = findSilabusRowByCode_(silabusSheet, code);
  if (!unitRow) {
    throw new Error('Kode unit "' + code + '" tidak ditemukan di Master_Silabus.');
  }

  const refOptions = readReferensi_(ss);
  const todayStr = payload.date ? normalizeDateStr_(payload.date) : getTodayWibStr_();
  const activity = sanitizeFromList_(payload.activity || 'Membaca Regulasi / Doktrin', refOptions.activities, 'Membaca Regulasi / Doktrin');
  const comprehension = payload.comprehension
    ? sanitizeFromList_(payload.comprehension, refOptions.comprehensionScales, '3 - Cukup Paham')
    : '';
  const durationMinutes = Math.max(0, Math.round(Number(payload.durationMinutes || 0)));
  const notes = String(payload.notes || '').trim();
  const portfolioLink = String(payload.portfolioLink || '').trim();

  // Jika masih Backlog / Target Minggu Ini, otomatis naikkan ke Sedang Dipelajari
  const currentStatus = String(unitRow.status || '').trim();
  let newStatus = currentStatus;
  if (currentStatus === '' || currentStatus === 'Backlog' || currentStatus === 'Target Minggu Ini') {
    newStatus = 'Sedang Dipelajari';
    silabusSheet.getRange(unitRow.rowIndex, 5).setValue(newStatus);
  }

  const logRowIdx = appendLogRowSafe_(logSheet, [
    todayStr,
    unitRow.canonicalModule,
    unitRow.canonicalTitle,
    activity,
    durationMinutes,
    comprehension,
    notes,
    portfolioLink
  ]);

  updateManualFallbackMetrics_(silabusSheet, unitRow.rowIndex, durationMinutes, todayStr);

  return {
    code: code,
    silabusRow: unitRow.rowIndex,
    logRow: logRowIdx,
    status: newStatus,
    loggedDate: todayStr,
    durationMinutes: durationMinutes
  };
}

/**
 * Mengubah status unit secara langsung (misal: Target Minggu Ini, Perlu Review, Backlog).
 */
function handleUpdateStatus_(ss, payload) {
  const code = String(payload.code || '').trim().toUpperCase();
  if (!code) throw new Error('Parameter "code" wajib diisi.');

  const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
  if (!silabusSheet) throw new Error('Sheet Master_Silabus tidak ditemukan.');

  const unitRow = findSilabusRowByCode_(silabusSheet, code);
  if (!unitRow) throw new Error('Kode unit "' + code + '" tidak ditemukan.');

  const refOptions = readReferensi_(ss);
  const nextStatus = sanitizeFromList_(payload.status, refOptions.statuses, null);
  if (!nextStatus) {
    throw new Error('Status "' + payload.status + '" tidak ada dalam daftar Referensi.');
  }

  silabusSheet.getRange(unitRow.rowIndex, 5).setValue(nextStatus);

  return {
    code: code,
    silabusRow: unitRow.rowIndex,
    previousStatus: unitRow.status,
    newStatus: nextStatus
  };
}

/**
 * ============================================================================
 * PEMBANGUN PAYLOAD SYNC (BACA 220 UNIT, LOG HARIAN, STREAK, REFERENSI)
 * ============================================================================
 */
function buildFullSyncPayload_(ss) {
  const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
  const logSheet = ss.getSheetByName(CONFIG.SHEET_LOG);
  if (!silabusSheet) throw new Error('Sheet Master_Silabus tidak ditemukan.');

  const lastRow = silabusSheet.getLastRow();
  const units = [];
  const moduleMap = {};

  let completedCount = 0;
  let inProgressCount = 0;
  let targetWeekCount = 0;
  let reviewCount = 0;
  let backlogCount = 0;
  let totalMinutesFromSilabus = 0;

  if (lastRow >= 2) {
    const values = silabusSheet.getRange(2, 1, lastRow - 1, 10).getValues();
    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      const code = String(row[0] || '').trim();
      if (!code) continue; // Lewati baris kosong

      const moduleName = String(row[1] || '').trim();
      const title = String(row[2] || '').trim();
      const target = String(row[3] || '').trim();
      const status = String(row[4] || 'Backlog').trim() || 'Backlog';
      const sessions = Number(row[5]) || 0;
      const minutes = Number(row[6]) || 0;
      const lastStudied = normalizeDateStr_(row[7]);
      const materialLink = String(row[8] || '').trim();
      const workspaceLink = String(row[9] || '').trim();
      const moduleNum = parseModuleNumber_(moduleName, code);

      units.push({
        code: code,
        moduleNum: moduleNum,
        module: moduleName,
        title: title,
        target: target,
        status: status,
        sessions: sessions,
        minutes: minutes,
        lastStudied: lastStudied,
        materialLink: materialLink,
        workspaceLink: workspaceLink
      });

      if (status === 'Selesai') completedCount++;
      else if (status === 'Sedang Dipelajari') inProgressCount++;
      else if (status === 'Target Minggu Ini') targetWeekCount++;
      else if (status === 'Perlu Review') reviewCount++;
      else backlogCount++;

      totalMinutesFromSilabus += minutes;

      if (!moduleMap[moduleNum]) {
        moduleMap[moduleNum] = {
          id: moduleNum,
          name: moduleName,
          totalUnits: 0,
          completedUnits: 0,
          inProgressUnits: 0,
          targetWeekUnits: 0,
          totalMinutes: 0
        };
      }
      moduleMap[moduleNum].totalUnits++;
      if (status === 'Selesai') moduleMap[moduleNum].completedUnits++;
      if (status === 'Sedang Dipelajari') moduleMap[moduleNum].inProgressUnits++;
      if (status === 'Target Minggu Ini') moduleMap[moduleNum].targetWeekUnits++;
      moduleMap[moduleNum].totalMinutes += minutes;
    }
  }

  // Baca Log_Harian untuk streak, total sesi, total menit akurat, & riwayat terbaru
  const logStats = readLogHarianStats_(logSheet);
  const referensi = readReferensi_(ss);

  // Susun array ringkasan 8 modul terurut
  const modules = Object.keys(moduleMap)
    .map(function(k) { return Number(k); })
    .sort(function(a, b) { return a - b; })
    .map(function(id) {
      const m = moduleMap[id];
      const pct = m.totalUnits > 0 ? Number(((m.completedUnits / m.totalUnits) * 100).toFixed(1)) : 0;
      let modStatus = 'Belum Mulai';
      if (m.totalUnits > 0 && m.completedUnits === m.totalUnits) modStatus = 'Selesai';
      else if (m.completedUnits > 0 || m.inProgressUnits > 0 || m.totalMinutes > 0) modStatus = 'Sedang Dipelajari';

      return {
        id: m.id,
        name: m.name,
        totalUnits: m.totalUnits,
        completedUnits: m.completedUnits,
        remainingUnits: Math.max(0, m.totalUnits - m.completedUnits),
        inProgressUnits: m.inProgressUnits,
        targetWeekUnits: m.targetWeekUnits,
        progressPct: pct,
        totalMinutes: m.totalMinutes,
        totalHours: Number((m.totalMinutes / 60).toFixed(1)),
        status: modStatus
      };
    });

  const totalUnits = units.length;
  const effectiveTotalMinutes = Math.max(totalMinutesFromSilabus, logStats.totalMinutes);
  const progressPct = totalUnits > 0 ? Number(((completedCount / totalUnits) * 100).toFixed(1)) : 0;

  return {
    ok: true,
    action: 'sync',
    spreadsheetName: ss.getName(),
    syncedAt: new Date().toISOString(),
    kpi: {
      totalUnits: totalUnits,
      completedUnits: completedCount,
      inProgressUnits: inProgressCount,
      targetWeekUnits: targetWeekCount,
      activeFocusUnits: inProgressCount + targetWeekCount,
      reviewUnits: reviewCount,
      backlogUnits: backlogCount,
      progressPct: progressPct,
      totalSessions: logStats.totalSessions,
      totalMinutes: effectiveTotalMinutes,
      totalHours: Number((effectiveTotalMinutes / 60).toFixed(1))
    },
    streak: logStats.streak,
    modules: modules,
    units: units,
    recentLogs: logStats.recentLogs,
    referensi: referensi
  };
}

/**
 * Membaca Log_Harian dan menghitung Study Streak (WIB) serta distribusi sesi.
 */
function readLogHarianStats_(logSheet) {
  const empty = {
    totalSessions: 0,
    totalMinutes: 0,
    streak: { currentDays: 0, longestDays: 0, studiedToday: false, lastStudyDate: '' },
    recentLogs: []
  };
  if (!logSheet) return empty;

  const lastRow = logSheet.getLastRow();
  if (lastRow < 2) return empty;

  const values = logSheet.getRange(2, 1, lastRow - 1, 8).getValues();
  const logs = [];
  const activeDatesSet = {};
  let totalMinutes = 0;

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const dateStr = normalizeDateStr_(row[0]);
    const modName = String(row[1] || '').trim();
    const subMateri = String(row[2] || '').trim();

    if (!dateStr && !modName && !subMateri) continue;

    const activity = String(row[3] || '').trim();
    const minutes = Number(row[4]) || 0;
    const comprehension = String(row[5] || '').trim();
    const notes = String(row[6] || '').trim();
    const link = String(row[7] || '').trim();

    totalMinutes += minutes;
    if (dateStr) activeDatesSet[dateStr] = true;

    logs.push({
      row: i + 2,
      date: dateStr,
      module: modName,
      subMateri: subMateri,
      activity: activity,
      minutes: minutes,
      comprehension: comprehension,
      notes: notes,
      link: link
    });
  }

  const streak = computeStudyStreak_(Object.keys(activeDatesSet));
  const recentLogs = logs.slice(-CONFIG.RECENT_LOG_LIMIT).reverse();

  return {
    totalSessions: logs.length,
    totalMinutes: totalMinutes,
    streak: streak,
    recentLogs: recentLogs
  };
}

/**
 * Menghitung streak harian berturut-turut berdasarkan tanggal unik (YYYY-MM-DD) di zona WIB.
 */
function computeStudyStreak_(dateList) {
  if (!dateList || dateList.length === 0) {
    return { currentDays: 0, longestDays: 0, studiedToday: false, lastStudyDate: '' };
  }

  const sorted = dateList.filter(Boolean).sort(); // Ascending YYYY-MM-DD
  const dateSet = {};
  sorted.forEach(function(d) { dateSet[d] = true; });

  const todayStr = getTodayWibStr_();
  const yesterdayStr = shiftDateStr_(todayStr, -1);
  const studiedToday = Boolean(dateSet[todayStr]);
  const lastStudyDate = sorted[sorted.length - 1];

  // Hitung longest streak
  let longest = 1;
  let running = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (diffDaysStr_(sorted[i - 1], sorted[i]) === 1) {
      running++;
      if (running > longest) longest = running;
    } else {
      running = 1;
    }
  }

  // Hitung current streak (aktif jika belajar hari ini ATAU kemarin)
  let current = 0;
  let cursor = studiedToday ? todayStr : (dateSet[yesterdayStr] ? yesterdayStr : null);
  while (cursor && dateSet[cursor]) {
    current++;
    cursor = shiftDateStr_(cursor, -1);
  }

  return {
    currentDays: current,
    longestDays: longest,
    studiedToday: studiedToday,
    lastStudyDate: lastStudyDate
  };
}

/**
 * Membaca daftar opsi dropdown dari tab Referensi.
 */
function readReferensi_(ss) {
  const fallback = {
    activities: [
      'Membaca Regulasi / Doktrin',
      'Bedah Kasus / Putusan',
      'Praktik Drafting / Audit',
      'Active Recall / Glosarium',
      'Review / Evaluasi',
      'Lainnya'
    ],
    statuses: [
      'Selesai',
      'Sedang Dipelajari',
      'Target Minggu Ini',
      'Perlu Review',
      'Backlog'
    ],
    comprehensionScales: [
      '1 - Belum Paham',
      '2 - Paham Sebagian',
      '3 - Cukup Paham',
      '4 - Paham Baik',
      '5 - Sangat Paham / Siap Praktik'
    ]
  };

  const refSheet = ss.getSheetByName(CONFIG.SHEET_REFERENSI);
  if (!refSheet) return fallback;

  const lastRow = refSheet.getLastRow();
  if (lastRow < 2) return fallback;

  const vals = refSheet.getRange(2, 1, lastRow - 1, 3).getValues();
  const activities = [];
  const statuses = [];
  const scales = [];

  vals.forEach(function(r) {
    if (String(r[0] || '').trim()) activities.push(String(r[0]).trim());
    if (String(r[1] || '').trim()) statuses.push(String(r[1]).trim());
    if (String(r[2] || '').trim()) scales.push(String(r[2]).trim());
  });

  return {
    activities: activities.length ? activities : fallback.activities,
    statuses: statuses.length ? statuses : fallback.statuses,
    comprehensionScales: scales.length ? scales : fallback.comprehensionScales
  };
}

/**
 * ============================================================================
 * UTILITAS INTERNAL (SAFE APPEND, ANTI-OVERWRITE FORMULA, PARSER TANGGAL)
 * ============================================================================
 */

function findSilabusRowByCode_(sheet, targetCode) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const vals = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  for (let i = 0; i < vals.length; i++) {
    const code = String(vals[i][0] || '').trim().toUpperCase();
    if (code === targetCode) {
      return {
        rowIndex: i + 2,
        code: code,
        canonicalModule: String(vals[i][1] || '').trim(),
        canonicalTitle: String(vals[i][2] || '').trim(),
        target: String(vals[i][3] || '').trim(),
        status: String(vals[i][4] || '').trim()
      };
    }
  }
  return null;
}

/**
 * Menulis ke baris kosong pertama di Log_Harian tanpa merusak DataValidation baris 2..200.
 */
function appendLogRowSafe_(logSheet, rowValues) {
  const maxCheck = Math.max(logSheet.getLastRow(), 2);
  const colValues = logSheet.getRange(2, 1, maxCheck - 1, 3).getValues();
  let targetRow = maxCheck + 1;

  for (let i = 0; i < colValues.length; i++) {
    const isEmpty = !String(colValues[i][0] || '').trim() &&
                    !String(colValues[i][1] || '').trim() &&
                    !String(colValues[i][2] || '').trim();
    if (isEmpty) {
      targetRow = i + 2;
      break;
    }
  }

  logSheet.getRange(targetRow, 1, 1, rowValues.length).setValues([rowValues]);
  return targetRow;
}

/**
 * Hanya mengupdate Kolom F (Jumlah Sesi), G (Total Menit), H (Terakhir Dipelajari)
 * apabila sel tersebut TIDAK memiliki formula bawaan.
 */
function updateManualFallbackMetrics_(silabusSheet, rowIndex, addedMinutes, dateStr) {
  const range = silabusSheet.getRange(rowIndex, 6, 1, 3);
  const formulas = range.getFormulas()[0];
  const values = range.getValues()[0];

  if (!formulas[0]) {
    silabusSheet.getRange(rowIndex, 6).setValue((Number(values[0]) || 0) + 1);
  }
  if (!formulas[1]) {
    silabusSheet.getRange(rowIndex, 7).setValue((Number(values[1]) || 0) + addedMinutes);
  }
  if (!formulas[2]) {
    silabusSheet.getRange(rowIndex, 8).setValue(dateStr);
  }
}

function countNonEmptyCodes_(silabusSheet) {
  const lastRow = silabusSheet.getLastRow();
  if (lastRow < 2) return 0;
  const vals = silabusSheet.getRange(2, 1, lastRow - 1, 1).getValues();
  let count = 0;
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim()) count++;
  }
  return count;
}

function parseModuleNumber_(moduleName, code) {
  const m1 = String(moduleName || '').match(/Modul\s+(\d+)/i);
  if (m1) return Number(m1[1]);
  const m2 = String(code || '').match(/^M(\d+)/i);
  if (m2) return Number(m2[1]);
  return 0;
}

function normalizeDateStr_(val) {
  if (!val || val === '-') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  // Tangani format YYYY/MM/DD maupun YYYY-MM-DD
  const match = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (match) {
    const y = match[1];
    const m = ('0' + match[2]).slice(-2);
    const d = ('0' + match[3]).slice(-2);
    return y + '-' + m + '-' + d;
  }
  return '';
}

function getTodayWibStr_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function shiftDateStr_(dateStr, deltaDays) {
  const parts = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = dt.getUTCFullYear();
  const m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
  const d = ('0' + dt.getUTCDate()).slice(-2);
  return y + '-' + m + '-' + d;
}

function diffDaysStr_(dateA, dateB) {
  const a = dateA.split('-').map(Number);
  const b = dateB.split('-').map(Number);
  const tA = Date.UTC(a[0], a[1] - 1, a[2]);
  const tB = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((tB - tA) / 86400000);
}

function sanitizeFromList_(val, allowedList, fallbackVal) {
  const v = String(val || '').trim();
  if (allowedList && allowedList.indexOf(v) !== -1) return v;
  return fallbackVal;
}

function findUnitInList_(units, code) {
  const target = String(code || '').trim().toUpperCase();
  for (let i = 0; i < units.length; i++) {
    if (units[i].code.toUpperCase() === target) return units[i];
  }
  return null;
}

/**
 * ============================================================================
 * FUNGSI BANTU SETUP (JALANKAN SEKALI DI EDITOR APPS SCRIPT)
 * ============================================================================
 */

/**
 * Jalankan fungsi ini 1x dari toolbar Apps Script untuk membuat Secret Token acak
 * dan menyimpannya otomatis ke Script Properties (aman, tidak perlu hardcode).
 */
function setupGenerateAndSaveToken() {
  const raw = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  const token = 'CLMS-' + raw.toUpperCase();
  PropertiesService.getScriptProperties().setProperty('LMS_API_TOKEN', token);
  Logger.log('=======================================================');
  Logger.log('TOKEN BERHASIL DIBUAT & DISIMPAN DI SCRIPT PROPERTIES:');
  Logger.log(token);
  Logger.log('Salin token di atas ke Settings -> Google Sheets di Web LMS.');
  Logger.log('=======================================================');
  return token;
}

/**
 * Jalankan fungsi ini untuk uji diagnostik cepat di Editor Apps Script sebelum Deploy.
 */
function testDiagnostikSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const payload = buildFullSyncPayload_(ss);
  const silabusSheet = ss.getSheetByName(CONFIG.SHEET_SILABUS);
  const fghFormulas = silabusSheet.getRange(2, 6, 1, 3).getFormulas()[0];

  Logger.log('Spreadsheet : ' + payload.spreadsheetName);
  Logger.log('Total Unit  : ' + payload.kpi.totalUnits);
  Logger.log('Selesai     : ' + payload.kpi.completedUnits);
  Logger.log('Total Jam   : ' + payload.kpi.totalHours);
  Logger.log('Streak Aktif: ' + payload.streak.currentDays + ' hari (Terpanjang: ' + payload.streak.longestDays + ')');
  Logger.log('Formula F/G/H Baris 2: ' + JSON.stringify(fghFormulas));
  Logger.log('Token Aktif Terpasang? ' + (getActiveToken_() !== 'GANTI-DENGAN-TOKEN-RAHASIA-ANDA-MIN-24-KARAKTER'));
}
