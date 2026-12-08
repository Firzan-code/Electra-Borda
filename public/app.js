import { calculate } from './electre.js';
import { buildGdssWorkbookXlsx } from './xlsx.js';

const BASE_PAGES = {
  beranda: 'Beranda',
  normalisasi: 'Normalisasi',
  perbandingan: 'Perbandingan',
  dominasi: 'Dominasi',
  hasil: 'Hasil kelompok',
  riwayat: 'Riwayat'
};

const main = document.querySelector('main');
const nav = document.querySelector('nav .wrap');
const userBar = document.querySelector('#user-bar');
const message = document.querySelector('#message');

const format = value => Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const label = (name, id, optionsHtml) => `<label>${esc(name)} <select id="${id}">${optionsHtml}</select></label>`;
const options = (items, selected, getLabel = x => x.name) => items.map((x, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(getLabel(x, i))}</option>`).join('');
const heading = (title, description) => `<h1>${esc(title)}</h1><p class="lead">${esc(description)}</p>`;
const section = (title, content) => `<section><h2>${esc(title)}</h2>${content}</section>`;
const detail = (title, content) => `<details><summary>${esc(title)}</summary>${content}</details>`;

function table(headers, rows) {
  const body = rows.map(row => '<tr>' + row.map((cell, i) => i ? '<td>' + cell + '</td>' : '<th scope="row">' + cell + '</th>').join('') + '</tr>').join('');
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(h => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

let state = null;
let myResult = null;
let selectedJudgeIndex = 0;
let editingAccount = null;
let dirty = false;
let left = 0;
let right = 1;
let runs = [];
let accounts = [];
let openedRun = null;
let busy = false;
let loginError = '';
let accountError = '';
let timer;

const isSuperAdmin = () => Boolean(state?.me?.isSuperAdmin);
const isMonitorDm = () => Boolean(state?.me && !state.me.isSuperAdmin && state.me.isHighest);

function activeJudge() {
  if (!state?.me) return null;
  if (isSuperAdmin()) {
    const maxIdx = Math.max(0, (state.judges?.length || 1) - 1);
    if (selectedJudgeIndex > maxIdx) selectedJudgeIndex = 0;
    return state.judges?.[selectedJudgeIndex] || null;
  }
  return state.me;
}

function availablePages() {
  if (!state?.me) return {};
  return isSuperAdmin() ? { ...BASE_PAGES, akun: 'Kelola akun' } : BASE_PAGES;
}

function page() {
  const hash = location.hash.slice(1);
  const pages = availablePages();
  if (hash === 'akun' && state?.me && !isSuperAdmin()) return 'akun_ditolak';
  return Object.hasOwn(pages, hash) ? hash : 'beranda';
}

const platforms = () => state.scenario.alternatives.map(a => a.name);
const weightTotal = () => (activeJudge()?.weights || []).reduce((a, b) => a + Number(b), 0);
const isAssessmentLocked = () => Boolean(state?.me && (state.me.isSuperAdmin || (!state.me.isHighest && state.me.isConfirmed)));

function roleResolver(dm, idx) {
  return {
    code: dm?.code || `DM0${idx + 1}`,
    label: dm?.roleLabel || dm?.name || `Penilai ${idx + 1}`,
    short: dm?.roleLabel || dm?.name || dm?.code || `DM0${idx + 1}`,
    isHighest: Boolean(dm?.isHighest)
  };
}

function announce(text) {
  clearTimeout(timer);
  message.textContent = text;
  timer = setTimeout(() => message.textContent = '', 6500);
}

const TOKEN_KEY = 'gdss_session_token';
const getToken = () => sessionStorage.getItem(TOKEN_KEY);
const setToken = token => token ? sessionStorage.setItem(TOKEN_KEY, token) : sessionStorage.removeItem(TOKEN_KEY);

async function api(path, init = {}) {
  const headers = new Headers(init.headers || {});
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch('/api/' + path, { ...init, headers });
  const data = await response.json();
  if (response.status === 401 && path !== 'auth/login') {
    setToken(null);
    state = null;
    myResult = null;
    loginError = data.error || 'Sesi login berakhir. Silakan masuk kembali.';
    renderAuthGate();
  }
  if (!response.ok) {
    const err = new Error(data.error || 'Permintaan gagal.');
    err.status = response.status;
    throw err;
  }
  return data;
}

function dmStatusBadge(dm, isSelfDirty = false) {
  if (isSelfDirty) return '<span class="badge badge-pending">Perubahan belum disimpan</span>';
  if (dm.isConfirmed) return '<span class="badge badge-done">Sudah dikonfirmasi</span>';
  if (dm.hasFilled) return '<span class="badge badge-draft">Draf tersimpan (belum konfirmasi)</span>';
  return '<span class="badge badge-pending">Belum mengisi / konfirmasi</span>';
}

function roleBadgesHtml(target, isSelfDirty = false) {
  if (!target) return '';
  if (target.isSuperAdmin) {
    const list = state.dmStatuses || [];
    const done = list.filter(d => d.isConfirmed).length;
    return `<span class="badge badge-admin">Super Duper Admin</span><span class="badge badge-done">${done} / ${list.length} DM terkonfirmasi</span>`;
  }
  const roleBadge = target.isHighest
    ? '<span class="badge badge-highest">DM Pengawas Status</span>'
    : '<span class="badge badge-member">User Biasa</span>';
  return roleBadge + dmStatusBadge(target, isSelfDirty);
}

function toolbar(showDirty = false) {
  const me = state.me;
  return `<div class="toolbar">
    <div><strong>${esc(me.code)}</strong> - ${esc(me.roleLabel)}</div>
    <div class="role-badges">${roleBadgesHtml(me, showDirty && !me.isSuperAdmin && dirty)}</div>
    <span class="meta">${state.scenario.alternatives.length} platform · ${state.scenario.criteria.length} kriteria</span>
  </div>`;
}

function judgeSwitcherMarkup(labelText = 'Penilai aktif') {
  if (!isSuperAdmin() || !state.judges?.length) return '';
  return label(labelText, 'admin-dm-select', options(state.judges, selectedJudgeIndex, dm => `${dm.code} - ${dm.roleLabel} (${dm.isConfirmed ? 'Terkonfirmasi' : dm.hasFilled ? 'Draf' : 'Belum isi'})`));
}

function dmStatusesGrid(list) {
  const interactive = isSuperAdmin();
  return `<div class="dm-status-grid">${list.map((dm, idx) => {
    const tag = dm.isHighest ? '<span class="badge badge-highest">DM Pengawas</span>' : '<span class="badge badge-member">User Biasa</span>';
    const selectedClass = interactive && idx === selectedJudgeIndex ? ' is-selected' : '';
    const inner = `<div class="dm-card-head"><strong>${esc(dm.code)}</strong>${tag}</div>
      <div class="dm-card-role">${esc(dm.roleLabel || dm.name)} (${esc(dm.username)})</div>
      <div class="dm-card-foot">${dmStatusBadge(dm)}</div>`;
    return interactive
      ? `<button type="button" class="dm-status-card dm-card-clickable${selectedClass}" data-select-judge="${idx}">${inner}</button>`
      : `<div class="dm-status-card">${inner}</div>`;
  }).join('')}</div>`;
}

function bordaActionsMarkup() {
  const me = state.me;
  const judge = activeJudge();
  const statuses = state.dmStatuses || [];
  const pending = statuses.filter(d => !d.isConfirmed);

  if (!me.isSuperAdmin && !me.isHighest && me.isConfirmed) {
    const editBtn = '<button type="button" class="secondary" data-action="reopen-assessment">Edit penilaian</button>';
    const resultBtn = state.bordaUnlocked
      ? '<button type="button" data-action="view-group">Lihat hasil kelompok</button>'
      : '<button type="button" class="secondary" data-action="refresh-result">Periksa status hasil Borda</button>';
    const statusText = state.bordaUnlocked
      ? `Penilaian ${esc(me.code)} sudah dikonfirmasi dan dikunci. Hasil akhir Borda sudah tersedia. Klik <strong>Edit penilaian</strong> bila ingin membuka kunci untuk revisi.`
      : `Penilaian ${esc(me.code)} sudah dikonfirmasi dan dikunci. Klik <strong>Edit penilaian</strong> bila perlu merevisi nilai sebelum hasil final dikunci kembali.`;
    return `<div class="gate-actions">${editBtn}${resultBtn}</div><p class="gate-note gate-ready">${statusText}</p>`;
  }

  if (me.isSuperAdmin) {
    let bordaBtn = '';
    let note = '';
    if (statuses.length < 2) {
      bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
      note = '<p class="gate-note">Minimal harus ada 2 akun penilai untuk menjalankan konsensus Borda.</p>';
    } else if (pending.length > 0) {
      bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
      const list = pending.map(p => `${p.code} (${p.roleLabel})`).join(', ');
      note = `<p class="gate-note">Menunggu konfirmasi nilai dari: <strong>${esc(list)}</strong>. Super Duper Admin tidak mengisi penilaian sehingga perhitungan Borda menunggu konfirmasi para DM.</p>`;
    } else {
      bordaBtn = '<button type="button" data-action="calculate-borda">Hitung hasil Borda</button>';
      note = '<p class="gate-note gate-ready">Seluruh akun penilai sudah mengonfirmasi nilai. Klik <strong>Hitung hasil Borda</strong> untuk menghitung dan mempublikasikan hasil ke semua akun.</p>';
    }
    return `<div class="gate-actions">${bordaBtn}</div>${note}`;
  }

  const draftBtn = '<button type="button" class="secondary" data-action="save-draft">Simpan draf</button>';
  const confirmBtn = me.isConfirmed && !dirty
    ? '<button type="button" class="secondary" disabled>Penilaian sudah dikonfirmasi</button>'
    : '<button type="button" data-action="confirm">Simpan &amp; konfirmasi penilaian</button>';

  let bordaBtn = '';
  let note = '';

  if (me.isHighest) {
    if (dirty) {
      bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
      note = '<p class="gate-note">Anda memiliki perubahan nilai yang belum disimpan. Klik <strong>Simpan &amp; konfirmasi penilaian</strong> terlebih dahulu.</p>';
    } else if (statuses.length < 2) {
      bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
      note = '<p class="gate-note">Minimal harus ada 2 akun Decision Maker untuk menjalankan konsensus Borda.</p>';
    } else if (pending.length > 0) {
      bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
      const list = pending.map(p => `${p.code} (${p.roleLabel})`).join(', ');
      note = `<p class="gate-note">Menunggu konfirmasi nilai dari: <strong>${esc(list)}</strong>.</p>`;
    } else {
      bordaBtn = '<button type="button" data-action="calculate-borda">Hitung hasil Borda</button>';
      note = '<p class="gate-note gate-ready">Seluruh akun penilai sudah mengonfirmasi nilai. Klik <strong>Hitung hasil Borda</strong> untuk menghitung dan mempublikasikan hasil ke semua akun.</p>';
    }
  } else {
    note = '<p class="gate-note">Setelah selesai mengisi bobot dan skor, klik <strong>Simpan &amp; konfirmasi penilaian</strong>. Setelah dikonfirmasi, data akan dikunci (gunakan tombol <strong>Edit penilaian</strong> jika perlu merevisi kembali).</p>';
  }

  return `<div class="gate-actions">${draftBtn}${confirmBtn}${bordaBtn}</div>${note}`;
}

function inputField(value, j, a, min, max, title, locked = false) {
  return `<input aria-label="${esc(title)}" data-j="${j}" data-a="${a}" type="number" value="${value ?? ''}" min="${min}" max="${max}" step="0.0001" ${locked ? 'disabled readonly' : 'required'}>`;
}

function home() {
  const me = state.me;
  const judge = activeJudge();
  const locked = isAssessmentLocked();
  const rows = judge
    ? state.scenario.criteria.map((c, j) => [
        esc(c.name) + '<small>' + esc(c.unit) + ' · ' + format(c.min) + '-' + format(c.max) + '</small>',
        inputField(judge.weights[j], j, -1, 0.0001, 999999, 'Bobot ' + c.name, locked),
        ...state.scenario.alternatives.map((a, k) => inputField(judge.matrix[k][j], j, k, c.min, c.max, a.name + ' · ' + c.name, locked))
      ])
    : [];

  if (me.isSuperAdmin) {
    const statusSection = `<section class="status-section"><h2>Status pengisian &amp; konfirmasi seluruh penilai</h2><p>Klik kartu penilai di bawah untuk meninjau bobot, nilai, dan tahap ELECTRE akun tersebut (mode hanya baca).</p><div id="dm-status-panel">${dmStatusesGrid(state.dmStatuses || [])}</div><div class="gate-actions"><button type="button" class="secondary" data-action="refresh-statuses">Muat ulang status penilai</button><button type="button" class="secondary" data-action="accounts">Kelola semua akun</button></div></section>`;
    const selectorRow = `<div class="pair">${judgeSwitcherMarkup('Akun penilai yang ditinjau')}<div id="judge-edit-badge" class="role-badges">${roleBadgesHtml(judge, false)}</div></div>`;
    return heading('Panel Kendali Super Duper Admin', 'Akses penuh seluruh fitur proyek (kelola akun, pantau status DM, tinjau perhitungan, hitung Borda, ekspor, dan pulihkan riwayat), kecuali mengisi penilaian DM.') +
      toolbar(false) +
      statusSection +
      section(`Tinjauan nilai ${judge ? esc(judge.code + ' (' + judge.roleLabel + ')') : ''} (hanya baca)`, selectorRow +
        '<p>Nilai dan bobot di bawah bersifat hanya baca. Pengisian dan konfirmasi hanya dilakukan oleh akun Decision Maker masing-masing.</p>' +
        table(['Kriteria', 'Bobot', ...platforms()], rows)) +
      '<div class="foot"><strong id="total">Total bobot ' + format(weightTotal()) + '</strong>' +
      detail('Opsi sesi dan ekspor', '<p>Ekspor menghasilkan file Excel .xlsx berisi sheet seluruh penilai aktif (beserta hasil Borda jika sudah dipublikasikan).</p><button class="secondary" type="button" data-action="export">Ekspor seluruh data ke Excel</button>') + '</div>' +
      `<section class="gate-box" aria-live="polite"><h2>Publikasi konsensus Borda</h2><div id="borda-actions">${bordaActionsMarkup()}</div></section>`;
  }

  const statusSection = me.isHighest && state.dmStatuses
    ? `<section class="status-section"><h2>Status pengisian &amp; konfirmasi penilai</h2><p>DM01 dapat memantau kelengkapan seluruh penilai dan menghitung Borda setelah semua siap (pengelolaan akun dikelola oleh Super Duper Admin).</p><div id="dm-status-panel">${dmStatusesGrid(state.dmStatuses)}</div><div class="gate-actions"><button type="button" class="secondary" data-action="refresh-statuses">Muat ulang status penilai</button></div></section>`
    : '';

  const leadText = locked
    ? `Masuk sebagai ${me.roleLabel}. Penilaian akun Anda sudah dikonfirmasi dan dikunci.`
    : `Masuk sebagai ${me.roleLabel}. Bobot dan nilai di halaman ini tersimpan khusus untuk akun Anda sendiri.`;
  const tableIntro = locked
    ? '<p>Nilai dan bobot di bawah sudah dikunci setelah Anda melakukan konfirmasi. Klik tombol <strong>Edit penilaian</strong> di bawah jika ingin mengubah kembali.</p>'
    : '<p>Semakin tinggi skor, semakin baik. Untuk waktu penyelesaian, nilai yang lebih kecil lebih baik.</p>';
  const gateTitle = locked ? 'Status konfirmasi &amp; hasil kelompok' : 'Simpan &amp; konfirmasi penilaian';

  return heading(`Penilaian Akun ${me.code}`, leadText) +
    toolbar(true) +
    statusSection +
    section('Bobot dan nilai platform Anda', tableIntro +
      table(['Kriteria', 'Bobot', ...platforms()], rows)) +
    '<div class="foot"><strong id="total">Total bobot ' + format(weightTotal()) + '</strong>' +
    detail('Opsi sesi dan ekspor', '<p>Bobot dibagi dengan total bobot Anda saat dihitung. Ekspor menghasilkan file Excel .xlsx untuk akun Anda (beserta hasil Borda jika sudah dibuka).</p><button class="secondary" type="button" data-action="export">Ekspor data ke Excel</button>') + '</div>' +
    `<section class="gate-box" aria-live="polite"><h2>${gateTitle}</h2><div id="borda-actions">${bordaActionsMarkup()}</div></section>`;
}

function matrixView(matrix) {
  return table(['Kriteria', ...platforms()], state.scenario.criteria.map((c, j) => [esc(c.name), ...matrix.map(row => format(row[j]))]));
}

function normalization() {
  const target = activeJudge();
  const switcher = isSuperAdmin() ? `<div class="pair">${judgeSwitcherMarkup('Lihat normalisasi penilai')}</div>` : '';
  return heading(isSuperAdmin() ? `Normalisasi nilai ${target.code}` : 'Normalisasi nilai Anda', `Perhitungan tahap pertama ELECTRE untuk akun ${target.code} (${target.roleLabel}).`) +
    toolbar() +
    switcher +
    section('Nilai setelah pembobotan', matrixView(myResult.weighted)) +
    detail('Lihat nilai normalisasi dan rumus', '<p>R = nilai ÷ akar jumlah kuadrat nilai pada kriteria yang sama. V = R × proporsi bobot.</p>' + matrixView(myResult.normalized));
}

function pairsTable(matrix, display) {
  return table(['Platform', ...platforms()], matrix.map((row, i) => [esc(platforms()[i]), ...row.map((v, j) => i === j ? '-' : display(v))]));
}

function comparison() {
  const target = activeJudge();
  const switcher = isSuperAdmin() ? label('Penilai', 'admin-dm-select', options(state.judges, selectedJudgeIndex, dm => `${dm.code} - ${dm.roleLabel}`)) : '';
  const pair = myResult.pairs[left][right];
  const criteria = state.scenario.criteria.filter((_, j) => pair.supports[j]).map(c => esc(c.name));
  return heading(isSuperAdmin() ? `Perbandingan platform (${target.code})` : 'Perbandingan platform Anda', `Analisis berpasangan berdasarkan penilaian akun ${target.code}.`) +
    toolbar() +
    '<div class="pair">' + switcher + label('Platform', 'left', options(state.scenario.alternatives, left)) + label('dibandingkan dengan', 'right', options(state.scenario.alternatives, right)) + '</div>' +
    table(['Indeks', 'Nilai', 'Cara membaca'], [
      ['Dukungan', format(pair.concordance), 'Semakin besar, semakin banyak bobot kriteria yang mendukung platform pertama.'],
      ['Pertentangan', format(pair.discordance), 'Semakin kecil, semakin lemah keberatan terhadap platform pertama.']]) +
    section('Kriteria pendukung', '<p>' + (criteria.join(' · ') || 'Tidak ada kriteria yang mendukung platform pertama.') + '</p>') +
    detail('Lihat matriks semua pasangan', '<h3>Dukungan</h3>' + pairsTable(myResult.pairs, v => format(v.concordance)) + '<h3>Pertentangan</h3>' + pairsTable(myResult.pairs, v => format(v.discordance)));
}

function dominance() {
  const target = activeJudge();
  const switcher = isSuperAdmin() ? `<div class="pair">${judgeSwitcherMarkup('Lihat dominasi penilai')}</div>` : '';
  const rows = myResult.ranks.map((r, i) => [r.first, esc(platforms()[i]), r.score + ' dari ' + (platforms().length - 1)]).sort((a, b) => a[0] - b[0]);
  return heading(isSuperAdmin() ? `Peringkat individu (${target.code})` : 'Peringkat individu Anda', `Urutan dominasi platform menurut penilaian akun ${target.code}.`) +
    toolbar() +
    switcher +
    section('Urutan berdasarkan dominasi', table(['Peringkat', 'Platform', 'Platform yang diungguli'], rows) + '<p>Platform dengan jumlah dominasi yang sama berbagi peringkat.</p>') +
    detail('Lihat matriks dominasi dan ambang', '<p>Nilai 1 berarti dukungan mencapai ' + format(myResult.concordance) + ' dan pertentangan paling tinggi ' + format(myResult.discordance) + '.</p>' + pairsTable(myResult.dominance, String));
}

function group() {
  const pub = state.publishedResult;
  if (!state.bordaUnlocked || !pub) {
    if ((state.me.isSuperAdmin || state.me.isHighest) && state.dmStatuses) {
      return heading('Hasil akhir Borda belum tersedia', 'Seluruh penilai harus mengonfirmasi penilaiannya terlebih dahulu, kemudian Super Duper Admin atau DM01 menekan Hitung hasil Borda di Beranda.') +
        `<div class="locked-panel">
          <p class="locked-intro">Pantauan status pengisian seluruh akun penilai saat ini:</p>
          ${dmStatusesGrid(state.dmStatuses)}
          <div class="gate-actions"><button type="button" data-action="home">Kembali ke Beranda</button><button type="button" class="secondary" data-action="refresh-result">Periksa status hasil</button></div>
        </div>`;
    }
    return heading('Hasil akhir Borda belum tersedia', 'Hasil konsensus kelompok belum dibuka. Menunggu DM01 atau Super Duper Admin menyelesaikan dan menghitung hasil akhir Borda.') +
      `<div class="locked-panel">
        <p class="locked-intro">${state.me.isConfirmed ? 'Penilaian Anda sudah dikonfirmasi dan dikunci. Anda dapat melihat perhitungan individu Anda di menu Normalisasi, Perbandingan, dan Dominasi sambil menunggu hasil kelompok dibuka.' : 'Sambil menunggu hasil kelompok dibuka, Anda dapat memeriksa dan mengonfirmasi penilaian Anda di Beranda serta melihat perhitungan individu Anda di menu Normalisasi, Perbandingan, dan Dominasi.'}</p>
        <div class="gate-actions"><button type="button" data-action="home">Kembali ke Beranda</button><button type="button" class="secondary" data-action="refresh-result">Periksa status hasil</button></div>
      </div>`;
  }

  const alts = pub.alternatives.map(a => a.name);
  const top = pub.group.filter(r => r.rank === 1).map(r => alts[r.index]);
  const title = pub.status === 'no_discrimination'
    ? 'Semua platform berbagi peringkat pertama'
    : top.join(' dan ') + (top.length > 1 ? ' berbagi peringkat pertama' : ' menempati peringkat pertama');

  const dmHeaders = pub.judges.map(j => `${j.code} (${j.roleLabel || j.name})`);
  const rows = pub.group.map(r => [
    r.rank,
    esc(alts[r.index]),
    ...pub.individuals.map(d => format(d.ranks[r.index].points)),
    format(r.total)
  ]);

  return heading(title, `${format(pub.group[0].total)} poin Borda tertinggi dari ${pub.judges.length} penilai. Hasil ini dapat dilihat oleh seluruh akun.`) +
    section('Poin Borda per platform', table(['Peringkat', 'Platform', ...dmHeaders, 'Total poin'], rows)) +
    section(top.length > 1 ? 'Mengapa hasilnya seri?' : 'Bagaimana peringkat dihitung?',
      '<p>Poin dari peringkat tiap penilai dijumlahkan. Platform dengan total tertinggi yang sama berbagi peringkat pertama.</p>' +
      `<p class="hash">Rekaman #${pub.runId} · Dipublikasikan ${esc(new Date(pub.createdAt).toLocaleString('id-ID'))} · SHA-256 ${esc(pub.inputHash)}</p>`) +
    '<div class="gate-actions"><button type="button" class="secondary" data-action="history">Lihat riwayat</button></div>';
}

function historyPage() {
  const rows = runs.map(r => [esc(r.name), esc(new Date(r.date).toLocaleString('id-ID')), esc(r.winners.join(' dan ')), `<button type="button" class="link" data-run="${r.id}">Buka rincian</button>`]);
  let content = rows.length
    ? table(['Simulasi', 'Disimpan', 'Rekomendasi', 'Tindakan'], rows)
    : '<p>Belum ada hasil kelompok yang dipublikasikan. Super Duper Admin atau DM01 akan mempublikasikan hasil setelah seluruh penilai mengonfirmasi.</p><button type="button" data-action="home">Kembali ke Beranda</button>';

  if (openedRun) {
    const run = runs.find(r => r.id === openedRun);
    if (run) {
      const restorePart = state.me.isSuperAdmin
        ? '<button type="button" data-action="restore">Pulihkan nilai rekaman ini ke semua penilai</button>'
        : '<p class="meta">Hanya Super Duper Admin yang dapat memulihkan nilai rekaman lama ke sesi aktif.</p>';
      content += section('Rincian rekaman #' + run.id, '<p>' + esc(run.winners.join(' dan ')) + ' · ' + esc(new Date(run.date).toLocaleString('id-ID')) + '</p><p class="hash">SHA-256 · ' + esc(run.hash) + '</p>' + restorePart);
    }
  }
  return heading('Riwayat perhitungan', 'Rekaman hasil konsensus kelompok yang pernah dipublikasikan ke database.') + section('Hasil tersimpan', content);
}

function accountsPage() {
  const dmAccounts = accounts.filter(acc => acc.kind === 'dm');
  const rows = accounts.map(acc => {
    let hierarchy = '<span class="badge badge-member">User Biasa</span>';
    if (acc.isSuperAdmin) hierarchy = '<span class="badge badge-admin">Super Duper Admin</span>';
    else if (acc.isHighest) hierarchy = '<span class="badge badge-highest">DM Pengawas Status</span>';

    const statusCol = acc.isSuperAdmin
      ? '<span class="meta">Tidak ikut menilai</span>'
      : dmStatusBadge(acc);

    const editBtn = `<button type="button" class="secondary btn-sm" data-edit-kind="${esc(acc.kind)}" data-edit-id="${acc.id}">Edit</button>`;
    const deleteBtn = acc.kind === 'dm' && !acc.isHighest
      ? `<button type="button" class="danger btn-sm" data-delete-account="${acc.id}" data-code="${esc(acc.code)}" ${dmAccounts.length <= 2 ? 'disabled' : ''}>Hapus</button>`
      : '';

    return [
      esc(acc.code),
      `${esc(acc.name)}<small>${esc(acc.roleLabel)}</small>`,
      `<code>${esc(acc.username)}</code>`,
      hierarchy,
      statusCol,
      `<div class="row-actions">${editBtn}${deleteBtn}</div>`
    ];
  });

  const errorBanner = accountError ? `<div class="form-error" role="alert">${esc(accountError)}</div>` : '';

  const editCard = editingAccount
    ? `<div class="account-card account-card-edit">
        <h2>Edit akun ${esc(editingAccount.code)}</h2>
        <p class="meta">Ubah nama, label peran, username, atau isi password baru untuk mereset sandi akun ini.</p>
        <form id="edit-account-form">
          <div class="form-grid">
            <label class="field-group">Nama <input type="text" name="name" required minlength="2" maxlength="100" value="${esc(editingAccount.name)}"></label>
            <label class="field-group">Label Peran <input type="text" name="roleLabel" required minlength="2" maxlength="120" value="${esc(editingAccount.roleLabel)}"></label>
            <label class="field-group">Username Login <input type="text" name="username" required minlength="3" maxlength="30" pattern="[a-zA-Z0-9_-]+" value="${esc(editingAccount.username)}"></label>
            <label class="field-group">Password Baru (opsional) <input type="password" name="password" minlength="4" maxlength="100" placeholder="Kosongkan bila sandi tetap"></label>
          </div>
          ${errorBanner}
          <div class="gate-actions">
            <button type="submit">Simpan perubahan akun</button>
            <button type="button" class="secondary" data-action="cancel-edit-account">Batal</button>
          </div>
        </form>
      </div>`
    : '';

  return heading('Kelola Semua Akun', 'Khusus Super Duper Admin: tambah penilai baru, ubah profil atau sandi akun yang ada, maupun hapus akun user biasa.') +
    editCard +
    `<div class="account-card">
      <h2>Buat akun User Biasa (Penilai baru)</h2>
      <p class="meta">Akun baru otomatis mendapat kode DM berikutnya sebagai User Biasa beserta profil nilai awal yang harus diisi dan dikonfirmasi.</p>
      <form id="create-account-form">
        <div class="form-grid">
          <label class="field-group">Nama / Jabatan <input type="text" name="name" required minlength="2" maxlength="100" placeholder="Contoh: Penguji Eksternal"></label>
          <label class="field-group">Label Peran (opsional) <input type="text" name="roleLabel" maxlength="120" placeholder="Kosongkan jika sama dengan nama"></label>
          <label class="field-group">Username Login <input type="text" name="username" required minlength="3" maxlength="30" pattern="[a-zA-Z0-9_-]+" placeholder="Contoh: dm04"></label>
          <label class="field-group">Password <input type="password" name="password" required minlength="4" maxlength="100" placeholder="Minimal 4 karakter"></label>
        </div>
        ${!editingAccount ? errorBanner : ''}
        <div class="gate-actions"><button type="submit">Tambah akun penilai</button></div>
      </form>
    </div>` +
    section('Daftar semua akun (' + accounts.length + ' akun)', table(['Kode', 'Nama & Peran', 'Username', 'Hak Akses', 'Status Penilai', 'Aksi'], rows));
}

function accessDeniedView() {
  return heading('Akses dibatasi', 'Halaman Kelola Akun hanya dapat diakses oleh Super Duper Admin.') +
    '<div class="gate-actions"><button type="button" data-action="home">Kembali ke Beranda</button></div>';
}

function loginView() {
  const errHtml = loginError ? `<div class="form-error" role="alert">${esc(loginError)}</div>` : '';
  return `<div class="login-wrap">
    <h1>Masuk Sistem GDSS</h1>
    <p class="lead">Setiap tab browser memiliki sesi masuk sendiri sehingga akun Admin dan para Decision Maker bisa dibuka bersamaan tanpa tercampur.</p>
    <form id="login-form" class="form-stack">
      <label class="field-group">Username <input type="text" name="username" required autocomplete="username" placeholder="Contoh: admin atau dm01"></label>
      <label class="field-group">Password <input type="password" name="password" required autocomplete="current-password" placeholder="Masukkan password"></label>
      ${errHtml}
      <button type="submit">Masuk</button>
    </form>
    <details>
      <summary>Daftar akun simulasi bawaan</summary>
      <p><strong>admin</strong> (Super Duper Admin, sandi: <code>admin123</code>), <strong>dm01</strong> (DM01 Pengawas Status &amp; Penilai, sandi: <code>dm01123</code>), <strong>dm02</strong> &amp; <strong>dm03</strong> (User Biasa, sandi: <code>dm02123</code>, <code>dm03123</code>).</p>
    </details>
  </div>`;
}

function renderAuthGate() {
  userBar.innerHTML = '<small>Simulasi akademik</small>';
  nav.innerHTML = '';
  main.innerHTML = loginView();
  document.title = 'Masuk · GDSS';
}

const screens = {
  beranda: home,
  normalisasi: normalization,
  perbandingan: comparison,
  dominasi: dominance,
  hasil: group,
  riwayat: historyPage,
  akun: accountsPage,
  akun_ditolak: accessDeniedView
};

function render() {
  if (!state?.me) {
    renderAuthGate();
    return;
  }
  const pages = availablePages();
  const active = page();
  const me = state.me;

  userBar.innerHTML = `<span class="user-chip">${esc(me.code)} · ${esc(me.username)}</span>` +
    '<a href="/" target="_blank" rel="noopener noreferrer" class="header-link-btn">Buka sesi tab baru</a>' +
    '<button type="button" class="logout-btn" id="btn-logout">Keluar</button>';

  nav.innerHTML = Object.entries(pages).map(([id, name]) => {
    const lockSuffix = id === 'hasil' && !state.bordaUnlocked ? ' (Terkunci)' : '';
    return `<a href="#${id}" ${id === active ? 'aria-current="page"' : ''}>${esc(name)}${lockSuffix ? `<span class="nav-lock">${lockSuffix}</span>` : ''}</a>`;
  }).join('');

  main.innerHTML = screens[active]();
  const pageTitle = pages[active] || 'Akses dibatasi';
  document.title = `${pageTitle} (${me.code}) · GDSS`;
}

function errorView(error) {
  main.innerHTML = heading('Halaman belum bisa dimuat', error.message) + '<div class="toolbar"><button type="button" data-action="retry">Coba lagi</button></div>';
}

function computeMyElectre() {
  const target = activeJudge();
  if (!target) { myResult = null; return; }
  const single = {
    criteria: state.scenario.criteria,
    alternatives: state.scenario.alternatives,
    judges: [target]
  };
  myResult = calculate(single).individuals[0];
}

async function refreshScenario() {
  state = await api('scenario');
  dirty = false;
  computeMyElectre();
}

async function navigate() {
  try {
    if (!state) {
      if (!getToken()) {
        renderAuthGate();
        return;
      }
      const auth = await api('auth/me');
      if (!auth.authenticated) {
        setToken(null);
        renderAuthGate();
        return;
      }
      await refreshScenario();
    }
    const active = page();
    if (active === 'riwayat') runs = await api('runs');
    if (active === 'akun' && isSuperAdmin()) accounts = (await api('accounts')).accounts;
    if (active === 'hasil') await refreshScenario();
    computeMyElectre();
    render();
  } catch (error) {
    if (error.status === 401) renderAuthGate();
    else errorView(error);
  }
}

function valid() {
  const invalid = main.querySelector('input:invalid');
  if (invalid) invalid.reportValidity();
  return !invalid;
}

function syncBerandaDirtyState() {
  const actionsWrap = document.querySelector('#borda-actions');
  if (actionsWrap) actionsWrap.innerHTML = bordaActionsMarkup();
  if (isSuperAdmin()) {
    const judgeBadge = document.querySelector('#judge-edit-badge');
    if (judgeBadge) judgeBadge.innerHTML = roleBadgesHtml(activeJudge(), true);
  } else {
    const roleBadges = document.querySelector('.toolbar .role-badges');
    if (roleBadges) roleBadges.innerHTML = roleBadgesHtml(state.me, true);
  }
}

main.addEventListener('input', event => {
  const field = event.target;
  const target = activeJudge();
  if (!field.matches('input[data-j]') || !state?.me || !target || isAssessmentLocked()) return;
  const wasDirty = dirty;
  dirty = true;
  if (field.validity.valid) {
    const a = Number(field.dataset.a), j = Number(field.dataset.j);
    if (a < 0) target.weights[j] = field.valueAsNumber;
    else target.matrix[a][j] = field.valueAsNumber;
    computeMyElectre();
    const totalEl = document.querySelector('#total');
    if (totalEl) totalEl.textContent = 'Total bobot ' + format(weightTotal());
  }
  if (!wasDirty) syncBerandaDirtyState();
});

main.addEventListener('change', async event => {
  const field = event.target;
  if (!field.matches('select') || !state?.me) return;
  const i = Number(field.value);
  if (field.id === 'admin-dm-select') {
    if (i === selectedJudgeIndex) return;
    selectedJudgeIndex = i;
    computeMyElectre();
    render();
    document.getElementById('admin-dm-select')?.focus();
    return;
  }
  if (field.id === 'left') { if (right === i) right = left; left = i; }
  if (field.id === 'right') { if (left === i) left = right; right = i; }
  render();
  document.getElementById(field.id)?.focus();
});

main.addEventListener('submit', async event => {
  if (event.target.id === 'login-form') {
    event.preventDefault();
    if (busy) return;
    busy = true;
    loginError = '';
    selectedJudgeIndex = 0;
    editingAccount = null;
    const form = new FormData(event.target);
    try {
      const res = await api('auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), password: form.get('password') })
      });
      setToken(res.token);
      await refreshScenario();
      location.hash = 'beranda';
      render();
      announce(`Selamat datang, ${state.me.code} (${state.me.roleLabel}).`);
    } catch (error) {
      loginError = error.message;
      renderAuthGate();
    } finally {
      busy = false;
    }
    return;
  }

  if (event.target.id === 'create-account-form') {
    event.preventDefault();
    if (busy || !isSuperAdmin()) return;
    busy = true;
    accountError = '';
    const form = new FormData(event.target);
    try {
      const res = await api('accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          roleLabel: form.get('roleLabel'),
          username: form.get('username'),
          password: form.get('password')
        })
      });
      accounts = (await api('accounts')).accounts;
      await refreshScenario();
      render();
      announce(`Akun ${res.account.code} (${res.account.username}) berhasil dibuat.`);
    } catch (error) {
      accountError = error.message;
      render();
    } finally {
      busy = false;
    }
    return;
  }

  if (event.target.id === 'edit-account-form') {
    event.preventDefault();
    if (busy || !isSuperAdmin() || !editingAccount) return;
    busy = true;
    accountError = '';
    const form = new FormData(event.target);
    try {
      const res = await api(`accounts/${editingAccount.kind}/${editingAccount.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          roleLabel: form.get('roleLabel'),
          username: form.get('username'),
          password: form.get('password')
        })
      });
      editingAccount = null;
      accounts = (await api('accounts')).accounts;
      await refreshScenario();
      render();
      announce(`Akun ${res.account.code} berhasil diperbarui.`);
    } catch (error) {
      accountError = error.message;
      render();
    } finally {
      busy = false;
    }
  }
});

function exportExcel() {
  const judges = isSuperAdmin() ? (state.judges || []) : [state.me];
  const bytes = buildGdssWorkbookXlsx({
    scenario: {
      id: state.scenario.id,
      name: state.scenario.name,
      alternatives: state.scenario.alternatives,
      criteria: state.scenario.criteria,
      judges
    },
    result: null,
    publishedResult: state.bordaUnlocked ? state.publishedResult : null,
    roleResolver,
    confirmed: judges.map(j => Boolean(j.isConfirmed)),
    bordaUnlocked: state.bordaUnlocked
  });
  const fileName = isSuperAdmin() ? 'gdss-semua-penilai.xlsx' : `penilaian-${state.me.code.toLowerCase()}.xlsx`;
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce(`Berkas Excel ${fileName} berhasil diekspor.`);
}

userBar.addEventListener('click', async event => {
  if (event.target.id !== 'btn-logout' || busy) return;
  busy = true;
  try {
    await api('auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  } catch {}
  setToken(null);
  state = null;
  myResult = null;
  selectedJudgeIndex = 0;
  editingAccount = null;
  dirty = false;
  openedRun = null;
  loginError = '';
  accountError = '';
  location.hash = 'beranda';
  renderAuthGate();
  announce('Anda telah keluar dari sesi.');
  busy = false;
});

main.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || busy) return;
  try {
    if (button.dataset.run) {
      openedRun = Number(button.dataset.run);
      render();
      return;
    }
    if (button.dataset.selectJudge !== undefined) {
      if (!isSuperAdmin()) return;
      const i = Number(button.dataset.selectJudge);
      if (i === selectedJudgeIndex) return;
      selectedJudgeIndex = i;
      computeMyElectre();
      render();
      announce(`Menampilkan tinjauan penilaian ${activeJudge()?.code || ''}.`);
      return;
    }
    if (button.dataset.editId) {
      if (!isSuperAdmin()) return;
      const targetId = Number(button.dataset.editId);
      const kind = button.dataset.editKind;
      const acc = accounts.find(a => a.kind === kind && a.id === targetId);
      if (!acc) return;
      editingAccount = { ...acc };
      accountError = '';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (button.dataset.deleteAccount) {
      if (!isSuperAdmin()) return;
      const targetId = Number(button.dataset.deleteAccount);
      const code = button.dataset.code || '';
      if (!confirm(`Yakin ingin menghapus akun ${code}? Semua bobot dan evaluasi milik ${code} akan ikut terhapus.`)) return;
      busy = true;
      await api('accounts/' + targetId, { method: 'DELETE' });
      if (editingAccount?.kind === 'dm' && editingAccount.id === targetId) editingAccount = null;
      accounts = (await api('accounts')).accounts;
      await refreshScenario();
      render();
      announce(`Akun ${code} berhasil dihapus.`);
      return;
    }

    switch (button.dataset.action) {
      case 'retry': await navigate(); break;
      case 'home': location.hash = 'beranda'; break;
      case 'accounts': location.hash = 'akun'; break;
      case 'view-group': location.hash = 'hasil'; break;
      case 'history': location.hash = 'riwayat'; break;
      case 'cancel-edit-account': {
        editingAccount = null;
        accountError = '';
        render();
        break;
      }
      case 'refresh-statuses': {
        if (dirty) {
          announce('Simpan perubahan Anda terlebih dahulu sebelum memuat ulang status.');
          return;
        }
        busy = true;
        await refreshScenario();
        render();
        announce('Status pengisian seluruh penilai telah diperbarui.');
        break;
      }
      case 'refresh-result': {
        busy = true;
        await refreshScenario();
        render();
        announce(state.bordaUnlocked ? 'Hasil akhir Borda sudah tersedia.' : 'Hasil Borda belum dibuka oleh DM01 atau Super Duper Admin.');
        break;
      }
      case 'export': if (valid()) exportExcel(); break;
      case 'save-draft': {
        if (isSuperAdmin()) {
          announce('Super Duper Admin tidak dapat mengisi atau mengubah penilaian DM.');
          return;
        }
        if (isAssessmentLocked()) {
          announce(`Penilaian ${state.me.code} sudah dikonfirmasi dan dikunci sehingga tidak dapat diubah lagi.`);
          return;
        }
        const target = activeJudge();
        if (!target || !valid()) return;
        busy = true;
        state = await api('my-assessment', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            weights: target.weights,
            matrix: target.matrix,
            confirm: false
          })
        });
        dirty = false;
        computeMyElectre();
        render();
        announce(`Draf penilaian ${target.code} tersimpan ke database.`);
        break;
      }
      case 'confirm': {
        if (isSuperAdmin()) {
          announce('Super Duper Admin tidak dapat mengisi atau mengubah penilaian DM.');
          return;
        }
        if (isAssessmentLocked()) {
          announce(`Penilaian ${state.me.code} sudah dikonfirmasi dan dikunci sehingga tidak dapat diubah lagi.`);
          return;
        }
        const target = activeJudge();
        if (!target || !valid()) return;
        busy = true;
        state = await api('my-assessment', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            weights: target.weights,
            matrix: target.matrix,
            confirm: true
          })
        });
        dirty = false;
        computeMyElectre();
        render();
        announce(`Penilaian ${target.code} berhasil disimpan dan dikonfirmasi.`);
        break;
      }
      case 'reopen-assessment': {
        if (isSuperAdmin()) {
          announce('Super Duper Admin tidak dapat mengisi atau membuka kunci penilaian DM.');
          return;
        }
        const target = activeJudge();
        if (!target?.isConfirmed) return;
        if (state.bordaUnlocked && !confirm(`Hasil kelompok Borda sudah dibuka. Membuka kunci ${target.code} akan meminta hitung ulang hasil Borda. Lanjutkan?`)) {
          return;
        }
        busy = true;
        state = await api('my-assessment/reopen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        dirty = false;
        computeMyElectre();
        render();
        announce(`Penilaian ${target.code} dibuka kembali untuk diedit. Simpan & konfirmasi kembali setelah selesai.`);
        break;
      }
      case 'calculate-borda': {
        if (!valid()) return;
        if (!isSuperAdmin() && !state.me.isHighest) {
          announce('Hanya Super Duper Admin atau DM01 yang dapat menghitung hasil Borda.');
          return;
        }
        if (dirty) {
          announce('Simpan perubahan nilai terlebih dahulu sebelum menghitung hasil Borda.');
          return;
        }
        const pending = (state.dmStatuses || []).filter(d => !d.isConfirmed);
        if (pending.length) {
          announce('Menunggu konfirmasi dari: ' + pending.map(p => p.code).join(', '));
          document.querySelector('#dm-status-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        busy = true;
        try {
          state = await api('borda/calculate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
          });
        } catch (err) {
          await refreshScenario().catch(() => {});
          render();
          throw err;
        }
        computeMyElectre();
        location.hash = 'hasil';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        announce('Hasil akhir Borda berhasil dihitung dan dapat dilihat oleh seluruh akun.');
        break;
      }
      case 'restore': {
        if (!isSuperAdmin() || !openedRun) return;
        busy = true;
        state = await api(`runs/${openedRun}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        dirty = false;
        computeMyElectre();
        location.hash = 'beranda';
        render();
        announce('Nilai rekaman dimuat ke seluruh penilai. Silakan konfirmasi ulang seluruh penilai.');
        break;
      }
    }
  } catch (error) {
    announce(error.message);
  } finally {
    busy = false;
  }
});

nav.addEventListener('click', event => {
  if (state?.me && page() === 'beranda' && !valid()) event.preventDefault();
});
window.addEventListener('hashchange', navigate);
navigate();
