import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { current, history, problem, save, snapshot, transaction } from './database.js';

const files = new Map([
  ['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/electre.js', ['electre.js', 'text/javascript']], ['/xlsx.js', ['xlsx.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
const port = Number(process.env.PORT || 3000);
const json = (res, value) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
};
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
    if (req.method === 'GET' && path === '/api/scenario') return json(res, await transaction(current));
    if (req.method === 'GET' && path === '/api/runs') return json(res, await history());
    if (req.method === 'GET' && /^\/api\/runs\/\d+$/.test(path)) return json(res, await snapshot(Number(path.split('/').pop())));
    if (req.method === 'POST' && path === '/api/runs') {
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) throw problem(403, 'Asal permintaan tidak sesuai.');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw problem(415, 'Gunakan JSON.');
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 250000) throw problem(413, 'Ukuran data terlalu besar.');
        chunks.push(chunk);
      }
      let data;
      try { data = JSON.parse(Buffer.concat(chunks).toString()); }
      catch { throw problem(400, 'JSON tidak valid.'); }
      if (!data || typeof data !== 'object') throw problem(400, 'Data tidak valid.');
      return json(res, await transaction(db => save(db, data)));
    }
    throw problem(404, 'Halaman tidak ditemukan.');
  } catch (error) {
    if (!error.status) console.error(error.code || error.name);
    res.statusCode = error.status || 503;
    json(res, { error: error.status ? error.message : 'Database belum dapat diakses. Periksa layanan MySQL dan konfigurasi koneksi.' });
  }
});
server.listen(port, '127.0.0.1', () => console.log('GDSS berjalan di http://127.0.0.1:' + port));
