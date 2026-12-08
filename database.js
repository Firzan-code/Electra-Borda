import mysql from 'mysql2/promise';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { calculate } from './public/electre.js';

export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'gdss_electre_borda',
  decimalNumbers: true,
  connectionLimit: 5
});

const scenarioId = 'demo-v1';
const version = 'electre-borda-v1';
const SESSION_TTL_HOURS = 24;

const SEED_SUPER_ADMIN = {
  code: 'ADMIN',
  name: 'Super Duper Admin',
  username: 'admin',
  passwordHash: 'scrypt$8dc91a34880b6a8d8ad786d1bd0c57f6$c6b0ca1fba2f0d011184bf70b8b76429535aefd1cdc64d56b20d934dd9a3802d69f10c44882e4dd3a4e228c91c52ece3aa84f196f6fcd60e446941c6d7976078',
  roleLabel: 'Super Duper Admin (Akses Penuh Sistem)'
};

const SEED_ACCOUNTS = {
  DM01: {
    username: 'dm01',
    passwordHash: 'scrypt$2e0f00f4dd5a2556e61a666cd0047a59$be84c29936f9089ffbc44042a00b28ea9dcb314b4edc56ce32a3ff8925fef2a122f4ef44d2696a8667c69ca07cd77f51bb69f5207fdc49611dda0fdbf550fefc',
    roleLabel: 'Dosen Pembimbing / Ketua Program Studi',
    isHighest: 1
  },
  DM02: {
    username: 'dm02',
    passwordHash: 'scrypt$972bdd845b014351111dd484d24440cc$08aa8423411762210a72aa5248f5bed2ee0fa072abe77bb94e9da82ad974e2521a7cd201c8f395b3502352fd9f0e9df59b6fa47b5c69acb4b8c8aa229a742cec',
    roleLabel: 'Dosen Pengampu / Asisten Laboratorium',
    isHighest: 0
  },
  DM03: {
    username: 'dm03',
    passwordHash: 'scrypt$e02f070af3bbbafe5c0694eb29092769$0ba78a6811d639b4f4596df42a2d83a62c00362fd257b2c17f9d1231a5017647da7da60ca4cd1ee6d0316397f68da55dbe32c79ef8e98319e439a5b9ed4fbbce',
    roleLabel: 'Perwakilan Mahasiswa',
    isHighest: 0
  }
};

const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = scryptSync(String(password), salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

export async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

let schemaReadyPromise = null;
export function ensureSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = runSchemaMigration().catch(err => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

async function runSchemaMigration() {
  await transaction(async db => {
    const colQuery = async table => {
      const [rows] = await db.execute(
        'SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
        [table]
      );
      return new Set(rows.map(r => r.COLUMN_NAME));
    };

    const scenCols = await colQuery('scenarios');
    const scenAdds = [];
    if (!scenCols.has('borda_unlocked')) scenAdds.push('ADD COLUMN borda_unlocked TINYINT(1) NOT NULL DEFAULT 0');
    if (!scenCols.has('published_run_id')) scenAdds.push('ADD COLUMN published_run_id INT NULL');
    if (scenAdds.length) await db.execute(`ALTER TABLE scenarios ${scenAdds.join(', ')}`);

    const dmCols = await colQuery('decision_makers');
    const dmAdds = [];
    if (!dmCols.has('username')) dmAdds.push('ADD COLUMN username VARCHAR(60) NULL');
    if (!dmCols.has('password_hash')) dmAdds.push('ADD COLUMN password_hash VARCHAR(255) NULL');
    if (!dmCols.has('role_label')) dmAdds.push('ADD COLUMN role_label VARCHAR(120) NULL');
    if (!dmCols.has('is_highest')) dmAdds.push('ADD COLUMN is_highest TINYINT(1) NOT NULL DEFAULT 0');
    if (!dmCols.has('has_filled')) dmAdds.push('ADD COLUMN has_filled TINYINT(1) NOT NULL DEFAULT 0');
    if (!dmCols.has('is_confirmed')) dmAdds.push('ADD COLUMN is_confirmed TINYINT(1) NOT NULL DEFAULT 0');
    if (!dmCols.has('confirmed_at')) dmAdds.push('ADD COLUMN confirmed_at TIMESTAMP NULL');
    if (dmAdds.length) await db.execute(`ALTER TABLE decision_makers ${dmAdds.join(', ')}`);

    const [indexes] = await db.execute(
      "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'decision_makers' AND INDEX_NAME = 'uq_decision_makers_username'"
    );
    if (!indexes.length) {
      await db.execute('ALTER TABLE decision_makers ADD CONSTRAINT uq_decision_makers_username UNIQUE (username)');
    }

    await db.execute(`
      CREATE TABLE IF NOT EXISTS dm_sessions (
        token       VARCHAR(64) NOT NULL,
        dm_id       INT         NOT NULL,
        scenario_id VARCHAR(40) NOT NULL,
        created_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at  DATETIME    NOT NULL,
        CONSTRAINT pk_dm_sessions PRIMARY KEY (token),
        CONSTRAINT fk_dm_sessions_dm
          FOREIGN KEY (dm_id) REFERENCES decision_makers (id)
          ON DELETE CASCADE,
        CONSTRAINT fk_dm_sessions_scenario
          FOREIGN KEY (scenario_id) REFERENCES scenarios (id)
          ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS admin_accounts (
        id            INT          NOT NULL AUTO_INCREMENT,
        scenario_id   VARCHAR(40)  NOT NULL,
        code          VARCHAR(20)  NOT NULL,
        name          VARCHAR(120) NOT NULL,
        username      VARCHAR(60)  NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role_label    VARCHAR(120) NOT NULL,
        created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT pk_admin_accounts PRIMARY KEY (id),
        CONSTRAINT uq_admin_accounts_scenario_code UNIQUE (scenario_id, code),
        CONSTRAINT uq_admin_accounts_username UNIQUE (username),
        CONSTRAINT fk_admin_accounts_scenario
          FOREIGN KEY (scenario_id) REFERENCES scenarios (id)
          ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token       VARCHAR(64) NOT NULL,
        admin_id    INT         NOT NULL,
        scenario_id VARCHAR(40) NOT NULL,
        created_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at  DATETIME    NOT NULL,
        CONSTRAINT pk_admin_sessions PRIMARY KEY (token),
        CONSTRAINT fk_admin_sessions_admin
          FOREIGN KEY (admin_id) REFERENCES admin_accounts (id)
          ON DELETE CASCADE,
        CONSTRAINT fk_admin_sessions_scenario
          FOREIGN KEY (scenario_id) REFERENCES scenarios (id)
          ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [[adminCount]] = await db.execute(
      'SELECT COUNT(*) AS cnt FROM admin_accounts WHERE scenario_id=?',
      [scenarioId]
    );
    if (!adminCount.cnt) {
      await db.execute(
        'INSERT INTO admin_accounts (scenario_id, code, name, username, password_hash, role_label) VALUES (?, ?, ?, ?, ?, ?)',
        [scenarioId, SEED_SUPER_ADMIN.code, SEED_SUPER_ADMIN.name, SEED_SUPER_ADMIN.username, SEED_SUPER_ADMIN.passwordHash, SEED_SUPER_ADMIN.roleLabel]
      );
    }

    const [dms] = await db.execute(
      'SELECT id, code, name, username, password_hash, role_label, is_highest FROM decision_makers WHERE scenario_id=? ORDER BY code',
      [scenarioId]
    );
    for (const dm of dms) {
      const seed = SEED_ACCOUNTS[dm.code];
      if (!dm.username || !dm.password_hash) {
        const uname = seed ? seed.username : String(dm.code || `dm${dm.id}`).toLowerCase();
        const phash = seed ? seed.passwordHash : hashPassword(`${uname}123`);
        const rlabel = dm.role_label || (seed ? seed.roleLabel : dm.name);
        const highest = seed ? seed.isHighest : 0;
        await db.execute(
          'UPDATE decision_makers SET username=?, password_hash=?, role_label=?, is_highest=? WHERE id=?',
          [uname, phash, rlabel, highest, dm.id]
        );
      }
    }

    await db.execute('DELETE FROM dm_sessions WHERE expires_at < NOW()');
    await db.execute('DELETE FROM admin_sessions WHERE expires_at < NOW()');
  });
}

function formatAdminRow(admin) {
  return {
    id: admin.id,
    kind: 'admin',
    code: admin.code,
    name: admin.name,
    username: admin.username,
    roleLabel: admin.role_label || admin.name,
    accountRole: 'super_admin',
    isSuperAdmin: true,
    isHighest: false,
    hasFilled: false,
    isConfirmed: false,
    confirmedAt: null
  };
}

function formatUserRow(dm) {
  const isHighest = Boolean(dm.is_highest);
  return {
    id: dm.id,
    kind: 'dm',
    code: dm.code,
    name: dm.name,
    username: dm.username,
    roleLabel: dm.role_label || dm.name,
    accountRole: isHighest ? 'dm_monitor' : 'user',
    isSuperAdmin: false,
    isHighest,
    hasFilled: Boolean(dm.has_filled),
    isConfirmed: Boolean(dm.is_confirmed),
    confirmedAt: dm.confirmed_at || null
  };
}

export async function login(username, password) {
  await ensureSchema();
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) throw problem(400, 'Username dan password wajib diisi.');

  return transaction(async db => {
    const [[admin]] = await db.execute(
      'SELECT id, scenario_id, code, name, username, password_hash, role_label FROM admin_accounts WHERE scenario_id=? AND LOWER(username)=? LIMIT 1',
      [scenarioId, cleanUser]
    );
    if (admin) {
      if (!verifyPassword(cleanPass, admin.password_hash)) {
        throw problem(401, 'Username atau password salah.');
      }
      const token = randomBytes(32).toString('hex');
      await db.execute(
        'INSERT INTO admin_sessions (token, admin_id, scenario_id, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))',
        [token, admin.id, scenarioId, SESSION_TTL_HOURS]
      );
      return { token, user: formatAdminRow(admin) };
    }

    const [[dm]] = await db.execute(
      'SELECT id, scenario_id, code, name, username, password_hash, role_label, is_highest, has_filled, is_confirmed, confirmed_at FROM decision_makers WHERE scenario_id=? AND LOWER(username)=? LIMIT 1',
      [scenarioId, cleanUser]
    );
    if (!dm || !verifyPassword(cleanPass, dm.password_hash)) {
      throw problem(401, 'Username atau password salah.');
    }

    const token = randomBytes(32).toString('hex');
    await db.execute(
      'INSERT INTO dm_sessions (token, dm_id, scenario_id, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))',
      [token, dm.id, scenarioId, SESSION_TTL_HOURS]
    );
    return { token, user: formatUserRow(dm) };
  });
}

export function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+([0-9a-f]{64})$/i.exec(authHeader.trim());
  return match ? match[1].toLowerCase() : null;
}

export async function getSession(token) {
  if (!token || typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) return null;
  await ensureSchema();
  const [[adminRow]] = await pool.execute(
    `SELECT a.id, a.code, a.name, a.username, a.role_label
       FROM admin_sessions s
       JOIN admin_accounts a ON a.id = s.admin_id
      WHERE s.token = ? AND s.scenario_id = ? AND s.expires_at > NOW()
      LIMIT 1`,
    [token, scenarioId]
  );
  if (adminRow) return formatAdminRow(adminRow);

  const [[row]] = await pool.execute(
    `SELECT d.id, d.code, d.name, d.username, d.role_label, d.is_highest, d.has_filled, d.is_confirmed, d.confirmed_at
       FROM dm_sessions s
       JOIN decision_makers d ON d.id = s.dm_id
      WHERE s.token = ? AND s.scenario_id = ? AND s.expires_at > NOW()
      LIMIT 1`,
    [token, scenarioId]
  );
  return row ? formatUserRow(row) : null;
}

export async function logout(token) {
  if (!token) return;
  await ensureSchema();
  await pool.execute('DELETE FROM admin_sessions WHERE token = ?', [token]);
  await pool.execute('DELETE FROM dm_sessions WHERE token = ?', [token]);
}

export async function readFullScenario(db, lock = false) {
  const rows = async sql => (await db.execute(sql, [scenarioId]))[0];
  const [scenario] = await rows(
    'SELECT id, name, borda_unlocked, published_run_id FROM scenarios WHERE id=?' + (lock ? ' FOR UPDATE' : '')
  );
  if (!scenario) throw problem(503, 'Skenario demo-v1 belum tersedia. Impor seed database proyek.');
  const alternatives = await rows('SELECT id, code, name FROM alternatives WHERE scenario_id=? ORDER BY code');
  const criteria = await rows('SELECT id, code, name, type, min_val AS min, max_val AS max, unit FROM criteria WHERE scenario_id=? ORDER BY code');
  const judges = await rows(
    'SELECT id, code, name, username, role_label, is_highest, has_filled, is_confirmed, confirmed_at FROM decision_makers WHERE scenario_id=? ORDER BY code'
  );
  const weights = await rows('SELECT w.* FROM criteria_weights w JOIN decision_makers d ON d.id=w.dm_id WHERE d.scenario_id=?');
  const scores = await rows('SELECT e.* FROM alternative_evaluations e JOIN decision_makers d ON d.id=e.dm_id WHERE d.scenario_id=?');

  for (const judge of judges) {
    judge.roleLabel = judge.role_label || judge.name;
    judge.isHighest = Boolean(judge.is_highest);
    judge.hasFilled = Boolean(judge.has_filled);
    judge.isConfirmed = Boolean(judge.is_confirmed);
    judge.confirmedAt = judge.confirmed_at || null;
    judge.weights = criteria.map(c => weights.find(w => w.dm_id === judge.id && w.criteria_id === c.id)?.weight);
    judge.matrix = alternatives.map(a => criteria.map(c => scores.find(e => e.dm_id === judge.id && e.alternative_id === a.id && e.criteria_id === c.id)?.score));
  }
  if (!judges.length || alternatives.length < 2 || !criteria.length ||
      judges.some(j => [...j.weights, ...j.matrix.flat()].some(v => !Number.isFinite(v)))) {
    throw problem(503, 'Data penilaian belum lengkap. Periksa isi tabel input.');
  }
  return { ...scenario, alternatives, criteria, judges };
}

export function buildPublishedResultDto(runRow) {
  if (!runRow) return null;
  const sc = JSON.parse(runRow.scenario_json);
  const res = JSON.parse(runRow.result_json);
  return {
    runId: runRow.id,
    createdAt: runRow.created_at,
    inputHash: runRow.input_hash,
    status: res.status,
    alternatives: sc.alternatives.map(a => ({ id: a.id, code: a.code, name: a.name })),
    judges: sc.judges.map(j => ({
      id: j.id,
      code: j.code,
      name: j.name,
      roleLabel: j.roleLabel || j.name,
      isHighest: Boolean(j.isHighest)
    })),
    group: res.group,
    individuals: res.individuals.map(ind => ({
      ranks: ind.ranks.map(r => ({
        first: r.first,
        averageRank: r.averageRank,
        points: r.points,
        score: r.score
      }))
    }))
  };
}

function statusSummary(j) {
  return {
    id: j.id,
    code: j.code,
    name: j.name,
    username: j.username,
    roleLabel: j.roleLabel,
    accountRole: j.isHighest ? 'dm_monitor' : 'user',
    isHighest: j.isHighest,
    hasFilled: j.hasFilled,
    isConfirmed: j.isConfirmed,
    confirmedAt: j.confirmedAt
  };
}

export function projectScenarioForUser(fullScenario, viewer, publishedResult) {
  const viewerObj = typeof viewer === 'object' && viewer !== null ? viewer : { id: viewer, isSuperAdmin: false };
  const scenarioInfo = {
    id: fullScenario.id,
    name: fullScenario.name,
    alternatives: fullScenario.alternatives,
    criteria: fullScenario.criteria
  };
  const bordaUnlocked = Boolean(fullScenario.borda_unlocked);
  const pub = bordaUnlocked ? publishedResult : null;

  if (viewerObj.isSuperAdmin) {
    return {
      scenario: scenarioInfo,
      me: {
        id: viewerObj.id,
        kind: 'admin',
        code: viewerObj.code || 'ADMIN',
        name: viewerObj.name || 'Super Duper Admin',
        username: viewerObj.username || 'admin',
        roleLabel: viewerObj.roleLabel || 'Super Duper Admin (Akses Penuh Sistem)',
        accountRole: 'super_admin',
        isSuperAdmin: true,
        isHighest: false
      },
      dmStatuses: fullScenario.judges.map(statusSummary),
      judges: fullScenario.judges.map(j => ({
        ...statusSummary(j),
        weights: j.weights,
        matrix: j.matrix
      })),
      bordaUnlocked,
      publishedResult: pub
    };
  }

  const me = fullScenario.judges.find(j => j.id === viewerObj.id);
  if (!me) throw problem(401, 'Akun decision maker tidak ditemukan.');
  const payload = {
    scenario: scenarioInfo,
    me: {
      ...statusSummary(me),
      kind: 'dm',
      isSuperAdmin: false,
      weights: me.weights,
      matrix: me.matrix
    },
    bordaUnlocked,
    publishedResult: pub
  };

  if (me.isHighest) {
    payload.dmStatuses = fullScenario.judges.map(statusSummary);
  }
  return payload;
}

async function readPublishedResult(db, full) {
  if (!full.borda_unlocked || !full.published_run_id) return null;
  const [[runRow]] = await db.execute(
    'SELECT id, created_at, input_hash, scenario_json, result_json FROM calculation_runs WHERE id=? AND scenario_id=?',
    [full.published_run_id, scenarioId]
  );
  return buildPublishedResultDto(runRow);
}

export async function getScenarioForUser(user) {
  await ensureSchema();
  return transaction(async db => {
    const full = await readFullScenario(db);
    const publishedResult = await readPublishedResult(db, full);
    return projectScenarioForUser(full, user, publishedResult);
  });
}

function numberInRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max &&
    Math.abs(value * 10000 - Math.round(value * 10000)) < 1e-7;
}

export function validateSingleAssessment(body, criteria, alternatives) {
  if (!body || typeof body !== 'object') throw problem(400, 'Data penilaian tidak valid.');
  const { weights, matrix } = body;
  const validRow = row => Array.isArray(row) && row.length === criteria.length;
  if (!validRow(weights) || !weights.every(w => numberInRange(w, 0.0001, 999999)) ||
      !Array.isArray(matrix) || matrix.length !== alternatives.length ||
      !matrix.every(row => validRow(row) && row.every((v, j) => numberInRange(v, criteria[j].min, criteria[j].max)))) {
    throw problem(400, 'Bobot harus positif dan nilai harus sesuai rentang kriteria (maksimal empat desimal).');
  }
}

export function assertSuperAdmin(user, message = 'Hanya Super Duper Admin yang memiliki akses ke fitur ini.') {
  if (!user?.isSuperAdmin) throw problem(403, message);
}

export function assertAssessmentEditable(dm, viewer = null) {
  if (viewer?.isSuperAdmin) {
    throw problem(403, 'Super Duper Admin tidak dapat mengisi atau mengubah penilaian.');
  }
  if (!dm) throw problem(401, 'Sesi akun tidak valid.');
  if (!dm.isHighest && dm.isConfirmed) {
    throw problem(403, `Penilaian ${dm.code} sudah dikonfirmasi dan dikunci sehingga tidak dapat diubah lagi.`);
  }
}

export function resolveTargetDmId(user, body = {}) {
  if (!user) throw problem(401, 'Sesi akun tidak valid.');
  if (user.isSuperAdmin) {
    throw problem(403, 'Super Duper Admin tidak dapat mengisi atau mengubah penilaian.');
  }
  if (body?.dmId !== undefined && Number(body.dmId) !== user.id) {
    throw problem(403, 'Anda hanya dapat mengubah penilaian milik akun Anda sendiri.');
  }
  return user.id;
}

export async function saveMyAssessment(user, body) {
  const targetDmId = resolveTargetDmId(user, body);
  assertAssessmentEditable(user, user);
  await ensureSchema();
  return transaction(async db => {
    const full = await readFullScenario(db, true);
    const target = full.judges.find(j => j.id === targetDmId);
    assertAssessmentEditable(target, user);

    validateSingleAssessment(body, full.criteria, full.alternatives);
    const confirm = Boolean(body.confirm);

    let valuesChanged = false;
    for (const [j, criterion] of full.criteria.entries()) {
      if (body.weights[j] !== target.weights[j]) {
        valuesChanged = true;
        await db.execute('UPDATE criteria_weights SET weight=? WHERE dm_id=? AND criteria_id=?', [body.weights[j], target.id, criterion.id]);
      }
      for (const [k, alt] of full.alternatives.entries()) {
        if (body.matrix[k][j] !== target.matrix[k][j]) {
          valuesChanged = true;
          await db.execute('UPDATE alternative_evaluations SET score=? WHERE dm_id=? AND criteria_id=? AND alternative_id=?', [body.matrix[k][j], target.id, criterion.id, alt.id]);
        }
      }
    }

    if (confirm) {
      await db.execute('UPDATE decision_makers SET has_filled=1, is_confirmed=1, confirmed_at=NOW() WHERE id=?', [target.id]);
    } else {
      await db.execute('UPDATE decision_makers SET has_filled=1, is_confirmed=0, confirmed_at=NULL WHERE id=?', [target.id]);
    }

    if (!confirm || valuesChanged) {
      await db.execute('UPDATE scenarios SET borda_unlocked=0, published_run_id=NULL WHERE id=?', [scenarioId]);
    }

    const updated = await readFullScenario(db);
    const publishedResult = await readPublishedResult(db, updated);
    return projectScenarioForUser(updated, user, publishedResult);
  });
}

export async function reopenMyAssessment(user, body = {}) {
  const targetDmId = resolveTargetDmId(user, body);
  await ensureSchema();
  return transaction(async db => {
    const full = await readFullScenario(db, true);
    const target = full.judges.find(j => j.id === targetDmId);
    if (!target) throw problem(401, 'Sesi akun tidak valid.');

    if (target.isConfirmed) {
      await db.execute('UPDATE decision_makers SET is_confirmed=0, confirmed_at=NULL WHERE id=?', [target.id]);
      await db.execute('UPDATE scenarios SET borda_unlocked=0, published_run_id=NULL WHERE id=?', [scenarioId]);
    }

    const updated = await readFullScenario(db);
    const publishedResult = await readPublishedResult(db, updated);
    return projectScenarioForUser(updated, user, publishedResult);
  });
}

function canonicalScenarioForRun(full) {
  return {
    id: full.id,
    name: full.name,
    alternatives: full.alternatives.map(a => ({ id: a.id, code: a.code, name: a.name })),
    criteria: full.criteria.map(c => ({ id: c.id, code: c.code, name: c.name, type: c.type, min: c.min, max: c.max, unit: c.unit })),
    judges: full.judges.map(j => ({
      id: j.id,
      code: j.code,
      name: j.name,
      roleLabel: j.roleLabel,
      isHighest: j.isHighest,
      weights: j.weights,
      matrix: j.matrix
    }))
  };
}

export async function calculateAndPublishBorda(user) {
  if (!user?.isSuperAdmin && !user?.isHighest) {
    throw problem(403, 'Hanya Super Duper Admin atau DM01 yang dapat menghitung dan membuka hasil Borda.');
  }
  await ensureSchema();
  return transaction(async db => {
    const full = await readFullScenario(db, true);
    if (full.judges.length < 2) {
      throw problem(400, 'Minimal diperlukan 2 akun Decision Maker untuk menghitung konsensus Borda.');
    }
    const unconfirmed = full.judges.filter(j => !j.isConfirmed);
    if (unconfirmed.length) {
      throw problem(400, 'Menunggu konfirmasi nilai dari: ' + unconfirmed.map(j => `${j.code} (${j.roleLabel})`).join(', '));
    }

    const canonical = canonicalScenarioForRun(full);
    const inputHash = hash(canonical);

    const [[existing]] = await db.execute(
      'SELECT id, created_at, input_hash, scenario_json, result_json FROM calculation_runs WHERE scenario_id=? AND input_hash=? AND method_version=? ORDER BY id DESC LIMIT 1',
      [scenarioId, inputHash, version]
    );

    let runRow = existing;
    if (!runRow) {
      const result = calculate(canonical);
      const [run] = await db.execute(
        'INSERT INTO calculation_runs (scenario_id,input_hash,status,method_version,scenario_json,result_json) VALUES (?,?,?,?,?,?)',
        [scenarioId, inputHash, result.status, version, JSON.stringify(canonical), JSON.stringify(result)]
      );
      for (const row of result.group) {
        await db.execute(
          'INSERT INTO borda_results (run_id,alternative_id,total_points,`rank`,is_winner) VALUES (?,?,?,?,?)',
          [run.insertId, full.alternatives[row.index].id, row.total, row.rank, Number(row.rank === 1)]
        );
      }
      for (const [i, individual] of result.individuals.entries()) {
        for (const [k, row] of individual.ranks.entries()) {
          await db.execute(
            'INSERT INTO electre_dm_results (run_id,dm_id,alternative_id,outdegree,average_rank,borda_points) VALUES (?,?,?,?,?,?)',
            [run.insertId, full.judges[i].id, full.alternatives[k].id, row.score, row.averageRank, row.points]
          );
        }
      }
      const [[inserted]] = await db.execute(
        'SELECT id, created_at, input_hash, scenario_json, result_json FROM calculation_runs WHERE id=?',
        [run.insertId]
      );
      runRow = inserted;
    }

    await db.execute('UPDATE scenarios SET borda_unlocked=1, published_run_id=? WHERE id=?', [runRow.id, scenarioId]);
    const updated = await readFullScenario(db);
    return projectScenarioForUser(updated, user, buildPublishedResultDto(runRow));
  });
}

function validateAccountInput(body, { passwordRequired }) {
  const name = String(body?.name || '').trim();
  const roleLabel = String(body?.roleLabel || name).trim();
  const username = String(body?.username || '').trim().toLowerCase();
  const password = String(body?.password || '');

  if (name.length < 2 || name.length > 100) throw problem(400, 'Nama akun harus 2 hingga 100 karakter.');
  if (roleLabel.length < 2 || roleLabel.length > 120) throw problem(400, 'Peran / jabatan harus 2 hingga 120 karakter.');
  if (!/^[a-z0-9_-]{3,30}$/.test(username)) {
    throw problem(400, 'Username harus 3-30 karakter (huruf kecil, angka, _ atau -).');
  }
  if (passwordRequired || password.length > 0) {
    if (password.length < 4 || password.length > 100) throw problem(400, 'Password minimal 4 karakter.');
  }
  return { name, roleLabel, username, password };
}

async function assertUsernameAvailable(db, username, excludeKind = null, excludeId = null) {
  const [[dupAdmin]] = await db.execute(
    'SELECT id FROM admin_accounts WHERE LOWER(username)=? LIMIT 1',
    [username]
  );
  if (dupAdmin && !(excludeKind === 'admin' && dupAdmin.id === excludeId)) {
    throw problem(409, `Username "${username}" sudah digunakan.`);
  }
  const [[dupDm]] = await db.execute(
    'SELECT id FROM decision_makers WHERE LOWER(username)=? LIMIT 1',
    [username]
  );
  if (dupDm && !(excludeKind === 'dm' && dupDm.id === excludeId)) {
    throw problem(409, `Username "${username}" sudah digunakan.`);
  }
}

export async function listAccounts(user) {
  assertSuperAdmin(user, 'Hanya Super Duper Admin yang dapat melihat daftar akun.');
  await ensureSchema();
  const [admins] = await pool.execute(
    'SELECT id, code, name, username, role_label FROM admin_accounts WHERE scenario_id=? ORDER BY id',
    [scenarioId]
  );
  const [dms] = await pool.execute(
    'SELECT id, code, name, username, role_label, is_highest, has_filled, is_confirmed, confirmed_at FROM decision_makers WHERE scenario_id=? ORDER BY code',
    [scenarioId]
  );
  return [...admins.map(formatAdminRow), ...dms.map(formatUserRow)];
}

export async function createAccount(user, body) {
  assertSuperAdmin(user, 'Hanya Super Duper Admin yang dapat membuat akun.');
  await ensureSchema();
  const { name, roleLabel, username, password } = validateAccountInput(body, { passwordRequired: true });

  return transaction(async db => {
    await assertUsernameAvailable(db, username);

    const [existingDms] = await db.execute('SELECT code FROM decision_makers WHERE scenario_id=?', [scenarioId]);
    let maxNum = 0;
    for (const row of existingDms) {
      const m = /^DM(\d+)$/i.exec(row.code);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    const code = `DM${String(maxNum + 1).padStart(2, '0')}`;
    const phash = hashPassword(password);

    const [ins] = await db.execute(
      'INSERT INTO decision_makers (scenario_id, code, name, username, password_hash, role_label, is_highest, has_filled, is_confirmed) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0)',
      [scenarioId, code, name, username, phash, roleLabel]
    );

    const [criteria] = await db.execute('SELECT id, type, min_val AS min, max_val AS max FROM criteria WHERE scenario_id=? ORDER BY code', [scenarioId]);
    const [alternatives] = await db.execute('SELECT id FROM alternatives WHERE scenario_id=? ORDER BY code', [scenarioId]);

    for (const c of criteria) {
      await db.execute('INSERT INTO criteria_weights (dm_id, criteria_id, weight) VALUES (?, ?, ?)', [ins.insertId, c.id, 10]);
      const defaultScore = c.type === 'cost' ? Number(c.min) : Math.round((Number(c.min) + Number(c.max)) / 2);
      for (const a of alternatives) {
        await db.execute(
          'INSERT INTO alternative_evaluations (dm_id, alternative_id, criteria_id, score) VALUES (?, ?, ?, ?)',
          [ins.insertId, a.id, c.id, defaultScore]
        );
      }
    }

    await db.execute('UPDATE scenarios SET borda_unlocked=0, published_run_id=NULL WHERE id=?', [scenarioId]);

    const [[created]] = await db.execute(
      'SELECT id, code, name, username, role_label, is_highest, has_filled, is_confirmed, confirmed_at FROM decision_makers WHERE id=?',
      [ins.insertId]
    );
    return formatUserRow(created);
  });
}

export async function updateAccount(user, kind, targetId, body) {
  assertSuperAdmin(user, 'Hanya Super Duper Admin yang dapat mengedit akun.');
  if (kind !== 'admin' && kind !== 'dm') throw problem(400, 'Tipe akun tidak valid.');
  if (!Number.isInteger(targetId) || targetId <= 0) throw problem(400, 'ID akun tidak valid.');
  await ensureSchema();
  const { name, roleLabel, username, password } = validateAccountInput(body, { passwordRequired: false });

  return transaction(async db => {
    await assertUsernameAvailable(db, username, kind, targetId);

    if (kind === 'admin') {
      const [[existing]] = await db.execute(
        'SELECT id, password_hash FROM admin_accounts WHERE id=? AND scenario_id=? LIMIT 1',
        [targetId, scenarioId]
      );
      if (!existing) throw problem(404, 'Akun admin tidak ditemukan.');
      const nextHash = password ? hashPassword(password) : existing.password_hash;
      await db.execute(
        'UPDATE admin_accounts SET name=?, role_label=?, username=?, password_hash=? WHERE id=? AND scenario_id=?',
        [name, roleLabel, username, nextHash, targetId, scenarioId]
      );
      const [[updated]] = await db.execute(
        'SELECT id, code, name, username, role_label FROM admin_accounts WHERE id=?',
        [targetId]
      );
      return formatAdminRow(updated);
    }

    const [[existing]] = await db.execute(
      'SELECT id, code, password_hash, is_highest FROM decision_makers WHERE id=? AND scenario_id=? LIMIT 1',
      [targetId, scenarioId]
    );
    if (!existing) throw problem(404, 'Akun penilai tidak ditemukan.');
    const nextHash = password ? hashPassword(password) : existing.password_hash;
    await db.execute(
      'UPDATE decision_makers SET name=?, role_label=?, username=?, password_hash=? WHERE id=? AND scenario_id=?',
      [name, roleLabel, username, nextHash, targetId, scenarioId]
    );
    const [[updated]] = await db.execute(
      'SELECT id, code, name, username, role_label, is_highest, has_filled, is_confirmed, confirmed_at FROM decision_makers WHERE id=?',
      [targetId]
    );
    return formatUserRow(updated);
  });
}

export async function deleteAccount(user, targetId) {
  assertSuperAdmin(user, 'Hanya Super Duper Admin yang dapat menghapus akun.');
  if (!Number.isInteger(targetId) || targetId <= 0) throw problem(400, 'ID akun tidak valid.');
  await ensureSchema();

  return transaction(async db => {
    const [all] = await db.execute('SELECT id, code, is_highest FROM decision_makers WHERE scenario_id=? FOR UPDATE', [scenarioId]);
    const target = all.find(d => d.id === targetId);
    if (!target) throw problem(404, 'Akun tidak ditemukan.');
    if (target.is_highest || target.code === 'DM01') {
      throw problem(400, 'Akun DM01 (DM Pengawas Status) tidak dapat dihapus.');
    }
    if (all.length <= 2) {
      throw problem(400, 'Minimal harus tersisa 2 akun Decision Maker agar metode GDSS tetap berjalan.');
    }

    await db.execute('DELETE FROM decision_makers WHERE id=? AND scenario_id=?', [targetId, scenarioId]);
    await db.execute('UPDATE scenarios SET borda_unlocked=0, published_run_id=NULL WHERE id=?', [scenarioId]);
    return { deletedId: targetId, deletedCode: target.code };
  });
}

export async function history() {
  await ensureSchema();
  const [rows] = await pool.execute(
    'SELECT id, created_at, input_hash, scenario_json, result_json FROM calculation_runs WHERE scenario_id=? AND method_version=? ORDER BY id DESC',
    [scenarioId, version]
  );
  return rows.map(row => {
    const scenario = JSON.parse(row.scenario_json);
    const result = JSON.parse(row.result_json);
    const winners = result.group.filter(r => r.rank === 1).map(r => scenario.alternatives[r.index].name);
    return { id: row.id, date: row.created_at, hash: row.input_hash, name: scenario.name, winners };
  });
}

export async function restoreRun(user, id) {
  assertSuperAdmin(user, 'Hanya Super Duper Admin yang dapat memulihkan rekaman riwayat.');
  await ensureSchema();
  return transaction(async db => {
    const [[row]] = await db.execute(
      'SELECT scenario_json FROM calculation_runs WHERE id=? AND scenario_id=? AND method_version=?',
      [id, scenarioId, version]
    );
    if (!row) throw problem(404, 'Rekaman tidak ditemukan.');
    const old = JSON.parse(row.scenario_json);
    const full = await readFullScenario(db, true);

    for (const oldJudge of old.judges) {
      const target = full.judges.find(j => (oldJudge.code && j.code === oldJudge.code) || j.id === oldJudge.id);
      if (!target) continue;
      for (const [j, criterion] of full.criteria.entries()) {
        if (oldJudge.weights?.[j] !== undefined) {
          await db.execute('UPDATE criteria_weights SET weight=? WHERE dm_id=? AND criteria_id=?', [oldJudge.weights[j], target.id, criterion.id]);
        }
        for (const [k, alt] of full.alternatives.entries()) {
          if (oldJudge.matrix?.[k]?.[j] !== undefined) {
            await db.execute('UPDATE alternative_evaluations SET score=? WHERE dm_id=? AND criteria_id=? AND alternative_id=?', [oldJudge.matrix[k][j], target.id, criterion.id, alt.id]);
          }
        }
      }
    }

    await db.execute('UPDATE decision_makers SET has_filled=1, is_confirmed=0, confirmed_at=NULL WHERE scenario_id=?', [scenarioId]);
    await db.execute('UPDATE scenarios SET borda_unlocked=0, published_run_id=NULL WHERE id=?', [scenarioId]);
    const updated = await readFullScenario(db);
    return projectScenarioForUser(updated, user, null);
  });
}
