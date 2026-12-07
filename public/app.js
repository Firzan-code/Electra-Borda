import { calculate } from './electre.js';
import { buildGdssWorkbookXlsx } from './xlsx.js';

const pages = { beranda: 'Beranda', normalisasi: 'Normalisasi', perbandingan: 'Perbandingan', dominasi: 'Dominasi', hasil: 'Hasil kelompok', riwayat: 'Riwayat' };
const DM_ROLES = {
  DM01: { label: 'Dosen Pembimbing / Ketua Program Studi', short: 'Dosen Pembimbing / Kaprodi', isHighest: true },
  DM02: { label: 'Dosen Pengampu / Asisten Laboratorium', short: 'Dosen Pengampu / Aslab', isHighest: false },
  DM03: { label: 'Perwakilan Mahasiswa', short: 'Perwakilan Mahasiswa', isHighest: false }
};

const main = document.querySelector('main');
const nav = document.querySelector('nav .wrap');
const message = document.querySelector('#message');
const format = value => value.toLocaleString('id-ID', { maximumFractionDigits: 4 });
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const label = (name, id, options) => `<label>${esc(name)} <select id="${id}">${options}</select></label>`;
const options = (items, selected, getLabel = x => x.name) => items.map((x, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(getLabel(x, i))}</option>`).join('');
const heading = (title, description) => `<h1>${esc(title)}</h1><p class="lead">${esc(description)}</p>`;
const section = (title, content) => `<section><h2>${esc(title)}</h2>${content}</section>`;
const detail = (title, content) => `<details><summary>${esc(title)}</summary>${content}</details>`;

function roleInfo(dm, index) {
  const code = dm?.code || `DM0${index + 1}`;
  const mapped = DM_ROLES[code];
  if (mapped) return { code, ...mapped };
  return { code, label: dm?.name || code, short: dm?.name || code, isHighest: index === 0 };
}

function table(headers, rows) {
  const body = rows.map(row => '<tr>' + row.map((cell, i) => i ? '<td>' + cell + '</td>' : '<th scope="row">' + cell + '</th>').join('') + '</tr>').join('');
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(h => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

let scenario, revision, result, judgeIndex = 0, left = 0, right = 1;
let confirmed = [], bordaUnlocked = false;
let runs = [], openedRun, savedId, saving = false, timer;

const page = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'beranda';
const judge = () => scenario.judges[judgeIndex];
const individual = () => result.individuals[judgeIndex];
const platforms = () => scenario.alternatives.map(a => a.name);
const weightTotal = () => judge().weights.reduce((a, b) => a + Number(b), 0);
const allConfirmed = () => confirmed.length === scenario.judges.length && confirmed.every(Boolean);
const pendingJudges = () => scenario.judges
  .map((dm, idx) => ({ dm, idx, info: roleInfo(dm, idx) }))
  .filter(item => !confirmed[item.idx]);

function announce(text) {
  clearTimeout(timer);
  message.textContent = text;
  timer = setTimeout(() => message.textContent = '', 6500);
}

async function api(path, init) {
  const response = await fetch('/api/' + path, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Permintaan gagal.');
  return data;
}

function judgeOptionLabel(dm, idx) {
  const info = roleInfo(dm, idx);
  return `${info.code} · ${info.label}${info.isHighest ? ' (DM Tertinggi)' : ''}`;
}

function roleBadgesHtml(info, isDone) {
  const roleBadge = info.isHighest
    ? '<span class="badge badge-highest">DM Tertinggi</span>'
    : '<span class="badge badge-member">Anggota Penilai</span>';
  const statusBadge = isDone
    ? '<span class="badge badge-done">Sudah dikonfirmasi</span>'
    : '<span class="badge badge-pending">Belum dikonfirmasi</span>';
  return roleBadge + statusBadge;
}

function navInnerHtml(active) {
  return Object.entries(pages).map(([id, name]) => {
    const lockSuffix = id === 'hasil' && !bordaUnlocked ? ' (Terkunci)' : '';
    return `<a href="#${id}" ${id === active ? 'aria-current="page"' : ''}>${name}${lockSuffix ? `<span class="nav-lock">${lockSuffix}</span>` : ''}</a>`;
  }).join('');
}

function toolbar(action = '') {
  const info = roleInfo(judge(), judgeIndex);
  return `<div class="toolbar">
    ${label('Penilai', 'judge', options(scenario.judges, judgeIndex, judgeOptionLabel))}
    <div class="role-badges">${roleBadgesHtml(info, confirmed[judgeIndex])}</div>
    <span class="meta">${scenario.alternatives.length} platform · ${scenario.criteria.length} kriteria · ${scenario.judges.length} penilai</span>
    ${action}
  </div>`;
}

function dmStatusGrid(interactive = false) {
  return `<div class="dm-status-grid">${scenario.judges.map((dm, idx) => {
    const info = roleInfo(dm, idx);
    const isDone = Boolean(confirmed[idx]);
    const isCurrent = idx === judgeIndex;
    const tag = info.isHighest ? '<span class="badge badge-highest">DM Tertinggi</span>' : '';
    const status = `<span class="badge ${isDone ? 'badge-done' : 'badge-pending'}">${isDone ? 'Sudah dikonfirmasi' : 'Belum dikonfirmasi'}</span>`;
    const inner = `<div class="dm-card-head"><strong>${esc(info.code)}</strong>${tag}</div>
      <div class="dm-card-role">${esc(info.label)}</div>
      <div class="dm-card-foot">${status}</div>`;
    if (interactive) {
      return `<button type="button" class="dm-status-card ${isCurrent ? 'is-active' : ''}" data-select-judge="${idx}">${inner}</button>`;
    }
    return `<div class="dm-status-card">${inner}</div>`;
  }).join('')}</div>`;
}

function nextPendingJudge() {
  return scenario.judges
    .map((dm, idx) => ({ dm, idx, info: roleInfo(dm, idx) }))
    .find(item => item.idx !== judgeIndex && !confirmed[item.idx]);
}

function highestJudgeIndex() {
  const found = scenario.judges.findIndex((dm, idx) => roleInfo(dm, idx).isHighest);
  return found >= 0 ? found : 0;
}

function bordaActionsMarkup() {
  const info = roleInfo(judge(), judgeIndex);
  const isCurrentConfirmed = Boolean(confirmed[judgeIndex]);
  const readyForBorda = allConfirmed();
  const pending = pendingJudges();
  const nextPending = nextPendingJudge();
  const highestIdx = highestJudgeIndex();

  const confirmBtn = isCurrentConfirmed
    ? '<button type="button" class="secondary" disabled>Penilaian sudah dikonfirmasi</button>'
    : '<button type="button" data-action="confirm">Konfirmasi penilaian saya</button>';

  let nextBtn = '';
  if (isCurrentConfirmed && nextPending) {
    nextBtn = `<button type="button" class="secondary" data-select-judge="${nextPending.idx}">Lanjut ke ${esc(nextPending.info.code)} (${esc(nextPending.info.short)})</button>`;
  } else if (isCurrentConfirmed && readyForBorda && !info.isHighest) {
    nextBtn = `<button type="button" data-select-judge="${highestIdx}">Beralih ke DM01 (DM Tertinggi)</button>`;
  }

  let bordaBtn = '';
  let note;
  if (!info.isHighest) {
    note = readyForBorda
      ? '<p class="gate-note gate-ready">Seluruh penilai sudah mengonfirmasi nilai. Silakan beralih ke <strong>DM01 (DM Tertinggi)</strong> untuk menghitung hasil akhir Borda.</p>'
      : '<p class="gate-note">Perhitungan akhir Borda hanya dapat dijalankan oleh <strong>DM Tertinggi (DM01)</strong> setelah seluruh penilai mengonfirmasi nilai.</p>';
  } else if (!readyForBorda) {
    bordaBtn = '<button type="button" class="btn-locked" aria-disabled="true" data-action="calculate-borda">Hitung hasil Borda</button>';
    const waitingList = pending.map(p => `${p.info.code} (${p.info.short})`).join(', ');
    note = `<p class="gate-note">Tombol hitung Borda belum dapat membuka hasil. Menunggu konfirmasi dari: <strong>${esc(waitingList)}</strong>.</p>`;
  } else {
    bordaBtn = '<button type="button" data-action="calculate-borda">Hitung hasil Borda</button>';
    note = '<p class="gate-note gate-ready">Seluruh penilai sudah mengonfirmasi nilai. Klik <strong>Hitung hasil Borda</strong> untuk membuka hasil akhir kelompok.</p>';
  }

  return `<div class="gate-actions">${confirmBtn}${nextBtn}${bordaBtn}</div>${note}`;
}

function syncBerandaStatus() {
  nav.innerHTML = navInnerHtml(page());
  const statusWrap = document.querySelector('#dm-status-panel');
  if (statusWrap) statusWrap.innerHTML = dmStatusGrid(true);
  const actionsWrap = document.querySelector('#borda-actions');
  if (actionsWrap) actionsWrap.innerHTML = bordaActionsMarkup();
  const roleBadges = document.querySelector('.toolbar .role-badges');
  if (roleBadges) {
    roleBadges.innerHTML = roleBadgesHtml(roleInfo(judge(), judgeIndex), confirmed[judgeIndex]);
  }
}

function input(value, j, a, min, max, title) {
  return `<input aria-label="${esc(title)}" data-j="${j}" data-a="${a}" type="number" value="${value ?? ''}" min="${min}" max="${max}" step="0.0001" required>`;
}

function home() {
  const dm = judge();
  const rows = scenario.criteria.map((c, j) => [
    esc(c.name) + '<small>' + esc(c.unit) + ' · ' + format(c.min) + '–' + format(c.max) + '</small>',
    input(dm.weights[j], j, -1, 0.0001, 999999, 'Bobot ' + c.name),
    ...scenario.alternatives.map((a, k) => input(dm.matrix[k][j], j, k, c.min, c.max, a.name + ' · ' + c.name))
  ]);
  return heading('Pemilihan platform AI', 'Setiap Decision Maker mengisi dan mengonfirmasi bobot serta nilai platform terlebih dahulu sebelum DM Tertinggi menghitung hasil akhir Borda.') +
    toolbar() +
    `<section class="status-section"><h2>Status konfirmasi penilai</h2><div id="dm-status-panel">${dmStatusGrid(true)}</div></section>` +
    section('Bobot dan nilai platform', '<p>Semakin tinggi skor, semakin baik. Untuk waktu penyelesaian, nilai yang lebih kecil lebih baik.</p>' +
      table(['Kriteria', 'Bobot', ...platforms()], rows)) +
    '<div class="foot"><strong id="total">Total bobot ' + format(weightTotal()) + '</strong>' +
    detail('Opsi sesi dan ekspor', '<p>Bobot dibagi dengan total bobot penilai saat dihitung. Perubahan disimpan bersama hasil kelompok.</p><button class="secondary" type="button" data-action="export">Ekspor data ke Excel</button>') + '</div>' +
    `<section class="gate-box" aria-live="polite"><h2>Konfirmasi &amp; perhitungan akhir Borda</h2><div id="borda-actions">${bordaActionsMarkup()}</div></section>`;
}

function matrixView(matrix) {
  return table(['Kriteria', ...platforms()], scenario.criteria.map((c, j) => [esc(c.name), ...matrix.map(row => format(row[j]))]));
}

function normalization() {
  return heading('Normalisasi nilai', 'Nilai tiap platform disetarakan per kriteria, lalu dikalikan dengan bobot penilai.') + toolbar() +
    section('Nilai setelah pembobotan', matrixView(individual().weighted)) +
    detail('Lihat nilai normalisasi dan rumus', '<p>R = nilai ÷ akar jumlah kuadrat nilai pada kriteria yang sama. V = R × proporsi bobot.</p>' + matrixView(individual().normalized));
}

function pairsTable(matrix, display) {
  return table(['Platform', ...platforms()], matrix.map((row, i) => [esc(platforms()[i]), ...row.map((v, j) => i === j ? '—' : display(v))]));
}

function comparison() {
  const data = individual();
  const pair = data.pairs[left][right];
  const criteria = scenario.criteria.filter((_, j) => pair.supports[j]).map(c => esc(c.name));
  return heading('Perbandingan platform', 'Lihat kriteria yang mendukung satu platform saat dibandingkan dengan platform lain.') + toolbar() +
    '<div class="pair">' + label('Platform', 'left', options(scenario.alternatives, left)) + label('dibandingkan dengan', 'right', options(scenario.alternatives, right)) + '</div>' +
    table(['Indeks', 'Nilai', 'Cara membaca'], [
      ['Dukungan', format(pair.concordance), 'Semakin besar, semakin banyak bobot kriteria yang mendukung platform pertama.'],
      ['Pertentangan', format(pair.discordance), 'Semakin kecil, semakin lemah keberatan terhadap platform pertama.']]) +
    section('Kriteria pendukung', '<p>' + (criteria.join(' · ') || 'Tidak ada kriteria yang mendukung platform pertama.') + '</p>') +
    detail('Lihat matriks semua pasangan', '<h3>Dukungan</h3>' + pairsTable(data.pairs, v => format(v.concordance)) + '<h3>Pertentangan</h3>' + pairsTable(data.pairs, v => format(v.discordance)));
}

function dominance() {
  const data = individual();
  const rows = data.ranks.map((r, i) => [r.first, esc(platforms()[i]), r.score + ' dari ' + (platforms().length - 1)]).sort((a, b) => a[0] - b[0]);
  return heading('Peringkat penilai', 'Urutan ditentukan oleh jumlah platform lain yang diungguli menurut ELECTRE.') + toolbar() +
    section('Urutan berdasarkan dominasi', table(['Peringkat', 'Platform', 'Platform yang diungguli'], rows) + '<p>Platform dengan jumlah dominasi yang sama berbagi peringkat.</p>') +
    detail('Lihat matriks dominasi dan ambang', '<p>Nilai 1 berarti dukungan mencapai ' + format(data.concordance) + ' dan pertentangan paling tinggi ' + format(data.discordance) + '.</p>' + pairsTable(data.dominance, String));
}

function group() {
  if (!bordaUnlocked) {
    return heading('Hasil akhir Borda belum tersedia', 'Hasil agregasi Borda hanya dapat dibuka setelah seluruh Decision Maker mengonfirmasi penilaiannya dan Decision Maker Tertinggi (DM01) menjalankan perhitungan Borda.') +
      `<div class="locked-panel">
        <p class="locked-intro">Tahap ELECTRE individu tetap dapat diperiksa pada menu Normalisasi, Perbandingan, dan Dominasi untuk masing-masing penilai.</p>
        ${dmStatusGrid(false)}
        <div class="gate-actions"><button type="button" data-action="home">Kembali ke Beranda</button></div>
      </div>`;
  }

  const top = result.group.filter(r => r.rank === 1).map(r => platforms()[r.index]);
  const title = result.status === 'no_discrimination' ? 'Semua platform berbagi peringkat pertama' :
    top.join(' dan ') + (top.length > 1 ? ' berbagi peringkat pertama' : ' menempati peringkat pertama');
  const dmHeaders = scenario.judges.map((j, idx) => {
    const info = roleInfo(j, idx);
    return `${info.code} (${info.short})`;
  });
  const rows = result.group.map(r => [r.rank, esc(platforms()[r.index]), ...result.individuals.map(d => format(d.ranks[r.index].points)), format(r.total)]);
  const isHighest = roleInfo(judge(), judgeIndex).isHighest;
  let saveAction;
  if (savedId) {
    saveAction = '<button type="button" data-action="history">Lihat hasil tersimpan</button>';
  } else if (isHighest) {
    saveAction = '<button type="button" data-action="save">Simpan hasil</button>';
  } else {
    saveAction = '<div class="gate-actions"><button type="button" disabled>Simpan hasil</button></div><p class="gate-note">Penyimpanan hasil kelompok ke database dilakukan oleh <strong>DM Tertinggi (DM01)</strong>. Pilih DM01 di Beranda jika ingin menyimpan rekaman.</p>';
  }

  return heading(title, format(result.group[0].total) + ' poin Borda tertinggi dari ' + scenario.judges.length + ' penilai dalam simulasi ini.') +
    section('Poin Borda per platform', table(['Peringkat', 'Platform', ...dmHeaders, 'Total poin'], rows)) +
    section(top.length > 1 ? 'Mengapa hasilnya seri?' : 'Bagaimana peringkat dihitung?',
      '<p>Poin dari peringkat tiap penilai dijumlahkan. Platform dengan total tertinggi yang sama berbagi peringkat pertama.</p>') +
    saveAction;
}

function historyPage() {
  const rows = runs.map(r => [esc(r.name), esc(new Date(r.date).toLocaleString('id-ID')), esc(r.winners.join(' dan ')), `<button type="button" class="link" data-run="${r.id}">Buka rincian</button>`]);
  let content = rows.length ? table(['Simulasi', 'Disimpan', 'Rekomendasi', 'Tindakan'], rows) :
    '<p>Belum ada perhitungan tersimpan. Lakukan konfirmasi penilai, hitung Borda oleh DM Tertinggi, lalu pilih Simpan hasil.</p><button type="button" data-action="home">Kembali ke Beranda</button>';
  if (openedRun) {
    const run = runs.find(r => r.id === openedRun);
    if (run) content += section('Rincian rekaman #' + run.id, '<p>' + esc(run.winners.join(' dan ')) + ' · ' + esc(new Date(run.date).toLocaleString('id-ID')) + '</p><p class="hash">SHA-256 · ' + esc(run.hash) + '</p><button type="button" data-action="restore">Gunakan nilai rekaman ini</button>');
  }
  return heading('Riwayat perhitungan', 'Buka kembali hasil perhitungan yang telah disimpan.') + section('Hasil tersimpan', content);
}

const screens = { beranda: home, normalisasi: normalization, perbandingan: comparison, dominasi: dominance, hasil: group, riwayat: historyPage };

function render() {
  const active = page();
  nav.innerHTML = navInnerHtml(active);
  main.innerHTML = screens[active]();
  document.title = pages[active] + ' · GDSS';
}

function errorView(error) {
  main.innerHTML = heading('Halaman belum bisa dimuat', error.message) + '<div class="toolbar"><button type="button" data-action="retry">Coba lagi</button></div>';
}

async function navigate() {
  try {
    if (!scenario) {
      const data = await api('scenario');
      scenario = data.scenario;
      revision = data.revision;
      confirmed = scenario.judges.map(() => false);
      bordaUnlocked = false;
    }
    if (page() === 'riwayat') runs = await api('runs');
    result = calculate(scenario);
    render();
  } catch (error) { errorView(error); }
}

function valid() {
  const invalid = main.querySelector('input:invalid');
  if (invalid) invalid.reportValidity();
  return !invalid;
}

main.addEventListener('input', event => {
  const field = event.target;
  if (!field.matches('input[data-j]')) return;
  const wasConfirmed = confirmed[judgeIndex];
  const wasUnlocked = bordaUnlocked;
  confirmed[judgeIndex] = false;
  bordaUnlocked = false;
  savedId = null;

  if (field.validity.valid) {
    const a = Number(field.dataset.a), j = Number(field.dataset.j);
    if (a < 0) judge().weights[j] = field.valueAsNumber;
    else judge().matrix[a][j] = field.valueAsNumber;
    const totalEl = document.querySelector('#total');
    if (totalEl) totalEl.textContent = 'Total bobot ' + format(weightTotal());
  }

  if (wasConfirmed || wasUnlocked) {
    syncBerandaStatus();
  }
});

main.addEventListener('change', event => {
  const field = event.target;
  if (!field.matches('select')) return;
  if (!valid()) { field.value = judgeIndex; return; }
  const i = Number(field.value);
  if (field.id === 'judge') judgeIndex = i;
  if (field.id === 'left') { if (right === i) right = left; left = i; }
  if (field.id === 'right') { if (left === i) left = right; right = i; }
  result = calculate(scenario);
  render();
  document.getElementById(field.id)?.focus();
});

function exportExcel() {
  const bytes = buildGdssWorkbookXlsx({
    scenario,
    result,
    roleResolver: roleInfo,
    confirmed,
    bordaUnlocked
  });
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'penilaian-gdss.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('Berkas Excel penilaian-gdss.xlsx berhasil diekspor.');
}

main.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || saving) return;
  try {
    if (button.dataset.selectJudge !== undefined) {
      if (!valid()) return;
      const fromGate = Boolean(button.closest('.gate-actions'));
      judgeIndex = Number(button.dataset.selectJudge);
      result = calculate(scenario);
      render();
      if (fromGate) window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (button.dataset.run) { openedRun = Number(button.dataset.run); render(); return; }
    switch (button.dataset.action) {
      case 'retry': await navigate(); break;
      case 'home': location.hash = 'beranda'; break;
      case 'export': if (valid()) exportExcel(); break;
      case 'history': location.hash = 'riwayat'; break;
      case 'confirm': {
        if (!valid()) return;
        confirmed[judgeIndex] = true;
        const info = roleInfo(judge(), judgeIndex);
        render();
        announce(`Penilaian ${info.code} (${info.short}) berhasil dikonfirmasi.`);
        break;
      }
      case 'calculate-borda': {
        if (!valid()) return;
        const info = roleInfo(judge(), judgeIndex);
        if (!info.isHighest) {
          announce('Hanya DM Tertinggi (DM01) yang dapat menghitung hasil Borda.');
          return;
        }
        if (!allConfirmed()) {
          const waitingList = pendingJudges().map(p => p.info.code).join(', ');
          announce(`Belum dapat menghitung Borda. Silakan konfirmasi dulu: ${waitingList}.`);
          document.querySelector('#dm-status-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        bordaUnlocked = true;
        result = calculate(scenario);
        location.hash = 'hasil';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        announce('Perhitungan hasil konsensus Borda telah dibuka oleh DM Tertinggi.');
        break;
      }
      case 'save': {
        if (!bordaUnlocked || !roleInfo(judge(), judgeIndex).isHighest) return;
        saving = true;
        button.disabled = true;
        try {
          const submitted = JSON.stringify(scenario.judges);
          const data = await api('runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, judges: scenario.judges }) });
          revision = data.revision;
          savedId = submitted === JSON.stringify(scenario.judges) ? data.id : null;
          await navigate();
          announce('Hasil tersimpan sebagai rekaman #' + data.id + '.');
        } finally {
          saving = false;
          if (button.isConnected) button.disabled = false;
        }
        break;
      }
      case 'restore': {
        const old = await api('runs/' + openedRun);
        scenario.judges = scenario.judges.map((j, i) => ({
          ...j,
          weights: old.judges[i].weights,
          matrix: old.judges[i].matrix
        }));
        judgeIndex = 0;
        confirmed = scenario.judges.map(() => false);
        bordaUnlocked = false;
        savedId = null;
        location.hash = 'beranda';
        announce('Nilai rekaman dimuat. Silakan konfirmasi ulang seluruh penilai sebelum menghitung hasil Borda.');
        break;
      }
    }
  } catch (error) { announce(error.message); }
});

nav.addEventListener('click', event => { if (!valid()) event.preventDefault(); });
window.addEventListener('hashchange', navigate);
navigate();
