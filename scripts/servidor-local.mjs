// Servidor local para probar el portal sin Cloudflare.
// Compila el sitio, ejecuta site/_worker.js con Node y guarda los datos en .local/yiwu-local.sqlite.
// Las variables opcionales se leen de .dev.vars (una por línea, NOMBRE=valor); ese archivo no se publica.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

// Cloudflare Workers ofrece crypto.subtle.timingSafeEqual; Node no.
crypto.subtle.timingSafeEqual ??= timingSafeEqual;
const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const port = Number(process.env.PORT ?? 8788);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function readVars() {
  const file = new URL('.dev.vars', root);
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/)
    .map(line => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line))
    .filter(Boolean)
    .map(([, name, value]) => [name, value.replace(/^(['"])(.*)\1$/, '$2')]));
}

function openDatabase() {
  mkdirSync(new URL('.local/', root), { recursive: true });
  const database = new DatabaseSync(new URL('.local/yiwu-local.sqlite', root).pathname.replace(/^\/(\w:)/, '$1'));
  database.exec('CREATE TABLE IF NOT EXISTS migraciones_locales (nombre TEXT PRIMARY KEY)');
  const migrations = ['setup/esquema-d1.sql', 'setup/avisos-whatsapp-d1.sql', 'setup/confirmacion-whatsapp-d1.sql',
    ...readdirSync(new URL('migrations/', root)).filter(name => name.endsWith('.sql')).sort().map(name => `migrations/${name}`)];
  const applied = new Set(database.prepare('SELECT nombre FROM migraciones_locales').all().map(row => row.nombre));
  for (const name of migrations.filter(name => !applied.has(name))) {
    database.exec(`BEGIN; ${readFileSync(new URL(name, root), 'utf8')}; INSERT INTO migraciones_locales VALUES ('${name}'); COMMIT;`);
    console.log(`Migración aplicada: ${name}`);
  }
  return database;
}

// Adaptador mínimo con la interfaz de D1 que usan el portal y el Worker de avisos.
function d1(database) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      const bind = (...params) => ({
        async all() { return { results: statement.all(...params) }; },
        async first(column) {
          const row = statement.get(...params);
          return column ? row?.[column] ?? null : row ?? null;
        },
        async run() { return { meta: statement.run(...params) }; },
        runBatch() {
          return statement.columns().length ? { results: statement.all(...params) } : { meta: statement.run(...params) };
        },
      });
      return { bind, ...bind() };
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.runBatch());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function serveAsset(request) {
  let path = decodeURIComponent(new URL(request.url).pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = new URL(`.${path}`, dist);
  if (!file.href.startsWith(dist.href) || !existsSync(file)) return new Response('No encontrado', { status: 404 });
  const extension = path.slice(path.lastIndexOf('.'));
  return new Response(readFileSync(file), { headers: { 'Content-Type': types[extension] ?? 'application/octet-stream' } });
}

execFileSync(process.execPath, [new URL('scripts/build.mjs', root).pathname.replace(/^\/(\w:)/, '$1')], { stdio: 'inherit' });
const { default: portal } = await import(new URL('site/_worker.js', root));
const { processNotices } = await import(new URL('avisos-whatsapp/worker.mjs', root));
const vars = readVars();
const password = vars.CLAVE_PANEL_LOCAL || randomBytes(12).toString('base64url');
const env = {
  ...vars,
  DB: d1(openDatabase()),
  ASSETS: { fetch: input => serveAsset(input instanceof Request ? input : new Request(input)) },
  YIWU_OWNER_PASSWORD_HASH: createHash('sha256').update(password).digest('base64url'),
};

createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const headers = new Headers(Object.entries(incoming.headers).flatMap(([name, value]) =>
      Array.isArray(value) ? value.map(item => [name, item]) : [[name, value]]));
    headers.set('CF-Connecting-IP', '127.0.0.1');
    const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : Buffer.concat(chunks);
    const response = await portal.fetch(new Request(`http://localhost:${port}${incoming.url}`, { method: incoming.method, headers, body }), env);
    const responseHeaders = Object.fromEntries([...response.headers].filter(([name]) => name !== 'set-cookie'));
    const cookies = response.headers.getSetCookie();
    if (cookies.length) responseHeaders['set-cookie'] = cookies;
    outgoing.writeHead(response.status, responseHeaders);
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500).end('Error del servidor local');
  }
}).listen(port, () => {
  console.log(`Portal local: http://localhost:${port}/  ·  Panel: http://localhost:${port}/panel/`);
  console.log(`Usuario: ${vars.YIWU_OWNER_USERNAME || 'yiwu'}  ·  Clave local: ${vars.CLAVE_PANEL_LOCAL ? '(la de .dev.vars)' : password}`);
  console.log(`Avisos automáticos en el panel: ${env.YIWU_WHATSAPP_BATCH_ENABLED === 'true' ? 'activados' : 'desactivados'}`);
});

// Con WA_SHIPMENT_ENABLED=true, revisa la cola cada minuto como el cron del Worker de avisos.
if (env.WA_SHIPMENT_ENABLED === 'true') {
  const run = () => processNotices(env).catch(error => console.error('Avisos:', error.message));
  setInterval(run, 60_000);
  console.log('Worker de avisos local: revisa la cola cada minuto.');
}
