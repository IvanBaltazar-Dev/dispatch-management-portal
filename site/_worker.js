import { hasDeclarations } from './panel/preparacion.js';

const maxBodyBytes = 4096;
const maxBatchBytes = 131072;
const maxExportBytes = 98304;
const maxBatchOrders = 100;
const maxWebhookBytes = 262144;
const jumpsellerStore = 'yiwu-tienda-centro';
const orderCode = /^YIWU-\d{6,}$/;
const requestId = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const fullName = /^\p{L}[\p{L}\p{M}.'’\-]*(?: \p{L}[\p{L}\p{M}.'’\-]*)+$/u;
const cleanText = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
// Interruptor de los avisos automáticos: mientras no sea 'true', el panel solo registra despachos.
const batchNoticesEnabled = env => env.YIWU_WHATSAPP_BATCH_ENABLED === 'true';
const whatsappTestRecipient = env => /^9\d{8}$/.test(env.YIWU_WHATSAPP_TEST_RECIPIENT ?? '')
  ? env.YIWU_WHATSAPP_TEST_RECIPIENT : null;
const ownerCookie = '__Host-yiwu_owner';
// La sesión vence tras 4 horas sin uso y se renueva mientras el panel se usa.
const sessionSeconds = 4 * 3600;
// Un equipo donde ya se ingresó puede entrar aunque otros agoten los intentos de la cuenta.
const deviceCookie = '__Host-yiwu_equipo';
const deviceSeconds = 180 * 86400;
const deviceToken = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
const attemptSeconds = 900;
const maxLoginAttempts = 8;
const maxAccountLoginAttempts = 64;
const registrationSeconds = 60;
const maxRegistrationsPerOrigin = 12;
const maxRegistrations = 120;
const encodedDigest = /^[A-Za-z0-9_-]{43}$/;
const limaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', dateStyle: 'short' });
const orderChannel = `CASE WHEN solicitud GLOB 'jumpseller:*' THEN coalesce(canal_compra, 'compra_web') ELSE 'formulario' END`;
const orderChannels = ['tiktok', 'compra_web', 'formulario'];
const orderModalities = ['terrestre', 'aereo'];
const noticeColumns = `(
    SELECT CASE WHEN aviso.estado = 'aceptado' THEN coalesce(entrega.estado, aviso.estado) ELSE aviso.estado END
    FROM avisos_whatsapp AS aviso LEFT JOIN entregas_aviso_whatsapp AS entrega ON entrega.meta_id = aviso.meta_id
    WHERE aviso.pedido_id = pedidos_despacho.id
  ) AS aviso_whatsapp, coalesce((
    SELECT revision_reenvio FROM avisos_whatsapp WHERE pedido_id = pedidos_despacho.id
  ), 0) AS revision_aviso, (
    SELECT ultimo_aceptado_en FROM avisos_whatsapp WHERE pedido_id = pedidos_despacho.id
  ) AS ultimo_aviso_en, (
    SELECT error_codigo FROM avisos_whatsapp WHERE pedido_id = pedidos_despacho.id AND estado IN ('error', 'incierto')
  ) AS error_aviso`;
const orderColumns = `id,codigo,creado_en,agencia,departamento,direccion,nombre,dni,celular,shalom_mercaderia,shalom_cantidad,
  shalom_contacto_doc,shalom_contacto_telefono,shalom_grr,shalom_medidas,shalom_bultos,despachado_en,notificar_whatsapp,
  CASE WHEN solicitud LIKE 'jumpseller:%' THEN '#' || substr(solicitud, 12) ELSE codigo END AS numero_pedido,
  ${orderChannel} AS canal, via_shalom,
  whatsapp_preparado_en, ${noticeColumns}`;
const shipmentMessage = '🎉 ¡Buenas noticias!\n\n📦 Tu pedido ya está en SHALOM, listo para ser enviado. 🚚\n\n💚 ¡Gracias por comprar en YIWU CENTER!';
const orderPageSizes = ['25', '50', '100'];
const orderStages = ['recibido', 'preparado', 'enviado'];
const orderPeriods = ['hoy', 'ayer', 'rango'];
const normalizeAgency = name => name.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Z0-9]+/g, ' ').trim();
const preparationVersion = order => JSON.stringify([
  order.shalom_mercaderia, order.shalom_cantidad, order.shalom_medidas, order.shalom_bultos,
]);

// _headers no se aplica a las respuestas que arma el worker: la API declara aquí sus cabeceras de seguridad.
const apiHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
};

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { ...headers, ...apiHeaders } });
}

async function readBody(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return null;

  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      if (length + next.value.length > maxBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(next.value, length);
      length += next.value.length;
    }
    return bytes.subarray(0, length);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function parseBody(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

async function readJson(request, maxBytes = maxBodyBytes) {
  const bytes = await readBody(request, maxBytes);
  return bytes && parseBody(bytes);
}

async function customerCatalog(env, pageUrl) {
  const response = await env.ASSETS.fetch(new URL('/yiwu-agencias-shalom.js', pageUrl));
  if (!response.ok) throw new Error('No se pudo cargar el catálogo');
  const source = await response.text();
  // El catálogo público asigna un objeto JSON a window.yiwuShalomAgencies.
  return JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
}

async function shipmentCatalog(env, pageUrl) {
  const [directory, response] = await Promise.all([
    customerCatalog(env, pageUrl), env.ASSETS.fetch(new URL('/panel/shalom-catalogo.json', pageUrl)),
  ]);
  if (!response.ok) throw new Error('Catálogo de Shalom Pro no disponible');
  const excel = await response.json();
  return { directory, excel, excelDestinations: new Set(excel.destinos) };
}

function servesVia(proName, detail, via, excelDestinations) {
  return excelDestinations.has(proName) && (via === 'aereo' ? detail.aereo === true : detail.terrestre !== false);
}

async function registrationBranch(env, pageUrl, order) {
  const { directory, excelDestinations } = await shipmentCatalog(env, pageUrl);
  if (!Object.hasOwn(directory, order.departamento)) return null;
  return directory[order.departamento].find(([name, address, proName, detail = {}]) =>
    excelDestinations.has(proName) && (detail.terrestre !== false || detail.aereo === true) &&
    cleanText(name) === order.agencia && cleanText(address) === order.direccion
  );
}

async function panelCatalog(env, pageUrl) {
  const { directory, excel: { origenes, mercaderias, declaraciones, maximo }, excelDestinations } = await shipmentCatalog(env, pageUrl);
  const branches = new Map();
  for (const [department, entries] of Object.entries(directory)) {
    const labels = new Map();
    for (const [name, , proName, detail = {}] of entries) {
      if (!excelDestinations.has(proName)) continue;
      const place = [...new Set([detail.distrito, detail.provincia, department].filter(Boolean))].join(' · ');
      labels.set(normalizeAgency(name), { name: cleanText(name), proName, place, search: normalizeAgency(`${name} ${place} ${proName}`) });
    }
    branches.set(department, labels);
  }

  const destinationFor = order => branches.get(order.departamento)?.get(normalizeAgency(order.agencia));
  const canExport = order => Boolean(destinationFor(order));
  const noticesEnabled = batchNoticesEnabled(env);
  const testRecipient = whatsappTestRecipient(env);

  return {
    origenes,
    mercaderias,
    declaraciones,
    canExport,
    maximo,
    departamentos: [...branches.keys()],
    agenciesMatching(query, department) {
      if (!query) return [];
      const terms = query.split(' ');
      return [...branches].flatMap(([region, labels]) => department && region !== department ? [] :
        [...labels.values()].filter(agency => terms.every(term => agency.search.includes(term))).map(agency => agency.name));
    },
    withDestination(order) {
      const branch = destinationFor(order);
      const noticeRestriction = order.notificar_whatsapp !== 1 ? 'sin_autorizacion'
        : !noticesEnabled ? 'desactivado'
        : testRecipient && order.celular !== testRecipient ? 'numero_no_disponible' : null;
      return {
        ...order,
        shalom_destino: branch?.proName ?? null,
        shalom_exportable: canExport(order),
        shalom_ubicacion: branch?.place ?? order.departamento,
        preparacion_version: preparationVersion(order),
        shalom_medidas: JSON.parse(order.shalom_medidas),
        shalom_bultos: JSON.parse(order.shalom_bultos),
        aviso_automatico_disponible: !noticeRestriction,
        motivo_aviso_automatico: noticeRestriction,
      };
    },
  };
}

async function saveOrder(db, order) {
  const { solicitud, agencia, departamento, direccion, nombre, dni, celular, notificar_whatsapp, canal_compra = null, via_shalom = 'terrestre' } = order;
  const values = [solicitud, agencia, departamento, direccion, nombre, dni, celular];
  const written = await db.prepare(`
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda, notificar_whatsapp, canal_compra, via_shalom)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM pedidos_jumpseller_recibidos WHERE solicitud = ?)
    ON CONFLICT (solicitud) DO NOTHING RETURNING codigo
  `).bind(...values, normalizeAgency([nombre, agencia, departamento, direccion, order.numero_pedido].filter(Boolean).join(' ')),
    Number(notificar_whatsapp), canal_compra, via_shalom, solicitud).first('codigo');
  if (written) return written;
  return db.prepare(`
    SELECT codigo FROM pedidos_despacho WHERE solicitud = ? AND agencia = ? AND departamento = ?
      AND direccion = ? AND nombre = ? AND dni = ? AND celular = ? AND via_shalom = ? AND notificar_whatsapp = ?
  `).bind(...values, via_shalom, Number(notificar_whatsapp)).first('codigo');
}

function registeredJumpsellerOrder(db, reference) {
  return db.prepare('SELECT 1 AS recibido FROM pedidos_jumpseller_recibidos WHERE solicitud = ?')
    .bind(reference).first('recibido');
}

function matchJumpsellerAgency({ directory, excelDestinations }, agency, enteredAddress, via) {
  const destination = normalizeAgency(enteredAddress);
  const matches = Object.entries(directory).flatMap(([department, entries]) =>
    entries.filter(([name, address, proName, detail = {}]) => {
      if (!servesVia(proName, detail, via, excelDestinations) || cleanText(name) !== agency) return false;
      const street = address.split(/\bref(?:erencias?)?[\s.:]/i, 1)[0].replace(/[\s,.;-]+$/, '');
      return [address, street, `${street} · ${department}`].some(value => normalizeAgency(value) === destination);
    }).map(([name, address]) => ({ agencia: cleanText(name), departamento: department, direccion: cleanText(address) })));
  return matches.length === 1 ? matches[0] : null;
}

async function verifyJumpsellerBody(secret, signature, bytes) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  const decoded = Uint8Array.from(atob(signature), character => character.charCodeAt(0));
  return crypto.subtle.verify('HMAC', key, decoded, bytes);
}

async function receiveJumpsellerPayment(request, env, url) {
  if (request.method !== 'POST') return json({ error: 'Método no disponible.' }, 405, { Allow: 'POST' });
  const secret = env.JUMPSELLER_WEBHOOK_SECRET?.trim();
  if (!secret || !env.DB) return json({ error: 'Integración no disponible.' }, 503);
  const signature = request.headers.get('Jumpseller-Hmac-Sha256');
  if (request.headers.get('Jumpseller-Store-Code') !== jumpsellerStore ||
      !/^[A-Za-z0-9+/]{43}=$/.test(signature ?? '')) return json({ error: 'Firma no válida.' }, 401);

  const bytes = await readBody(request, maxWebhookBytes);
  if (!bytes) return json({ error: 'Solicitud no válida.' }, 400);
  if (!await verifyJumpsellerBody(secret, signature, bytes)) return json({ error: 'Firma no válida.' }, 401);
  if (request.headers.get('Jumpseller-Event') !== 'order_paid') return new Response(null, { status: 204 });
  const order = parseBody(bytes)?.order;
  if (!order || !Number.isSafeInteger(order.id) || order.id <= 0) {
    return json({ error: 'El evento no contiene un pedido válido.' }, 422);
  }
  const fields = new Map(Array.isArray(order.additional_fields) ? order.additional_fields.map(field => [
    normalizeAgency(cleanText(field?.label)), cleanText(field?.value),
  ]) : []);
  const status = normalizeAgency(cleanText(order.status_enum || order.status));
  const method = normalizeAgency(fields.get('ENTREGA') || cleanText(order.shipping_method_name));
  if (status !== 'PAID' || order.shipping_required !== true || method !== 'SHALOM RECOJO EN AGENCIA') {
    return new Response(null, { status: 204 });
  }

  const numero_pedido = `#${order.id}`;
  const solicitud = `jumpseller:${order.id}`;
  const received = () => json({ numero_pedido, estado: 'recibido' });
  try {
    if (await registeredJumpsellerOrder(env.DB, solicitud)) return received();
    const shipping = order.shipping_address;
    const nombre = cleanText([cleanText(shipping?.name), cleanText(shipping?.surname)].filter(Boolean).join(' '));
    const dni = fields.get('DNI') || fields.get('DOCUMENTO');
    const phone = fields.get('CELULAR DE CONTACTO') || cleanText(order.customer?.phone);
    const celular = phone.replace(/[\s()-]/g, '').replace(/^\+51(?=9\d{8}$)/, '');
    const agency = fields.get('AGENCIA SHALOM');
    const address = cleanText(shipping?.address);
    if (!nombre || nombre.length > 120 || !/^(?:[0-9]{8,9}|[0-9]{11})$/.test(dni ?? '') ||
        !/^9\d{8}$/.test(celular) || !agency || !address) {
      return json({ error: 'Faltan datos del destinatario o de la agencia.' }, 422);
    }
    const via_shalom = normalizeAgency(fields.get('MODALIDAD SHALOM') || 'terrestre').toLowerCase();
    if (!orderModalities.includes(via_shalom)) return json({ error: 'Modalidad de Shalom no válida.' }, 422);
    const branch = matchJumpsellerAgency(await shipmentCatalog(env, url), agency, address, via_shalom);
    if (!branch) return json({ error: 'La agencia del pedido no está disponible para la modalidad de Shalom elegida.' }, 422);

    const sources = [fields.get('CANAL DE ORIGEN'), order.source?.source_name];
    const canal_compra = sources.some(source => cleanText(source).toLowerCase() === 'tiktok') ? 'tiktok' : null;
    // El carrito registra la autorización del cliente en el campo adicional "Aviso WhatsApp" con el valor "Sí".
    const notificar_whatsapp = normalizeAgency(fields.get('AVISO WHATSAPP') ?? '') === 'SI';
    const code = await saveOrder(env.DB, {
      solicitud, numero_pedido, ...branch, nombre, dni, celular, notificar_whatsapp, canal_compra, via_shalom,
    });
    if (code || await registeredJumpsellerOrder(env.DB, solicitud)) return received();
    return json({ error: 'Registro no confirmado.' }, 503);
  } catch {
    return json({ error: 'Registro no confirmado.' }, 503);
  }
}

function ownerSessionCookie(token, age) {
  return `${ownerCookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
}

function readCookie(request, name) {
  const prefix = `${name}=`;
  return request.headers.get('Cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function ownerToken(request) {
  const token = readCookie(request, ownerCookie);
  return encodedDigest.test(token ?? '') ? token : null;
}

function withCookies(response, ...cookies) {
  const headers = new Headers(response.headers);
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(response.body, { status: response.status, headers });
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
}

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// La clave depende de la contraseña: al cambiarla, ningún equipo anterior queda reconocido.
function deviceKey(verifier, ownerUsername) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(`equipo:${ownerUsername}:${verifier}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function knownDevice(request, verifier, ownerUsername) {
  const match = deviceToken.exec(readCookie(request, deviceCookie) ?? '');
  if (!match) return false;
  return crypto.subtle.verify('HMAC', await deviceKey(verifier, ownerUsername), fromBase64Url(match[2]),
    new TextEncoder().encode(match[1]));
}

async function deviceCookieHeader(verifier, ownerUsername) {
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const signature = await crypto.subtle.sign('HMAC', await deviceKey(verifier, ownerUsername), new TextEncoder().encode(nonce));
  return `${deviceCookie}=${nonce}.${base64Url(new Uint8Array(signature))}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${deviceSeconds}`;
}

// Las direcciones IPv6 de una misma conexión comparten su red /64: el límite se aplica a la red completa.
function clientNetwork(ip) {
  const ipv4 = /(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (ipv4) return ipv4[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const first = head.split(':').filter(Boolean);
  const last = tail === undefined ? [] : tail.split(':').filter(Boolean);
  const groups = [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last];
  return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// Devuelve null si hay cupo; si no, 'origen' (la conexión agotó su cupo) o 'total' (se agotó el cupo de todos).
async function reserveRequest(db, request, scope, verifier, seconds, originLimit, totalLimit) {
  const ip = request.headers.get('CF-Connecting-IP');
  const origin = ip && verifier ? base64Url(await digest(`limites:${scope}:${verifier}:${clientNetwork(ip)}`)) : 'sin-ip';
  const now = Math.floor(Date.now() / 1000);
  // Reserva ambos cupos en una sola sentencia para que el límite se aplique también a solicitudes simultáneas.
  const [reservation] = await db.batch([
    db.prepare(`
      WITH cuotas(origen, maximo) AS (VALUES (?, ?), (?, ?))
      INSERT INTO limites_solicitudes (origen, vence_en, intentos)
      SELECT origen, ?, 1 FROM cuotas WHERE NOT EXISTS (
        SELECT 1 FROM cuotas JOIN limites_solicitudes USING (origen)
        WHERE vence_en > ? AND intentos >= maximo
      )
      ON CONFLICT (origen) DO UPDATE SET
        intentos = CASE WHEN vence_en <= ? THEN 1 ELSE intentos + 1 END,
        vence_en = CASE WHEN vence_en <= ? THEN excluded.vence_en ELSE vence_en END
    `).bind(`${scope}:${origin}`, originLimit, scope, totalLimit, now + seconds, now, now, now),
    db.prepare(`
      DELETE FROM limites_solicitudes WHERE origen IN (
        SELECT origen FROM limites_solicitudes WHERE vence_en <= ? ORDER BY vence_en LIMIT 16
      )
    `).bind(now),
  ]);
  if (reservation.meta.changes === 2) return null;
  const exhausted = await db.prepare('SELECT 1 FROM limites_solicitudes WHERE origen = ? AND vence_en > ? AND intentos >= ?')
    .bind(scope, now, totalLimit).first();
  return exhausted ? 'total' : 'origen';
}

async function sessionKey(verifier, token, ownerUsername) {
  const account = ownerUsername === 'yiwu' ? verifier : `${ownerUsername}:${verifier}`;
  return base64Url(await digest(`sesion:${account}:${token}`));
}

async function startOwnerSession(request, db, verifier, ownerUsername) {
  const data = await readJson(request);
  const usuario = cleanText(data?.usuario ?? data?.email);
  const password = data?.password;
  if (!usuario || usuario.length > 254 || typeof password !== 'string' || !password || password.length > 512) {
    return json({ error: 'Ingresa tu usuario y contraseña.' }, 400);
  }
  const trusted = await knownDevice(request, verifier, ownerUsername);
  const limit = await reserveRequest(db, request, 'panel', verifier, attemptSeconds, maxLoginAttempts,
    trusted ? Number.MAX_SAFE_INTEGER : maxAccountLoginAttempts);
  if (limit) {
    const error = limit === 'total'
      ? 'Por seguridad, el acceso se pausó tras muchos intentos fallidos. Ingresa desde un equipo donde ya iniciaste sesión o espera 15 minutos.'
      : 'Demasiados intentos desde esta conexión. Espera 15 minutos y vuelve a intentar.';
    return json({ error }, 429, { 'Retry-After': String(attemptSeconds) });
  }

  const correct = crypto.subtle.timingSafeEqual(
    new TextEncoder().encode(verifier), new TextEncoder().encode(base64Url(await digest(password)))
  );
  if (!correct || usuario.toLowerCase() !== ownerUsername) {
    return json({ error: 'Revisa tu usuario y contraseña.' }, 401);
  }
  const now = Math.floor(Date.now() / 1000);
  const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM sesiones_panel WHERE vence_en <= ?').bind(now),
    db.prepare('INSERT INTO sesiones_panel (clave, vence_en) VALUES (?, ?)').bind(await sessionKey(verifier, token, ownerUsername), now + sessionSeconds),
  ]);
  return withCookies(json({ ok: true }), ownerSessionCookie(token, sessionSeconds), await deviceCookieHeader(verifier, ownerUsername));
}

function isOrderDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateBounds(period, from, until) {
  if (!period) return [];
  if (period === 'rango') return [from, until === '9999-12-31' ? null : shiftDate(until, 1)];
  const today = limaDate.format(new Date());
  if (period === 'ayer') return [shiftDate(today, -1), today];
  return [today, shiftDate(today, 1)];
}

async function readOwnerOrders(env, url) {
  const before = url.searchParams.get('antes');
  if (before !== null && !/^\d{1,18}$/.test(before)) return json({ error: 'Página inválida.' }, 400);
  const requestedSize = url.searchParams.get('por_pagina') ?? '50';
  if (!orderPageSizes.includes(requestedSize)) return json({ error: 'Elige cuántos pedidos mostrar por página.' }, 400);
  const pageSize = Number(requestedSize);
  const period = url.searchParams.get('periodo') || null;
  if (period && !orderPeriods.includes(period)) return json({ error: 'Elige un período de la lista.' }, 400);
  const from = period === 'rango' ? url.searchParams.get('desde') : null;
  const until = period === 'rango' ? url.searchParams.get('hasta') : null;
  if (period === 'rango' && (!isOrderDate(from) || !isOrderDate(until) || from > until)) {
    return json({ error: 'Revisa las fechas de inicio y fin del rango.' }, 400);
  }
  const search = normalizeAgency((url.searchParams.get('buscar') ?? '').slice(0, 120)) || null;
  const department = url.searchParams.get('departamento') || null;
  const stage = url.searchParams.get('estado') || null;
  const channel = url.searchParams.get('canal') || null;
  const modality = url.searchParams.get('via_shalom') || null;
  const catalog = await panelCatalog(env, url);
  if ((department && !catalog.departamentos.includes(department)) || (stage && !orderStages.includes(stage)) ||
      (channel && !orderChannels.includes(channel)) || (modality && !orderModalities.includes(modality))) {
    return json({ error: 'Elige un filtro de la lista.' }, 400);
  }
  const where = [];
  const params = [];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  if (before) add('id < CAST(? AS INTEGER)', before);
  if (department) add('departamento = ?', department);
  if (stage) add('estado = ?', stage);
  if (channel) add(`(${orderChannel}) = ?`, channel);
  if (modality) add('via_shalom = ?', modality);
  const [firstDay, endDay] = dateBounds(period, from, until);
  // El día de operación comienza a las 05:00 UTC (medianoche en Lima).
  if (firstDay) add('creado_en >= ?', `${firstDay}T05:00:00.000Z`);
  if (endDay) add('creado_en < ?', `${endDay}T05:00:00.000Z`);
  if (search) add(`(agencia IN (SELECT value FROM json_each(?)) OR NOT EXISTS (
    SELECT 1 FROM json_each(?) AS term
    WHERE instr('YIWU ' || substr(codigo, 6) || ' ' || busqueda || ' ' || dni || ' ' || celular, term.value) = 0
  ))`, JSON.stringify(catalog.agenciesMatching(search, department)), JSON.stringify(search.split(' ')));
  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { results: rows } = await env.DB.prepare(`
    SELECT ${orderColumns} FROM pedidos_despacho ${whereClause} ORDER BY id DESC LIMIT ?
  `).bind(...params, pageSize + 1).all();
  const pedidos = rows.slice(0, pageSize).map(catalog.withDestination);
  return json({
    pedidos,
    siguiente: rows.length > pageSize ? String(pedidos.at(-1).id) : null,
    departamentos: catalog.departamentos,
    avisos_whatsapp_habilitados: batchNoticesEnabled(env),
    mensaje_despacho: shipmentMessage,
  });
}

function readOrder(db, codigo) {
  return db.prepare(`SELECT ${orderColumns} FROM pedidos_despacho WHERE codigo = ?`).bind(codigo).first();
}

async function readOwnerNoticeStatuses(db, url) {
  const codes = url.searchParams.get('pedidos')?.split(',') ?? [];
  if (!codes.length || codes.length > maxBatchOrders || !validOrderCodes(codes)) {
    return json({ error: 'Indica códigos de pedido válidos y distintos.' }, 422);
  }
  const { results } = await db.prepare(`
    SELECT codigo, ${noticeColumns} FROM pedidos_despacho WHERE codigo IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify(codes)).all();
  return json({ avisos: results });
}

async function retryOwnerNotice(request, env, url) {
  if (!batchNoticesEnabled(env)) return json({ error: 'Los avisos por WhatsApp están desactivados.' }, 409);
  const body = await readJson(request);
  if (typeof body?.codigo !== 'string' || !orderCode.test(body.codigo)) return json({ error: 'Pedido inválido.' }, 422);
  const catalog = await panelCatalog(env, url);
  const testRecipient = whatsappTestRecipient(env);
  const updated = await env.DB.prepare(`
    UPDATE avisos_whatsapp SET estado = 'pendiente', intentos = 0, proximo_intento = 0, error_codigo = NULL
    WHERE pedido_id = (SELECT id FROM pedidos_despacho WHERE codigo = ? AND whatsapp_preparado_en IS NULL AND notificar_whatsapp = 1
      AND (? IS NULL OR celular = ?))
      AND estado = 'error'
  `).bind(body.codigo, testRecipient, testRecipient).run();
  if (!updated.meta.changes) return json({ error: 'El aviso ya cambió de estado. Actualiza el listado.' }, 409);
  const pedido = await readOrder(env.DB, body.codigo);
  return pedido ? json({ pedido: catalog.withDestination(pedido) }) : json({ error: 'El pedido ya no está disponible.' }, 404);
}

function validOrderCodes(codes) {
  return codes.every(code => typeof code === 'string' && code.length <= 24 && orderCode.test(code)) &&
    new Set(codes).size === codes.length;
}

async function deleteOwnerOrders(request, db) {
  const body = await readJson(request);
  const codes = body?.pedidos === undefined ? [body?.codigo] : body.pedidos;
  if (!Array.isArray(codes) || !codes.length || codes.length > maxBatchOrders ||
      (body?.pedidos !== undefined && body.codigo !== undefined) || !validOrderCodes(codes)) {
    return json({ error: `Envía entre 1 y ${maxBatchOrders} códigos de pedido válidos y distintos.` }, 422);
  }
  await db.prepare('DELETE FROM pedidos_despacho WHERE codigo IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(codes)).run();
  return json({ ok: true });
}

function storedPackages(fields) {
  return {
    shalom_mercaderia: fields.shalom_mercaderia,
    shalom_cantidad: fields.shalom_cantidad,
    shalom_medidas: fields.shalom_medidas === null ? null : JSON.stringify(fields.shalom_medidas),
    shalom_bultos: JSON.stringify(fields.shalom_bultos),
  };
}

function preparationFields(body, catalog) {
  const packages = body?.bultos ?? [body];
  if (!Array.isArray(packages) || !packages.length || packages.length > catalog.maximo) {
    return { error: 'Añade al menos un tamaño de bulto y revisa el límite de la plantilla.' };
  }
  const groups = new Map();
  for (const bundle of packages) {
    const type = bundle?.mercaderia;
    const declaration = bundle?.declaracion;
    const quantity = bundle?.cantidad;
    const measures = bundle?.medidas ?? null;
    if (!catalog.mercaderias.includes(type)) return { error: 'Selecciona un tamaño de Shalom para cada grupo.' };
    if (!catalog.declaraciones.includes(declaration)) return { error: 'Selecciona una declaración jurada para cada grupo.' };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) {
      return { error: 'Ingresa una cantidad entera de bultos mayor que cero.' };
    }
    if (measures !== null && (!Array.isArray(measures) || measures.length !== 4 || !measures.every(Number.isFinite) ||
        measures.slice(0, 3).some(value => value <= 0) || measures[3] < 0)) {
      return { error: 'Revisa el alto, el ancho, el largo y el peso del paquete.' };
    }
    const key = JSON.stringify([type, measures, declaration]);
    const total = (groups.get(key)?.cantidad ?? 0) + quantity;
    if (total > 2147483647) return { error: 'La cantidad total de bultos para ese tamaño es demasiado alta.' };
    groups.set(key, { mercaderia: type, cantidad: total, medidas: measures, declaracion: declaration });
  }
  const bundles = [...groups.values()];
  const [first] = bundles;
  return { fields: {
    shalom_mercaderia: first.mercaderia,
    shalom_cantidad: first.cantidad,
    shalom_medidas: first.medidas,
    shalom_bultos: bundles,
  } };
}

async function prepareOwnerOrder(request, env, url) {
  const body = await readJson(request, maxBatchBytes);
  const codigo = body?.codigo;
  if (typeof codigo !== 'string' || !orderCode.test(codigo)) return json({ error: 'Pedido inválido.' }, 422);
  const catalog = await panelCatalog(env, url);
  const { fields, error } = preparationFields(body, catalog);
  if (error) return json({ error }, 422);

  const { shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos } = storedPackages(fields);
  const [pedido] = await prepareOrders(env.DB, [
    [codigo, shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos, body.version ?? null],
  ]);
  return pedido ? json({ pedido: catalog.withDestination(pedido) }) :
    json({ error: 'El pedido cambió. Actualiza el listado y vuelve a intentarlo.' }, 409);
}

async function confirmOwnerShipment(request, env, url) {
  const body = await readJson(request);
  if (typeof body?.codigo !== 'string' || !orderCode.test(body.codigo)) return json({ error: 'Pedido inválido.' }, 422);
  const [row, catalog] = await Promise.all([readOrder(env.DB, body.codigo), panelCatalog(env, url)]);
  if (!row) return json({ error: 'El pedido ya no está disponible.' }, 404);
  const order = catalog.withDestination(row);
  if (!order.despachado_en && (!catalog.mercaderias.includes(order.shalom_mercaderia) || !order.shalom_cantidad)) {
    return json({ error: 'Guarda la preparación antes de marcar el envío.' }, 409);
  }
  // El aviso manual siempre está disponible, salvo mientras el aviso automático se está enviando.
  if (['pendiente', 'procesando'].includes(row.aviso_whatsapp)) {
    return json({ error: 'El aviso automático de este pedido se está enviando. Espera unos segundos y actualiza el listado.' }, 409);
  }
  const [saved] = await shipOrders(env.DB, [row], { individual: true });
  if (!saved?.despachado_en) return json({ error: 'El pedido cambió. Actualiza el listado y vuelve a intentarlo.' }, 409);
  const enlace_whatsapp = `https://api.whatsapp.com/send?phone=51${saved.celular}&text=${encodeURIComponent(shipmentMessage)}`;
  return json({ pedido: catalog.withDestination(saved), enlace_whatsapp });
}

async function shipmentCandidates(db, codes, catalog) {
  const { results } = await db.prepare(`
    SELECT ${orderColumns} FROM pedidos_despacho WHERE codigo IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify(codes)).all();
  return results.filter(row => row.shalom_cantidad && catalog.mercaderias.includes(row.shalom_mercaderia));
}

async function shipOrders(db, orders, { individual = false, notify = false, testRecipient = null } = {}) {
  if (!orders.length) return [];
  const snapshot = orders.map(({ codigo, agencia, departamento, shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos }) =>
    [codigo, agencia, departamento, shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos]);
  const shippedAt = new Date().toISOString();
  // Una sola escritura conserva la fecha original y comprueba que la preparación siga vigente.
  const update = db.prepare(`
    WITH datos(codigo_lote, agencia_lote, departamento_lote, tipo, cantidad, medidas, bultos) AS (
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6 FROM json_each(?)
    )
    UPDATE pedidos_despacho SET despachado_en = coalesce(despachado_en, ?),
      whatsapp_preparado_en = coalesce(?, whatsapp_preparado_en),
      avisar_al_despachar = CASE WHEN despachado_en IS NULL THEN (? AND (? IS NULL OR celular = ?)) ELSE avisar_al_despachar END
    FROM datos WHERE codigo = datos.codigo_lote AND agencia = datos.agencia_lote AND departamento = datos.departamento_lote
      AND shalom_mercaderia = datos.tipo AND shalom_cantidad = datos.cantidad
      AND shalom_medidas IS datos.medidas AND shalom_bultos IS datos.bultos
      AND (? = 0 OR NOT EXISTS (
        SELECT 1 FROM avisos_whatsapp AS aviso
        WHERE aviso.pedido_id = pedidos_despacho.id AND aviso.estado IN ('pendiente', 'procesando')
      ))
    RETURNING ${orderColumns}
  `).bind(JSON.stringify(snapshot), shippedAt, individual ? shippedAt : null, Number(notify), testRecipient, testRecipient, Number(individual));
  if (!notify) return (await update.all()).results;

  // RETURNING lee la fila antes de que el trigger cree el aviso: se lee la cola en la misma transacción de D1.
  const [updated, notices] = await db.batch([
    update,
    db.prepare(`
      SELECT pedidos_despacho.id,
        CASE WHEN aviso.estado = 'aceptado' THEN coalesce(entrega.estado, aviso.estado) ELSE aviso.estado END AS estado
      FROM pedidos_despacho
      JOIN avisos_whatsapp AS aviso ON aviso.pedido_id = pedidos_despacho.id
      LEFT JOIN entregas_aviso_whatsapp AS entrega ON entrega.meta_id = aviso.meta_id
      WHERE codigo IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(orders.map(order => order.codigo))),
  ]);
  const byOrder = new Map(notices.results.map(row => [row.id, row.estado]));
  const results = updated.results;
  for (const row of results) row.aviso_whatsapp = byOrder.get(row.id) ?? null;
  return results;
}

async function prepareOrders(db, changes) {
  const { results } = await db.prepare(`
    WITH datos(codigo_lote, tipo, cantidad, medidas, bultos, version) AS (
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5 FROM json_each(?)
    )
    UPDATE pedidos_despacho
    SET shalom_mercaderia = datos.tipo, shalom_cantidad = datos.cantidad,
      shalom_medidas = datos.medidas, shalom_bultos = datos.bultos
    FROM datos WHERE codigo = datos.codigo_lote AND despachado_en IS NULL
      AND (json_array(shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos) = datos.version
        OR (datos.version IS NULL AND (shalom_mercaderia IS NULL OR shalom_cantidad IS NULL)) OR (
        shalom_mercaderia = datos.tipo AND shalom_cantidad = datos.cantidad
        AND shalom_medidas IS datos.medidas AND shalom_bultos IS datos.bultos
      ))
    RETURNING ${orderColumns}
  `).bind(JSON.stringify(changes)).all();
  return results;
}

async function queueNoticeResends(db, requested, codes, testRecipient) {
  const [queued, saved] = await db.batch([
    db.prepare(`
      WITH solicitados(codigo, revision) AS (
        SELECT value ->> 0, value ->> 1 FROM json_each(?)
      )
      INSERT INTO avisos_whatsapp (pedido_id, revision_reenvio)
      SELECT pedido.id, solicitados.revision + 1
      FROM solicitados JOIN pedidos_despacho AS pedido ON pedido.codigo = solicitados.codigo
      LEFT JOIN avisos_whatsapp AS aviso ON aviso.pedido_id = pedido.id
      LEFT JOIN entregas_aviso_whatsapp AS entrega ON entrega.meta_id = aviso.meta_id
      WHERE pedido.despachado_en IS NOT NULL AND pedido.notificar_whatsapp = 1
        AND (? IS NULL OR pedido.celular = ?)
        AND coalesce(aviso.revision_reenvio, 0) = solicitados.revision
        -- Solo se reenvía si el aviso nunca salió o falló: quien ya lo recibió no vuelve a recibirlo.
        AND (aviso.estado IS NULL OR aviso.estado IN ('error', 'incierto')
          OR (aviso.estado = 'aceptado' AND entrega.estado IS 'fallo_entrega'))
      ON CONFLICT (pedido_id) DO UPDATE SET estado = 'pendiente', intentos = 0, proximo_intento = 0,
        meta_id = NULL, error_codigo = NULL, revision_reenvio = excluded.revision_reenvio
      RETURNING pedido_id
    `).bind(JSON.stringify(requested), testRecipient, testRecipient),
    db.prepare(`
      SELECT ${orderColumns} FROM pedidos_despacho WHERE codigo IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(codes)),
  ]);
  const scheduled = new Set(queued.results.map(row => row.pedido_id));
  return {
    rows: saved.results.filter(order => scheduled.has(order.id)),
    currentOrders: saved.results.filter(order => !scheduled.has(order.id)),
  };
}

async function updateOwnerBatch(request, env, url) {
  const body = await readJson(request, maxBatchBytes);
  const action = body?.accion;
  if (!['preparar', 'enviar', 'notificar'].includes(action) || !Array.isArray(body.pedidos) ||
      !body.pedidos.length || body.pedidos.length > maxBatchOrders) {
    return json({ error: `Selecciona entre 1 y ${maxBatchOrders} pedidos para el lote.` }, 422);
  }
  const notify = body.avisar_whatsapp ?? false;
  if (typeof notify !== 'boolean' || (notify && action !== 'enviar')) {
    return json({ error: 'La solicitud de aviso por WhatsApp es inválida.' }, 422);
  }
  if (notify && !batchNoticesEnabled(env)) {
    return json({ error: 'Los avisos por WhatsApp están desactivados. Confirma solo el despacho.' }, 409);
  }
  const codes = body.pedidos.map(order => order?.codigo);
  if (!validOrderCodes(codes)) {
    return json({ error: 'La lista contiene códigos inválidos o repetidos.' }, 422);
  }
  const catalog = await panelCatalog(env, url);
  let rows;
  let currentOrders;
  if (action === 'enviar') {
    rows = await shipOrders(env.DB, await shipmentCandidates(env.DB, codes, catalog), { notify, testRecipient: whatsappTestRecipient(env) });
  } else if (action === 'notificar') {
    if (!batchNoticesEnabled(env)) return json({ error: 'Los avisos automáticos por WhatsApp están desactivados.' }, 409);
    if (body.pedidos.some(({ revision_aviso }) => !Number.isSafeInteger(revision_aviso) || revision_aviso < 0)) {
      return json({ error: 'Actualiza el listado antes de volver a notificar.' }, 422);
    }
    const requested = body.pedidos.map(({ codigo, revision_aviso }) => [codigo, revision_aviso]);
    ({ rows, currentOrders } = await queueNoticeResends(env.DB, requested, codes, whatsappTestRecipient(env)));
  } else {
    const changes = [];
    for (const item of body.pedidos) {
      const { fields, error } = preparationFields(item, catalog);
      if (error) return json({ error: `${item.codigo}. ${error}` }, 422);
      const { shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos } = storedPackages(fields);
      changes.push([item.codigo, shalom_mercaderia, shalom_cantidad, shalom_medidas, shalom_bultos, item.version ?? null]);
    }
    rows = await prepareOrders(env.DB, changes);
  }
  const pedidos = rows.map(catalog.withDestination);
  const saved = new Set(pedidos.map(order => order.codigo));
  return json({
    pedidos,
    conflictos: codes.filter(code => !saved.has(code)),
    ...(currentOrders && { pedidos_en_conflicto: currentOrders.map(catalog.withDestination) }),
  });
}

async function saveOwnerExport(request, env, url) {
  const body = await readJson(request, maxExportBytes);
  const dni = cleanText(body?.documento);
  if (!/^[0-9]{8}$/.test(dni) || dni === '00000000') {
    return json({ error: 'Ingresa los 8 dígitos del DNI de quien envía.' }, 422);
  }
  const phone = cleanText(body?.telefono).replace(/[\s().-]/g, '').replace(/^\+51/, '').replace(/^51(?=\d{8,9}$)/, '');
  if (!/^[1-9]\d{7,8}$/.test(phone)) return json({ error: 'Revisa el teléfono de quien envía.' }, 422);
  const grr = cleanText(body.grr).toUpperCase().replace(/\s*-\s*/g, '-');
  if (grr && (grr.length > 30 || !/^[A-Z0-9]+-\d+$/.test(grr))) {
    return json({ error: 'Revisa la serie y el número de la GRR.' }, 422);
  }
  if (!Array.isArray(body?.pedidos) || !body.pedidos.length) {
    return json({ error: 'Selecciona los pedidos que quieres exportar.' }, 422);
  }
  const catalog = await panelCatalog(env, url);
  if (!catalog.origenes.includes(body.origen)) return json({ error: 'Selecciona una agencia de origen de Shalom Pro.' }, 422);
  if (body.pedidos.length > catalog.maximo) return json({ error: `Selecciona hasta ${catalog.maximo} pedidos por archivo.` }, 422);

  const codes = body.pedidos;
  if (!validOrderCodes(codes)) {
    return json({ error: 'La selección contiene pedidos inválidos o repetidos.' }, 422);
  }
  const { results: selectedOrders } = await env.DB.prepare(`
    SELECT codigo, agencia, departamento, via_shalom, shalom_bultos FROM pedidos_despacho
    WHERE codigo IN (SELECT value FROM json_each(?)) AND estado = 'preparado'
  `).bind(JSON.stringify(codes)).all();
  const exportConflict = () => json({ error: 'El Excel admite pedidos preparados cuyo destino figura en la plantilla de Shalom Pro.' }, 409);
  if (selectedOrders.length !== codes.length || !selectedOrders.every(catalog.canExport)) return exportConflict();
  const prepared = selectedOrders.map(order => ({ codigo: order.codigo, shalom_bultos: JSON.parse(order.shalom_bultos) }));
  const incomplete = prepared.find(order => !hasDeclarations(order, catalog));
  if (incomplete) return json({ error: `Completa la declaración jurada del pedido ${incomplete.codigo}.` }, 409);
  const rowCount = prepared.reduce((count, order) => count + order.shalom_bultos.length, 0);
  if (rowCount > catalog.maximo) return json({ error: `El Excel admite hasta ${catalog.maximo} filas por archivo.` }, 422);

  const snapshot = selectedOrders.map(order => [order.codigo, order.shalom_bultos]);
  // El lote actualiza solo si sus declaraciones y bultos siguen siendo los revisados.
  const { results } = await env.DB.prepare(`
    WITH disponibles AS MATERIALIZED (
      SELECT pedido.codigo
      FROM pedidos_despacho AS pedido JOIN json_each(?) AS fila
        ON pedido.codigo = (fila.value ->> 0) AND pedido.shalom_bultos = (fila.value ->> 1)
      WHERE estado = 'preparado'
    )
    UPDATE pedidos_despacho SET shalom_contacto_doc = ?, shalom_contacto_telefono = ?, shalom_grr = ?
    WHERE codigo IN (SELECT codigo FROM disponibles) AND (SELECT count(*) FROM disponibles) = ?
    RETURNING ${orderColumns}
  `).bind(JSON.stringify(snapshot), dni, phone, grr || null, codes.length).all();
  if (results.length !== codes.length) return exportConflict();
  const rows = new Map(results.map(order => [order.codigo, catalog.withDestination(order)]));
  return json({ pedidos: codes.map(code => rows.get(code)) });
}

async function ownerApi(request, env, url) {
  const method = request.method;
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return json({ error: 'Origen no autorizado.' }, 403);
  }
  const isSession = url.pathname === '/api/panel/sesion';
  const isOrders = url.pathname === '/api/panel/pedidos';
  const isShipment = url.pathname === '/api/panel/despacho';
  const isNotice = url.pathname === '/api/panel/aviso-whatsapp';
  const isBatch = url.pathname === '/api/panel/lote';
  const isExport = url.pathname === '/api/panel/exportacion';
  if (!isSession && !isOrders && !isShipment && !isNotice && !isBatch && !isExport) return json({ error: 'Ruta no disponible.' }, 404);
  const verifier = env.YIWU_OWNER_PASSWORD_HASH?.trim();
  const ownerUsername = cleanText(env.YIWU_OWNER_USERNAME ?? 'yiwu').toLowerCase();
  if (!env.DB || !encodedDigest.test(verifier ?? '') || !ownerUsername || ownerUsername.length > 254) {
    return json({ error: 'El acceso del dueño aún no está configurado.' }, 503);
  }

  try {
    if (isSession && method === 'POST') return await startOwnerSession(request, env.DB, verifier, ownerUsername);
    const token = ownerToken(request);
    if (!token) return json({ error: 'Inicia sesión para ver los pedidos.' }, 401);
    const key = await sessionKey(verifier, token, ownerUsername);
    if (isSession && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM sesiones_panel WHERE clave = ?').bind(key).run();
      return json({ ok: true }, 200, { 'Set-Cookie': ownerSessionCookie('', 0) });
    }
    const now = Math.floor(Date.now() / 1000);
    const session = await env.DB.prepare('SELECT vence_en FROM sesiones_panel WHERE clave = ? AND vence_en > ?')
      .bind(key, now).first('vence_en');
    if (session === null) {
      return json({ error: 'Inicia sesión para ver los pedidos.' }, 401, { 'Set-Cookie': ownerSessionCookie('', 0) });
    }
    // Renueva la sesión cuando le queda menos de la mitad: mientras se trabaja, no vence.
    if (session - now >= sessionSeconds / 2) return await ownerRoute(request, env, url, method);
    await env.DB.prepare('UPDATE sesiones_panel SET vence_en = ? WHERE clave = ?').bind(now + sessionSeconds, key).run();
    return withCookies(await ownerRoute(request, env, url, method), ownerSessionCookie(token, sessionSeconds));
  } catch {
    return json({ error: 'El panel no pudo completar la operación. Vuelve a intentarlo.' }, 502);
  }
}

async function ownerRoute(request, env, url, method) {
  const isOrders = url.pathname === '/api/panel/pedidos';
  const isShipment = url.pathname === '/api/panel/despacho';
  const isNotice = url.pathname === '/api/panel/aviso-whatsapp';
  const isBatch = url.pathname === '/api/panel/lote';
  const isExport = url.pathname === '/api/panel/exportacion';
  if (isOrders && method === 'GET') return await readOwnerOrders(env, url);
  if (isOrders && method === 'PATCH') return await prepareOwnerOrder(request, env, url);
  if (isOrders && method === 'DELETE') return await deleteOwnerOrders(request, env.DB);
  if (isShipment && method === 'PATCH') return await confirmOwnerShipment(request, env, url);
  if (isNotice && method === 'GET') return await readOwnerNoticeStatuses(env.DB, url);
  if (isNotice && method === 'PATCH') return await retryOwnerNotice(request, env, url);
  if (isBatch && method === 'PATCH') return await updateOwnerBatch(request, env, url);
  if (isExport && method === 'PATCH') return await saveOwnerExport(request, env, url);
  return json({ error: 'Operación no disponible.' }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/jumpseller/pedido-pagado') return receiveJumpsellerPayment(request, env, url);
    if (url.pathname.startsWith('/api/panel/')) return ownerApi(request, env, url);
    if (url.pathname !== '/api/pedidos') return env.ASSETS.fetch(request);
    if (request.method !== 'POST') {
      return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
    }

    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'Origen no autorizado' }, 403);
    const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') return json({ error: 'Se requiere JSON' }, 415);

    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Solicitud inválida' }, 400);

    const order = {
      solicitud: body.solicitud,
      agencia: cleanText(body.agencia),
      departamento: cleanText(body.departamento),
      direccion: cleanText(body.direccion),
      nombre: cleanText(body.nombre),
      dni: body.dni,
      celular: body.celular,
      via_shalom: body.via_shalom,
      notificar_whatsapp: body.notificar_whatsapp === undefined ? false : body.notificar_whatsapp,
    };
    if (typeof order.dni !== 'string' || !/^(?:[0-9]{8,9}|[0-9]{11})$/.test(order.dni)) {
      return json({ error: 'Ingresa 8 dígitos para DNI, 9 para carné de extranjería u 11 para RUC.' }, 422);
    }
    if (typeof order.solicitud !== 'string' || !requestId.test(order.solicitud) ||
        !order.agencia || !order.departamento || !order.direccion ||
        order.nombre.length > 120 || !fullName.test(order.nombre) ||
        typeof order.celular !== 'string' || !/^9\d{8}$/.test(order.celular) ||
        (order.via_shalom !== undefined && !orderModalities.includes(order.via_shalom)) || typeof order.notificar_whatsapp !== 'boolean') {
      return json({ error: 'Datos inválidos' }, 422);
    }

    if (!env.DB) return json({ error: 'Registro no disponible' }, 503);
    try {
      const limit = await reserveRequest(env.DB, request, 'registro', env.YIWU_OWNER_PASSWORD_HASH?.trim(),
        registrationSeconds, maxRegistrationsPerOrigin, maxRegistrations);
      if (limit) {
        // Ante un ataque automatizado se pausa el registro, pero el cliente siempre tiene la salida por WhatsApp.
        const error = limit === 'total'
          ? 'El formulario está recibiendo demasiadas solicitudes. Espera un minuto y vuelve a confirmar, o envía tus datos por WhatsApp.'
          : 'Recibimos varios registros seguidos desde tu conexión. Espera un minuto y vuelve a confirmar, o envía tus datos por WhatsApp.';
        return json({ error }, 429, { 'Retry-After': String(registrationSeconds) });
      }
      const branch = await registrationBranch(env, url, order);
      if (!branch) return json({ error: 'La agencia elegida no está disponible para este despacho.' }, 422);
      const detail = branch[3] ?? {};
      const hasAir = detail.aereo === true;
      const hasGround = detail.terrestre !== false;
      if (order.via_shalom === undefined && hasAir && hasGround) {
        return json({ error: 'Elige Aéreo o Terrestre para esta agencia.' }, 422);
      }
      const via_shalom = order.via_shalom ?? (hasGround ? 'terrestre' : 'aereo');
      if (via_shalom === 'aereo' ? !hasAir : !hasGround) {
        return json({ error: 'La agencia elegida no ofrece esa modalidad.' }, 422);
      }

      const codigo = await saveOrder(env.DB, { ...order, solicitud: order.solicitud.toLowerCase(), via_shalom });
      if (codigo === null) return json({ error: 'La solicitud ya se usó con otros datos' }, 409);
      if (typeof codigo !== 'string' || !orderCode.test(codigo)) return json({ error: 'Registro no confirmado' }, 502);

      const number = env.YIWU_WHATSAPP_NUMBER?.trim();
      const numeroWhatsApp = number && /^[1-9]\d{7,14}$/.test(number) ? number : '';
      return json({ codigo, numeroWhatsApp });
    } catch {
      return json({ error: 'Registro no confirmado' }, 502);
    }
  },
};
