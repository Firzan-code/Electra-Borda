import { calculate } from './electre.js';

const pages = { beranda: 'Beranda', normalisasi: 'Normalisasi', perbandingan: 'Perbandingan', dominasi: 'Dominasi', hasil: 'Hasil kelompok', riwayat: 'Riwayat' };
const main = document.querySelector('main');
const nav = document.querySelector('nav .wrap');
const message = document.querySelector('#message');
const format = value => value.toLocaleString('id-ID', { maximumFractionDigits: 4 });
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const label = (name, id, options) => `<label>${esc(name)} <select id="${id}">${options}</select></label>`;
const options = (items, selected) => items.map((x,i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
const heading = (title, description) => `<h1>${esc(title)}</h1><p class="lead">${esc(description)}</p>`;
const section = (title, content) => `<section><h2>${esc(title)}</h2>${content}</section>`;
const detail = (title, content) => `<details><summary>${esc(title)}</summary>${content}</details>`;
function table(headers, rows) {
  const body = rows.map(row => '<tr>' + row.map((cell,i) => i ? '<td>'+cell+'</td>' : '<th scope="row">'+cell+'</th>').join('') + '</tr>').join('');
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(h => '<th scope="col">'+esc(h)+'</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}
let scenario, revision, result, judgeIndex = 0, left = 0, right = 1;
let runs = [], openedRun, savedId, saving = false, timer;
const page = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'beranda';
const judge = () => scenario.judges[judgeIndex];
const individual = () => result.individuals[judgeIndex];
const platforms = () => scenario.alternatives.map(a => a.name);
const weightTotal = () => judge().weights.reduce((a,b) => a + Number(b), 0);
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
function toolbar(action = '') {
  return `<div class="toolbar">${label('Penilai', 'judge', options(scenario.judges, judgeIndex))}
    <span class="meta">${scenario.alternatives.length} platform · ${scenario.criteria.length} kriteria · ${scenario.judges.length} penilai</span>${action}</div>`;
}
function input(value, j, a, min, max, title) {
  return `<input aria-label="${esc(title)}" data-j="${j}" data-a="${a}" type="number" value="${value ?? ''}" min="${min}" max="${max}" step="0.0001" required>`;
}
function home() {
  const dm = judge();
  const rows = scenario.criteria.map((c,j) => [
    esc(c.name) + '<small>'+esc(c.unit)+' · '+format(c.min)+'–'+format(c.max)+'</small>',
    input(dm.weights[j], j, -1, 0.0001, 999999, 'Bobot '+c.name),
    ...scenario.alternatives.map((a,k) => input(dm.matrix[k][j], j, k, c.min, c.max, a.name+' · '+c.name))
  ]);
  return heading('Pemilihan platform AI','Periksa bobot dan nilai platform untuk setiap penilai sebelum menghitung hasil.') +
    toolbar('<button data-action="calculate">Hitung hasil kelompok</button>') +
    section('Bobot dan nilai platform','<p>Semakin tinggi skor, semakin baik. Untuk waktu penyelesaian, nilai yang lebih kecil lebih baik.</p>' +
      table(['Kriteria','Bobot',...platforms()],rows)) +
    '<div class="foot"><strong id="total">Total bobot '+format(weightTotal())+'</strong>' +
    detail('Opsi sesi dan ekspor','<p>Bobot dibagi dengan total bobot penilai saat dihitung. Perubahan disimpan bersama hasil kelompok.</p><button class="secondary" data-action="export">Ekspor data ke Excel</button>')+'</div>';
}
function matrixView(matrix) {
  return table(['Kriteria', ...platforms()], scenario.criteria.map((c,j) => [esc(c.name),...matrix.map(row=>format(row[j]))]));
}
function normalization() {
  return heading('Normalisasi nilai','Nilai tiap platform disetarakan per kriteria, lalu dikalikan dengan bobot penilai.') + toolbar() +
    section('Nilai setelah pembobotan',matrixView(individual().weighted)) +
    detail('Lihat nilai normalisasi dan rumus','<p>R = nilai ÷ akar jumlah kuadrat nilai pada kriteria yang sama. V = R × proporsi bobot.</p>'+matrixView(individual().normalized));
}
function pairsTable(matrix, display) {
  return table(['Platform',...platforms()],matrix.map((row,i)=>[esc(platforms()[i]),...row.map((v,j)=>i===j?'—':display(v))]));
}
function comparison() {
  const data = individual();
  const pair = data.pairs[left][right];
  const criteria = scenario.criteria.filter((_,j)=>pair.supports[j]).map(c=>esc(c.name));
  return heading('Perbandingan platform','Lihat kriteria yang mendukung satu platform saat dibandingkan dengan platform lain.') + toolbar() +
    '<div class="pair">'+label('Platform','left',options(scenario.alternatives,left))+label('dibandingkan dengan','right',options(scenario.alternatives,right))+'</div>'+
    table(['Indeks','Nilai','Cara membaca'],[
      ['Dukungan',format(pair.concordance),'Semakin besar, semakin banyak bobot kriteria yang mendukung platform pertama.'],
      ['Pertentangan',format(pair.discordance),'Semakin kecil, semakin lemah keberatan terhadap platform pertama.']]) +
    section('Kriteria pendukung','<p>'+(criteria.join(' · ') || 'Tidak ada kriteria yang mendukung platform pertama.')+'</p>') +
    detail('Lihat matriks semua pasangan','<h3>Dukungan</h3>'+pairsTable(data.pairs,v=>format(v.concordance))+'<h3>Pertentangan</h3>'+pairsTable(data.pairs,v=>format(v.discordance)));
}
function dominance() {
  const data = individual();
  const rows = data.ranks.map((r,i)=>[r.first,esc(platforms()[i]),r.score+' dari '+(platforms().length-1)]).sort((a,b)=>a[0]-b[0]);
  return heading('Peringkat penilai','Urutan ditentukan oleh jumlah platform lain yang diungguli menurut ELECTRE.') + toolbar() +
    section('Urutan berdasarkan dominasi',table(['Peringkat','Platform','Platform yang diungguli'],rows)+'<p>Platform dengan jumlah dominasi yang sama berbagi peringkat.</p>') +
    detail('Lihat matriks dominasi dan ambang','<p>Nilai 1 berarti dukungan mencapai '+format(data.concordance)+' dan pertentangan paling tinggi '+format(data.discordance)+'.</p>'+pairsTable(data.dominance,String));
}
function group() {
  const top = result.group.filter(r=>r.rank===1).map(r=>platforms()[r.index]);
  const title = result.status === 'no_discrimination' ? 'Semua platform berbagi peringkat pertama' :
    top.join(' dan ') + (top.length>1 ? ' berbagi peringkat pertama' : ' menempati peringkat pertama');
  const rows = result.group.map(r=>[r.rank,esc(platforms()[r.index]),...result.individuals.map(d=>format(d.ranks[r.index].points)),format(r.total)]);
  return heading(title,format(result.group[0].total)+' poin Borda tertinggi dari '+scenario.judges.length+' penilai dalam simulasi ini.') +
    section('Poin Borda per platform',table(['Peringkat','Platform',...scenario.judges.map(j=>j.name),'Total poin'],rows)) +
    section(top.length>1?'Mengapa hasilnya seri?':'Bagaimana peringkat dihitung?',
      '<p>Poin dari peringkat tiap penilai dijumlahkan. Platform dengan total tertinggi yang sama berbagi peringkat pertama.</p>')+
    (savedId ? '<button data-action="history">Lihat hasil tersimpan</button>' : '<button data-action="save">Simpan hasil</button>');
}
function historyPage() {
  const rows = runs.map(r=>[esc(r.name),esc(new Date(r.date).toLocaleString('id-ID')),esc(r.winners.join(' dan ')),`<button class="link" data-run="${r.id}">Buka rincian</button>`]);
  let content = rows.length ? table(['Simulasi','Disimpan','Rekomendasi','Tindakan'], rows) :
    '<p>Belum ada perhitungan tersimpan. Buka hasil kelompok lalu pilih Simpan hasil.</p><button data-action="calculate">Lihat hasil kelompok</button>';
  if (openedRun) {
    const run = runs.find(r=>r.id===openedRun);
    if (run) content += section('Rincian rekaman #'+run.id,'<p>'+esc(run.winners.join(' dan '))+' · '+esc(new Date(run.date).toLocaleString('id-ID'))+'</p><p class="hash">SHA-256 · '+esc(run.hash)+'</p><button data-action="restore">Gunakan nilai rekaman ini</button>');
  }
  return heading('Riwayat perhitungan','Buka kembali hasil perhitungan yang telah disimpan.') + section('Hasil tersimpan',content);
}
const screens = { beranda:home, normalisasi:normalization, perbandingan:comparison, dominasi:dominance, hasil:group, riwayat:historyPage };
function render() {
  const active = page();
  nav.innerHTML = Object.entries(pages).map(([id,name])=>`<a href="#${id}" ${id===active?'aria-current="page"':''}>${name}</a>`).join('');
  main.innerHTML = screens[active]();
  document.title = pages[active]+' · GDSS';
}
function errorView(error) {
  main.innerHTML = heading('Halaman belum bisa dimuat',error.message)+'<div class="toolbar"><button data-action="retry">Coba lagi</button></div>';
}
async function navigate() {
  try {
    if (!scenario) {
      const data = await api('scenario');
      scenario = data.scenario;
      revision = data.revision;
    }
    if (page()==='riwayat') runs = await api('runs');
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
  savedId = null;
  if (!field.validity.valid) return;
  const a = Number(field.dataset.a), j = Number(field.dataset.j);
  if (a < 0) judge().weights[j] = field.valueAsNumber;
  else judge().matrix[a][j] = field.valueAsNumber;
  document.querySelector('#total').textContent = 'Total bobot '+format(weightTotal());
});
main.addEventListener('change', event => {
  const field = event.target;
  if (!field.matches('select')) return;
  if (!valid()) { field.value = judgeIndex; return; }
  const i = Number(field.value);
  if (field.id==='judge') judgeIndex = i;
  if (field.id==='left') { if (right===i) right=left; left=i; }
  if (field.id==='right') { if (left===i) left=right; right=i; }
  result = calculate(scenario);
  render();
  document.getElementById(field.id)?.focus();
});
function exportExcel() {
  const sheets = scenario.judges.map(dm => {
    const cells = row => '<Row>'+row.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'?'Number':'String')+'">'+esc(v)+'</Data></Cell>').join('')+'</Row>';
    const rows = scenario.criteria.map((c,j)=>[c.name,dm.weights[j],...dm.matrix.map(r=>r[j])]);
    return '<Worksheet ss:Name="Penilai '+dm.id+'"><Table>'+[ ['Kriteria','Bobot',...platforms()],...rows ].map(cells).join('')+'</Table></Worksheet>';
  });
  const xml = '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'+sheets.join('')+'</Workbook>';
  const url = URL.createObjectURL(new Blob([xml], {type:'application/xml'}));
  const link = document.createElement('a');
  link.href = url; link.download = 'penilaian-gdss.xml'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
main.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || saving) return;
  try {
    if (button.dataset.run) { openedRun = Number(button.dataset.run); render(); return; }
    switch (button.dataset.action) {
      case 'retry': await navigate(); break;
      case 'export': if (valid()) exportExcel(); break;
      case 'history': location.hash='riwayat'; break;
      case 'calculate': if (valid()) location.hash='hasil'; break;
      case 'save': {
        saving = true;
        button.disabled = true;
        const submitted = JSON.stringify(scenario.judges);
        const data = await api('runs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,judges:scenario.judges})});
        revision=data.revision;
        savedId=submitted===JSON.stringify(scenario.judges) ? data.id : null;
        await navigate();
        announce('Hasil tersimpan sebagai rekaman #'+data.id+'.');
        break;
      }
      case 'restore': {
        const old = await api('runs/'+openedRun);
        scenario.judges = old.judges;
        judgeIndex = 0;
        savedId = null;
        location.hash = 'beranda';
        announce('Nilai rekaman dimuat. Pilih Simpan hasil untuk menyimpan sesi.');
        break;
      }
    }
  } catch (error) { announce(error.message); }
  finally { saving=false; button.disabled=false; }
});
nav.addEventListener('click', event => { if (!valid()) event.preventDefault(); });
window.addEventListener('hashchange', navigate);
navigate();
