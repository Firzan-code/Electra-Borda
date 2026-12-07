import mysql from 'mysql2/promise';
import { createHash } from 'node:crypto';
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
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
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

export async function readScenario(db, lock = false) {
  const rows = async sql => (await db.execute(sql, [scenarioId]))[0];
  const [scenario] = await rows('SELECT id, name FROM scenarios WHERE id=?' + (lock ? ' FOR UPDATE' : ''));
  if (!scenario) throw problem(503, 'Skenario demo-v1 belum tersedia. Impor seed database proyek.');
  const alternatives = await rows('SELECT id, name FROM alternatives WHERE scenario_id=? ORDER BY code');
  const criteria = await rows('SELECT id, name, type, min_val AS min, max_val AS max, unit FROM criteria WHERE scenario_id=? ORDER BY code');
  const judges = await rows('SELECT id, code, name FROM decision_makers WHERE scenario_id=? ORDER BY code');
  const weights = await rows('SELECT w.* FROM criteria_weights w JOIN decision_makers d ON d.id=w.dm_id WHERE d.scenario_id=?');
  const scores = await rows('SELECT e.* FROM alternative_evaluations e JOIN decision_makers d ON d.id=e.dm_id WHERE d.scenario_id=?');
  for (const judge of judges) {
    judge.weights = criteria.map(c => weights.find(w => w.dm_id === judge.id && w.criteria_id === c.id)?.weight);
    judge.matrix = alternatives.map(a => criteria.map(c => scores.find(e => e.dm_id === judge.id && e.alternative_id === a.id && e.criteria_id === c.id)?.score));
  }
  if (!judges.length || alternatives.length < 2 || !criteria.length ||
      judges.some(j => [...j.weights, ...j.matrix.flat()].some(v => !Number.isFinite(v)))) {
    throw problem(503, 'Data penilaian belum lengkap. Periksa isi tabel input.');
  }
  return { ...scenario, alternatives, criteria, judges };
}

export const current = db => readScenario(db).then(scenario => ({ scenario, revision: hash(scenario) }));

function numberInRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max &&
    Math.abs(value * 10000 - Math.round(value * 10000)) < 1e-7;
}

function validate(judges, scenario) {
  if (!Array.isArray(judges) || judges.length !== scenario.judges.length) throw problem(400, 'Daftar penilai tidak lengkap.');
  judges.forEach((judge, i) => {
    const validRow = row => Array.isArray(row) && row.length === scenario.criteria.length;
    if (judge?.id !== scenario.judges[i].id || !validRow(judge.weights) ||
        !judge.weights.every(w => numberInRange(w, 0.0001, 999999)) ||
        !Array.isArray(judge.matrix) || judge.matrix.length !== scenario.alternatives.length ||
        !judge.matrix.every(row => validRow(row) && row.every((v, j) => numberInRange(v, scenario.criteria[j].min, scenario.criteria[j].max)))) {
      throw problem(400, 'Bobot harus positif dan nilai harus sesuai rentang kriteria (maksimal empat desimal).');
    }
  });
}

export async function save(db, body) {
  const scenario = await readScenario(db, true);
  validate(body.judges, scenario);
  const revision = hash(scenario);
  const previous = structuredClone(scenario.judges);
  scenario.judges.forEach((j, i) => {
    j.weights = body.judges[i].weights;
    j.matrix = body.judges[i].matrix;
  });
  const inputHash = hash(scenario);
  if (revision !== body.revision && inputHash !== revision) throw problem(409, 'Data berubah di sesi lain. Muat ulang sebelum menyimpan.');
  for (const [i, judge] of scenario.judges.entries()) {
    for (const [j, criterion] of scenario.criteria.entries()) {
      if (judge.weights[j] !== previous[i].weights[j]) {
        await db.execute('UPDATE criteria_weights SET weight=? WHERE dm_id=? AND criteria_id=?', [judge.weights[j], judge.id, criterion.id]);
      }
      for (const [k, alt] of scenario.alternatives.entries()) {
        if (judge.matrix[k][j] !== previous[i].matrix[k][j]) {
          await db.execute('UPDATE alternative_evaluations SET score=? WHERE dm_id=? AND criteria_id=? AND alternative_id=?', [judge.matrix[k][j], judge.id, criterion.id, alt.id]);
        }
      }
    }
  }
  const [[existing]] = await db.execute('SELECT id FROM calculation_runs WHERE scenario_id=? AND input_hash=? AND method_version=? ORDER BY id DESC LIMIT 1', [scenarioId, inputHash, version]);
  if (existing) return { id: existing.id, revision: inputHash };
  const result = calculate(scenario);
  const [run] = await db.execute('INSERT INTO calculation_runs (scenario_id,input_hash,status,method_version,scenario_json,result_json) VALUES (?,?,?,?,?,?)',
    [scenarioId, inputHash, result.status, version, JSON.stringify(scenario), JSON.stringify(result)]);
  for (const row of result.group) {
    await db.execute('INSERT INTO borda_results (run_id,alternative_id,total_points,`rank`,is_winner) VALUES (?,?,?,?,?)',
      [run.insertId, scenario.alternatives[row.index].id, row.total, row.rank, Number(row.rank === 1)]);
  }
  for (const [i, individual] of result.individuals.entries()) {
    for (const [k, row] of individual.ranks.entries()) {
      await db.execute('INSERT INTO electre_dm_results (run_id,dm_id,alternative_id,outdegree,average_rank,borda_points) VALUES (?,?,?,?,?,?)',
        [run.insertId, scenario.judges[i].id, scenario.alternatives[k].id, row.score, row.averageRank, row.points]);
    }
  }
  return { id: run.insertId, revision: inputHash };
}

export async function history() {
  const [rows] = await pool.execute('SELECT id, created_at, input_hash, scenario_json, result_json FROM calculation_runs WHERE scenario_id=? AND method_version=? ORDER BY id DESC', [scenarioId, version]);
  return rows.map(row => {
    const scenario = JSON.parse(row.scenario_json);
    const result = JSON.parse(row.result_json);
    const winners = result.group.filter(r => r.rank === 1).map(r => scenario.alternatives[r.index].name);
    return { id: row.id, date: row.created_at, hash: row.input_hash, name: scenario.name, winners };
  });
}

export async function snapshot(id) {
  const [[row]] = await pool.execute('SELECT scenario_json FROM calculation_runs WHERE id=? AND scenario_id=? AND method_version=?', [id, scenarioId, version]);
  if (!row) throw problem(404, 'Rekaman tidak ditemukan.');
  return JSON.parse(row.scenario_json);
}
