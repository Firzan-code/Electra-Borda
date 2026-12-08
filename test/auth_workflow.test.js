import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertAssessmentEditable,
  assertSuperAdmin,
  buildPublishedResultDto,
  calculateAndPublishBorda,
  createAccount,
  deleteAccount,
  extractBearerToken,
  hashPassword,
  listAccounts,
  projectScenarioForUser,
  reopenMyAssessment,
  resolveTargetDmId,
  restoreRun,
  saveMyAssessment,
  updateAccount,
  validateSingleAssessment,
  verifyPassword
} from '../database.js';
import { calculate } from '../public/electre.js';
import { buildGdssWorkbookXlsx } from '../public/xlsx.js';

const demo = JSON.parse(readFileSync(new URL('../data/demo.json', import.meta.url)));

function makeFullScenario({ bordaUnlocked = 0 } = {}) {
  const judges = demo.decision_makers.map((dm, idx) => ({
    id: idx + 1,
    code: dm.id,
    name: dm.name,
    username: dm.id.toLowerCase(),
    roleLabel: idx === 0 ? 'Dosen Pembimbing / Ketua Program Studi' : idx === 1 ? 'Dosen Pengampu / Asisten Laboratorium' : 'Perwakilan Mahasiswa',
    isHighest: idx === 0,
    hasFilled: idx === 1,
    isConfirmed: idx === 1,
    confirmedAt: null,
    weights: dm.weights,
    matrix: dm.matrix
  }));
  return {
    id: demo.id,
    name: demo.name,
    borda_unlocked: bordaUnlocked,
    published_run_id: bordaUnlocked ? 1 : null,
    alternatives: demo.alternatives.map((a, idx) => ({ id: idx + 1, code: a.id, name: a.name })),
    criteria: demo.criteria.map((c, idx) => ({ id: idx + 1, code: c.id, name: c.name, type: c.type, min: c.min, max: c.max, unit: c.unit })),
    judges
  };
}

test('hashPassword dan verifyPassword memverifikasi sandi dengan scrypt', () => {
  const h = hashPassword('rahasia123');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(verifyPassword('rahasia123', h), true);
  assert.equal(verifyPassword('salah', h), false);
  assert.equal(verifyPassword('rahasia123', 'invalid-format'), false);
});

test('extractBearerToken memvalidasi token 64-hex per sesi tab', () => {
  const validHex = 'a1'.repeat(32);
  assert.equal(extractBearerToken(`Bearer ${validHex}`), validHex);
  assert.equal(extractBearerToken(`  bearer   ${validHex.toUpperCase()}  `), validHex);
  assert.equal(extractBearerToken('Bearer pendek'), null);
  assert.equal(extractBearerToken('Basic abc123'), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('projectScenarioForUser mengisolasi akses untuk Super Duper Admin, DM01, dan User Biasa', () => {
  const full = makeFullScenario({ bordaUnlocked: 0 });
  const superAdmin = { id: 1, code: 'ADMIN', name: 'Super Duper Admin', username: 'admin', isSuperAdmin: true, isHighest: false };
  const adminPayload = projectScenarioForUser(full, superAdmin, null);
  const dm1Payload = projectScenarioForUser(full, 1, null);
  const dm2Payload = projectScenarioForUser(full, 2, null);
  const dm3Payload = projectScenarioForUser(full, 3, null);

  // Super Duper Admin melihat seluruh status + seluruh data penilai tanpa menjadi penilai baru
  assert.equal(adminPayload.me.isSuperAdmin, true);
  assert.equal(adminPayload.dmStatuses.length, 3);
  assert.equal(adminPayload.judges.length, 3);
  assert.deepEqual(adminPayload.judges[0].weights, demo.decision_makers[0].weights);

  // DM01 cuma memantau status pengisian DM01..DM03, bukan bobot/matriks akun lain
  assert.equal(dm1Payload.dmStatuses.length, 3);
  assert.equal(dm1Payload.judges, undefined);
  assert.equal(dm1Payload.dmStatuses[1].isConfirmed, true);
  assert.equal(dm1Payload.dmStatuses[2].isConfirmed, false);

  // DM02 dan DM03 (user biasa) tidak menerima status DM lain maupun data akun lain
  assert.equal(dm2Payload.dmStatuses, undefined);
  assert.equal(dm3Payload.dmStatuses, undefined);
  assert.equal(dm2Payload.judges, undefined);
  assert.deepEqual(dm2Payload.me.weights, demo.decision_makers[1].weights);
  assert.deepEqual(dm3Payload.me.weights, demo.decision_makers[2].weights);
  assert.equal(dm1Payload.publishedResult, null);
  assert.equal(dm2Payload.publishedResult, null);
});

test('hasil akhir Borda muncul di seluruh akun termasuk Super Duper Admin setelah dibuka', () => {
  const full = makeFullScenario({ bordaUnlocked: 1 });
  const res = calculate({ criteria: full.criteria, alternatives: full.alternatives, judges: full.judges });
  const pub = buildPublishedResultDto({
    id: 10,
    created_at: '2026-12-08T09:50:00Z',
    input_hash: 'a'.repeat(64),
    scenario_json: JSON.stringify(full),
    result_json: JSON.stringify(res)
  });

  const pAdmin = projectScenarioForUser(full, { id: 1, code: 'ADMIN', isSuperAdmin: true }, pub);
  const p1 = projectScenarioForUser(full, 1, pub);
  const p2 = projectScenarioForUser(full, 2, pub);
  const p3 = projectScenarioForUser(full, 3, pub);

  assert.equal(pAdmin.bordaUnlocked, true);
  assert.equal(p1.bordaUnlocked, true);
  assert.equal(p2.bordaUnlocked, true);
  assert.equal(p3.bordaUnlocked, true);
  assert.deepEqual(pAdmin.publishedResult.group, p1.publishedResult.group);
  assert.deepEqual(p1.publishedResult.group, p2.publishedResult.group);
  assert.deepEqual(p2.publishedResult.group, p3.publishedResult.group);
});

test('otorisasi peran: Super Admin bisa kelola/restore namun dilarang isi nilai, DM01 hanya pantau & hitung Borda, user biasa terkunci', async () => {
  const full = makeFullScenario();
  const samplePayload = { weights: full.judges[1].weights, matrix: full.judges[1].matrix, confirm: false };
  const superAdmin = { id: 1, code: 'ADMIN', isSuperAdmin: true, isHighest: false };
  const dm01 = { id: 1, code: 'DM01', isSuperAdmin: false, isHighest: true };
  const member = { id: 2, code: 'DM02', isSuperAdmin: false, isHighest: false };

  // Super Duper Admin berhak kelola akun & restore, tetapi ditolak mengisi/mengubah penilaian (403)
  assert.doesNotThrow(() => assertSuperAdmin(superAdmin));
  assert.throws(() => assertAssessmentEditable({ id: 2, code: 'DM02', isHighest: false, isConfirmed: false }, superAdmin), { status: 403 });
  assert.throws(() => resolveTargetDmId(superAdmin, { dmId: 2 }), { status: 403 });
  await assert.rejects(() => saveMyAssessment(superAdmin, { dmId: 2, ...samplePayload }), { status: 403 });
  await assert.rejects(() => reopenMyAssessment(superAdmin, { dmId: 2 }), { status: 403 });

  // DM01 tidak boleh kelola/edit akun atau memulihkan riwayat, serta tidak boleh ubah nilai DM lain
  assert.throws(() => assertSuperAdmin(dm01), { status: 403 });
  await assert.rejects(() => listAccounts(dm01), { status: 403 });
  await assert.rejects(() => createAccount(dm01, { name: 'X', username: 'dm04', password: '1234' }), { status: 403 });
  await assert.rejects(() => updateAccount(dm01, 'dm', 2, { name: 'X', username: 'dm02' }), { status: 403 });
  await assert.rejects(() => deleteAccount(dm01, 2), { status: 403 });
  await assert.rejects(() => restoreRun(dm01, 1), { status: 403 });
  assert.throws(() => resolveTargetDmId(dm01, { dmId: 2 }), { status: 403 });

  // User biasa (DM02+) ditolak untuk kelola akun, hitung Borda, restore, dan edit DM lain
  await assert.rejects(() => listAccounts(member), { status: 403 });
  await assert.rejects(() => createAccount(member, { name: 'X', username: 'dm04', password: '1234' }), { status: 403 });
  await assert.rejects(() => updateAccount(member, 'dm', 2, { name: 'X', username: 'dm02' }), { status: 403 });
  await assert.rejects(() => deleteAccount(member, 3), { status: 403 });
  await assert.rejects(() => calculateAndPublishBorda(member), { status: 403 });
  await assert.rejects(() => restoreRun(member, 1), { status: 403 });
  assert.throws(() => resolveTargetDmId(member, { dmId: 1 }), { status: 403 });
});

test('DM02 ke atas yang sudah konfirmasi terkunci dan tidak bisa mengubah data', async () => {
  const full = makeFullScenario();
  const payload = { weights: full.judges[1].weights, matrix: full.judges[1].matrix, confirm: false };

  // Belum konfirmasi masih boleh edit
  assert.doesNotThrow(() => assertAssessmentEditable({ id: 2, code: 'DM02', isHighest: false, isConfirmed: false }));

  // DM02 dan DM03 yang sudah konfirmasi wajib ditolak (403)
  assert.throws(() => assertAssessmentEditable({ id: 2, code: 'DM02', isHighest: false, isConfirmed: true }), { status: 403 });
  assert.throws(() => assertAssessmentEditable({ id: 3, code: 'DM03', isHighest: false, isConfirmed: true }), { status: 403 });
  await assert.rejects(() => saveMyAssessment({ id: 2, code: 'DM02', isHighest: false, isConfirmed: true }, payload), { status: 403 });
  await assert.rejects(() => saveMyAssessment({ id: 4, code: 'DM04', isHighest: false, isConfirmed: true }, payload), { status: 403 });

  // DM01 tetap diperbolehkan (tidak terkunci oleh aturan DM02+)
  assert.doesNotThrow(() => assertAssessmentEditable({ id: 1, code: 'DM01', isHighest: true, isConfirmed: true }));

  // Buka kunci membutuhkan sesi valid
  await assert.rejects(() => reopenMyAssessment(null), { status: 401 });
});

test('validateSingleAssessment menolak bobot <= 0 dan skor di luar rentang kriteria', () => {
  const full = makeFullScenario();
  assert.doesNotThrow(() => validateSingleAssessment({ weights: full.judges[0].weights, matrix: full.judges[0].matrix }, full.criteria, full.alternatives));
  assert.throws(() => validateSingleAssessment({ weights: [0, 20, 15, 10, 10, 15], matrix: full.judges[0].matrix }, full.criteria, full.alternatives), { status: 400 });
  const badMatrix = structuredClone(full.judges[0].matrix);
  badMatrix[0][0] = 6; // max C1 adalah 5
  assert.throws(() => validateSingleAssessment({ weights: full.judges[0].weights, matrix: badMatrix }, full.criteria, full.alternatives), { status: 400 });
});

test('ekspor xlsx untuk akun anggota hanya membawa sheet miliknya dan Hasil Borda bila terbuka', () => {
  const full = makeFullScenario({ bordaUnlocked: 1 });
  const res = calculate({ criteria: full.criteria, alternatives: full.alternatives, judges: full.judges });
  const bytes = buildGdssWorkbookXlsx({
    scenario: { ...full, judges: [full.judges[1]] },
    result: null,
    publishedResult: {
      status: res.status,
      judges: full.judges,
      group: res.group,
      individuals: res.individuals
    },
    roleResolver: (dm, idx) => ({ code: dm.code || `DM0${idx + 1}`, label: dm.roleLabel, short: dm.roleLabel, isHighest: dm.isHighest }),
    confirmed: [true],
    bordaUnlocked: true
  });
  const text = Buffer.from(bytes).toString('utf8');
  assert.match(text, /<sheet name="Penilai DM02"/);
  assert.doesNotMatch(text, /<sheet name="Penilai DM01"/);
  assert.match(text, /<sheet name="Hasil Borda"/);
});
