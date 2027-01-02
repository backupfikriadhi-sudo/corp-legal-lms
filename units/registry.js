/**
 * ============================================================================
 * UNIT REGISTRY & PLUG-AND-PLAY LOADER
 * ============================================================================
 * Untuk menambah unit materi baru (misal M1-04):
 * 1. Simpan file units/M1-04.js ke folder units/
 * 2. Tambahkan 'M1-04' ke dalam array window.LMS_READY_UNITS di bawah ini.
 * Tidak perlu mengedit index.html, styles.css, atau app.js.
 * ============================================================================
 */
window.LMS_READY_UNITS = [
  'M1-01',
  'M1-02',
  'M1-03',
  'M1-04',
  'M1-05',
  'M1-06',
  'M1-07',
  'M1-08',
  'M1-09',
  'M1-10',
  'M1-11',
  'M1-12',
  'M1-13',
  'M1-14',
  'M1-15',
  'M1-16',
  'M1-17',
  'M1-18',
  'M1-19',
  'M1-20'
];

window.LMS_UNITS = window.LMS_UNITS || {};

window.registerLmsUnit = function(unitData) {
  if (!unitData || !unitData.code) return;
  window.LMS_UNITS[unitData.code.toUpperCase()] = unitData;
};

window.loadUnitModule = function(code) {
  const norm = String(code || '').trim().toUpperCase();
  return new Promise(function(resolve, reject) {
    if (window.LMS_UNITS[norm]) {
      resolve(window.LMS_UNITS[norm]);
      return;
    }
    if (window.LMS_READY_UNITS.indexOf(norm) === -1) {
      reject(new Error('Unit ' + norm + ' belum tersedia (Coming Soon).'));
      return;
    }
    const existing = document.querySelector('script[data-unit-code="' + norm + '"]');
    if (existing) {
      existing.addEventListener('load', function() {
        if (window.LMS_UNITS[norm]) resolve(window.LMS_UNITS[norm]);
        else reject(new Error('File units/' + norm + '.js dimuat tetapi tidak memanggil registerLmsUnit().'));
      });
      existing.addEventListener('error', function() {
        reject(new Error('Gagal memuat file units/' + norm + '.js'));
      });
      return;
    }
    const script = document.createElement('script');
    script.src = 'units/' + norm + '.js';
    script.dataset.unitCode = norm;
    script.onload = function() {
      if (window.LMS_UNITS[norm]) {
        resolve(window.LMS_UNITS[norm]);
      } else {
        reject(new Error('File units/' + norm + '.js tidak mendaftarkan data unit ' + norm + '.'));
      }
    };
    script.onerror = function() {
      reject(new Error('File units/' + norm + '.js tidak ditemukan.'));
    };
    document.body.appendChild(script);
  });
};
