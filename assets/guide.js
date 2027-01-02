/* ============================================================================
 * ONBOARDING — panduan "Cara Pakai" untuk pengunjung baru
 * assets/guide.js — dimuat setelah assets/app.js (sebelum modul cloud.js).
 * Tampil otomatis sekali bila belum pernah selesai; bisa dibuka ulang via tombol "?".
 * ============================================================================ */
(function () {
  'use strict';
  var KEY = 'clms_guide_v1_done';

  function isDone() { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } }
  function markDone() { try { localStorage.setItem(KEY, '1'); } catch (e) {} }

  // Pengunjung lama (sudah punya progres atau kredensial Sheets) tidak diganggu panduan.
  function hasHistory() {
    try {
      var raw = localStorage.getItem('clms_state_v2');
      if (!raw) return false;
      var st = JSON.parse(raw);
      if (st && st.settings && (st.settings.sheetsUrl || st.settings.sheetsToken)) return true;
      var up = (st && st.unitProgress) || {};
      var codes = Object.keys(up);
      for (var i = 0; i < codes.length; i++) {
        var u = up[codes[i]] || {};
        if (u.quizSubmitted || u.completedGate || (Array.isArray(u.visitedTabs) && u.visitedTabs.some(function (t) { return t !== 'dialektis'; }))) return true;
      }
      var units = (st && st.units) || [];
      for (var j = 0; j < units.length; j++) {
        if (units[j] && (Number(units[j].minutes) > 0 || units[j].status === 'Selesai')) return true;
      }
      return false;
    } catch (e) { return false; }
  }

  var STEPS = [
    {
      tag: 'Langkah 1 dari 5',
      title: 'Selamat datang di Corporate Legal & Compliance LMS',
      html:
        '<p>Ini ruang belajar mandiri untuk hukum korporasi dan kepatuhan (corporate legal &amp; compliance), ' +
        'disusun dalam <strong>8 modul</strong> dan total <strong>220 sub-materi</strong>. Materi yang sudah tersedia ' +
        'bisa langsung dipelajari lewat menu beranda; yang belum siap akan bertanda <em>Coming Soon</em>.</p>' +
        '<p>Semua penjelasan di panduan ini pendek. Setelah lima langkah, kamu bisa langsung mulai belajar.</p>'
    },
    {
      tag: 'Langkah 2 dari 5',
      title: 'Cara belajar: empat tab di setiap unit',
      html:
        '<p>Setiap sub-materi dibuka di <strong>ruang kerja (workspace)</strong> dengan empat tab:</p>' +
        '<ul>' +
          '<li><strong>01 Dialektis</strong> — inti materi: tesis, antitesis, dan sintesisnya.</li>' +
          '<li><strong>02 Alur &amp; Tenggat</strong> — urutan langkah dan radar tenggat beserta pasalnya.</li>' +
          '<li><strong>03 Audit &amp; Glosarium</strong> — matriks risiko, blind spot, putusan, dan kartu istilah.</li>' +
          '<li><strong>04 Uji Kritis &amp; Gate</strong> — dua kunci kelulusan (dijelaskan di langkah berikut).</li>' +
        '</ul>' +
        '<p>Buka sub-materi dari daftar modul, lalu baca berurutan. Klik kartu bertanda <em>TESIS / ANTITESIS / SINTESIS</em> untuk membukanya.</p>'
    },
    {
      tag: 'Langkah 3 dari 5',
      title: 'Dua kunci untuk menyelesaikan satu unit',
      html:
        '<p>Di tab <strong>04 Uji Kritis &amp; Gate</strong>, unit dinyatakan selesai bila dua kunci terbuka:</p>' +
        '<ul>' +
          '<li><strong>Kunci 1 — Kuis Presisi.</strong> Kerjakan 10 soal pilihan ganda lalu klik <em>Nilai Jawaban Kuis</em>. ' +
          'Lulus bila skor <strong>≥80</strong> (minimal 8 benar). Boleh diulang.</li>' +
          '<li><strong>Kunci 2 — Uji Kritis.</strong> Jawab tiga pertanyaan studi kasus di rubrik empat kolom ' +
          '(dasar hukum, fakta kunci, benturan norma/risiko, langkah mitigasi), lalu klik <em>Nilai dengan AI (Gemini)</em>: ' +
          'penilaian kritis Gemini langsung muncul di halaman dan Kunci 2 terbuka. Bila kuota AI gratis sedang penuh, ' +
          'pakai tombol <em>Salin Paket Evaluasi Red-Team &amp; Buka Gemini</em> lalu tempel tautan hasilnya di kolom ' +
          '<em>Tautan Hasil Evaluasi</em>. Langkah lengkap kedua jalur ada di panel <em>Panduan Uji Kritis</em> di tab 04.</li>' +
        '</ul>' +
        '<p>Kalau dua kunci terbuka, tombol <strong>Tandai Unit Selesai</strong> aktif. Setelah ditandai, status unit menjadi ' +
        '<strong>Selesai</strong> dan durasi belajarnya mulai dihitung ke rekap jam di beranda.</p>'
    },
    {
      tag: 'Langkah 4 dari 5',
      title: 'Akunmu menyimpan progres — tapi tidak wajib',
      html:
        '<p>Kamu bisa belajar <strong>tanpa akun</strong>; progres tersimpan di browser ini saja.</p>' +
        '<p>Agar progres tersimpan dan bisa dilanjutkan dari perangkat lain, buat akun lewat tombol <strong>Masuk</strong> ' +
        'di pojok kanan atas: cukup <strong>email</strong> dan <strong>password</strong> (minimal 6 karakter). ' +
        'Kami mengirim email verifikasi dari Firebase (Google); kalau lupa password, tautan <strong>Lupa password?</strong> ' +
        'di layar masuk akan mengirim link reset ke emailmu. Kamu juga bisa mengisi nama panggilan untuk sapaan di beranda.</p>' +
        '<p><strong>Penting:</strong> pakai email yang benar-benar kamu miliki — link verifikasi dan reset password hanya dikirim ke sana.</p>'
    },
    {
      tag: 'Langkah 5 dari 5',
      title: 'Siap mulai',
      html:
        '<p>Alurnya singkat: pilih unit di beranda → pelajari empat tab → buka Kunci 1 dan Kunci 2 → tandai Selesai.</p>' +
        '<p>Kamu bisa membuka panduan ini lagi kapan pun lewat tombol <strong>?</strong> di pojok kanan atas, tepat di samping tombol akun.</p>' +
        '<p>Tekan <strong>Mulai Belajar</strong> untuk menutup panduan ini dan memulai.</p>'
    }
  ];

  var step = 0;
  var overlay = null;

  function injectStyles() {
    var css =
      '#lms-guide-overlay{position:fixed;inset:0;z-index:9500;background:rgba(6,9,15,.82);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit}' +
      '#lms-guide-overlay.lms-hidden{display:none}' +
      '.lms-guide-card{width:100%;max-width:600px;max-height:92vh;overflow:auto;background:#151b26;color:#e5e9f0;border:1px solid #2a3242;border-radius:16px;padding:24px 26px 20px;box-shadow:0 24px 60px rgba(0,0,0,.55)}' +
      '.lms-guide-tag{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#7f8ea8;font-weight:700}' +
      '.lms-guide-card h2{margin:6px 0 12px;font-size:20px;line-height:1.3}' +
      '.lms-guide-card p,.lms-guide-card li{font-size:14px;line-height:1.65;color:#c9d2e2}' +
      '.lms-guide-card p{margin:0 0 10px}' +
      '.lms-guide-card ul{margin:0 0 12px;padding-left:20px}' +
      '.lms-guide-card li{margin-bottom:6px}' +
      '.lms-guide-card strong{color:#f1f5fb}' +
      '.lms-guide-dots{display:flex;gap:6px;margin:16px 0 14px}' +
      '.lms-guide-dots span{flex:1;height:4px;border-radius:99px;background:#2a3242}' +
      '.lms-guide-dots span.lms-on{background:#4c7dff}' +
      '.lms-guide-actions{display:flex;justify-content:space-between;align-items:center;gap:10px}' +
      '.lms-guide-btn{border-radius:10px;padding:11px 18px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid #33415a;background:transparent;color:#c8d1e0}' +
      '.lms-guide-btn.lms-primary{background:#3b6ef5;border-color:#3b6ef5;color:#fff}' +
      '.lms-guide-btn:disabled{opacity:.4;cursor:default}' +
      'body.lms-guide-lock{overflow:hidden}' +
      '@media (max-width:480px){.lms-guide-card{padding:18px 16px 16px}.lms-guide-card h2{font-size:17.5px}.lms-guide-card p,.lms-guide-card li{font-size:13.5px}}';
    var st = document.createElement('style');
    st.id = 'lms-guide-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  function renderStep() {
    if (!overlay) return;
    var s = STEPS[step];
    var dots = '';
    for (var i = 0; i < STEPS.length; i++) dots += '<span class="' + (i === step ? 'lms-on' : '') + '"></span>';
    var last = step === STEPS.length - 1;
    overlay.innerHTML =
      '<div class="lms-guide-card" role="dialog" aria-modal="true" aria-label="Panduan cara pakai">' +
        '<div class="lms-guide-tag">' + s.tag + '</div>' +
        '<h2>' + s.title + '</h2>' +
        s.html +
        '<div class="lms-guide-dots">' + dots + '</div>' +
        '<div class="lms-guide-actions">' +
          '<button type="button" class="lms-guide-btn" id="lms-guide-prev"' + (step === 0 ? ' disabled' : '') + '>&larr; Sebelumnya</button>' +
          '<button type="button" class="lms-guide-btn lms-primary" id="lms-guide-next">' + (last ? 'Mulai Belajar' : 'Lanjut &rarr;') + '</button>' +
        '</div>' +
      '</div>';
    var prev = document.getElementById('lms-guide-prev');
    var next = document.getElementById('lms-guide-next');
    if (prev) prev.addEventListener('click', function () { if (step > 0) { step--; renderStep(); } });
    if (next) next.addEventListener('click', function () {
      if (step < STEPS.length - 1) { step++; renderStep(); }
      else finish();
    });
  }

  function openGuide(startStep) {
    step = startStep || 0;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'lms-guide-overlay';
      document.body.appendChild(overlay);
    }
    overlay.classList.remove('lms-hidden');
    document.body.classList.add('lms-guide-lock');
    renderStep();
  }

  function finish() {
    markDone();
    if (overlay) overlay.classList.add('lms-hidden');
    document.body.classList.remove('lms-guide-lock');
  }

  // Tombol "?" ada di topbar app.js (data-lms-guide-btn) — ikut render ulang, jadi pakai delegasi.
  function bindHelpButton() {
    if (document.body.dataset.lmsGuideBound === '1') return;
    document.body.dataset.lmsGuideBound = '1';
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-lms-guide-btn]') : null;
      if (b) openGuide(0);
    });
  }

  function boot() {
    injectStyles();
    bindHelpButton();
    if (isDone()) return;
    if (hasHistory()) { markDone(); return; }
    openGuide(0);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
