import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculate } from '../public/electre.js';
import { buildGdssWorkbookXlsx } from '../public/xlsx.js';

const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url)));
const scenario = { ...demo, judges: demo.decision_makers };

const roles = {
  DM01: { label: 'Dosen Pembimbing / Ketua Program Studi', short: 'Dosen Pembimbing / Kaprodi', isHighest: true },
  DM02: { label: 'Dosen Pengampu / Asisten Laboratorium', short: 'Dosen Pengampu / Aslab', isHighest: false },
  DM03: { label: 'Perwakilan Mahasiswa', short: 'Perwakilan Mahasiswa', isHighest: false }
};
const roleResolver = (dm, idx) => ({ code: dm.id || `DM0${idx + 1}`, ...(roles[dm.id] || { label: dm.name, short: dm.name, isHighest: idx === 0 }) });

test('ekspor xlsx menghasilkan arsip ZIP OOXML valid saat Borda masih terkunci', () => {
  const result = calculate(scenario);
  const bytes = buildGdssWorkbookXlsx({
    scenario,
    result,
    roleResolver,
    confirmed: [true, false, false],
    bordaUnlocked: false
  });
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  const text = Buffer.from(bytes).toString('utf8');
  assert.match(text, /<sheet name="Penilai DM01"/);
  assert.match(text, /<sheet name="Status Konfirmasi"/);
  assert.doesNotMatch(text, /<sheet name="Hasil Borda"/);
});

test('ekspor xlsx menyertakan sheet Hasil Borda ketika sudah dibuka DM Tertinggi', () => {
  const result = calculate(scenario);
  const bytes = buildGdssWorkbookXlsx({
    scenario,
    result,
    roleResolver,
    confirmed: [true, true, true],
    bordaUnlocked: true
  });
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const text = Buffer.from(bytes).toString('utf8');
  assert.match(text, /Hasil Borda/);
  assert.match(text, /SUM\(E5:E10\)/);
  assert.match(text, /SUM\(C5:E5\)/);
});
