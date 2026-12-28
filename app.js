(function () {
  'use strict';

  /* ==================== KONSTANTA KATEGORI SKD ==================== */
  const CATEGORY_MAP = {
    TWK: {
      'Nasionalisme': ['Nasionalisme'],
      'Integritas': ['Integritas'],
      'Bela Negara': ['Bela Negara'],
      'Empat Konsensus Kebangsaan': ['Empat Konsensus Kebangsaan'],
      'Bahasa Indonesia': ['Bahasa Indonesia']
    },
    TIU: {
      'Kemampuan Verbal': ['Silogisme', 'Penalaran Induktif', 'Analitis'],
      'Kemampuan Numerik': ['Berhitung', 'Deret Angka', 'Perbandingan Kuantitatif', 'Soal Cerita'],
      'Kemampuan Figural': ['Serial', 'Analogi', 'Penalaran Matriks']
    },
    TKP: {
      'Pelayanan Publik': ['Pelayanan Publik'],
      'Jejaring Kerja': ['Jejaring Kerja'],
      'Sosial Budaya': ['Sosial Budaya'],
      'Teknologi Informasi dan Komunikasi': ['Teknologi Informasi dan Komunikasi'],
      'Profesionalisme': ['Profesionalisme'],
      'Anti Radikalisme': ['Anti Radikalisme']
    }
  };

  /* ==================== STATE GLOBAL ==================== */
  const STATE = {
    token: sessionStorage.getItem('cpns_auth_token') || '',
    user: null,
    charts: {},
    participantsCache: [],
    questionsCache: [],
    materialsCache: [],
    importRowsBuffer: [],
    exam: null,
    currentQIdx: 0,
    timerInterval: null,
    reviewItems: []
  };

  /* ==================== UTILITAS UI ==================== */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function showLoader(show) {
    $('globalLoader').classList.toggle('hidden', !show);
  }

  function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = 'toast ' + (type === 'error' ? 'error' : type === 'success' ? 'success' : '');
    el.textContent = msg;
    $('toastWrap').appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function openModal(title, bodyHtml, isWide = false) {
    $('modalContainer').innerHTML = `
      <div class="modal-backdrop" id="activeModalBackdrop">
        <div class="modal-box ${isWide ? 'modal-wide' : ''}">
          <div class="modal-header">
            <h3 style="color:var(--navy); font-size:17px;">${esc(title)}</h3>
            <button class="modal-close" id="btnCloseModal">&times;</button>
          </div>
          <div>${bodyHtml}</div>
        </div>
      </div>`;
    $('btnCloseModal').onclick = closeModal;
    $('activeModalBackdrop').onclick = (e) => {
      if (e.target.id === 'activeModalBackdrop') closeModal();
    };
  }

  function closeModal() {
    document.body.style.overflow = '';
    $('modalContainer').innerHTML = '';
  }

  function switchView(viewId) {
    ['viewLogin', 'viewAdmin', 'viewPeserta', 'viewExam'].forEach((id) => {
      $(id).classList.toggle('hidden', id !== viewId);
    });
  }

  function destroyChart(key) {
    if (STATE.charts[key]) {
      STATE.charts[key].destroy();
      delete STATE.charts[key];
    }
  }

  function formatDuration(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m} mnt ${r} dtk`;
  }

  function formatDate(iso) {
    if (!iso) return '-';
    try {
      return new Date(iso).toLocaleString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) { return iso; }
  }

  function buildEmbeddablePdfUrl(url) {
    if (!url) return '';
    const raw = String(url).trim();
    if (!raw) return '';
    // Google Drive file link -> gunakan /preview agar tampil inline & hyperlink di dalam PDF tetap bisa diklik
    let m = raw.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) {
      return `https://drive.google.com/file/d/${m[1]}/preview`;
    }
    m = raw.match(/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) {
      return `https://drive.google.com/file/d/${m[1]}/preview`;
    }
    return raw;
  }

  function extractYouTubeEmbed(url) {
    if (!url) return '';
    const m = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/);
    return m ? `https://www.youtube.com/embed/${m[1]}` : '';
  }

  /* ==================== API CALLER (FETCH -> GAS doPost) ==================== */
  async function callApi(action, payload = null, opts = {}) {
    const apiUrl = (window.CPNS_CONFIG && window.CPNS_CONFIG.API_URL) || '';
    if (!apiUrl || apiUrl.includes('GANTI_DENGAN_ID_DEPLOY_ANDA')) {
      throw new Error('URL API backend belum dikonfigurasi. Edit file config.js dengan Web App URL Google Apps Script Anda.');
    }
    if (!opts.silent) showLoader(true);
    try {
      // Menggunakan text/plain agar browser tidak mengirim CORS OPTIONS preflight ke Google Apps Script
      const resp = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: action,
          payload: payload,
          token: STATE.token
        }),
        redirect: 'follow'
      });
      if (!resp.ok) {
        throw new Error('HTTP Error ' + resp.status + ' saat menghubungi server.');
      }
      const res = await resp.json();
      if (res && res.ok) {
        return res.data;
      }
      const msg = (res && res.error) ? res.error : 'Terjadi kesalahan server.';
      if (msg.indexOf('UNAUTHENTICATED:') === 0) {
        clearSessionAndGoLogin();
      }
      throw new Error(msg);
    } finally {
      if (!opts.silent) showLoader(false);
    }
  }

  function clearSessionAndGoLogin() {
    STATE.token = '';
    STATE.user = null;
    sessionStorage.removeItem('cpns_auth_token');
    if (STATE.timerInterval) clearInterval(STATE.timerInterval);
    switchView('viewLogin');
  }

  /* ==================== AUTENTIKASI ==================== */
  async function initApp() {
    setInterval(() => {
      if ($('adminClockLabel')) {
        $('adminClockLabel').textContent = new Date().toLocaleString('id-ID', {
          weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
        });
      }
    }, 1000);

    if (STATE.token) {
      try {
        const profile = await callApi('auth.profile');
        STATE.user = profile;
        routeAfterLogin(profile);
        return;
      } catch (e) {
        clearSessionAndGoLogin();
      }
    } else {
      switchView('viewLogin');
    }
  }

  function routeAfterLogin(user) {
    if (String(user.role).toUpperCase() === 'ADMIN') {
      $('adminUserLabel').textContent = `Admin: ${user.username}`;
      switchView('viewAdmin');
      showAdminPage('dashboard');
    } else {
      switchView('viewPeserta');
      showPesertaPage('dashboard');
    }
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('loginError');
    errBox.classList.add('hidden');
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value;
    try {
      const res = await callApi('auth.login', { username, password });
      STATE.token = res.token;
      STATE.user = res.user;
      sessionStorage.setItem('cpns_auth_token', res.token);
      $('loginPassword').value = '';
      toast('Login berhasil! Selamat datang.', 'success');
      routeAfterLogin(res.user);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });

  async function doLogout() {
    try { await callApi('auth.logout'); } catch (e) {}
    clearSessionAndGoLogin();
    toast('Anda telah keluar.');
  }
  $('btnAdminLogout').onclick = doLogout;
  $('btnPesertaLogout').onclick = doLogout;

  /* ==================== NAVIGASI ADMIN ==================== */
  const ADMIN_TITLES = {
    dashboard: 'Dashboard Admin',
    participants: 'Manajemen Akun Peserta',
    questions: 'Manajemen Bank Soal SKD',
    import: 'Import Bank Soal Massal',
    materials: 'Manajemen Materi Pembelajaran',
    videos: 'Manajemen Video Pembahasan',
    info: 'Manajemen Info & Pengumuman',
    stock: 'Laporan Stok Soal SKD',
    settings: 'Pengaturan & Backup Database',
    logs: 'Log Aktivitas & Audit'
  };

  function showAdminPage(page) {
    Object.keys(ADMIN_TITLES).forEach((p) => {
      $('adminPage-' + p).classList.toggle('hidden', p !== page);
    });
    document.querySelectorAll('[data-admin-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.adminPage === page);
    });
    $('adminPageTitle').textContent = ADMIN_TITLES[page] || 'Admin';
    $('adminSidebar').classList.remove('open');

    if (page === 'dashboard') loadAdminDashboard();
    else if (page === 'participants') loadAdminParticipants();
    else if (page === 'questions') loadAdminQuestions();
    else if (page === 'materials') loadAdminMaterials();
    else if (page === 'videos') loadAdminVideos();
    else if (page === 'info') loadAdminInfo();
    else if (page === 'stock') loadAdminStock();
    else if (page === 'settings') loadAdminSettings();
    else if (page === 'logs') loadAdminLogs();
  }

  document.querySelectorAll('[data-admin-page]').forEach((btn) => {
    btn.addEventListener('click', () => showAdminPage(btn.dataset.adminPage));
  });
  $('btnToggleSidebar').onclick = () => $('adminSidebar').classList.toggle('open');

  /* ==================== ADMIN: DASHBOARD ==================== */
  async function loadAdminDashboard() {
    try {
      const data = await callApi('admin.dashboard');
      const k = data.kpi;
      $('adminKpiGrid').innerHTML = `
        <div class="kpi-card navy"><div class="kpi-label">Peserta Terdaftar</div><div class="kpi-value">${k.totalParticipants}</div></div>
        <div class="kpi-card"><div class="kpi-label">Bank Soal TWK (Aktif)</div><div class="kpi-value">${k.totalTWK}</div><div class="kpi-sub">Kuota/simulasi: 30</div></div>
        <div class="kpi-card"><div class="kpi-label">Bank Soal TIU (Aktif)</div><div class="kpi-value">${k.totalTIU}</div><div class="kpi-sub">Kuota/simulasi: 35</div></div>
        <div class="kpi-card"><div class="kpi-label">Bank Soal TKP (Aktif)</div><div class="kpi-value">${k.totalTKP}</div><div class="kpi-sub">Kuota/simulasi: 45</div></div>
        <div class="kpi-card success"><div class="kpi-label">Materi Pembelajaran</div><div class="kpi-value">${k.totalMaterials}</div></div>
        <div class="kpi-card"><div class="kpi-label">Video Pembahasan</div><div class="kpi-value">${k.totalVideos || 0}</div><div class="kpi-sub">Total video terinput</div></div>
        <div class="kpi-card warning"><div class="kpi-label">Total Simulasi Selesai</div><div class="kpi-value">${k.totalSimulations}</div></div>
        <div class="kpi-card navy"><div class="kpi-label">Rata-Rata Nilai</div><div class="kpi-value">${k.averageScore}</div><div class="kpi-sub">Maksimal: 550</div></div>
      `;

      const alertEl = $('adminShortageAlert');
      if (data.shortageCount > 0) {
        const list = data.shortages.slice(0, 5).map((s) => `${s.jenis} - ${s.subkategori} (kurang ${s.kurang})`).join(', ');
        alertEl.innerHTML = `<strong>Perhatian Stok Soal:</strong> Terdapat ${data.shortageCount} subkategori belum memenuhi kuota simulasi: ${esc(list)}${data.shortageCount > 5 ? ', dll.' : '.'}`;
        alertEl.classList.remove('hidden');
      } else {
        alertEl.classList.add('hidden');
      }

      destroyChart('adminActivity');
      STATE.charts.adminActivity = new Chart($('chartAdminActivity'), {
        type: 'line',
        data: {
          labels: data.activityChart.labels.map((l) => l.slice(5)),
          datasets: [{
            label: 'Jumlah Simulasi',
            data: data.activityChart.values,
            borderColor: '#2B82D9',
            backgroundColor: 'rgba(43,130,217,0.12)',
            fill: true,
            tension: 0.35
          }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
      });

      destroyChart('adminCategory');
      STATE.charts.adminCategory = new Chart($('chartAdminCategory'), {
        type: 'doughnut',
        data: {
          labels: data.categoryStats.map((c) => c.label),
          datasets: [{
            data: data.categoryStats.map((c) => c.value),
            backgroundColor: ['#0F294A', '#2B82D9', '#16A34A']
          }]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  /* ==================== ADMIN: PESERTA ==================== */
  async function loadAdminParticipants() {
    try {
      const search = $('filterParticipantSearch').value.trim();
      const status = $('filterParticipantStatus').value;
      const list = await callApi('admin.participants.list', { search, status });
      STATE.participantsCache = list;
      const tbody = $('participantsTableBody');
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">Belum ada data peserta.</td></tr>';
        return;
      }
      tbody.innerHTML = list.map((p) => `
        <tr>
          <td><input type="checkbox" class="chk-participant" value="${esc(p.user_id)}"></td>
          <td><strong>${esc(p.full_name)}</strong><br><small style="color:var(--text-muted);">${esc(p.email || '-')}</small></td>
          <td><code>${esc(p.username)}</code></td>
          <td>${esc(p.instansi || '-')}</td>
          <td>${p.total_simulasi}</td>
          <td><span class="badge ${String(p.tipe_akses || 'FULL').toUpperCase() === 'TRIAL' ? 'badge-warning' : 'badge-success'}">${esc(String(p.tipe_akses || 'FULL').toUpperCase())}</span></td>
          <td><span class="badge ${p.status === 'AKTIF' ? 'badge-success' : 'badge-danger'}">${esc(p.status)}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-outline btn-sm" onclick="window.__setTier('${esc(p.participant_id)}','${String(p.tipe_akses || 'FULL').toUpperCase() === 'TRIAL' ? 'FULL' : 'TRIAL'}')">${String(p.tipe_akses || 'FULL').toUpperCase() === 'TRIAL' ? 'Set FULL' : 'Set TRIAL'}</button>
            <button class="btn btn-outline btn-sm" onclick="window.__resetPwd('${esc(p.user_id)}')">Reset Pwd</button>
            <button class="btn btn-outline btn-sm" onclick="window.__toggleStatus('${esc(p.user_id)}','${p.status === 'AKTIF' ? 'NONAKTIF' : 'AKTIF'}')">${p.status === 'AKTIF' ? 'Nonaktifkan' : 'Aktifkan'}</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delParticipant('${esc(p.participant_id)}','${esc(p.full_name)}')">Hapus</button>
          </td>
        </tr>
      `).join('');
    } catch (e) { toast(e.message, 'error'); }
  }

  $('btnApplyParticipantFilter').onclick = loadAdminParticipants;
  $('chkAllParticipants').onchange = (e) => {
    document.querySelectorAll('.chk-participant').forEach((c) => { c.checked = e.target.checked; });
  };

  function previewUsernameFromName(fullName) {
    let clean = String(fullName || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]+/g, ' ')
      .trim()
      .replace(/\s+/g, '.');
    if (!clean) return '';
    if (clean.length < 4) clean = clean + '.pst';
    if (clean.length > 32) clean = clean.substring(0, 32).replace(/\.$/, '');
    const used = new Set((STATE.participantsCache || []).map((p) => String(p.username || '').toLowerCase()));
    let candidate = clean;
    let c = 2;
    while (used.has(candidate)) {
      const suffix = '.' + c;
      const maxBase = Math.max(4, 40 - suffix.length);
      candidate = (clean.length > maxBase ? clean.substring(0, maxBase).replace(/\.$/, '') : clean) + suffix;
      c++;
    }
    return candidate;
  }

  $('btnAddParticipant').onclick = () => {
    openModal('Tambah Akun Peserta Baru', `
      <form id="formCreateParticipant">
        <div class="alert alert-info" style="font-size:12.5px;"><strong>Username &amp; password dibuat otomatis.</strong> Username diturunkan dari nama lengkap dan dijamin unik oleh server (otomatis ditambah nomor urut bila ada nama serupa).</div>
        <div class="form-group"><label>Nama Lengkap *</label><input class="form-control" name="full_name" id="inpNewParticipantName" placeholder="Contoh: Budi Santoso" required></div>
        <div class="form-group"><label>Pratinjau Username (Otomatis &amp; Unik)</label><input class="form-control" id="inpAutoUsernamePreview" placeholder="Akan terisi otomatis dari nama lengkap..." readonly style="background:#F1F5F9; color:var(--navy); font-weight:600;"></div>
        <div class="grid-2">
          <div class="form-group"><label>Email</label><input class="form-control" type="email" name="email"></div>
          <div class="form-group"><label>No. HP</label><input class="form-control" name="phone"></div>
        </div>
        <div class="grid-2"><div class="form-group"><label>Instansi / Formasi Tujuan</label><input class="form-control" name="instansi"></div><div class="form-group"><label>Tipe Akses</label><select class="form-control" name="tipe_akses"><option value="FULL">FULL (Akses Penuh)</option><option value="TRIAL">TRIAL (Terbatas)</option></select></div></div>
        <button type="submit" class="btn btn-primary btn-block">Buat Akun Otomatis &amp; Generate Password</button>
      </form>
    `);
    $('inpNewParticipantName').addEventListener('input', (ev) => {
      $('inpAutoUsernamePreview').value = previewUsernameFromName(ev.target.value);
    });
    $('formCreateParticipant').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await callApi('admin.participants.create', Object.fromEntries(fd.entries()));
        openModal('Kredensial Akun Peserta (Simpan Segera!)', `
          <div class="alert alert-warning">Password awal hanya ditampilkan <strong>satu kali</strong> dan disimpan dalam bentuk hash terenkripsi di database.</div>
          <p style="margin-bottom:8px;"><strong>Nama:</strong> ${esc(res.full_name)}</p>
          <p style="margin-bottom:8px;"><strong>Username:</strong> <code>${esc(res.username)}</code></p>
          <p style="margin-bottom:16px;"><strong>Password Awal:</strong> <code style="font-size:16px; background:#EDF2F7; padding:4px 8px; border-radius:6px;">${esc(res.initial_password)}</code></p>
          <button class="btn btn-navy btn-block" onclick="window.__closeModal()">Saya Sudah Menyimpan</button>
        `);
        loadAdminParticipants();
      } catch (err) { toast(err.message, 'error'); }
    };
  };

  window.__closeModal = closeModal;
  window.__setTier = async (pid, nextTier) => {
    try {
      await callApi('admin.participants.setTier', { participant_id: pid, tipe_akses: nextTier });
      toast('Tipe akses peserta diubah menjadi ' + nextTier, 'success');
      loadAdminParticipants();
    } catch (e) { toast(e.message, 'error'); }
  };
  window.__resetPwd = async (userId) => {
    if (!confirm('Reset password akun ini dengan password acak baru?')) return;
    try {
      const res = await callApi('admin.participants.resetPassword', { user_id: userId });
      openModal('Password Baru Peserta', `
        <div class="alert alert-warning">Salin password berikut segera karena tidak dapat dilihat kembali.</div>
        <p><strong>Username:</strong> <code>${esc(res.username)}</code></p>
        <p style="margin-top:8px;"><strong>Password Baru:</strong> <code style="font-size:16px; background:#EDF2F7; padding:4px 8px; border-radius:6px;">${esc(res.new_password)}</code></p>
      `);
    } catch (e) { toast(e.message, 'error'); }
  };

  window.__toggleStatus = async (userId, nextStatus) => {
    try {
      await callApi('admin.participants.toggleStatus', { user_id: userId, status: nextStatus });
      toast('Status akun diperbarui menjadi ' + nextStatus, 'success');
      loadAdminParticipants();
    } catch (e) { toast(e.message, 'error'); }
  };

  window.__delParticipant = async (pid, name) => {
    if (!confirm(`Yakin ingin menghapus akun peserta "${name}"? Tindakan ini tidak dapat dibatalkan.`)) return;
    try {
      await callApi('admin.participants.delete', { participant_id: pid });
      toast('Akun peserta dihapus.', 'success');
      loadAdminParticipants();
    } catch (e) { toast(e.message, 'error'); }
  };

  $('btnBulkResetPwd').onclick = async () => {
    const ids = Array.from(document.querySelectorAll('.chk-participant:checked')).map((c) => c.value);
    if (!ids.length) return toast('Pilih minimal satu peserta terlebih dahulu.', 'error');
    if (!confirm(`Reset password untuk ${ids.length} peserta terpilih?`)) return;
    try {
      const res = await callApi('admin.participants.bulkResetPassword', { user_ids: ids });
      const rowsHtml = res.map((r) => `<tr><td><code>${esc(r.username)}</code></td><td><code>${esc(r.new_password)}</code></td></tr>`).join('');
      openModal('Hasil Reset Password Massal', `
        <div class="alert alert-warning">Simpan atau export kredensial ini sekarang!</div>
        <div class="table-wrap"><table><thead><tr><th>Username</th><th>Password Baru</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
      `);
    } catch (e) { toast(e.message, 'error'); }
  };

  $('btnExportParticipants').onclick = () => {
    if (!STATE.participantsCache.length) return toast('Tidak ada data untuk diexport.', 'error');
    const ws = XLSX.utils.json_to_sheet(STATE.participantsCache.map((p) => ({
      participant_id: p.participant_id, full_name: p.full_name, username: p.username,
      email: p.email, phone: p.phone, instansi: p.instansi, status: p.status, total_simulasi: p.total_simulasi
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PESERTA');
    XLSX.writeFile(wb, 'Export_Peserta_CPNS_SMART_TEST.csv');
  };

  $('btnImportParticipantsModal').onclick = () => {
    openModal('Import Peserta Massal (Excel / CSV)', `
      <div class="alert alert-info">Format kolom: <code>full_name</code>, <code>email</code>, <code>phone</code>, <code>instansi</code> (kolom <code>username</code> opsional — otomatis dibuat unik dari nama jika kosong). Password dibuat otomatis.</div>
      <div class="form-group"><input type="file" id="fileImportPeserta" class="form-control" accept=".xlsx,.xls,.csv"></div>
      <button class="btn btn-primary btn-block" id="btnDoImportPeserta">Proses Import</button>
      <div id="importPesertaResult" style="margin-top:14px;"></div>
    `);
    $('btnDoImportPeserta').onclick = async () => {
      const f = $('fileImportPeserta').files[0];
      if (!f) return toast('Pilih file terlebih dahulu.', 'error');
      const rows = await parseSpreadsheetFile(f);
      try {
        const res = await callApi('admin.participants.import', rows);
        let html = `<div class="alert alert-success">Berhasil: <strong>${res.successCount}</strong>, Gagal: <strong>${res.failCount}</strong></div>`;
        if (res.credentials.length) {
          html += `<button class="btn btn-navy btn-sm" id="btnDlCreds">📥 Unduh Daftar Password Awal (CSV)</button>`;
        }
        if (res.errors.length) {
          html += `<ul style="margin-top:10px; font-size:12.5px; color:var(--danger);">${res.errors.slice(0, 15).map((er) => `<li>Baris ${er.row} (${esc(er.username)}): ${esc(er.reason)}</li>`).join('')}</ul>`;
        }
        $('importPesertaResult').innerHTML = html;
        if ($('btnDlCreds')) {
          $('btnDlCreds').onclick = () => {
            const ws = XLSX.utils.json_to_sheet(res.credentials);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'KREDENSIAL');
            XLSX.writeFile(wb, 'Kredensial_Awal_Peserta.csv');
          };
        }
        loadAdminParticipants();
      } catch (e) { toast(e.message, 'error'); }
    };
  };

  /* ==================== ADMIN: BANK SOAL & UPLOAD DRIVE ==================== */
  async function loadAdminQuestions() {
    try {
      const filter = {
        jenis: $('filterQJenis').value,
        status: $('filterQStatus').value,
        search: $('filterQSearch').value.trim()
      };
      const list = await callApi('admin.questions.list', filter);
      STATE.questionsCache = list;
      const tbody = $('questionsTableBody');
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">Belum ada soal sesuai filter.</td></tr>';
        return;
      }
      tbody.innerHTML = list.slice(0, 300).map((q) => {
        const bCls = q.jenis_soal === 'TWK' ? 'badge-twk' : q.jenis_soal === 'TIU' ? 'badge-tiu' : 'badge-tkp';
        return `
        <tr>
          <td><code>${esc(q.question_id)}</code></td>
          <td><span class="badge ${bCls}">${esc(q.jenis_soal)}</span></td>
          <td><strong>${esc(q.kategori)}</strong><br><small style="color:var(--text-muted);">${esc(q.subkategori)}</small></td>
          <td>${esc(String(q.pertanyaan).substring(0, 90))}${String(q.pertanyaan).length > 90 ? '...' : ''}</td>
          <td>${esc(q.jenis_soal === 'TKP' ? `Bobot: ${q.bobot_a}/${q.bobot_b}/${q.bobot_c}/${q.bobot_d}/${q.bobot_e}` : q.kunci_jawaban)}</td>
          <td><span class="badge ${q.status === 'Aktif' ? 'badge-success' : 'badge-danger'}">${esc(q.status)}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-primary btn-sm" onclick="window.__previewQuestion('${esc(q.question_id)}')">👁 Preview</button>
            <button class="btn btn-outline btn-sm" onclick="window.__editQuestion('${esc(q.question_id)}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delQuestion('${esc(q.question_id)}')">Hapus</button>
          </td>
        </tr>`;
      }).join('');
    } catch (e) { toast(e.message, 'error'); }
  }

  $('btnApplyQFilter').onclick = loadAdminQuestions;

  function openQuestionModal(q = null) {
    const isEdit = Boolean(q);
    const jenis = q ? q.jenis_soal : 'TWK';
    openModal(isEdit ? 'Edit Soal: ' + q.question_id : 'Tambah Soal Baru Manual', `
      <form id="formQuestion">
        <input type="hidden" name="question_id" value="${esc(q ? q.question_id : '')}">
        <div class="grid-3">
          <div class="form-group">
            <label>Jenis Soal *</label>
            <select class="form-control" name="jenis_soal" id="qFormJenis">
              <option value="TWK" ${jenis === 'TWK' ? 'selected' : ''}>TWK</option>
              <option value="TIU" ${jenis === 'TIU' ? 'selected' : ''}>TIU</option>
              <option value="TKP" ${jenis === 'TKP' ? 'selected' : ''}>TKP</option>
            </select>
          </div>
          <div class="form-group"><label>Kategori Utama *</label><select class="form-control" name="kategori" id="qFormKategori"></select></div>
          <div class="form-group"><label>Subkategori *</label><select class="form-control" name="subkategori" id="qFormSubkategori"></select></div>
        </div>
        <div class="form-group"><label>Pertanyaan / Teks Soal *</label><textarea class="form-control" name="pertanyaan" required>${esc(q ? q.pertanyaan : '')}</textarea></div>
        <div class="form-group">
          <label>Gambar Soal (Opsional - URL Drive atau Upload)</label>
          <div style="display:flex; gap:8px;">
            <input class="form-control" name="image_url" id="qImageUrl" value="${esc(q ? q.image_url : '')}" placeholder="https://drive.google.com/...">
            <input type="file" id="qImageFile" accept="image/*" style="display:none;">
            <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('qImageFile').click()">Upload Drive</button>
          </div>
        </div>
        ${['a','b','c','d','e'].map((l) => `
          <div class="grid-2" style="gap:10px; margin-bottom:8px;">
            <input class="form-control" name="opsi_${l}" placeholder="Teks Opsi ${l.toUpperCase()}" value="${esc(q ? q['opsi_' + l] : '')}">
            <input class="form-control" name="opsi_${l}_img" placeholder="URL Gambar Opsi ${l.toUpperCase()} (opsional)" value="${esc(q ? q['opsi_' + l + '_img'] : '')}">
          </div>
        `).join('')}
        <div id="qKunciWrap" class="form-group" style="margin-top:10px;">
          <label>Kunci Jawaban (TWK/TIU)</label>
          <select class="form-control" name="kunci_jawaban">
            ${['A','B','C','D','E'].map((k) => `<option value="${k}" ${(q && q.kunci_jawaban === k) ? 'selected' : ''}>${k}</option>`).join('')}
          </select>
        </div>
        <div id="qBobotWrap" class="hidden" style="margin-top:10px;">
          <label style="font-size:13px; font-weight:600; color:var(--navy); display:block; margin-bottom:6px;">Bobot Nilai TKP (1 - 5 per opsi)</label>
          <div style="display:grid; grid-template-columns:repeat(5,1fr); gap:8px;">
            ${['a','b','c','d','e'].map((l) => {
              const rawVal = q ? Number(q['bobot_' + l]) : 1;
              const safeVal = (rawVal >= 1 && rawVal <= 5) ? rawVal : 1;
              return `<div><small style="font-weight:700; color:var(--text-muted);">Opsi ${l.toUpperCase()}</small><input class="form-control q-bobot-input" type="number" min="1" max="5" name="bobot_${l}" value="${safeVal}" placeholder="${l.toUpperCase()}"></div>`;
            }).join('')}
          </div>
        </div>
        <div class="form-group" style="margin-top:12px;"><label>Pembahasan Lengkap</label><textarea class="form-control" name="pembahasan">${esc(q ? q.pembahasan : '')}</textarea></div>
        <div class="grid-2">
          <div class="form-group"><label>URL Gambar Pembahasan</label><input class="form-control" name="pembahasan_img" value="${esc(q ? q.pembahasan_img : '')}"></div>
          <div class="form-group">
            <label>Status Soal</label>
            <select class="form-control" name="status">
              <option value="Aktif" ${(!q || q.status === 'Aktif') ? 'selected' : ''}>Aktif</option>
              <option value="Nonaktif" ${(q && q.status === 'Nonaktif') ? 'selected' : ''}>Nonaktif</option>
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Simpan Soal</button>
      </form>
    `);

    const syncDropdowns = () => {
      const j = $('qFormJenis').value;
      const cats = Object.keys(CATEGORY_MAP[j]);
      $('qFormKategori').innerHTML = cats.map((c) => `<option value="${esc(c)}" ${(q && q.kategori === c) ? 'selected' : ''}>${esc(c)}</option>`).join('');
      const syncSub = () => {
        const subs = CATEGORY_MAP[j][$('qFormKategori').value] || [];
        $('qFormSubkategori').innerHTML = subs.map((s) => `<option value="${esc(s)}" ${(q && q.subkategori === s) ? 'selected' : ''}>${esc(s)}</option>`).join('');
      };
      $('qFormKategori').onchange = syncSub;
      syncSub();
      const isTkp = j === 'TKP';
      $('qKunciWrap').classList.toggle('hidden', isTkp);
      $('qBobotWrap').classList.toggle('hidden', !isTkp);
      // PENTING: nonaktifkan input tersembunyi agar validasi HTML5 browser tidak memblokir tombol Simpan Soal saat edit TWK/TIU
      const kunciSel = $('qKunciWrap').querySelector('select');
      if (kunciSel) kunciSel.disabled = isTkp;
      document.querySelectorAll('.q-bobot-input').forEach((inp) => {
        inp.disabled = !isTkp;
      });
    };
    $('qFormJenis').onchange = syncDropdowns;
    syncDropdowns();

    $('qImageFile').onchange = (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const up = await callApi('admin.uploadImage', { base64: reader.result, fileName: f.name, mimeType: f.type });
          $('qImageUrl').value = up.url;
          toast('Gambar berhasil diunggah ke Google Drive!', 'success');
        } catch (err) { toast(err.message, 'error'); }
      };
      reader.readAsDataURL(f);
    };

    $('formQuestion').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await callApi('admin.questions.save', Object.fromEntries(fd.entries()));
        toast('Soal berhasil disimpan!', 'success');
        closeModal();
        loadAdminQuestions();
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  window.__previewQuestion = (qid) => {
    const q = STATE.questionsCache.find((x) => String(x.question_id) === String(qid));
    if (!q) return;
    const bCls = q.jenis_soal === 'TWK' ? 'badge-twk' : q.jenis_soal === 'TIU' ? 'badge-tiu' : 'badge-tkp';
    const opts = ['a', 'b', 'c', 'd', 'e'].map((l) => ({
      label: l.toUpperCase(),
      text: q['opsi_' + l] || '',
      img: q['opsi_' + l + '_img'] || '',
      bobot: Number(q['bobot_' + l]) || 0
    }));
    openModal('Preview Tampilan Soal Peserta — ' + q.question_id, `
      <div class="alert alert-info" style="font-size:12.5px; margin-bottom:14px;">
        Ini adalah simulasi tampilan soal saat dikerjakan peserta di layar CAT. Periksa teks, gambar, opsi jawaban, dan kunci sebelum diaktifkan.
      </div>
      <div class="question-panel" style="padding:20px; margin-bottom:16px;">
        <div class="q-meta">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="color:var(--navy); font-size:15px;">Soal Contoh</strong>
            <span class="badge ${bCls}">${esc(q.jenis_soal)}</span>
            <span style="font-size:12.5px; color:var(--text-muted);">${esc(q.kategori)} · ${esc(q.subkategori)}</span>
          </div>
          <span class="badge ${q.status === 'Aktif' ? 'badge-success' : 'badge-danger'}">${esc(q.status)}</span>
        </div>
        <div class="q-text">${esc(q.pertanyaan)}</div>
        ${q.image_url ? `<img src="${esc(q.image_url)}" class="q-image" alt="Gambar Soal">` : ''}
        <div>
          ${opts.map((opt) => {
            const isKey = q.jenis_soal === 'TKP' ? opt.bobot === 5 : String(q.kunci_jawaban).toUpperCase() === opt.label;
            return `
              <div class="option-item ${isKey ? 'selected' : ''}" style="cursor:default;">
                <div class="opt-letter">${esc(opt.label)}</div>
                <div style="flex:1;">
                  <div>${esc(opt.text)} ${isKey ? '<strong style="color:var(--success); margin-left:6px;">✓ Kunci / Skor Tertinggi</strong>' : ''}</div>
                  ${opt.img ? `<img src="${esc(opt.img)}" class="opt-img" alt="Opsi ${esc(opt.label)}">` : ''}
                </div>
                ${q.jenis_soal === 'TKP' ? `<span class="badge badge-twk">Bobot ${opt.bobot}</span>` : ''}
              </div>`;
          }).join('')}
        </div>
      </div>
      ${(q.pembahasan || q.pembahasan_img) ? `
        <div class="pembahasan-box" style="margin-bottom:16px;">
          <strong>Pembahasan Admin:</strong>
          <div style="white-space:pre-wrap; margin-top:4px;">${esc(q.pembahasan || '-')}</div>
          ${q.pembahasan_img ? `<img src="${esc(q.pembahasan_img)}" style="max-width:100%; border-radius:8px; margin-top:8px;">` : ''}
        </div>` : ''}
      <div style="display:flex; justify-content:flex-end; gap:10px;">
        <button type="button" class="btn btn-outline" onclick="window.__closeModal()">Tutup</button>
        <button type="button" class="btn btn-primary" onclick="window.__editQuestion('${esc(q.question_id)}')">✏ Edit Soal Ini</button>
      </div>
    `, true);
  };

  $('btnAddQuestion').onclick = () => openQuestionModal(null);
  window.__editQuestion = (qid) => {
    const q = STATE.questionsCache.find((x) => String(x.question_id) === String(qid));
    if (q) openQuestionModal(q);
  };
  window.__delQuestion = async (qid) => {
    if (!confirm('Hapus soal ' + qid + '?')) return;
    try {
      await callApi('admin.questions.delete', { question_id: qid });
      toast('Soal dihapus.', 'success');
      loadAdminQuestions();
    } catch (e) { toast(e.message, 'error'); }
  };

  function downloadQuestionTemplate() {
    const sample = [{
      question_id: '',
      jenis_soal: 'TWK',
      kategori: 'Nasionalisme',
      subkategori: 'Nasionalisme',
      pertanyaan: 'Contoh pertanyaan nasionalisme?',
      image_url: '',
      opsi_a: 'Pilihan A', opsi_a_img: '',
      opsi_b: 'Pilihan B', opsi_b_img: '',
      opsi_c: 'Pilihan C', opsi_c_img: '',
      opsi_d: 'Pilihan D', opsi_d_img: '',
      opsi_e: 'Pilihan E', opsi_e_img: '',
      kunci_jawaban: 'A',
      bobot_a: 5, bobot_b: 0, bobot_c: 0, bobot_d: 0, bobot_e: 0,
      pembahasan: 'Penjelasan lengkap jawaban benar.',
      pembahasan_img: '',
      status: 'Aktif'
    }];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BANK_SOAL');
    XLSX.writeFile(wb, 'Template_Import_Bank_Soal_SKD.xlsx');
  }
  $('btnDownloadQuestionTemplate').onclick = downloadQuestionTemplate;
  $('btnDownloadTemplate2').onclick = downloadQuestionTemplate;

  async function parseSpreadsheetFile(file) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(sheet, { defval: '' });
  }

  $('btnPreviewImportQ').onclick = async () => {
    const f = $('fileImportQuestions').files[0];
    if (!f) return toast('Pilih file Excel/CSV terlebih dahulu.', 'error');
    const rows = await parseSpreadsheetFile(f);
    STATE.importRowsBuffer = rows;
    try {
      const res = await callApi('admin.questions.previewImport', rows);
      $('importSummaryBox').className = 'alert ' + (res.invalidCount > 0 ? 'alert-warning' : 'alert-success');
      $('importSummaryBox').innerHTML = `Total baris: <strong>${res.total}</strong> · Valid: <strong>${res.validCount}</strong> · Tidak Valid / Duplikat: <strong>${res.invalidCount}</strong>`;
      $('importSummaryBox').classList.remove('hidden');
      $('importPreviewWrap').classList.remove('hidden');
      $('importPreviewBody').innerHTML = res.preview.map((p) => `
        <tr>
          <td>${p.row}</td>
          <td><code>${esc(p.question_id)}</code></td>
          <td>${esc(p.jenis_soal)}</td>
          <td>${esc(p.subkategori)}</td>
          <td>${esc(p.pertanyaan_short)}</td>
          <td>${esc(p.action)}</td>
          <td>${p.valid ? '<span class="badge badge-success">VALID</span>' : `<span class="badge badge-danger">INVALID</span><br><small>${esc(p.errors.join('; '))}</small>`}</td>
        </tr>`).join('');
      $('btnCommitImportQ').classList.toggle('hidden', res.validCount === 0);
    } catch (e) { toast(e.message, 'error'); }
  };

  $('btnCommitImportQ').onclick = async () => {
    if (!STATE.importRowsBuffer.length) return;
    try {
      const res = await callApi('admin.questions.import', STATE.importRowsBuffer);
      toast(`Import selesai! Baru: ${res.createdCount}, Update: ${res.updatedCount}, Gagal: ${res.failCount}`, 'success');
      $('btnCommitImportQ').classList.add('hidden');
      $('importSummaryBox').innerHTML = `<strong>Hasil Import:</strong> Baru: ${res.createdCount} · Diperbarui: ${res.updatedCount} · Gagal: ${res.failCount}` +
        (res.errors.length ? `<ul style="margin-top:8px; font-size:12.5px;">${res.errors.slice(0, 20).map((e) => `<li>Baris ${e.row}: ${esc(e.reason)}</li>`).join('')}</ul>` : '');
    } catch (e) { toast(e.message, 'error'); }
  };

  /* ==================== ADMIN: MATERI, STOK, SETTINGS, LOGS ==================== */
  async function loadAdminMaterials() {
    try {
      const list = await callApi('admin.materials.list');
      STATE.materialsCache = list;
      $('materialsTableBody').innerHTML = list.length ? list.map((m) => `
        <tr>
          <td>${m.urutan}</td>
          <td><span class="badge ${m.jenis_materi === 'TWK' ? 'badge-twk' : m.jenis_materi === 'TIU' ? 'badge-tiu' : 'badge-tkp'}">${esc(m.jenis_materi)}</span></td>
          <td><strong>${esc(m.judul)}</strong></td>
          <td>${m.video_url ? '🎬 Video ' : ''}${m.doc_url ? '📄 PDF ' : ''}${m.image_url ? '🖼 Gambar' : ''}</td>
          <td><span class="badge ${m.status_publikasi === 'Published' ? 'badge-success' : 'badge-warning'}">${esc(m.status_publikasi)}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-outline btn-sm" onclick="window.__editMat('${esc(m.material_id)}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delMat('${esc(m.material_id)}')">Hapus</button>
          </td>
        </tr>`).join('') : '<tr><td colspan="6" style="text-align:center;">Belum ada materi.</td></tr>';
    } catch (e) { toast(e.message, 'error'); }
  }

  function openMaterialModal(m = null) {
    openModal(m ? 'Edit Materi' : 'Tambah Materi Baru', `
      <form id="formMaterial">
        <input type="hidden" name="material_id" value="${esc(m ? m.material_id : '')}">
        <div class="grid-3">
          <div class="form-group">
            <label>Jenis *</label>
            <select class="form-control" name="jenis_materi">
              ${['TWK','TIU','TKP'].map((j) => `<option value="${j}" ${(m && m.jenis_materi === j) ? 'selected' : ''}>${j}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Urutan</label><input type="number" class="form-control" name="urutan" value="${esc(m ? m.urutan : 1)}"></div>
          <div class="form-group">
            <label>Status</label>
            <select class="form-control" name="status_publikasi">
              <option value="Published" ${(!m || m.status_publikasi === 'Published') ? 'selected' : ''}>Published</option>
              <option value="Draft" ${(m && m.status_publikasi === 'Draft') ? 'selected' : ''}>Draft</option>
            </select>
          </div>
        </div>
        <div class="form-group"><label>Judul Materi *</label><input class="form-control" name="judul" value="${esc(m ? m.judul : '')}" required></div>
        <div class="form-group"><label>Konten / Teks Materi</label><textarea class="form-control" name="konten" style="min-height:130px;">${esc(m ? m.konten : '')}</textarea></div>
        <div class="form-group"><label>URL Gambar Pendukung (Drive/HTTPS)</label><input class="form-control" name="image_url" value="${esc(m ? m.image_url : '')}"></div>
        <div class="grid-2">
          <div class="form-group"><label>Link Video YouTube</label><input class="form-control" name="video_url" value="${esc(m ? m.video_url : '')}"></div>
          <div class="form-group"><label>Link Dokumen / PDF</label><input class="form-control" name="doc_url" value="${esc(m ? m.doc_url : '')}"></div>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Simpan Materi</button>
      </form>
    `);
    $('formMaterial').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await callApi('admin.materials.save', Object.fromEntries(new FormData(e.target).entries()));
        toast('Materi disimpan!', 'success');
        closeModal();
        loadAdminMaterials();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  $('btnAddMaterial').onclick = () => openMaterialModal(null);
  window.__editMat = (id) => {
    const m = STATE.materialsCache.find((x) => x.material_id === id);
    if (m) openMaterialModal(m);
  };
  window.__delMat = async (id) => {
    if (!confirm('Hapus materi ini?')) return;
    try {
      await callApi('admin.materials.delete', { material_id: id });
      toast('Materi dihapus.', 'success');
      loadAdminMaterials();
    } catch (e) { toast(e.message, 'error'); }
  };

  async function loadAdminStock() {
    try {
      const list = await callApi('admin.stockReport');
      $('stockTableBody').innerHTML = list.map((r) => `
        <tr>
          <td><span class="badge ${r.jenis === 'TWK' ? 'badge-twk' : r.jenis === 'TIU' ? 'badge-tiu' : 'badge-tkp'}">${esc(r.jenis)}</span></td>
          <td>${esc(r.kategori)}</td>
          <td><strong>${esc(r.subkategori)}</strong></td>
          <td>${r.kuota}</td>
          <td>${r.tersedia}</td>
          <td>${r.kurang}</td>
          <td><span class="badge ${r.cukup ? 'badge-success' : 'badge-danger'}">${r.cukup ? 'CUKUP' : 'KURANG'}</span></td>
        </tr>`).join('');
    } catch (e) { toast(e.message, 'error'); }
  }
  $('btnRefreshStock').onclick = loadAdminStock;

  async function loadAdminSettings() {
    try {
      const list = await callApi('admin.settings.get');
      $('settingsFieldsContainer').innerHTML = list.map((s) => `
        <div class="form-group">
          <label>${esc(s.key)} <small style="color:var(--text-muted); font-weight:400;">— ${esc(s.description)}</small></label>
          <input class="form-control" name="${esc(s.key)}" value="${esc(s.value)}">
        </div>`).join('');
    } catch (e) { toast(e.message, 'error'); }
  }
  $('settingsForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await callApi('admin.settings.update', Object.fromEntries(new FormData(e.target).entries()));
      toast('Pengaturan disimpan!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  };
  $('btnBackupDb').onclick = async () => {
    try {
      const res = await callApi('admin.backup');
      $('backupResultBox').innerHTML = `Backup berhasil dibuat: <strong>${esc(res.backupName)}</strong> — <a href="${esc(res.backupUrl)}" target="_blank">Buka di Drive</a>`;
      $('backupResultBox').classList.remove('hidden');
    } catch (e) { toast(e.message, 'error'); }
  };

  async function loadAdminLogs() {
    try {
      const logs = await callApi('admin.logs', { limit: 150 });
      $('logsTableBody').innerHTML = logs.map((l) => `
        <tr>
          <td style="white-space:nowrap;">${formatDate(l.timestamp)}</td>
          <td><code>${esc(l.username)}</code></td>
          <td>${esc(l.role)}</td>
          <td><strong>${esc(l.action)}</strong></td>
          <td>${esc(l.detail)}</td>
        </tr>`).join('');
    } catch (e) { toast(e.message, 'error'); }
  }
  $('btnRefreshLogs').onclick = loadAdminLogs;

  /* ==================== NAVIGASI PESERTA ==================== */
  function showPesertaPage(page) {
    ['dashboard', 'materials', 'videos', 'info', 'result', 'history'].forEach((p) => {
      $('pesertaPage-' + p).classList.toggle('hidden', p !== page);
    });
    document.querySelectorAll('[data-peserta-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pesertaPage === page);
    });
    if (page === 'dashboard') loadPesertaDashboard();
    else if (page === 'materials') loadPesertaMaterials('');
    else if (page === 'videos') loadPesertaVideos();
    else if (page === 'info') loadPesertaInfo();
    else if (page === 'history') loadPesertaHistory();
  }

  document.querySelectorAll('[data-peserta-page]').forEach((btn) => {
    btn.addEventListener('click', () => showPesertaPage(btn.dataset.pesertaPage));
  });
  $('btnGoMaterials').onclick = () => showPesertaPage('materials');
  $('btnBackToHistory').onclick = () => showPesertaPage('history');

  async function loadPesertaDashboard() {
    try {
      const data = await callApi('participant.dashboard');
      $('pWelcomeName').textContent = `Selamat datang, ${data.participant.full_name}!`;
      $('pWelcomeSub').textContent = `Username: ${data.participant.username} · Status: ${String(data.participant.tipe_akses || 'FULL').toUpperCase() === 'TRIAL' ? 'PESERTA TRIAL (Terbatas)' : 'FULL AKSES'} · Durasi: ${data.durationMinutes} menit`;
      const s = data.stats;
      $('pKpiGrid').innerHTML = `
        <div class="kpi-card navy"><div class="kpi-label">Total Simulasi</div><div class="kpi-value">${s.totalSimulasi}</div></div>
        <div class="kpi-card"><div class="kpi-label">Nilai Terakhir</div><div class="kpi-value">${s.lastScore}</div><div class="kpi-sub">dari 550</div></div>
        <div class="kpi-card success"><div class="kpi-label">Nilai Tertinggi</div><div class="kpi-value">${s.highScore}</div></div>
        <div class="kpi-card warning"><div class="kpi-label">Rata-Rata Nilai</div><div class="kpi-value">${s.avgScore}</div></div>
      `;

      const alertEl = $('pActiveSessionAlert');
      if (data.activeSession) {
        alertEl.innerHTML = `<strong>Sesi Ujian Aktif Ditemukan!</strong> Simulasi #${data.activeSession.simulasi_ke} belum selesai. Klik <strong>Mulai Simulasi SKD</strong> untuk melanjutkan sesi tanpa kehilangan jawaban.`;
        alertEl.classList.remove('hidden');
        $('btnStartExam').textContent = '▶ Lanjutkan Sesi Ujian';
      } else {
        alertEl.classList.add('hidden');
        $('btnStartExam').textContent = '🚀 Mulai Simulasi SKD';
      }

      destroyChart('pesertaProgress');
      STATE.charts.pesertaProgress = new Chart($('chartPesertaProgress'), {
        type: 'line',
        data: {
          labels: data.progressChart.labels,
          datasets: [{
            label: 'Total Skor',
            data: data.progressChart.total,
            borderColor: '#0F294A',
            backgroundColor: 'rgba(15,41,74,0.1)',
            fill: true,
            tension: 0.35
          }]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 550 } } }
      });

      $('pLatestMaterialsList').innerHTML = data.latestMaterials.length
        ? data.latestMaterials.map((m) => `
          <div style="padding:10px 0; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div>
              <span class="badge ${m.jenis_materi === 'TWK' ? 'badge-twk' : m.jenis_materi === 'TIU' ? 'badge-tiu' : 'badge-tkp'}">${esc(m.jenis_materi)}</span>
              <strong style="margin-left:6px; font-size:13.5px;">${esc(m.judul)}</strong>
            </div>
            <button class="btn btn-outline btn-sm" onclick="window.__viewMaterial('${esc(m.material_id)}')">Baca</button>
          </div>`).join('')
        : '<p style="color:var(--text-muted); font-size:13.5px;">Belum ada materi tersedia.</p>';
    } catch (e) { toast(e.message, 'error'); }
  }

  let _pMatCache = [];
  async function loadPesertaMaterials(jenis) {
    try {
      // Ambil seluruh materi published agar jumlah Semua / TWK / TIU / TKP selalu akurat
      const allList = await callApi('participant.materials', { jenis_materi: '' });
      _pMatCache = allList;
      const countAll = allList.length;
      const countTWK = allList.filter((m) => String(m.jenis_materi).toUpperCase() === 'TWK').length;
      const countTIU = allList.filter((m) => String(m.jenis_materi).toUpperCase() === 'TIU').length;
      const countTKP = allList.filter((m) => String(m.jenis_materi).toUpperCase() === 'TKP').length;

      if ($('btnMatCountAll')) $('btnMatCountAll').textContent = `Semua (${countAll})`;
      if ($('btnMatCountTWK')) $('btnMatCountTWK').textContent = `TWK (${countTWK})`;
      if ($('btnMatCountTIU')) $('btnMatCountTIU').textContent = `TIU (${countTIU})`;
      if ($('btnMatCountTKP')) $('btnMatCountTKP').textContent = `TKP (${countTKP})`;

      if ($('pMatSummaryGrid')) {
        $('pMatSummaryGrid').innerHTML = `
          <div class="kpi-card navy"><div class="kpi-label">Total Semua Materi</div><div class="kpi-value">${countAll}</div><div class="kpi-sub">Materi tersedia untuk dipelajari</div></div>
          <div class="kpi-card"><div class="kpi-label">Materi TWK</div><div class="kpi-value">${countTWK}</div><div class="kpi-sub">Wawasan Kebangsaan</div></div>
          <div class="kpi-card warning"><div class="kpi-label">Materi TIU</div><div class="kpi-value">${countTIU}</div><div class="kpi-sub">Intelegensia Umum</div></div>
          <div class="kpi-card success"><div class="kpi-label">Materi TKP</div><div class="kpi-value">${countTKP}</div><div class="kpi-sub">Karakteristik Pribadi</div></div>
        `;
      }

      const unlockedMatIds = new Set();
      if (isTrialUser()) {
        ['TWK', 'TIU', 'TKP'].forEach((j) => {
          const first = allList.find((m) => String(m.jenis_materi).toUpperCase() === j);
          if (first) unlockedMatIds.add(first.material_id);
        });
      }
      const list = jenis ? allList.filter((m) => String(m.jenis_materi).toUpperCase() === String(jenis).toUpperCase()) : allList;
      document.querySelectorAll('.p-mat-filter').forEach((b) => {
        const active = b.dataset.matJenis === jenis;
        b.className = 'btn btn-sm p-mat-filter ' + (active ? 'btn-navy' : 'btn-outline');
      });
      $('pMaterialsGrid').innerHTML = list.length ? list.map((m) => {
        const locked = isTrialUser() && !unlockedMatIds.has(m.material_id);
        return `
        <div class="material-card ${locked ? 'is-locked-card' : ''}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <span class="badge ${m.jenis_materi === 'TWK' ? 'badge-twk' : m.jenis_materi === 'TIU' ? 'badge-tiu' : 'badge-tkp'}">${esc(m.jenis_materi)}</span>
            ${locked ? '<span class="lock-chip">🔒 Terkunci</span>' : ''}
          </div>
          <h4 style="color:var(--navy);">${esc(m.judul)}</h4>
          <p style="font-size:13px; color:var(--text-muted);">${esc(String(m.konten || '').substring(0, 120))}...</p>
          ${locked
            ? `<button class="btn btn-outline btn-sm" style="margin-top:auto;" onclick="window.__showTrialLockedModal('Materi ${esc(m.jenis_materi)}: ${esc(m.judul)}')">🔒 Aktivasi untuk Membuka</button>`
            : `<button class="btn btn-primary btn-sm" style="margin-top:auto;" onclick="window.__viewMaterial('${esc(m.material_id)}')">Buka Materi</button>`}
        </div>`;
      }).join('') : '<p style="color:var(--text-muted);">Belum ada materi pada kategori ini.</p>';
    } catch (e) { toast(e.message, 'error'); }
  }
  document.querySelectorAll('.p-mat-filter').forEach((b) => {
    b.onclick = () => loadPesertaMaterials(b.dataset.matJenis);
  });

  const PDF_STATE = { doc: null, pageNum: 1, scale: 1.25, rendering: false, pendingPage: null, fitWidth: true };

  function base64ToUint8Array(base64) {
    const raw = atob(base64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }

  window.__togglePdfFullscreen = () => {
    const wrap = $('pdfjsShell') || $('pdfViewerWrap');
    const btn = $('btnTogglePdfFs');
    if (!wrap || !btn) return;
    const isFs = wrap.classList.toggle('is-fullscreen');
    btn.innerHTML = isFs ? '✕ Keluar Layar Penuh' : '⛶ Layar Penuh';
    if (btn.classList.contains('pdfjs-btn')) {
      btn.className = 'pdfjs-btn ' + (isFs ? 'danger' : 'primary');
    } else {
      btn.className = 'btn btn-sm ' + (isFs ? 'btn-danger' : 'btn-primary');
    }
    document.body.style.overflow = isFs ? 'hidden' : '';
    if (PDF_STATE.doc && PDF_STATE.fitWidth) {
      renderPdfJsPage(PDF_STATE.pageNum);
    }
  };

  document.addEventListener('keydown', (e) => {
    const wrap = $('pdfjsShell') || $('pdfViewerWrap');
    if (!wrap) return;
    if (e.key === 'Escape' && wrap.classList.contains('is-fullscreen')) {
      window.__togglePdfFullscreen();
    } else if (PDF_STATE.doc && document.activeElement.tagName !== 'INPUT') {
      if (e.key === 'ArrowRight' && PDF_STATE.pageNum < PDF_STATE.doc.numPages) {
        goToPdfPage(PDF_STATE.pageNum + 1);
      } else if (e.key === 'ArrowLeft' && PDF_STATE.pageNum > 1) {
        goToPdfPage(PDF_STATE.pageNum - 1);
      }
    }
  });

  async function resolvePdfDestToPage(dest) {
    if (!dest || !PDF_STATE.doc) return null;
    try {
      const explicitDest = (typeof dest === 'string') ? await PDF_STATE.doc.getDestination(dest) : dest;
      if (!explicitDest || !explicitDest[0]) return null;
      const pageRef = explicitDest[0];
      const pageIdx = (typeof pageRef === 'object')
        ? await PDF_STATE.doc.getPageIndex(pageRef)
        : Number(pageRef);
      return isNaN(pageIdx) ? null : pageIdx + 1;
    } catch (e) {
      return null;
    }
  }

  async function renderPdfJsPage(num) {
    if (!PDF_STATE.doc) return;
    if (PDF_STATE.rendering) {
      PDF_STATE.pendingPage = num;
      return;
    }
    PDF_STATE.rendering = true;
    PDF_STATE.pageNum = num;

    const canvas = $('pdfjsCanvas');
    const linkLayer = $('pdfjsLinkLayer');
    const container = $('pdfjsPageContainer');
    const viewportEl = $('pdfjsViewport');
    if (!canvas || !linkLayer || !container || !viewportEl) {
      PDF_STATE.rendering = false;
      return;
    }

    try {
      const page = await PDF_STATE.doc.getPage(num);
      let scale = PDF_STATE.scale;
      if (PDF_STATE.fitWidth) {
        const rawVp = page.getViewport({ scale: 1 });
        const availW = Math.max(300, viewportEl.clientWidth - 44);
        scale = Math.min(2.2, Math.max(0.6, availW / rawVp.width));
        PDF_STATE.scale = scale;
      }

      const dpr = window.devicePixelRatio || 1;
      const vp = page.getViewport({ scale: scale });
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = Math.floor(vp.width) + 'px';
      canvas.style.height = Math.floor(vp.height) + 'px';
      container.style.width = Math.floor(vp.width) + 'px';
      container.style.height = Math.floor(vp.height) + 'px';

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      // Render clickable link overlay (internal GoTo halaman & external URI)
      linkLayer.innerHTML = '';
      const annotations = await page.getAnnotations();
      annotations.forEach((ann) => {
        if (ann.subtype !== 'Link' || !ann.rect) return;
        const rect = vp.convertToViewportRectangle(ann.rect);
        const left = Math.min(rect[0], rect[2]);
        const top = Math.min(rect[1], rect[3]);
        const width = Math.abs(rect[2] - rect[0]);
        const height = Math.abs(rect[3] - rect[1]);
        if (width < 2 || height < 2) return;

        const a = document.createElement('a');
        a.className = 'pdfjs-link-item';
        a.style.left = left + 'px';
        a.style.top = top + 'px';
        a.style.width = width + 'px';
        a.style.height = height + 'px';

        if (ann.dest) {
          a.href = '#';
          a.title = 'Lompat ke halaman tujuan di dalam PDF';
          a.onclick = async (ev) => {
            ev.preventDefault();
            const target = await resolvePdfDestToPage(ann.dest);
            if (target) {
              goToPdfPage(target);
              viewportEl.scrollTop = 0;
            }
          };
          linkLayer.appendChild(a);
        } else if (ann.url) {
          a.href = ann.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.title = ann.url;
          linkLayer.appendChild(a);
        }
      });

      if ($('pdfjsPageInput')) $('pdfjsPageInput').value = num;
      if ($('pdfjsPageTotal')) $('pdfjsPageTotal').textContent = '/ ' + PDF_STATE.doc.numPages;
      if ($('pdfjsZoomPct')) $('pdfjsZoomPct').textContent = Math.round(scale * 100) + '%';
      if ($('pdfjsPrevBtn')) $('pdfjsPrevBtn').disabled = num <= 1;
      if ($('pdfjsNextBtn')) $('pdfjsNextBtn').disabled = num >= PDF_STATE.doc.numPages;
    } catch (err) {
      toast('Gagal merender halaman PDF: ' + err.message, 'error');
    } finally {
      PDF_STATE.rendering = false;
      if (PDF_STATE.pendingPage !== null) {
        const next = PDF_STATE.pendingPage;
        PDF_STATE.pendingPage = null;
        renderPdfJsPage(next);
      }
    }
  }

  function goToPdfPage(num) {
    if (!PDF_STATE.doc) return;
    const clamped = Math.max(1, Math.min(PDF_STATE.doc.numPages, Number(num) || 1));
    renderPdfJsPage(clamped);
  }

  async function initPdfJsReader(material) {
    const mount = $('pdfjsMount');
    if (!mount) return;
    if (!window.pdfjsLib) {
      mount.innerHTML = `<div class="pdf-viewer-wrap" id="pdfViewerWrap"><div class="pdf-viewer-toolbar"><span>📄 Pratinjau PDF</span><button type="button" id="btnTogglePdfFs" class="btn btn-primary btn-sm" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button></div><iframe class="pdf-viewer-frame" src="${esc(buildEmbeddablePdfUrl(material.doc_url))}" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`;
      return;
    }

    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    mount.innerHTML = `<div class="pdfjs-shell" id="pdfjsShell"><div class="pdfjs-status">⏳ Memuat dokumen PDF interaktif...</div></div>`;

    try {
      const pdfRes = await callApi('participant.getPdfBase64', { material_id: material.material_id }, { silent: true });
      let loadingTask = null;
      if (pdfRes && pdfRes.mode === 'BASE64' && pdfRes.base64) {
        loadingTask = window.pdfjsLib.getDocument({ data: base64ToUint8Array(pdfRes.base64) });
      } else if (pdfRes && pdfRes.mode === 'URL' && pdfRes.url) {
        loadingTask = window.pdfjsLib.getDocument({ url: pdfRes.url });
      } else if (pdfRes && pdfRes.mode === 'LARGE_DRIVE') {
        mount.innerHTML = `<div class="pdf-viewer-wrap" id="pdfViewerWrap"><div class="pdf-viewer-toolbar"><span>📄 Pratinjau PDF (ukuran besar)</span><button type="button" id="btnTogglePdfFs" class="btn btn-primary btn-sm" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button></div><iframe class="pdf-viewer-frame" src="${esc(pdfRes.url)}" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`;
        return;
      }

      PDF_STATE.doc = await loadingTask.promise;
      PDF_STATE.pageNum = 1;
      PDF_STATE.fitWidth = true;

      mount.innerHTML = `
        <div class="pdfjs-shell" id="pdfjsShell">
          <div class="pdfjs-toolbar">
            <div class="pdfjs-toolgroup">
              <button type="button" class="pdfjs-btn" id="pdfjsPrevBtn" title="Halaman sebelumnya">◀</button>
              <input type="number" min="1" max="${PDF_STATE.doc.numPages}" value="1" class="pdfjs-page-input" id="pdfjsPageInput">
              <span id="pdfjsPageTotal">/ ${PDF_STATE.doc.numPages}</span>
              <button type="button" class="pdfjs-btn" id="pdfjsNextBtn" title="Halaman berikutnya">▶</button>
            </div>
            <div class="pdfjs-toolgroup">
              <button type="button" class="pdfjs-btn" id="pdfjsZoomOut" title="Perkecil">−</button>
              <span id="pdfjsZoomPct" style="min-width:44px; text-align:center; font-weight:700;">100%</span>
              <button type="button" class="pdfjs-btn" id="pdfjsZoomIn" title="Perbesar">+</button>
              <button type="button" class="pdfjs-btn" id="pdfjsFitBtn" title="Sesuaikan lebar">Lebar</button>
            </div>
            <div class="pdfjs-toolgroup">
              <button type="button" class="pdfjs-btn primary" id="btnTogglePdfFs" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button>
            </div>
          </div>
          <div class="pdfjs-viewport" id="pdfjsViewport">
            <div class="pdfjs-page-container" id="pdfjsPageContainer">
              <canvas id="pdfjsCanvas"></canvas>
              <div class="pdfjs-link-layer" id="pdfjsLinkLayer"></div>
            </div>
          </div>
        </div>
        <div style="font-size:12px; color:var(--text-muted); margin-top:6px;">
          Klik langsung tombol/teks bertautan di dalam PDF untuk melompat ke halaman tujuan (tanpa unduh). Gunakan tombol <strong>◀ / ▶</strong> atau panah keyboard, dan <strong>Esc</strong> untuk keluar layar penuh.
        </div>`;

      $('pdfjsPrevBtn').onclick = () => goToPdfPage(PDF_STATE.pageNum - 1);
      $('pdfjsNextBtn').onclick = () => goToPdfPage(PDF_STATE.pageNum + 1);
      $('pdfjsPageInput').onchange = (e) => goToPdfPage(e.target.value);
      $('pdfjsZoomOut').onclick = () => { PDF_STATE.fitWidth = false; PDF_STATE.scale = Math.max(0.5, PDF_STATE.scale - 0.15); renderPdfJsPage(PDF_STATE.pageNum); };
      $('pdfjsZoomIn').onclick = () => { PDF_STATE.fitWidth = false; PDF_STATE.scale = Math.min(3.0, PDF_STATE.scale + 0.15); renderPdfJsPage(PDF_STATE.pageNum); };
      $('pdfjsFitBtn').onclick = () => { PDF_STATE.fitWidth = true; renderPdfJsPage(PDF_STATE.pageNum); };

      await renderPdfJsPage(1);
    } catch (e) {
      // Fallback aman ke iframe jika PDF eksternal memblokir CORS
      mount.innerHTML = `<div class="pdf-viewer-wrap" id="pdfViewerWrap"><div class="pdf-viewer-toolbar"><span>📄 Pratinjau PDF (mode cadangan)</span><button type="button" id="btnTogglePdfFs" class="btn btn-primary btn-sm" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button></div><iframe class="pdf-viewer-frame" src="${esc(buildEmbeddablePdfUrl(material.doc_url))}" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`;
    }
  }

  window.__viewMaterial = async (id) => {
    if (!_pMatCache.length) {
      try { _pMatCache = await callApi('participant.materials', { jenis_materi: '' }); } catch (e) {}
    }
    const m = _pMatCache.find((x) => x.material_id === id);
    if (!m) return showPesertaPage('materials');
    callApi('participant.markMaterial', { material_id: id }, { silent: true }).catch(() => {});
    const embed = extractYouTubeEmbed(m.video_url);
    const hasPdf = Boolean(m.doc_url);
    PDF_STATE.doc = null;
    openModal(m.judul, `
      <span class="badge ${m.jenis_materi === 'TWK' ? 'badge-twk' : m.jenis_materi === 'TIU' ? 'badge-tiu' : 'badge-tkp'}" style="margin-bottom:10px;">${esc(m.jenis_materi)}</span>
      ${m.image_url ? `<img src="${esc(m.image_url)}" style="max-width:100%; border-radius:8px; margin-bottom:12px;">` : ''}
      ${embed ? `<div class="video-embed"><iframe src="${esc(embed)}" allowfullscreen></iframe></div>` : ''}
      ${m.konten ? `<div style="white-space:pre-wrap; font-size:14px; line-height:1.65; margin-bottom:8px;">${esc(m.konten)}</div>` : ''}
      ${hasPdf ? `<div id="pdfjsMount"></div>` : ''}
    `, hasPdf);
    if (hasPdf) {
      initPdfJsReader(m);
    }
  };

  /* ==================== MESIN UJIAN CAT ==================== */
  $('btnStartExam').onclick = async () => {
    try {
      const data = await callApi('exam.start');
      if (data.status === 'COMPLETED') {
        toast('Waktu simulasi sebelumnya telah habis. Menampilkan hasil otomatis.', 'info');
        showPesertaPage('result');
        await loadResultAndReview(data.session_id);
        return;
      }
      STATE.exam = data;
      STATE.currentQIdx = 0;
      switchView('viewExam');
      renderExamNav();
      renderQuestion(0);
      startExamTimer(data.session.deadline_at, data.session.server_now);
    } catch (e) {
      if (String(e.message).includes('TRIAL_LIMIT_REACHED')) {
        window.__showTrialLockedModal('Simulasi SKD Tanpa Batas');
      } else {
        toast(e.message, 'error');
      }
    }
  };

  function startExamTimer(deadlineIso, serverNowIso) {
    if (STATE.timerInterval) clearInterval(STATE.timerInterval);
    const serverOffset = new Date(serverNowIso).getTime() - Date.now();
    const deadlineMs = new Date(deadlineIso).getTime();

    const tick = () => {
      const remaining = Math.max(0, Math.floor((deadlineMs - (Date.now() + serverOffset)) / 1000));
      const h = Math.floor(remaining / 3600);
      const m = Math.floor((remaining % 3600) / 60);
      const s = remaining % 60;
      const timerEl = $('examTimer');
      timerEl.textContent = (h > 0 ? String(h).padStart(2, '0') + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
      timerEl.classList.toggle('urgent', remaining <= 300);

      if (remaining <= 0) {
        clearInterval(STATE.timerInterval);
        toast('Waktu habis! Ujian diselesaikan otomatis.', 'warning');
        submitExamNow();
      }
    };
    tick();
    STATE.timerInterval = setInterval(tick, 1000);
  }

  function renderExamNav() {
    const grids = { TWK: $('navGridTWK'), TIU: $('navGridTIU'), TKP: $('navGridTKP') };
    Object.values(grids).forEach((g) => g.innerHTML = '');
    let answeredCount = 0;

    STATE.exam.questions.forEach((q, idx) => {
      const ans = STATE.exam.savedAnswers[q.question_id] || {};
      if (ans.jawaban) answeredCount++;
      const btn = document.createElement('button');
      btn.className = 'q-num-btn' +
        (ans.jawaban ? ' answered' : '') +
        (ans.is_flagged ? ' flagged' : '') +
        (idx === STATE.currentQIdx ? ' current' : '');
      btn.textContent = q.urutan_soal;
      btn.onclick = () => renderQuestion(idx);
      if (grids[q.jenis_soal]) grids[q.jenis_soal].appendChild(btn);
    });

    $('qProgressText').textContent = `${answeredCount} dari ${STATE.exam.questions.length} terjawab`;
  }

  function renderQuestion(idx) {
    STATE.currentQIdx = idx;
    const q = STATE.exam.questions[idx];
    const ans = STATE.exam.savedAnswers[q.question_id] || { jawaban: '', is_flagged: false };

    $('qMetaNumber').textContent = `Soal No. ${q.urutan_soal}`;
    const bCls = q.jenis_soal === 'TWK' ? 'badge-twk' : q.jenis_soal === 'TIU' ? 'badge-tiu' : 'badge-tkp';
    $('qMetaJenis').className = 'badge ' + bCls;
    $('qMetaJenis').textContent = q.jenis_soal;
    $('qMetaKategori').textContent = `${q.kategori} · ${q.subkategori}`;
    $('chkFlagQuestion').checked = Boolean(ans.is_flagged);

    $('qBodyText').textContent = q.pertanyaan;
    const imgEl = $('qBodyImage');
    if (q.image_url) {
      imgEl.src = q.image_url;
      imgEl.classList.remove('hidden');
    } else {
      imgEl.classList.add('hidden');
    }

    $('qOptionsContainer').innerHTML = q.options.map((opt) => `
      <div class="option-item ${ans.jawaban === opt.label ? 'selected' : ''}" data-opt="${esc(opt.label)}">
        <div class="opt-letter">${esc(opt.label)}</div>
        <div style="flex:1;">
          <div>${esc(opt.text)}</div>
          ${opt.img ? `<img src="${esc(opt.img)}" class="opt-img" alt="Opsi ${esc(opt.label)}">` : ''}
        </div>
      </div>`).join('');

    document.querySelectorAll('.option-item').forEach((el) => {
      el.onclick = () => saveCurrentAnswer(q.question_id, el.dataset.opt, $('chkFlagQuestion').checked);
    });

    $('chkFlagQuestion').onchange = () => {
      const cur = (STATE.exam.savedAnswers[q.question_id] || {}).jawaban || '';
      saveCurrentAnswer(q.question_id, cur, $('chkFlagQuestion').checked);
    };

    $('btnPrevQ').disabled = idx === 0;
    $('btnNextQ').disabled = idx === STATE.exam.questions.length - 1;
    renderExamNav();
  }

  async function saveCurrentAnswer(questionId, jawaban, isFlagged) {
    STATE.exam.savedAnswers[questionId] = { jawaban, is_flagged: isFlagged };
    $('examSaveStatus').textContent = 'Menyimpan...';
    $('examSaveStatus').style.color = '#FCD34D';
    renderQuestion(STATE.currentQIdx);
    try {
      await callApi('exam.saveAnswer', {
        session_id: STATE.exam.session.session_id,
        question_id: questionId,
        jawaban,
        is_flagged: isFlagged
      }, { silent: true });
      $('examSaveStatus').textContent = '✓ Tersimpan';
      $('examSaveStatus').style.color = '#86EFAC';
    } catch (e) {
      $('examSaveStatus').textContent = '⚠ Gagal simpan';
      $('examSaveStatus').style.color = '#FCA5A5';
      toast(e.message, 'error');
    }
  }

  $('btnPrevQ').onclick = () => { if (STATE.currentQIdx > 0) renderQuestion(STATE.currentQIdx - 1); };
  $('btnNextQ').onclick = () => { if (STATE.currentQIdx < STATE.exam.questions.length - 1) renderQuestion(STATE.currentQIdx + 1); };

  $('btnFinishExam').onclick = () => {
    const total = STATE.exam.questions.length;
    const answered = Object.values(STATE.exam.savedAnswers).filter((a) => a.jawaban).length;
    const unanswered = total - answered;
    if (confirm(`Akhiri simulasi sekarang?\nTerjawab: ${answered} soal\nBelum dijawab: ${unanswered} soal`)) {
      submitExamNow();
    }
  };

  async function submitExamNow() {
    if (STATE.timerInterval) clearInterval(STATE.timerInterval);
    try {
      const sid = STATE.exam.session.session_id;
      await callApi('exam.finish', { session_id: sid });
      STATE.exam = null;
      switchView('viewPeserta');
      showPesertaPage('result');
      await loadResultAndReview(sid);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  /* ==================== HASIL & PEMBAHASAN ==================== */
  async function loadResultAndReview(sessionId) {
    try {
      const data = await callApi('exam.resultReview', { session_id: sessionId });
      const r = data.result;
      $('resTitle').textContent = `Hasil Simulasi #${r.simulasi_ke} — ${r.participant_name}`;
      $('resKpiGrid').innerHTML = `
        <div class="kpi-card navy"><div class="kpi-label">Total Skor</div><div class="kpi-value">${r.total_skor}</div><div class="kpi-sub">Maks: 550 · Selesai: ${r.persentase_selesai}%</div></div>
        <div class="kpi-card"><div class="kpi-label">TWK (PG: ${r.passing.twk})</div><div class="kpi-value">${r.skor_twk}</div><div class="kpi-sub">Benar: ${r.benar_twk}/30</div></div>
        <div class="kpi-card"><div class="kpi-label">TIU (PG: ${r.passing.tiu})</div><div class="kpi-value">${r.skor_tiu}</div><div class="kpi-sub">Benar: ${r.benar_tiu}/35</div></div>
        <div class="kpi-card success"><div class="kpi-label">TKP (PG: ${r.passing.tkp})</div><div class="kpi-value">${r.skor_tkp}</div><div class="kpi-sub">Maks: 225</div></div>
        <div class="kpi-card warning"><div class="kpi-label">Tidak Dijawab</div><div class="kpi-value">${r.kosong_total}</div><div class="kpi-sub">Durasi: ${formatDuration(r.durasi_detik)}</div></div>
      `;

      destroyChart('resScores');
      STATE.charts.resScores = new Chart($('chartResultScores'), {
        type: 'bar',
        data: {
          labels: ['TWK', 'TIU', 'TKP'],
          datasets: [
            { label: 'Skor Anda', data: [r.skor_twk, r.skor_tiu, r.skor_tkp], backgroundColor: '#2B82D9' },
            { label: 'Ambang Batas', data: [r.passing.twk, r.passing.tiu, r.passing.tkp], backgroundColor: '#0F294A' }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });

      const d = r.distribusi_tkp || {};
      destroyChart('resTkp');
      STATE.charts.resTkp = new Chart($('chartResultTkpDist'), {
        type: 'bar',
        data: {
          labels: ['Bobot 5', 'Bobot 4', 'Bobot 3', 'Bobot 2', 'Bobot 1', 'Kosong'],
          datasets: [{
            label: 'Jumlah Soal',
            data: [d['5'] || 0, d['4'] || 0, d['3'] || 0, d['2'] || 0, d['1'] || 0, d['0'] || 0],
            backgroundColor: ['#16A34A', '#2B82D9', '#0EA5E9', '#D97706', '#DC2626', '#94A3B8']
          }]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
      });

      STATE.reviewItems = data.review || [];
      $('reviewSectionCard').classList.toggle('hidden', !data.reviewAllowed);
      renderReviewList('ALL');
    } catch (e) { toast(e.message, 'error'); }
  }

  function renderReviewList(filter) {
    document.querySelectorAll('.rev-filter').forEach((b) => {
      b.className = 'btn btn-sm rev-filter ' + (b.dataset.filter === filter ? 'btn-navy' : 'btn-outline');
    });

    const filtered = STATE.reviewItems.filter((it) => {
      if (filter === 'ALL') return true;
      if (['TWK', 'TIU', 'TKP'].includes(filter)) return it.jenis_soal === filter;
      return it.status_jawaban === filter;
    });

    $('reviewListContainer').innerHTML = filtered.length ? filtered.map((it) => `
      <div class="review-card status-${esc(it.status_jawaban)}">
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <div>
            <strong>No. ${it.urutan_soal}</strong> ·
            <span class="badge ${it.jenis_soal === 'TWK' ? 'badge-twk' : it.jenis_soal === 'TIU' ? 'badge-tiu' : 'badge-tkp'}">${esc(it.jenis_soal)}</span>
            <small style="color:var(--text-muted); margin-left:6px;">${esc(it.kategori)} — ${esc(it.subkategori)}</small>
          </div>
          <div>
            <span class="badge ${it.status_jawaban === 'BENAR' ? 'badge-success' : it.status_jawaban === 'SALAH' ? 'badge-danger' : it.status_jawaban === 'CUKUP' ? 'badge-warning' : ''}">${esc(it.status_jawaban)}</span>
            <strong style="margin-left:8px;">Skor: ${it.skor_diperoleh}</strong>
          </div>
        </div>
        <div style="white-space:pre-wrap; margin-bottom:10px;">${esc(it.pertanyaan)}</div>
        ${it.image_url ? `<img src="${esc(it.image_url)}" style="max-width:100%; max-height:260px; border-radius:6px; margin-bottom:10px;">` : ''}
        <div style="display:flex; flex-direction:column; gap:6px;">
          ${it.options.map((opt) => {
            const isChosen = it.jawaban_peserta === opt.label;
            const isKey = it.kunci_jawaban === opt.label;
            const bg = isKey ? '#DCFCE7' : (isChosen ? '#FEE2E2' : '#F8FAFC');
            return `<div style="padding:8px 12px; border-radius:6px; background:${bg}; font-size:13.5px; display:flex; justify-content:space-between; gap:10px;">
              <div><strong>${esc(opt.label)}.</strong> ${esc(opt.text)} ${isChosen ? '<em style="color:var(--navy);">(Pilihan Anda)</em>' : ''} ${isKey ? '<strong style="color:var(--success);">✓ Terbaik</strong>' : ''}</div>
              ${it.jenis_soal === 'TKP' ? `<span class="badge badge-twk">Bobot ${opt.bobot}</span>` : ''}
            </div>`;
          }).join('')}
        </div>
        ${it.pembahasan ? `<div class="pembahasan-box"><strong>Pembahasan:</strong><div style="white-space:pre-wrap; margin-top:4px;">${esc(it.pembahasan)}</div>${it.pembahasan_img ? `<img src="${esc(it.pembahasan_img)}" style="max-width:100%; margin-top:8px; border-radius:6px;">` : ''}</div>` : ''}
      </div>`).join('') : '<p style="color:var(--text-muted);">Tidak ada soal pada filter ini.</p>';
  }

  document.querySelectorAll('.rev-filter').forEach((b) => {
    b.onclick = () => renderReviewList(b.dataset.filter);
  });

  /* ==================== RIWAYAT & ANALITIK ==================== */
  async function loadPesertaHistory() {
    try {
      const data = await callApi('participant.history');
      const s = data.summary;
      $('histSummaryGrid').innerHTML = `
        <div class="kpi-card success"><div class="kpi-label">Nilai Tertinggi</div><div class="kpi-value">${s.highest}</div></div>
        <div class="kpi-card"><div class="kpi-label">Nilai Terendah</div><div class="kpi-value">${s.lowest}</div></div>
        <div class="kpi-card navy"><div class="kpi-label">Rata-Rata</div><div class="kpi-value">${s.average}</div></div>
        <div class="kpi-card warning"><div class="kpi-label">Perubahan Terakhir</div><div class="kpi-value">${s.delta >= 0 ? '+' : ''}${s.delta}</div></div>
        <div class="kpi-card success"><div class="kpi-label">Paling Dikuasai</div><div class="kpi-value" style="font-size:18px;">${esc(s.strongest)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Perlu Ditingkatkan</div><div class="kpi-value" style="font-size:18px;">${esc(s.weakest)}</div></div>
      `;

      destroyChart('historyLines');
      STATE.charts.historyLines = new Chart($('chartHistoryLines'), {
        type: 'line',
        data: {
          labels: data.chart.labels,
          datasets: [
            { label: 'Total', data: data.chart.total, borderColor: '#0F294A', tension: 0.3 },
            { label: 'TWK', data: data.chart.twk, borderColor: '#2B82D9', tension: 0.3 },
            { label: 'TIU', data: data.chart.tiu, borderColor: '#6366F1', tension: 0.3 },
            { label: 'TKP', data: data.chart.tkp, borderColor: '#16A34A', tension: 0.3 }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });

      $('historyTableBody').innerHTML = data.items.length ? data.items.map((it) => `
        <tr>
          <td><strong>#${it.simulasi_ke}</strong></td>
          <td>${formatDate(it.completed_at)}</td>
          <td>${it.skor_twk}</td>
          <td>${it.skor_tiu}</td>
          <td>${it.skor_tkp}</td>
          <td><strong>${it.total_skor}</strong></td>
          <td>${formatDuration(it.durasi_detik)}</td>
          <td><button class="btn btn-primary btn-sm" onclick="window.__openReview('${esc(it.session_id)}')">Lihat Hasil & Pembahasan</button></td>
        </tr>`).join('') : '<tr><td colspan="8" style="text-align:center; color:var(--text-muted);">Belum ada riwayat simulasi.</td></tr>';
    } catch (e) { toast(e.message, 'error'); }
  }

  window.__openReview = async (sid) => {
    showPesertaPage('result');
    await loadResultAndReview(sid);
  };


  /* ==================== PROTEKSI KLIK KANAN & SHORTCUT SAVE/SOURCE ==================== */
  document.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    toast('Klik kanan dinonaktifkan untuk melindungi konten aplikasi.', 'info');
  });

  document.addEventListener('keydown', function (e) {
    const key = String(e.key || '').toLowerCase();
    const ctrlOrMeta = e.ctrlKey || e.metaKey;
    const isSave = ctrlOrMeta && key === 's';
    const isViewSource = ctrlOrMeta && key === 'u';
    const isDevToolsKey = e.key === 'F12' || (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key));

    if (isSave || isViewSource || isDevToolsKey) {
      e.preventDefault();
      e.stopPropagation();
      toast('Tindakan penyimpanan halaman / lihat kode sumber dibatasi.', 'info');
      return false;
    }
  });


  /* ==================== ADMIN & PESERTA: VIDEO PEMBAHASAN & INFO ==================== */
  function extractYouTubeId(url) {
    if (!url) return '';
    const m = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/);
    return m ? m[1] : '';
  }

  let _adminVideosCache = [];
  async function loadAdminVideos() {
    try {
      const list = await callApi('admin.videos.list');
      _adminVideosCache = list;
      $('videosTableBody').innerHTML = list.length ? list.map((v) => `
        <tr>
          <td>${v.urutan}</td>
          <td><span class="badge ${v.jenis_materi === 'TWK' ? 'badge-twk' : v.jenis_materi === 'TIU' ? 'badge-tiu' : v.jenis_materi === 'TKP' ? 'badge-tkp' : 'badge-warning'}">${esc(v.jenis_materi)}</span></td>
          <td><strong>${esc(v.judul)}</strong><br><small style="color:var(--text-muted);">${esc(String(v.deskripsi || '').substring(0, 70))}</small></td>
          <td>${esc(v.durasi || '-')}</td>
          <td><span class="badge ${v.status_publikasi === 'Published' ? 'badge-success' : 'badge-warning'}">${esc(v.status_publikasi)}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-outline btn-sm" onclick="window.__editVideo('${esc(v.video_id)}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delVideo('${esc(v.video_id)}')">Hapus</button>
          </td>
        </tr>`).join('') : '<tr><td colspan="6" style="text-align:center;">Belum ada video pembahasan.</td></tr>';
    } catch (e) { toast(e.message, 'error'); }
  }

  function openVideoModal(v = null) {
    openModal(v ? 'Edit Video Pembahasan' : 'Tambah Video Pembahasan Baru', `
      <form id="formVideo">
        <input type="hidden" name="video_id" value="${esc(v ? v.video_id : '')}">
        <div class="grid-3">
          <div class="form-group">
            <label>Kategori</label>
            <select class="form-control" name="jenis_materi">
              ${['TWK','TIU','TKP','Umum'].map((j) => `<option value="${j}" ${(v && v.jenis_materi === j) ? 'selected' : ''}>${j}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Durasi (mis. 12:30)</label><input class="form-control" name="durasi" value="${esc(v ? v.durasi : '')}" placeholder="12:30"></div>
          <div class="form-group"><label>Urutan</label><input type="number" class="form-control" name="urutan" value="${esc(v ? v.urutan : 1)}"></div>
        </div>
        <div class="form-group"><label>Judul Video *</label><input class="form-control" name="judul" value="${esc(v ? v.judul : '')}" required></div>
        <div class="form-group"><label>Link Video (YouTube atau Google Drive) *</label><input class="form-control" name="video_url" value="${esc(v ? v.video_url : '')}" placeholder="https://youtu.be/... atau https://drive.google.com/file/d/..." required></div>
        <div class="form-group"><label>Deskripsi Singkat</label><textarea class="form-control" name="deskripsi">${esc(v ? v.deskripsi : '')}</textarea></div>
        <div class="form-group">
          <label>Status Publikasi</label>
          <select class="form-control" name="status_publikasi">
            <option value="Published" ${(!v || v.status_publikasi === 'Published') ? 'selected' : ''}>Published</option>
            <option value="Draft" ${(v && v.status_publikasi === 'Draft') ? 'selected' : ''}>Draft</option>
          </select>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Simpan Video</button>
      </form>
    `);
    $('formVideo').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await callApi('admin.videos.save', Object.fromEntries(new FormData(e.target).entries()));
        toast('Video pembahasan berhasil disimpan!', 'success');
        closeModal();
        loadAdminVideos();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  $('btnAddVideo').onclick = () => openVideoModal(null);
  window.__editVideo = (id) => {
    const v = _adminVideosCache.find((x) => x.video_id === id);
    if (v) openVideoModal(v);
  };
  window.__delVideo = async (id) => {
    if (!confirm('Hapus video ini?')) return;
    try {
      await callApi('admin.videos.delete', { video_id: id });
      toast('Video dihapus.', 'success');
      loadAdminVideos();
    } catch (e) { toast(e.message, 'error'); }
  };

  let _adminInfoCache = [];
  async function loadAdminInfo() {
    try {
      const list = await callApi('admin.announcements.list');
      _adminInfoCache = list;
      $('infoTableBody').innerHTML = list.length ? list.map((it) => `
        <tr>
          <td>${String(it.pin_penting) === 'true' ? '📌' : '-'}</td>
          <td><span class="badge badge-twk">${esc(it.kategori_info)}</span></td>
          <td><strong>${esc(it.judul)}</strong></td>
          <td><span class="badge ${it.status_publikasi === 'Published' ? 'badge-success' : 'badge-warning'}">${esc(it.status_publikasi)}</span></td>
          <td style="white-space:nowrap;">${formatDate(it.created_at)}</td>
          <td style="white-space:nowrap;">
            <button class="btn btn-outline btn-sm" onclick="window.__editInfo('${esc(it.announcement_id)}')">Edit</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delInfo('${esc(it.announcement_id)}')">Hapus</button>
          </td>
        </tr>`).join('') : '<tr><td colspan="6" style="text-align:center;">Belum ada informasi.</td></tr>';
    } catch (e) { toast(e.message, 'error'); }
  }

  function openInfoModal(it = null) {
    const isPin = it && String(it.pin_penting) === 'true';
    openModal(it ? 'Edit Informasi' : 'Tambah Informasi / Pengumuman Baru', `
      <form id="formInfo">
        <input type="hidden" name="announcement_id" value="${esc(it ? it.announcement_id : '')}">
        <div class="grid-2">
          <div class="form-group">
            <label>Kategori Info</label>
            <select class="form-control" name="kategori_info">
              ${['Pengumuman','Jadwal','Tips','Lainnya'].map((k) => `<option value="${k}" ${(it && it.kategori_info === k) ? 'selected' : ''}>${k}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Status</label>
            <select class="form-control" name="status_publikasi">
              <option value="Published" ${(!it || it.status_publikasi === 'Published') ? 'selected' : ''}>Published</option>
              <option value="Draft" ${(it && it.status_publikasi === 'Draft') ? 'selected' : ''}>Draft</option>
            </select>
          </div>
        </div>
        <div class="form-group"><label>Judul Informasi *</label><input class="form-control" name="judul" value="${esc(it ? it.judul : '')}" required></div>
        <div class="form-group"><label>Isi Informasi</label><textarea class="form-control" name="isi" style="min-height:130px;">${esc(it ? it.isi : '')}</textarea></div>
        <div class="form-group"><label>Link Terkait (opsional)</label><input class="form-control" name="link_url" value="${esc(it ? it.link_url : '')}" placeholder="https://..."></div>
        <label style="display:flex; align-items:center; gap:8px; margin-bottom:16px; cursor:pointer; font-size:13.5px; font-weight:600; color:var(--navy);">
          <input type="checkbox" name="pin_penting" ${isPin ? 'checked' : ''}> 📌 Tandai sebagai Informasi Penting (tampil paling atas)
        </label>
        <button type="submit" class="btn btn-primary btn-block">Simpan Informasi</button>
      </form>
    `);
    $('formInfo').onsubmit = async (e) => {
      e.preventDefault();
      const obj = Object.fromEntries(new FormData(e.target).entries());
      obj.pin_penting = Boolean(e.target.pin_penting && e.target.pin_penting.checked);
      try {
        await callApi('admin.announcements.save', obj);
        toast('Informasi berhasil disimpan!', 'success');
        closeModal();
        loadAdminInfo();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  $('btnAddInfo').onclick = () => openInfoModal(null);
  window.__editInfo = (id) => {
    const it = _adminInfoCache.find((x) => x.announcement_id === id);
    if (it) openInfoModal(it);
  };
  window.__delInfo = async (id) => {
    if (!confirm('Hapus informasi ini?')) return;
    try {
      await callApi('admin.announcements.delete', { announcement_id: id });
      toast('Informasi dihapus.', 'success');
      loadAdminInfo();
    } catch (e) { toast(e.message, 'error'); }
  };

  let _pVideosCache = [];
  let _pVidJenisFilter = '';
  async function loadPesertaVideos() {
    try {
      const list = await callApi('participant.videos');
      _pVideosCache = list;
      const cAll = list.length;
      const cTWK = list.filter((v) => v.jenis_materi === 'TWK').length;
      const cTIU = list.filter((v) => v.jenis_materi === 'TIU').length;
      const cTKP = list.filter((v) => v.jenis_materi === 'TKP').length;
      const cUmum = list.filter((v) => v.jenis_materi === 'Umum').length;
      if ($('btnVidAll')) $('btnVidAll').textContent = `Semua (${cAll})`;
      if ($('btnVidTWK')) $('btnVidTWK').textContent = `TWK (${cTWK})`;
      if ($('btnVidTIU')) $('btnVidTIU').textContent = `TIU (${cTIU})`;
      if ($('btnVidTKP')) $('btnVidTKP').textContent = `TKP (${cTKP})`;
      if ($('btnVidUmum')) $('btnVidUmum').textContent = `Umum (${cUmum})`;
      renderPesertaVideosGrid();
    } catch (e) { toast(e.message, 'error'); }
  }

  function renderPesertaVideosGrid() {
    const q = ($('inpSearchVideo') ? $('inpSearchVideo').value : '').toLowerCase().trim();
    document.querySelectorAll('.p-vid-filter').forEach((b) => {
      b.className = 'btn btn-sm p-vid-filter ' + (b.dataset.vidJenis === _pVidJenisFilter ? 'btn-navy' : 'btn-outline');
    });
    const filtered = _pVideosCache.filter((v) => {
      if (_pVidJenisFilter && v.jenis_materi !== _pVidJenisFilter) return false;
      if (q && !(String(v.judul) + ' ' + String(v.deskripsi || '')).toLowerCase().includes(q)) return false;
      return true;
    });
    $('pVideosGrid').innerHTML = filtered.length ? filtered.map((v) => {
      const ytId = extractYouTubeId(v.video_url);
      const thumb = ytId ? `https://img.youtube.com/vi/${ytId}/hqdefault.jpg` : '';
      const firstUnlockedVidId = _pVideosCache.length ? _pVideosCache[0].video_id : '';
      const isVideoLocked = isTrialUser() && v.video_id !== firstUnlockedVidId;
      const isDriveVid = isGoogleDriveUrl(v.video_url);
      const bCls = v.jenis_materi === 'TWK' ? 'badge-twk' : v.jenis_materi === 'TIU' ? 'badge-tiu' : v.jenis_materi === 'TKP' ? 'badge-tkp' : 'badge-warning';
      return `
        <div class="video-card ${isVideoLocked ? 'is-locked-card' : ''}" onclick="${isVideoLocked ? `window.__showTrialLockedModal('Video: ${esc(v.judul)}')` : `window.__playVideo('${esc(v.video_id)}')`}">
          <div class="video-thumb-wrap">
            ${thumb ? `<img src="${esc(thumb)}" alt="${esc(v.judul)}" loading="lazy">` : `<div style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:#DBEAFE; font-weight:700; font-size:13px;">${isDriveVid ? '📁 Video Google Drive' : '🎬 Video Materi'}</div>`}
            <div class="video-play-btn"><div class="video-play-circle">${isVideoLocked ? '🔒' : '▶'}</div></div>
            ${v.durasi ? `<span class="video-duration">${esc(v.durasi)}</span>` : ''}
          </div>
          <div class="video-body">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <span class="badge ${bCls}">${esc(v.jenis_materi)}</span>
              ${isVideoLocked ? '<span class="lock-chip">🔒 Terkunci</span>' : ''}
            </div>
            <div class="video-title">${esc(v.judul)}</div>
            <div class="video-desc">${esc(String(v.deskripsi || '').substring(0, 95))}${String(v.deskripsi || '').length > 95 ? '...' : ''}</div>
          </div>
        </div>`;
    }).join('') : '<p style="color:var(--text-muted);">Belum ada video pada kategori ini.</p>';
  }

  document.querySelectorAll('.p-vid-filter').forEach((b) => {
    b.onclick = () => { _pVidJenisFilter = b.dataset.vidJenis; renderPesertaVideosGrid(); };
  });
  if ($('inpSearchVideo')) $('inpSearchVideo').addEventListener('input', renderPesertaVideosGrid);

  window.__playVideo = (id) => {
    const v = _pVideosCache.find((x) => x.video_id === id);
    if (!v) return;
    const embed = buildEmbeddableVideoUrl(v.video_url);
    openModal(v.judul, `
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
        <span class="badge ${v.jenis_materi === 'TWK' ? 'badge-twk' : v.jenis_materi === 'TIU' ? 'badge-tiu' : v.jenis_materi === 'TKP' ? 'badge-tkp' : 'badge-warning'}">${esc(v.jenis_materi)}</span>
        ${v.durasi ? `<small style="color:var(--text-muted); font-weight:600;">⏱ Durasi: ${esc(v.durasi)}</small>` : ''}
      </div>
      ${embed ? `<div class="video-embed"><iframe src="${esc(embed)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>` : `<div class="alert alert-warning">Format link video belum dikenali. <a href="${esc(v.video_url)}" target="_blank">Buka Video ↗</a></div>`}
      ${v.deskripsi ? `<div style="white-space:pre-wrap; font-size:14px; line-height:1.65; margin-top:10px; color:var(--text-secondary);">${esc(v.deskripsi)}</div>` : ''}
    `, true);
  };

  let _pInfoCache = [];
  let _pInfoKatFilter = '';
  async function loadPesertaInfo() {
    try {
      const list = await callApi('participant.announcements');
      _pInfoCache = list;
      renderPesertaInfoList();
    } catch (e) { toast(e.message, 'error'); }
  }

  function renderPesertaInfoList() {
    document.querySelectorAll('.p-info-filter').forEach((b) => {
      b.className = 'btn btn-sm p-info-filter ' + (b.dataset.infoKat === _pInfoKatFilter ? 'btn-navy' : 'btn-outline');
    });
    const filtered = _pInfoCache.filter((it) => !_pInfoKatFilter || it.kategori_info === _pInfoKatFilter);
    $('pInfoListContainer').innerHTML = filtered.length ? filtered.map((it) => {
      const pinned = String(it.pin_penting) === 'true';
      return `
        <div class="info-card ${pinned ? 'pinned' : ''}">
          <div class="info-card-head">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              ${pinned ? '<span class="badge badge-warning">📌 Penting</span>' : ''}
              <span class="badge badge-twk">${esc(it.kategori_info)}</span>
              <strong style="font-size:15.5px; color:var(--navy);">${esc(it.judul)}</strong>
            </div>
            <small style="color:var(--text-muted);">${formatDate(it.created_at)}</small>
          </div>
          <div style="white-space:pre-wrap; font-size:14px; line-height:1.65; color:var(--text-secondary);">${esc(it.isi)}</div>
          ${it.link_url ? `<div style="margin-top:12px;"><button type="button" class="btn btn-primary btn-sm" onclick="window.__previewInfoFile('${esc(it.announcement_id)}')">📄 Lihat Pratinjau Berkas</button></div>` : ''}
        </div>`;
    }).join('') : '<p style="color:var(--text-muted);">Belum ada informasi pada kategori ini.</p>';
  }

  document.querySelectorAll('.p-info-filter').forEach((b) => {
    b.onclick = () => { _pInfoKatFilter = b.dataset.infoKat; renderPesertaInfoList(); };
  });


  /* ==================== AKTIVASI TRIAL & WHATSAPP ADMIN ==================== */
  const ADMIN_WA_NUMBER = '6282225245212';
  const ADMIN_WA_DISPLAY = '082225245212';

  function isTrialUser() {
    return STATE.user && String(STATE.user.role).toUpperCase() === 'PESERTA' &&
           String(STATE.user.tipe_akses || 'FULL').toUpperCase() === 'TRIAL';
  }

  window.__showTrialLockedModal = (featureLabel) => {
    const uname = STATE.user ? STATE.user.username : '-';
    const fname = STATE.user ? (STATE.user.full_name || uname) : '-';
    const msg = encodeURIComponent(`Halo Admin CPNS SMART TEST, saya ingin aktivasi akun *Full Akses*.\nNama: ${fname}\nUsername: ${uname}\nFitur yang ingin diakses: ${featureLabel}`);
    const waUrl = `https://wa.me/${ADMIN_WA_NUMBER}?text=${msg}`;
    openModal('🔒 Fitur Terkunci — Akun Peserta Trial', `
      <div style="text-align:center; padding:8px 4px;">
        <div style="font-size:42px; margin-bottom:8px;">🔒</div>
        <h3 style="color:var(--navy); margin-bottom:8px;">Aktivasi Full Akses Diperlukan</h3>
        <p style="font-size:14px; color:var(--text-secondary); line-height:1.65; margin-bottom:16px;">
          Akun Anda saat ini terdaftar sebagai <strong>Peserta Trial</strong> dengan batas akses:
        </p>
        <div style="text-align:left; background:var(--warning-soft); border:1px solid var(--warning-border); border-radius:10px; padding:14px 16px; margin-bottom:18px; font-size:13.5px; color:#92400E;">
          <div>• Simulasi SKD maksimal <strong>1×</strong></div>
          <div>• Materi Pembelajaran maksimal <strong>1 materi</strong> per kategori (TWK, TIU, TKP)</div>
          <div>• Video Pembahasan maksimal <strong>1 video</strong></div>
        </div>
        <p style="font-size:13.5px; color:var(--text-muted); margin-bottom:18px;">
          Untuk membuka <strong>seluruh fitur tanpa batas</strong> (${esc(featureLabel)}), silakan hubungi Admin untuk aktivasi akun:
        </p>
        <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-wa btn-lg btn-block" style="margin-bottom:10px;">
          💬 Hubungi Admin via WhatsApp (${ADMIN_WA_DISPLAY})
        </a>
        <button type="button" class="btn btn-outline btn-block" onclick="window.__closeModal()">Kembali</button>
      </div>
    `);
  };

  function buildEmbeddableVideoUrl(url) {
    if (!url) return '';
    const raw = String(url).trim();
    const yt = extractYouTubeEmbed(raw);
    if (yt) return yt + '?rel=0';
    // Dukungan link video Google Drive agar langsung diputar di dalam platform
    let m = raw.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) return `https://drive.google.com/file/d/${m[1]}/preview`;
    m = raw.match(/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([a-zA-Z0-9_-]+)/i);
    if (m && m[1]) return `https://drive.google.com/file/d/${m[1]}/preview`;
    return raw;
  }

  function isGoogleDriveUrl(url) {
    return /drive\.google\.com/i.test(String(url || ''));
  }

  window.__previewInfoFile = (id) => {
    const it = _pInfoCache.find((x) => x.announcement_id === id);
    if (!it || !it.link_url) return;
    const embedUrl = buildEmbeddablePdfUrl(it.link_url);
    const isDrive = isGoogleDriveUrl(it.link_url);
    const isPdf = /\.pdf(\?|$)/i.test(it.link_url) || isDrive;
    if (!isPdf) {
      window.open(it.link_url, '_blank', 'noopener,noreferrer');
      return;
    }
    PDF_STATE.doc = null;
    openModal('Pratinjau Berkas — ' + it.judul, `
      <div id="pdfjsMount"></div>
    `, true);
    // Gunakan PDF.js interaktif untuk PDF Drive/langsung, fallback iframe Drive
    (async () => {
      const mount = $('pdfjsMount');
      if (!mount) return;
      if (isDrive && window.pdfjsLib) {
        mount.innerHTML = `<div class="pdfjs-shell" id="pdfjsShell"><div class="pdfjs-status">⏳ Memuat pratinjau berkas...</div></div>`;
        try {
          const pdfRes = await callApi('participant.getAnnouncementPdfBase64', { announcement_id: it.announcement_id }, { silent: true });
          if (pdfRes && pdfRes.mode === 'BASE64' && pdfRes.base64) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
            const loadingTask = window.pdfjsLib.getDocument({ data: base64ToUint8Array(pdfRes.base64) });
            PDF_STATE.doc = await loadingTask.promise;
            PDF_STATE.pageNum = 1;
            PDF_STATE.fitWidth = true;
            mount.innerHTML = `
              <div class="pdfjs-shell" id="pdfjsShell">
                <div class="pdfjs-toolbar">
                  <div class="pdfjs-toolgroup">
                    <button type="button" class="pdfjs-btn" id="pdfjsPrevBtn">◀</button>
                    <input type="number" min="1" max="${PDF_STATE.doc.numPages}" value="1" class="pdfjs-page-input" id="pdfjsPageInput">
                    <span id="pdfjsPageTotal">/ ${PDF_STATE.doc.numPages}</span>
                    <button type="button" class="pdfjs-btn" id="pdfjsNextBtn">▶</button>
                  </div>
                  <div class="pdfjs-toolgroup">
                    <button type="button" class="pdfjs-btn" id="pdfjsZoomOut">−</button>
                    <span id="pdfjsZoomPct" style="min-width:44px; text-align:center; font-weight:700;">100%</span>
                    <button type="button" class="pdfjs-btn" id="pdfjsZoomIn">+</button>
                    <button type="button" class="pdfjs-btn" id="pdfjsFitBtn">Lebar</button>
                  </div>
                  <div class="pdfjs-toolgroup">
                    <button type="button" class="pdfjs-btn primary" id="btnTogglePdfFs" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button>
                  </div>
                </div>
                <div class="pdfjs-viewport" id="pdfjsViewport">
                  <div class="pdfjs-page-container" id="pdfjsPageContainer">
                    <canvas id="pdfjsCanvas"></canvas>
                    <div class="pdfjs-link-layer" id="pdfjsLinkLayer"></div>
                  </div>
                </div>
              </div>`;
            $('pdfjsPrevBtn').onclick = () => goToPdfPage(PDF_STATE.pageNum - 1);
            $('pdfjsNextBtn').onclick = () => goToPdfPage(PDF_STATE.pageNum + 1);
            $('pdfjsPageInput').onchange = (e) => goToPdfPage(e.target.value);
            $('pdfjsZoomOut').onclick = () => { PDF_STATE.fitWidth = false; PDF_STATE.scale = Math.max(0.5, PDF_STATE.scale - 0.15); renderPdfJsPage(PDF_STATE.pageNum); };
            $('pdfjsZoomIn').onclick = () => { PDF_STATE.fitWidth = false; PDF_STATE.scale = Math.min(3.0, PDF_STATE.scale + 0.15); renderPdfJsPage(PDF_STATE.pageNum); };
            $('pdfjsFitBtn').onclick = () => { PDF_STATE.fitWidth = true; renderPdfJsPage(PDF_STATE.pageNum); };
            await renderPdfJsPage(1);
            return;
          }
        } catch (err) {}
      }
      mount.innerHTML = `<div class="pdf-viewer-wrap" id="pdfViewerWrap"><div class="pdf-viewer-toolbar"><span>📄 Pratinjau Berkas Informasi</span><button type="button" id="btnTogglePdfFs" class="btn btn-primary btn-sm" onclick="window.__togglePdfFullscreen()">⛶ Layar Penuh</button></div><iframe class="pdf-viewer-frame" src="${esc(embedUrl)}" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`;
    })();
  };

  if ($('btnOpenRegisterTrial')) {
    $('btnOpenRegisterTrial').onclick = () => {
      openModal('Daftar Akun Peserta Trial', `
        <form id="formRegisterTrial">
          <div class="alert alert-info" style="font-size:12.5px;">
            Akun mandiri otomatis aktif sebagai <strong>Peserta Trial</strong> (1× simulasi, 1 materi per kategori, 1 video). Username dibuat otomatis &amp; unik dari nama Anda.
          </div>
          <div class="form-group"><label>Nama Lengkap *</label><input class="form-control" name="full_name" placeholder="Contoh: Andi Saputra" required></div>
          <div class="grid-2">
            <div class="form-group"><label>Email</label><input class="form-control" type="email" name="email" placeholder="opsional"></div>
            <div class="form-group"><label>No. WhatsApp</label><input class="form-control" name="phone" placeholder="08xxxxxxxxxx"></div>
          </div>
          <div class="form-group"><label>Instansi / Formasi Tujuan</label><input class="form-control" name="instansi" placeholder="opsional"></div>
          <div class="form-group"><label>Password (min. 8 karakter) *</label><input class="form-control" type="password" name="password" minlength="8" placeholder="Buat password Anda" required></div>
          <button type="submit" class="btn btn-primary btn-block btn-lg">Daftar Sekarang</button>
        </form>
      `);
      $('formRegisterTrial').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await callApi('auth.registerTrial', Object.fromEntries(new FormData(e.target).entries()));
          openModal('✅ Pendaftaran Berhasil!', `
            <div class="alert alert-success">Akun <strong>Peserta Trial</strong> Anda telah aktif. Catat username di bawah ini untuk login!</div>
            <p style="margin-bottom:8px;"><strong>Nama:</strong> ${esc(res.full_name)}</p>
            <p style="margin-bottom:8px;"><strong>Username Login:</strong> <code style="font-size:17px; background:#EFF6FF; padding:4px 10px; border-radius:6px; color:var(--navy);">${esc(res.username)}</code></p>
            <p style="margin-bottom:16px;"><strong>Status Akun:</strong> <span class="badge badge-warning">TRIAL</span></p>
            <button type="button" class="btn btn-navy btn-block" id="btnUseRegisteredUser">Gunakan Username untuk Login</button>
          `);
          $('btnUseRegisteredUser').onclick = () => {
            closeModal();
            if ($('loginUsername')) $('loginUsername').value = res.username;
          };
        } catch (err) { toast(err.message, 'error'); }
      };
    };
  }

  initApp();
})();
