import http from 'node:http';
import { readFile } from 'node:fs/promises';
import {
  calculateAndPublishBorda,
  createAccount,
  deleteAccount,
  extractBearerToken,
  getScenarioForUser,
  getSession,
  history,
  listAccounts,
  login,
  logout,
  problem,
  reopenMyAssessment,
  restoreRun,
  saveMyAssessment,
  updateAccount
} from './database.js';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/electre.js', ['electre.js', 'text/javascript']],
  ['/xlsx.js', ['xlsx.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);

const port = Number(process.env.PORT || 3000);

const json = (res, value, status = 200) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
};

function assertSameOrigin(req) {
  if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
    throw problem(403, 'Asal permintaan tidak sesuai.');
  }
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw problem(415, 'Gunakan JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 250000) throw problem(413, 'Ukuran data terlalu besar.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object') throw problem(400, 'Data tidak valid.');
    return data;
  } catch (err) {
    if (err.status) throw err;
    throw problem(400, 'JSON tidak valid.');
  }
}

async function requireAuth(req) {
  const token = extractBearerToken(req.headers.authorization);
  const user = await getSession(token);
  if (!user) throw problem(401, 'Sesi login tidak aktif. Silakan masuk terlebih dahulu.');
  return { token, user };
}

const server = http.createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0];
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'GET' && files.has(path)) {
      const [name, mime] = files.get(path);
      const content = await readFile(new URL('./public/' + name, import.meta.url));
      res.setHeader('Content-Type', mime + '; charset=utf-8');
      return res.end(content);
    }

    if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
      assertSameOrigin(req);
    }

    if (req.method === 'GET' && path === '/api/auth/me') {
      const token = extractBearerToken(req.headers.authorization);
      const user = await getSession(token);
      return json(res, { authenticated: Boolean(user), user: user || null });
    }

    if (req.method === 'POST' && path === '/api/auth/login') {
      const body = await readJson(req);
      const { token, user } = await login(body.username, body.password);
      return json(res, { authenticated: true, token, user });
    }

    if (req.method === 'POST' && path === '/api/auth/logout') {
      const token = extractBearerToken(req.headers.authorization);
      await logout(token);
      return json(res, { ok: true });
    }

    if (req.method === 'GET' && path === '/api/scenario') {
      const { user } = await requireAuth(req);
      return json(res, await getScenarioForUser(user));
    }

    if (req.method === 'PUT' && path === '/api/my-assessment') {
      const { user } = await requireAuth(req);
      const body = await readJson(req);
      return json(res, await saveMyAssessment(user, body));
    }

    if (req.method === 'POST' && path === '/api/my-assessment/reopen') {
      const { user } = await requireAuth(req);
      const body = await readJson(req);
      return json(res, await reopenMyAssessment(user, body));
    }

    if (req.method === 'POST' && path === '/api/borda/calculate') {
      const { user } = await requireAuth(req);
      return json(res, await calculateAndPublishBorda(user));
    }

    if (req.method === 'GET' && path === '/api/accounts') {
      const { user } = await requireAuth(req);
      return json(res, { accounts: await listAccounts(user) });
    }

    if (req.method === 'POST' && path === '/api/accounts') {
      const { user } = await requireAuth(req);
      const body = await readJson(req);
      return json(res, { account: await createAccount(user, body) }, 201);
    }

    if (req.method === 'PUT' && /^\/api\/accounts\/(admin|dm)\/\d+$/.test(path)) {
      const { user } = await requireAuth(req);
      const [, , , kind, rawId] = path.split('/');
      const body = await readJson(req);
      return json(res, { account: await updateAccount(user, kind, Number(rawId), body) });
    }

    if (req.method === 'DELETE' && /^\/api\/accounts\/\d+$/.test(path)) {
      const { user } = await requireAuth(req);
      const targetId = Number(path.split('/').pop());
      return json(res, await deleteAccount(user, targetId));
    }

    if (req.method === 'GET' && path === '/api/runs') {
      await requireAuth(req);
      return json(res, await history());
    }

    if (req.method === 'POST' && /^\/api\/runs\/\d+\/restore$/.test(path)) {
      const { user } = await requireAuth(req);
      const runId = Number(path.split('/')[3]);
      return json(res, await restoreRun(user, runId));
    }

    throw problem(404, 'Halaman tidak ditemukan.');
  } catch (error) {
    if (!error.status) console.error(error.code || error.name);
    const status = error.status || 503;
    const message = error.status ? error.message : 'Database belum dapat diakses. Periksa layanan MySQL dan konfigurasi koneksi.';
    json(res, { error: message }, status);
  }
});

server.listen(port, '127.0.0.1', () => console.log('GDSS berjalan di http://127.0.0.1:' + port));
