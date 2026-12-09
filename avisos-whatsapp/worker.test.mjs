import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import panel from '../site/_worker.js';
import noticeWorker, { processNotices } from './worker.mjs';

const origin = 'https://yiwu.test';
const declarations = ['DOCUMENTOS (USO PERSONAL)', 'ROPA (USO PERSONAL)'];
const testPhone = '900000000';
const token = createHash('sha256').update('test session').digest('base64url');
const verifier = createHash('sha256').update('test password').digest('base64url');
const session = createHash('sha256').update(`sesion:${verifier}:${token}`).digest('base64url');
const schema = readFileSync(new URL('../setup/esquema-d1.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../setup/avisos-whatsapp-d1.sql', import.meta.url), 'utf8');
const confirmationMigration = readFileSync(new URL('../setup/confirmacion-whatsapp-d1.sql', import.meta.url), 'utf8');
const documentMigration = readFileSync(new URL('../migrations/0001_documento_destinatario.sql', import.meta.url), 'utf8');
const securityMigration = readFileSync(new URL('../migrations/0002_seguridad_api.sql', import.meta.url), 'utf8');
const channelMigration = readFileSync(new URL('../migrations/0003_canal_compra.sql', import.meta.url), 'utf8');
const viaMigration = readFileSync(new URL('../migrations/0004_via_shalom.sql', import.meta.url), 'utf8');
const noticeApiMigration = readFileSync(new URL('../migrations/0005_avisos_whatsapp_api.sql', import.meta.url), 'utf8');
const authorized = { notificar_whatsapp: true };
crypto.subtle.timingSafeEqual ??= timingSafeEqual;

function testEnv(t, beforeMigration = '', beforeSecurityMigration = '') {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec(schema + beforeMigration + migration + confirmationMigration + beforeSecurityMigration + securityMigration +
    channelMigration + viaMigration + noticeApiMigration);
  database.prepare('INSERT INTO sesiones_panel VALUES (?, unixepoch() + 3600)').run(session);
  const db = {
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
    // Como D1, el lote se ejecuta en una sola transacción.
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
  const env = {
    DB: db,
    ASSETS: { fetch: url => new URL(url).pathname.endsWith('.js')
      ? new Response('window.yiwuShalomAgencies = {"Lima":[["LIMA","Av. Prueba","LIMA"]]};')
      : Response.json({ origenes: ['LIMA'], destinos: ['LIMA'], mercaderias: ['CAJA'], declaraciones: declarations, maximo: 100 }) },
    YIWU_OWNER_PASSWORD_HASH: verifier,
    YIWU_WHATSAPP_BATCH_ENABLED: 'true',
    WA_META_APP_SECRET: 'test-app-secret',
    WA_WEBHOOK_VERIFY_TOKEN: 'test-verify-token',
    WA_SHIPMENT_ACCESS_TOKEN: 'test-token',
    WA_SHIPMENT_PHONE_NUMBER_ID: '1234',
    WA_SHIPMENT_API_VERSION: 'v27.0',
    WA_SHIPMENT_TEMPLATE: 'pedido_en_shalom',
    WA_SHIPMENT_LANGUAGE: 'es',
    WA_SHIPMENT_IMAGE_URL: `${origin}/aviso-despacho-shalom.jpg`,
  };
  return { env, database };
}

function send(env, path, method, body, headers = {}) {
  return panel.fetch(new Request(origin + path, {
    method,
    headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: `__Host-yiwu_owner=${token}`, ...headers },
    body: JSON.stringify(body),
  }), env);
}

async function request(env, path, method, body, expected = 200, headers = {}) {
  const response = await send(env, path, method, body, headers);
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}

function orderData(data = {}) {
  return {
    solicitud: randomUUID(), agencia: 'LIMA', departamento: 'Lima', direccion: 'Av. Prueba',
    nombre: 'Cliente Prueba', dni: '00000001', celular: testPhone, ...data,
  };
}

async function createOrder(env, data = {}, headers = {}) {
  return (await request(env, '/api/pedidos', 'POST', orderData(data), 200, headers)).codigo;
}

async function prepare(env, codigo) {
  await request(env, '/api/panel/pedidos', 'PATCH', { codigo, mercaderia: 'CAJA', cantidad: 1, declaracion: declarations[0] });
}

test('valida las agencias aéreas y respeta la modalidad del pedido pagado de Jumpseller', async t => {
  const { env, database } = testEnv(t, '', documentMigration);
  const agency = 'Iquitos Av Tupac Amaru';
  const department = 'Loreto';
  const file = file => readFileSync(new URL('../site/' + file, import.meta.url), 'utf8');
  const source = file('yiwu-agencias-shalom.js');
  const directory = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
  assert.equal(Object.values(directory).flat().filter(([, , , details]) => details?.aereo).length, 254);
  const [, address, proName] = directory[department].find(([name]) => name === agency);
  const destinos = ['PILCOMAYO'];
  env.ASSETS = { fetch: url => new Response(new URL(url).pathname.startsWith('/panel/')
    ? JSON.stringify({ origenes: ['LIMA'], destinos, mercaderias: ['CAJA'], declaraciones: declarations, maximo: 100 })
    : source) };
  const details = { agencia: agency, departamento: department, direccion: address };
  await request(env, '/api/pedidos', 'POST', orderData(details), 422);
  await request(env, '/api/pedidos', 'POST', orderData({ ...details, via_shalom: 'aereo' }), 422);

  const secret = 'firma ficticia para aéreo';
  env.JUMPSELLER_WEBHOOK_SECRET = secret;
  const order = {
    id: 2104, status: 'Paid', shipping_required: true, shipping_method_name: 'Shalom · recojo en agencia',
    shipping_address: { name: 'Persona', surname: 'Ejemplo', address },
    additional_fields: [
      { label: 'DNI', value: '001234567' }, { label: 'Celular de contacto', value: '900000000' },
      { label: 'Agencia Shalom', value: agency }, { label: 'Modalidad Shalom', value: 'Aéreo' },
      { label: 'Canal de origen', value: 'TikTok' },
    ],
  };
  const sendPaid = (payload = order) => {
    const body = JSON.stringify({ order: payload });
    return panel.fetch(new Request(origin + '/api/jumpseller/pedido-pagado', {
      method: 'POST', body, headers: {
        'Jumpseller-Store-Code': 'yiwu-tienda-centro', 'Jumpseller-Event': 'order_paid',
        'Jumpseller-Hmac-Sha256': createHmac('sha256', secret).update(body).digest('base64'),
      },
    }), env);
  };
  const groundAgency = {
    ...order, id: 2105, shipping_address: { ...order.shipping_address, address: 'Plaza Independencia 131' },
    additional_fields: order.additional_fields.map(field => field.label === 'Agencia Shalom' ? { ...field, value: 'Pilcomayo' } : field),
  };
  assert.equal((await sendPaid(groundAgency)).status, 422);
  assert.equal((await sendPaid()).status, 422);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 0);

  destinos.push(proName);
  const missingMode = await request(env, '/api/pedidos', 'POST', orderData(details), 422);
  assert.match(missingMode.error, /Elige Aéreo o Terrestre/);
  const registered = await createOrder(env, { ...details, via_shalom: 'aereo' });
  assert.equal((await sendPaid()).status, 200);
  const withoutModality = order.additional_fields.filter(field => field.label !== 'Modalidad Shalom');
  assert.equal((await sendPaid({ ...order, additional_fields: withoutModality })).status, 200);
  assert.equal((await sendPaid({ ...order, id: 2106, additional_fields: withoutModality })).status, 200);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 3);

  const { pedidos } = await request(env, '/api/panel/pedidos?estado=recibido', 'GET');
  assert.deepEqual(pedidos.map(({ numero_pedido, canal, via_shalom, shalom_destino }) =>
    [numero_pedido, canal, via_shalom, shalom_destino]),
    [['#2106', 'tiktok', 'terrestre', proName], ['#2104', 'tiktok', 'aereo', proName], [registered, 'formulario', 'aereo', proName]]);
  for (const { codigo } of pedidos) await prepare(env, codigo);
  const result = await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'enviar', pedidos: pedidos.map(({ codigo }) => ({ codigo })),
  });
  assert.equal(result.pedidos.filter(order => order.via_shalom === 'aereo' && order.despachado_en).length, 2);
});

test('exporta pedidos terrestres y aéreos con su destino base y conserva su modalidad', async t => {
  const { env, database } = testEnv(t);
  const read = file => readFileSync(new URL('../site/' + file, import.meta.url), 'utf8');
  const source = read('yiwu-agencias-shalom.js');
  const directory = JSON.parse(source.slice(source.indexOf('{'), source.lastIndexOf('}') + 1));
  const catalog = JSON.parse(read('panel/shalom-catalogo.json'));
  assert.equal(new Set(catalog.destinos).size, 507);
  assert.equal(catalog.maximo, 50);
  env.ASSETS = { fetch: url => new Response(new URL(url).pathname.endsWith('.js') ? source : JSON.stringify(catalog)) };

  async function register(departamento, agencyName, via_shalom, headers) {
    const [agencia, direccion] = directory[departamento].find(([, , label]) => label === agencyName);
    const codigo = await createOrder(env, { agencia, departamento, direccion, via_shalom }, headers);
    const { pedido } = await request(env, '/api/panel/pedidos', 'PATCH',
      { codigo, mercaderia: 'PAQUETE XXS', cantidad: 1, declaracion: declarations[0] });
    assert.equal(pedido.shalom_destino, agencyName);
    return pedido;
  }
  assert.deepEqual(new Set(Object.values(directory).flat().map(entry => entry[2])),
    new Set(catalog.destinos));
  const excel = await register('Lima', 'SJL-AV.PROCERES');
  const aerial = await register('Loreto', 'IQUITOS  AV TUPAC AMARU', 'aereo');
  const groundAtSameAgency = await register('Loreto', 'IQUITOS  AV TUPAC AMARU', 'terrestre');
  const tarapoto = [];
  for (const name of catalog.destinos.filter(name => name.startsWith('TARAPOTO '))) {
    tarapoto.push(await register('San Martín', name, 'aereo'));
  }
  assert.equal(tarapoto.length, 3);
  const huayruropata = await register('Cusco', 'AV. HUAYRUROPATA');
  await request(env, '/api/pedidos', 'POST', orderData({
    agencia: huayruropata.agencia, departamento: huayruropata.departamento, direccion: huayruropata.direccion, via_shalom: 'aereo',
  }), 422);
  const newAgenciesHeaders = { 'CF-Connecting-IP': '192.0.2.11' };
  const reopened = await register('Piura', 'AV RAUL MATA LA CRUZ- DOS GRIFOS', 'terrestre', newAgenciesHeaders);
  assert.equal(reopened.shalom_exportable, true);
  const dosGrifosAir = await register('Piura', 'AV RAUL MATA LA CRUZ- DOS GRIFOS', 'aereo', newAgenciesHeaders);
  assert.equal(dosGrifosAir.via_shalom, 'aereo');
  assert.equal(dosGrifosAir.shalom_exportable, true);
  for (const [department, agency] of [['Lima', 'AV EL FERROCARRIL STA ANITA'], ['Lambayeque', 'MOCHUMI'], ['Áncash', 'PALMIRA']]) {
    assert.equal((await register(department, agency, 'terrestre', newAgenciesHeaders)).shalom_exportable, true);
  }
  const retired = { agencia: 'El Ingenio', departamento: 'Ica', direccion: 'Agencia anterior' };
  await request(env, '/api/pedidos', 'POST', orderData(retired), 422);
  const { codigo: retiredCode } = database.prepare(`
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda, shalom_mercaderia, shalom_cantidad)
    VALUES (?, ?, ?, ?, 'Cliente Prueba', '00000001', '900000000', 'DOS GRIFOS', 'PAQUETE XXS', 1) RETURNING codigo
  `).get(randomUUID(), retired.agencia, retired.departamento, retired.direccion);
  assert.equal(excel.shalom_exportable, true);
  assert.equal(excel.via_shalom, 'terrestre');
  assert.equal(huayruropata.shalom_exportable, true);
  assert.equal(aerial.via_shalom, 'aereo');
  assert.equal(aerial.shalom_exportable, true);
  assert.equal(groundAtSameAgency.via_shalom, 'terrestre');
  assert.equal(groundAtSameAgency.shalom_exportable, true);
  assert.ok(tarapoto.every(order => order.via_shalom === 'aereo' && order.shalom_exportable));

  const previous = orderData({ agencia: aerial.agencia, departamento: aerial.departamento, direccion: aerial.direccion });
  const { codigo: previousCode } = database.prepare(`
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda, shalom_mercaderia, shalom_cantidad)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'PEDIDO ANTERIOR', 'PAQUETE XXS', 1) RETURNING codigo
  `).get(previous.solicitud, previous.agencia, previous.departamento, previous.direccion, previous.nombre, previous.dni, previous.celular);
  const retry = await request(env, '/api/pedidos', 'POST', { ...previous, via_shalom: 'terrestre' });
  assert.equal(retry.codigo, previousCode);
  await request(env, '/api/pedidos', 'POST', { ...previous, via_shalom: 'aereo' }, 409);
  await request(env, '/api/pedidos', 'POST', { ...previous, via_shalom: 'terrestre', nombre: 'Otro Cliente' }, 409);
  assert.equal(database.prepare('SELECT via_shalom FROM pedidos_despacho WHERE solicitud = ?').get(previous.solicitud).via_shalom, 'terrestre');

  const list = '/api/panel/pedidos?departamento=Loreto&estado=preparado&buscar=Iquitos&canal=formulario';
  const aerialOrders = await request(env, `${list}&via_shalom=aereo`, 'GET');
  assert.deepEqual(aerialOrders.pedidos.map(({ codigo }) => codigo), [aerial.codigo]);
  const groundOrders = await request(env, `${list}&via_shalom=terrestre`, 'GET');
  assert.deepEqual(groundOrders.pedidos.map(({ codigo }) => codigo), [previousCode, groundAtSameAgency.codigo]);
  const earlierGroundOrders = await request(env, `${list}&via_shalom=terrestre&antes=${groundAtSameAgency.id}`, 'GET');
  assert.deepEqual(earlierGroundOrders.pedidos, []);
  await request(env, `${list}&via_shalom=tren`, 'GET', undefined, 400);

  const exportBatch = (pedidos, expected = 200) => request(env, '/api/panel/exportacion', 'PATCH',
    { pedidos, origen: 'JR. LUNA PIZARRO', documento: '00000001', telefono: '900000000' }, expected);
  await exportBatch([excel.codigo, retiredCode], 409);
  assert.match((await exportBatch([excel.codigo, previousCode], 409)).error, /declaración jurada/);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho WHERE shalom_contacto_doc IS NOT NULL').get().total, 0);
  const [airOnly] = (await exportBatch([aerial.codigo])).pedidos;
  assert.equal(airOnly.via_shalom, 'aereo');
  assert.equal(airOnly.shalom_destino, groundAtSameAgency.shalom_destino);
  const previousOrder = groundOrders.pedidos.find(order => order.codigo === previousCode);
  await request(env, '/api/panel/pedidos', 'PATCH', {
    codigo: previousCode, mercaderia: 'PAQUETE XXS', cantidad: 1, declaracion: declarations[1],
    version: previousOrder.preparacion_version,
  });
  const eligible = [excel.codigo, aerial.codigo, previousCode, groundAtSameAgency.codigo, huayruropata.codigo];
  const exported = (await exportBatch(eligible)).pedidos;
  assert.deepEqual(exported.map(({ codigo }) => codigo), eligible);
  assert.deepEqual(exported.map(order => order.via_shalom), ['terrestre', 'aereo', 'terrestre', 'terrestre', 'terrestre']);
  assert.ok(exported.every(order => order.shalom_exportable));
  const updated = await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'enviar', pedidos: [{ codigo: retiredCode }, { codigo: aerial.codigo }],
  });
  assert.equal(updated.pedidos.filter(order => order.despachado_en).length, 2);
  assert.deepEqual(updated.conflictos, []);
  await exportBatch([aerial.codigo], 409);
});

test('guarda declaraciones por grupo, edita un lote y detecta preparaciones desactualizadas', async t => {
  const { env } = testEnv(t);
  const codigo = await createOrder(env);
  const base = { mercaderia: 'CAJA', cantidad: 1 };
  const rejected = await request(env, '/api/panel/pedidos', 'PATCH', { codigo, ...base }, 422);
  assert.match(rejected.error, /declaración jurada/);
  const bultos = declarations.map(declaracion => ({ ...base, declaracion }));
  const { pedido } = await request(env, '/api/panel/pedidos', 'PATCH', { codigo, bultos: [...bultos, bultos[0]] });
  assert.deepEqual(pedido.shalom_bultos.map(({ declaracion, cantidad }) => [declaracion, cantidad]),
    [[declarations[0], 2], [declarations[1], 1]]);
  const edit = { codigo, version: pedido.preparacion_version, bultos: [bultos[1]] };
  const saveBatch = item => request(env, '/api/panel/lote', 'PATCH', { accion: 'preparar', pedidos: [item] });
  const saved = await saveBatch(edit);
  assert.deepEqual(saved.conflictos, []);
  assert.equal(saved.pedidos[0].shalom_bultos[0].declaracion, declarations[1]);
  assert.deepEqual((await saveBatch(edit)).conflictos, []);
  assert.deepEqual((await saveBatch({ ...edit, bultos: [bultos[0]] })).conflictos, [codigo]);
  await request(env, '/api/panel/pedidos', 'PATCH', { ...edit, bultos: [bultos[0]] }, 409);
});

test('recibe un envío pagado de Jumpseller una sola vez y muestra el número del carrito', async t => {
  const { env, database } = testEnv(t, '', documentMigration + `
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda)
    VALUES ('jumpseller:1040', 'LIMA', 'Lima', 'Av. Prueba', 'Cliente Prueba', '00000001', '${testPhone}', 'CLIENTE');
  `);
  env.JUMPSELLER_WEBHOOK_SECRET = 'firma de prueba';
  const agency = 'Pacasmayo Las Palmeras';
  const street = 'Av. Panamericana, mz. 023, lote 003, sector La Palmera';
  const address = `${street}. Referencia: paradero del Muro Azul.`;
  env.ASSETS = {
    fetch: async url => new URL(url).pathname.endsWith('.js')
      ? new Response('window.yiwuShalomAgencies = ' + JSON.stringify({ 'La Libertad': [[agency, address, 'PACASMAYO LAS PALMERAS']] }) + ';')
      : Response.json({ origenes: ['LIMA'], destinos: ['PACASMAYO LAS PALMERAS'], mercaderias: ['CAJA'], declaraciones: declarations, maximo: 100 }),
  };
  const order = {
    id: 1041,
    status: 'Paid',
    shipping_required: true,
    shipping_method_name: 'Shalom · recojo en agencia',
    shipping_address: { name: 'Persona', surname: 'Ejemplo', address: `${street} · La Libertad` },
    additional_fields: [
      { label: 'DNI', value: '001234567', area: 'contact' },
      { label: 'Celular de contacto', value: '900000000', area: 'contact' },
      { label: 'Entrega', value: 'Shalom · recojo en agencia', area: 'shipping' },
      { label: 'Agencia Shalom', value: agency, area: 'shipping' },
    ],
  };
  const endpoint = origin + '/api/jumpseller/pedido-pagado';
  async function webhook(payload, { event = 'order_paid', store = 'yiwu-tienda-centro', alter = false } = {}) {
    const body = JSON.stringify({ order: payload });
    const signature = createHmac('sha256', env.JUMPSELLER_WEBHOOK_SECRET).update(body).digest('base64');
    return panel.fetch(new Request(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Jumpseller-Store-Code': store,
        'Jumpseller-Event': event,
        'Jumpseller-Hmac-Sha256': signature,
      },
      body: alter ? body + ' ' : body,
    }), env);
  }
  const previous = database.prepare("SELECT codigo FROM pedidos_despacho WHERE solicitud = 'jumpseller:1040'").get();
  await request(env, '/api/panel/pedidos', 'DELETE', { codigo: previous.codigo });
  assert.equal((await webhook({ ...order, id: 1040 })).status, 200);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 0);

  assert.equal((await webhook(order, { alter: true })).status, 401);
  assert.equal((await webhook(order, { store: 'otra-tienda' })).status, 401);
  assert.equal((await webhook(order, { event: 'order_created' })).status, 204);
  assert.equal((await webhook({ ...order, status: 'Pending Payment' })).status, 204);
  assert.equal((await webhook({ ...order, shipping_required: false })).status, 204);
  assert.equal((await webhook({
    ...order, additional_fields: order.additional_fields.map(field => field.label === 'Entrega'
      ? { ...field, value: 'Agencia de transporte' } : field),
  })).status, 204);
  assert.equal((await webhook({
    ...order, shipping_address: { ...order.shipping_address, address: 'Dirección incongruente' },
  })).status, 422);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 0);

  const results = await Promise.all([webhook(order), webhook(order)]);
  for (const result of results) {
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { numero_pedido: '#1041', estado: 'recibido' });
  }
  const stored = database.prepare('SELECT * FROM pedidos_despacho').all();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].estado, 'recibido');
  assert.equal(stored[0].direccion, address);
  assert.equal(stored[0].dni, '001234567');
  assert.equal(stored[0].celular, '900000000');
  assert.equal(stored[0].nombre, 'Persona Ejemplo');
  assert.equal(stored[0].notificar_whatsapp, 0);
  const visible = await request(env, '/api/panel/pedidos?estado=recibido&buscar=%231041', 'GET');
  assert.deepEqual(visible.pedidos.map(({ numero_pedido, shalom_destino }) => [numero_pedido, shalom_destino]),
    [['#1041', 'PACASMAYO LAS PALMERAS']]);
  await prepare(env, stored[0].codigo);
  await webhook({ ...order, shipping_address: { ...order.shipping_address, name: 'Otra' } });
  const final = database.prepare('SELECT nombre,estado FROM pedidos_despacho').all();
  assert.equal(final.length, 1);
  assert.equal(final[0].nombre, 'Persona Ejemplo');
  assert.equal(final[0].estado, 'preparado');
  await request(env, '/api/panel/pedidos', 'DELETE', { codigo: stored[0].codigo });
  assert.equal((await webhook(order)).status, 200);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 0);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_jumpseller_recibidos').get().total, 2);

  const fromTikTok = {
    ...order, id: 1042,
    additional_fields: [...order.additional_fields, { label: 'Canal de origen', value: 'TikTok', area: 'other' }],
  };
  assert.equal((await webhook(fromTikTok)).status, 200);
  assert.equal((await webhook(fromTikTok)).status, 200);
  assert.equal((await webhook({ ...order, id: 1043 })).status, 200);
  assert.equal((await webhook({ ...order, id: 1044, source: { source_name: 'tiktok' } })).status, 200);
  const tiktok = await request(env, '/api/panel/pedidos?estado=recibido&canal=tiktok', 'GET');
  assert.deepEqual(tiktok.pedidos.map(item => [item.numero_pedido, item.canal]), [['#1044', 'tiktok'], ['#1042', 'tiktok']]);
  const web = await request(env, '/api/panel/pedidos?estado=recibido&canal=compra_web', 'GET');
  assert.deepEqual(web.pedidos.map(item => [item.numero_pedido, item.canal]), [['#1043', 'compra_web']]);
  database.prepare(`
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda)
    VALUES (?, 'LIMA', 'Lima', 'Av. Prueba', 'Cliente Prueba', '00000001', '900000000', 'CLIENTE');
  `).run(randomUUID());
  const form = await request(env, '/api/panel/pedidos?estado=recibido&canal=formulario', 'GET');
  assert.equal(form.pedidos.length, 1);
  assert.equal(form.pedidos[0].canal, 'formulario');
});

test('aplica los límites del registro por origen y en conjunto bajo concurrencia', async t => {
  const { env, database } = testEnv(t);
  const submit = (ip) => send(env, '/api/pedidos', 'POST', orderData(), { 'CF-Connecting-IP': ip });
  const first = await Promise.all(Array.from({ length: 14 }, () => submit('192.0.2.1')));
  assert.equal(first.filter(result => result.status === 200).length, 12);
  const limited = first.filter(result => result.status === 429);
  assert.equal(limited.length, 2);
  assert.equal(limited[0].headers.get('Retry-After'), '60');
  assert.match((await limited[0].json()).error, /desde tu conexión.*WhatsApp/);

  const distributed = await Promise.all(Array.from({ length: 109 }, (_, index) => submit(`192.0.2.${index + 2}`)));
  assert.equal(distributed.filter(result => result.status === 200).length, 108);
  assert.equal(distributed.filter(result => result.status === 429).length, 1);
  assert.match((await distributed.find(result => result.status === 429).json()).error, /demasiadas solicitudes.*WhatsApp/);
  assert.equal(database.prepare('SELECT count(*) AS total FROM pedidos_despacho').get().total, 120);
  database.exec('UPDATE limites_solicitudes SET vence_en = 0');
  assert.equal((await submit('192.0.2.1')).status, 200);
});

test('reserva intentos de acceso por IP y por cuenta antes de verificar la contraseña', async t => {
  const { env, database } = testEnv(t);
  const login = (ip, password = 'contraseña incorrecta') =>
    send(env, '/api/panel/sesion', 'POST', { usuario: 'yiwu', password }, { 'CF-Connecting-IP': ip, Cookie: '' });
  const first = await Promise.all(Array.from({ length: 12 }, () => login('192.0.2.1')));
  assert.equal(first.filter(result => result.status === 401).length, 8);
  assert.equal(first.filter(result => result.status === 429).length, 4);

  const rest = await Promise.all(Array.from({ length: 57 }, (_, index) => login(`192.0.2.${index + 2}`)));
  assert.equal(rest.filter(result => result.status === 401).length, 56);
  assert.equal(rest.filter(result => result.status === 429).length, 1);
  assert.equal((await login('192.0.2.99', 'test password')).status, 429);
  assert.equal((await send(env, '/api/panel/pedidos', 'GET')).status, 200);

  database.exec('UPDATE limites_solicitudes SET vence_en = 0');
  const allowed = await login('192.0.2.1', 'test password');
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Strict/);
});

function accepted() {
  return Response.json({ messages: [{ id: 'wamid.test' }] });
}

test('migra los documentos del destinatario sin perder pedidos, avisos ni códigos', async t => {
  const { env, database } = testEnv(t);
  const original = await createOrder(env, { dni: '01234567', notificar_whatsapp: true });
  const removed = await createOrder(env);
  database.prepare('DELETE FROM pedidos_despacho WHERE codigo = ?').run(removed);
  await prepare(env, original);
  database.prepare('UPDATE pedidos_despacho SET despachado_en = ? WHERE codigo = ?')
    .run('2026-11-24T10:00:00.000Z', original);
  database.prepare('INSERT INTO avisos_whatsapp (pedido_id) SELECT id FROM pedidos_despacho WHERE codigo = ?').run(original);

  const order = database.prepare('SELECT * FROM pedidos_despacho').get();
  const notice = database.prepare('SELECT * FROM avisos_whatsapp').get();
  assert.ok(notice);
  database.exec(`BEGIN; ${documentMigration} ${channelMigration} ${viaMigration} ${noticeApiMigration} COMMIT;`);
  assert.deepEqual(database.prepare('SELECT * FROM pedidos_despacho').get(), order);
  assert.deepEqual(database.prepare('SELECT * FROM avisos_whatsapp').get(), notice);
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);

  const first = await createOrder(env, { dni: '01234567' });
  assert.equal(first, 'YIWU-000003');
  for (const dni of ['001234567', '20123456789']) {
    const data = { solicitud: randomUUID(), dni };
    const code = await createOrder(env, data);
    assert.equal(await createOrder(env, data), code);
    assert.equal(database.prepare('SELECT dni FROM pedidos_despacho WHERE codigo = ?').get(code).dni, dni);
  }

  for (const dni of ['1234567', '0123456789', '201234567890', 'A01234567', 12345678]) {
    const response = await request(env, '/api/pedidos', 'POST', { dni }, 422);
    assert.match(response.error, /carné de extranjería/);
  }
});
test('solo programa un aviso por pedido autorizado cuando se marca enviado', async t => {
  const { env, database } = testEnv(t, `
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda,
      shalom_mercaderia, shalom_cantidad, despachado_en)
    VALUES ('anterior', 'LIMA', 'Lima', 'Av. Prueba', 'Cliente Prueba', '00000001', '${testPhone}', 'CLIENTE',
      'CAJA', 1, '2026-11-24T10:00:00.000Z');
  `);
  const data = { solicitud: randomUUID(), notificar_whatsapp: true };
  const single = await createOrder(env, data);
  assert.equal(await createOrder(env, data), single);
  const grouped = await createOrder(env, { notificar_whatsapp: true });
  // El formulario sigue aceptando pedidos sin autorización: se despachan sin aviso automático.
  const unauthorized = await createOrder(env, { notificar_whatsapp: false });
  const legacy = database.prepare("SELECT codigo FROM pedidos_despacho WHERE solicitud = 'anterior'").get().codigo;
  for (const codigo of [single, grouped, unauthorized]) await prepare(env, codigo);
  assert.equal(database.prepare('SELECT count(*) AS total FROM avisos_whatsapp').get().total, 0);

  await request(env, '/api/panel/despacho', 'PATCH', { codigo: single });
  const lote = { accion: 'enviar', avisar_whatsapp: true, pedidos: [single, grouped, unauthorized, legacy].map(codigo => ({ codigo })) };
  const { pedidos: confirmed, conflictos } = await request(env, '/api/panel/lote', 'PATCH', lote);
  assert.equal(confirmed.length, 4);
  assert.deepEqual(conflictos, []);
  assert.deepEqual(confirmed.filter(order => order.aviso_whatsapp === 'pendiente').map(order => order.codigo), [grouped]);
  await request(env, '/api/panel/lote', 'PATCH', lote);
  await request(env, '/api/panel/despacho', 'PATCH', { codigo: grouped }, 409);

  const messages = [];
  const fetchMessage = async (url, options) => {
    assert.equal(url, 'https://graph.facebook.com/v27.0/1234/messages');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'manual');
    messages.push(JSON.parse(options.body));
    return accepted();
  };
  await Promise.all([processNotices(env, fetchMessage), processNotices(env, fetchMessage)]);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].template.components[1].parameters, [
    { type: 'text', text: grouped },
  ]);
  for (const message of messages) {
    assert.equal(message.to, `51${testPhone}`);
    assert.equal(message.type, 'template');
    assert.deepEqual(message.template.components[0], {
      type: 'header', parameters: [{ type: 'image', image: { link: env.WA_SHIPMENT_IMAGE_URL } }],
    });
  }
  const { pedidos } = await request(env, '/api/panel/pedidos', 'GET');
  assert.equal(pedidos.find(order => order.codigo === single).aviso_whatsapp, null);
  assert.equal(pedidos.find(order => order.codigo === single).ultimo_aviso_en, null);
  assert.equal(pedidos.find(order => order.codigo === grouped).aviso_whatsapp, 'aceptado');
  assert.equal(pedidos.find(order => order.codigo === legacy).aviso_whatsapp, null);
  assert.equal(pedidos.find(order => order.codigo === unauthorized).aviso_whatsapp, null);
  assert.equal(pedidos.find(order => order.codigo === unauthorized).motivo_aviso_automatico, 'sin_autorizacion');
  assert.equal(pedidos.length, 4);
  await request(env, '/api/panel/aviso-whatsapp', 'PATCH', { codigo: single }, 409);
});

test('un pedido sin autorización se despacha sin aviso automático y conserva el aviso manual', async t => {
  const { env, database } = testEnv(t);
  const { codigo } = database.prepare(`
    INSERT INTO pedidos_despacho (solicitud, agencia, departamento, direccion, nombre, dni, celular, busqueda,
      shalom_mercaderia, shalom_cantidad)
    VALUES ('anterior-sin-despachar', 'LIMA', 'Lima', 'Av. Prueba', 'Cliente Prueba', '00000001', ?, 'CLIENTE', 'CAJA', 1)
    RETURNING codigo
  `).get(testPhone);
  const lote = { accion: 'enviar', avisar_whatsapp: true, pedidos: [{ codigo }] };
  const { pedidos, conflictos } = await request(env, '/api/panel/lote', 'PATCH', lote);
  assert.deepEqual(conflictos, []);
  assert.equal(pedidos[0].notificar_whatsapp, 0);
  assert.ok(pedidos[0].despachado_en);
  assert.equal(pedidos[0].aviso_whatsapp, null);
  assert.equal(database.prepare('SELECT count(*) AS total FROM avisos_whatsapp').get().total, 0);
  // El asesor puede seguir enviando el mensaje desde su WhatsApp, como hasta ahora.
  const manual = await request(env, '/api/panel/despacho', 'PATCH', { codigo });
  assert.equal(new URL(manual.enlace_whatsapp).searchParams.get('phone'), `51${testPhone}`);
  assert.equal(manual.pedido.despachado_en, pedidos[0].despachado_en);
});

test('con los avisos desactivados el panel funciona como el flujo manual de producción', async t => {
  const { env, database } = testEnv(t);
  const off = { ...env, YIWU_WHATSAPP_BATCH_ENABLED: undefined };
  const codes = [await createOrder(off, authorized), await createOrder(off)];
  for (const codigo of codes) await prepare(off, codigo);
  const page = await request(off, '/api/panel/pedidos', 'GET');
  assert.equal(page.avisos_whatsapp_habilitados, false);
  assert.deepEqual(page.pedidos.map(order => order.motivo_aviso_automatico).sort(), ['desactivado', 'sin_autorizacion']);
  const lote = { accion: 'enviar', pedidos: codes.map(codigo => ({ codigo })) };
  await request(off, '/api/panel/lote', 'PATCH', { ...lote, avisar_whatsapp: true }, 409);
  const shipped = await request(off, '/api/panel/lote', 'PATCH', lote);
  assert.ok(shipped.pedidos.every(order => order.despachado_en && order.aviso_whatsapp === null));
  await request(off, '/api/panel/lote', 'PATCH', { accion: 'notificar', pedidos: [{ codigo: codes[0], revision_aviso: 0 }] }, 409);
  for (const codigo of codes) {
    const { enlace_whatsapp } = await request(off, '/api/panel/despacho', 'PATCH', { codigo });
    assert.equal(new URL(enlace_whatsapp).origin, 'https://api.whatsapp.com');
  }
  assert.equal(database.prepare('SELECT count(*) AS total FROM avisos_whatsapp').get().total, 0);
  // El Worker tampoco envía nada mientras WA_SHIPMENT_ENABLED no sea 'true'.
  await noticeWorker.scheduled({}, { ...env, WA_SHIPMENT_ACCESS_TOKEN: undefined });
});

test('abre WhatsApp con el texto indicado y permite reconfirmar sin cambiar la fecha de despacho', async t => {
  const { env } = testEnv(t);
  const codigo = await createOrder(env, authorized);
  const confirm = (expected = 200) => request(env, '/api/panel/despacho', 'PATCH', { codigo }, expected);
  await confirm(409);
  await prepare(env, codigo);

  const { pedido, enlace_whatsapp } = await confirm();
  const link = new URL(enlace_whatsapp);
  assert.equal(link.origin, 'https://api.whatsapp.com');
  assert.equal(link.pathname, '/send');
  assert.equal(link.searchParams.get('phone'), `51${testPhone}`);
  assert.equal(link.searchParams.get('text'), '🎉 ¡Buenas noticias!\n\n📦 Tu pedido ya está en SHALOM, listo para ser enviado. 🚚\n\n💚 ¡Gracias por comprar en YIWU CENTER!');
  assert.ok(pedido.despachado_en);
  assert.ok(pedido.whatsapp_preparado_en);
  assert.equal(pedido.aviso_whatsapp, null);

  const second = await confirm();
  assert.equal(second.enlace_whatsapp, enlace_whatsapp);
  assert.equal(second.pedido.despachado_en, pedido.despachado_en);
  const { pedidos } = await request(env, '/api/panel/pedidos', 'GET');
  assert.equal(pedidos[0].whatsapp_preparado_en, second.pedido.whatsapp_preparado_en);
});

test('reintenta rechazos confirmados y conserva los envíos sin respuesta para revisión', async t => {
  const { env, database } = testEnv(t);
  const codes = [];
  for (let index = 0; index < 3; index++) {
    const codigo = await createOrder(env, { notificar_whatsapp: true });
    await prepare(env, codigo);
    codes.push(codigo);
  }
  await request(env, '/api/panel/lote', 'PATCH', { accion: 'enviar', avisar_whatsapp: true, pedidos: codes.map(codigo => ({ codigo })) });
  await processNotices(env, async (_url, { body }) => {
    const code = JSON.parse(body).template.components[1].parameters[0].text;
    if (code === codes[0]) return Response.json({ error: { code: 130429 } }, { status: 429 });
    if (code === codes[1]) return Response.json({ error: { code: 132001 } }, { status: 400 });
    throw new Error('No se recibió una respuesta de Meta');
  });
  const states = () => database.prepare('SELECT estado FROM avisos_whatsapp ORDER BY pedido_id').all().map(row => row.estado);
  assert.deepEqual(states(), ['pendiente', 'error', 'incierto']);
  await processNotices(env, () => assert.fail('Los avisos aún no debían reintentarse'));
  await request(env, '/api/panel/aviso-whatsapp', 'PATCH', { codigo: codes[2] }, 409);
  await request(env, '/api/panel/aviso-whatsapp', 'PATCH', { codigo: codes[1] });
  database.exec("UPDATE avisos_whatsapp SET proximo_intento = 0 WHERE estado = 'pendiente'");
  await processNotices(env, async () => accepted());
  assert.deepEqual(states(), ['aceptado', 'aceptado', 'incierto']);
});

test('prepara el texto manual con emojis tras un rechazo o una entrega fallida', async t => {
  const { env, database } = testEnv(t);
  const [rejected, undelivered, uncertain] = await Promise.all(Array.from({ length: 3 }, () => createOrder(env, authorized)));
  for (const codigo of [rejected, undelivered, uncertain]) await prepare(env, codigo);
  const shipments = await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'enviar', avisar_whatsapp: true, pedidos: [rejected, undelivered, uncertain].map(codigo => ({ codigo })),
  });
  const manual = (codigo, expected = 200) => request(env, '/api/panel/despacho', 'PATCH', { codigo }, expected);
  await manual(rejected, 409);
  await processNotices(env, async (_url, { body }) => {
    const code = JSON.parse(body).template.components[1].parameters[0].text;
    if (code === rejected) return Response.json({ error: { code: 132001 } }, { status: 400 });
    if (code === undelivered) return Response.json({ messages: [{ id: 'wamid.undelivered' }] });
    throw new Error('Resultado sin confirmar');
  });
  // Terminado el aviso automático, el manual queda disponible aunque el aviso haya salido o quedado sin confirmar.
  assert.ok((await manual(uncertain)).pedido.whatsapp_preparado_en);
  database.exec("INSERT INTO entregas_aviso_whatsapp VALUES ('wamid.undelivered', 'fallo_entrega')");
  for (const [codigo, state] of [[rejected, 'error'], [undelivered, 'fallo_entrega']]) {
    const { pedido, enlace_whatsapp } = await manual(codigo);
    assert.equal(pedido.despachado_en, shipments.pedidos.find(order => order.codigo === codigo).despachado_en);
    assert.equal(pedido.aviso_whatsapp, state);
    assert.ok(pedido.whatsapp_preparado_en);
    const link = new URL(enlace_whatsapp);
    assert.equal(link.origin, 'https://api.whatsapp.com');
    assert.equal(link.searchParams.get('phone'), `51${testPhone}`);
    assert.equal(link.searchParams.get('text'), '🎉 ¡Buenas noticias!\n\n📦 Tu pedido ya está en SHALOM, listo para ser enviado. 🚚\n\n💚 ¡Gracias por comprar en YIWU CENTER!');
  }
  const retry = await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'notificar', pedidos: [{ codigo: undelivered, revision_aviso: 0 }],
  });
  assert.equal(retry.pedidos[0].aviso_whatsapp, 'pendiente');
  await manual(undelivered, 409);
});

test('vuelve a notificar pedidos enviados y descarta confirmaciones repetidas aun después de procesarlas', async t => {
  const { env, database } = testEnv(t);
  const [delivered, manual, pending, prepared] = await Promise.all(Array.from({ length: 4 }, () => createOrder(env, authorized)));
  for (const codigo of [delivered, manual, pending, prepared]) await prepare(env, codigo);
  const send = codigo => request(env, '/api/panel/lote', 'PATCH', { accion: 'enviar', avisar_whatsapp: true, pedidos: [{ codigo }] });
  const renotify = (pedidos, settings = env, expected = 200) =>
    request(settings, '/api/panel/lote', 'PATCH', { accion: 'notificar', pedidos }, expected);
  const entries = (codes, revision = 0) => codes.map(codigo => ({ codigo, revision_aviso: revision }));
  const initial = (await send(delivered)).pedidos[0];
  await processNotices(env, async () => Response.json({ messages: [{ id: 'wamid.original' }] }));
  database.exec("INSERT INTO entregas_aviso_whatsapp VALUES ('wamid.original', 'fallo_entrega')");
  const previousManual = (await request(env, '/api/panel/despacho', 'PATCH', { codigo: manual })).pedido;
  await send(pending);
  await renotify(entries([delivered]), { ...env, YIWU_WHATSAPP_BATCH_ENABLED: 'false' }, 409);
  await renotify([{ codigo: delivered }], env, 422);

  const firstRequest = entries([delivered, manual, pending, prepared]);
  const first = await renotify(firstRequest);
  assert.deepEqual(first.conflictos, [pending, prepared]);
  const order = first.pedidos.find(row => row.codigo === delivered);
  assert.equal(order.despachado_en, initial.despachado_en);
  assert.deepEqual(first.pedidos.map(row => [row.aviso_whatsapp, row.revision_aviso]), [['pendiente', 1], ['pendiente', 1]]);
  assert.equal(first.pedidos.find(row => row.codigo === manual).whatsapp_preparado_en, previousManual.whatsapp_preparado_en);
  assert.ok(order.ultimo_aviso_en);
  assert.equal(first.pedidos_en_conflicto.find(row => row.codigo === pending).aviso_whatsapp, 'pendiente');
  assert.equal((await renotify(firstRequest)).pedidos.length, 0);
  const statusPath = `/api/panel/aviso-whatsapp?pedidos=${delivered},${manual}`;
  const noticeStates = () => request(env, statusPath, 'GET');
  const pendingStatuses = (await noticeStates()).avisos;
  assert.equal(pendingStatuses.length, 2);
  assert.deepEqual(Object.keys(pendingStatuses[0]).sort(), ['aviso_whatsapp', 'codigo', 'error_aviso', 'revision_aviso', 'ultimo_aviso_en']);
  assert.equal(pendingStatuses.find(row => row.codigo === delivered).ultimo_aviso_en, order.ultimo_aviso_en);
  assert.ok(pendingStatuses.every(row => row.aviso_whatsapp === 'pendiente' && row.revision_aviso === 1));
  await request(env, `/api/panel/aviso-whatsapp?pedidos=${delivered},${delivered}`, 'GET', undefined, 422);
  const denied = await panel.fetch(new Request(origin + statusPath), env);
  assert.equal(denied.status, 401);

  const notices = [];
  await processNotices(env, async (_url, { body }) => {
    const code = JSON.parse(body).template.components[1].parameters[0].text;
    notices.push(code);
    return Response.json({ messages: [{ id: `wamid.nuevo.${code}` }] });
  });
  assert.deepEqual(notices.sort(), [delivered, manual, pending].sort());
  assert.ok((await noticeStates()).avisos.every(row => row.aviso_whatsapp === 'aceptado' && row.revision_aviso === 1));
  assert.equal((await renotify(entries([delivered, manual]))).pedidos.length, 0);
  assert.deepEqual((await renotify(entries([delivered], 1))).conflictos, [delivered]);
  database.exec(`INSERT INTO entregas_aviso_whatsapp VALUES ('wamid.nuevo.${delivered}', 'fallo_entrega')`);
  assert.equal((await renotify(entries([delivered], 1))).pedidos[0].revision_aviso, 2);
  assert.equal(database.prepare("SELECT estado FROM entregas_aviso_whatsapp WHERE meta_id = 'wamid.original'").get().estado, 'fallo_entrega');
});

test('procesa un lote de cien pedidos en varias ejecuciones sin repetir avisos', async t => {
  const { env } = testEnv(t);
  const pedidos = [];
  for (let index = 0; index < 100; index++) {
    const codigo = await createOrder(env, { notificar_whatsapp: true },
      { 'CF-Connecting-IP': `192.0.2.${Math.floor(index / 10) + 1}` });
    pedidos.push({ codigo, mercaderia: 'CAJA', cantidad: 1, declaracion: declarations[0] });
  }
  await request(env, '/api/panel/lote', 'PATCH', { accion: 'preparar', pedidos });
  const { conflictos } = await request(env, '/api/panel/lote', 'PATCH', { accion: 'enviar', avisar_whatsapp: true, pedidos });
  assert.deepEqual(conflictos, []);

  const messages = [];
  const fetchMessage = async (_url, { body }) => {
    messages.push(JSON.parse(body).template.components[1].parameters[0].text);
    return accepted();
  };
  await processNotices(env, fetchMessage);
  assert.equal(messages.length, 40);
  await processNotices(env, fetchMessage);
  await processNotices(env, fetchMessage);
  assert.deepEqual(messages.sort(), pedidos.map(({ codigo }) => codigo));
});

test('puede marcar despachos sin avisar incluso si el cliente autorizó el mensaje', async t => {
  const { env, database } = testEnv(t);
  const codigo = await createOrder(env, { notificar_whatsapp: true });
  await prepare(env, codigo);
  const lote = { accion: 'enviar', pedidos: [{ codigo }] };
  const off = { ...env, YIWU_WHATSAPP_BATCH_ENABLED: 'false' };
  assert.equal((await request(off, '/api/panel/pedidos', 'GET')).avisos_whatsapp_habilitados, false);
  assert.equal((await request(env, '/api/panel/pedidos', 'GET')).avisos_whatsapp_habilitados, true);
  await request(off, '/api/panel/lote', 'PATCH', { ...lote, avisar_whatsapp: true }, 409);
  assert.equal((await request(env, '/api/panel/pedidos', 'GET')).pedidos[0].despachado_en, null);
  assert.ok((await request(env, '/api/panel/lote', 'PATCH', lote)).pedidos[0].despachado_en);
  await request(env, '/api/panel/lote', 'PATCH', { ...lote, avisar_whatsapp: true });
  assert.equal(database.prepare('SELECT count(*) AS total FROM avisos_whatsapp').get().total, 0);
});

test('prueba desde el panel con hello_world solo para el celular autorizado', async t => {
  const { env, database } = testEnv(t);
  const otherPhone = '900000001';
  const allowed = await createOrder(env, { notificar_whatsapp: true });
  const other = await createOrder(env, { notificar_whatsapp: true, celular: otherPhone });
  const orders = [allowed, other].map(codigo => ({ codigo, mercaderia: 'CAJA', cantidad: 1, declaracion: declarations[0] }));
  await request(env, '/api/panel/lote', 'PATCH', { accion: 'preparar', pedidos: orders });
  const panel = { ...env, YIWU_WHATSAPP_TEST_RECIPIENT: testPhone };
  const shipment = await request(panel, '/api/panel/lote', 'PATCH', { accion: 'enviar', avisar_whatsapp: true, pedidos: orders });
  assert.ok(shipment.pedidos.every(order => order.despachado_en));
  const page = await request(panel, '/api/panel/pedidos', 'GET');
  assert.equal(page.pedidos.find(order => order.codigo === allowed).aviso_automatico_disponible, true);
  assert.equal(page.pedidos.find(order => order.codigo === allowed).motivo_aviso_automatico, null);
  const withoutNotice = page.pedidos.find(order => order.codigo === other);
  assert.equal(withoutNotice.aviso_automatico_disponible, false);
  assert.equal(withoutNotice.motivo_aviso_automatico, 'numero_no_disponible');
  assert.equal(withoutNotice.aviso_whatsapp, null);
  const restricted = await request(panel, '/api/panel/lote', 'PATCH', {
    accion: 'notificar', pedidos: [{ codigo: other, revision_aviso: withoutNotice.revision_aviso }],
  });
  assert.deepEqual(restricted.conflictos, [other]);
  assert.equal(restricted.pedidos_en_conflicto[0].motivo_aviso_automatico, 'numero_no_disponible');
  const manual = await request(panel, '/api/panel/despacho', 'PATCH', { codigo: other });
  assert.equal(new URL(manual.enlace_whatsapp).searchParams.get('phone'), `51${otherPhone}`);
  assert.equal(manual.pedido.ultimo_aviso_en, null);

  const review = {
    ...env,
    WA_SHIPMENT_TEST_RECIPIENT: testPhone,
    WA_SHIPMENT_TEMPLATE: undefined,
    WA_SHIPMENT_IMAGE_URL: undefined,
  };
  const messages = [];
  await processNotices(review, async (_url, { body }) => {
    messages.push(JSON.parse(body));
    return accepted();
  });
  assert.deepEqual(messages, [{
    messaging_product: 'whatsapp',
    to: `51${testPhone}`,
    type: 'template',
    template: { name: 'hello_world', language: { code: 'en_US' } },
  }]);
  assert.deepEqual(database.prepare('SELECT estado, intentos FROM avisos_whatsapp ORDER BY pedido_id').all()
    .map(({ estado, intentos }) => [estado, intentos]), [['aceptado', 1]]);
  await assert.rejects(processNotices({ ...review, WA_SHIPMENT_TEST_RECIPIENT: 'incorrecto' }),
    /Completa la configuración/);

  database.exec("UPDATE avisos_whatsapp SET estado = 'error', error_codigo = 'meta_132001'");
  assert.equal((await request(panel, '/api/panel/pedidos', 'GET')).pedidos.find(order => order.codigo === allowed).error_aviso, 'meta_132001');
  await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'notificar', pedidos: [allowed, other].map(codigo => ({ codigo, revision_aviso: 0 })),
  });
  const imageId = '123456789';
  await processNotices({ ...review, WA_SHIPMENT_TEMPLATE: 'pedido_en_shalom', WA_SHIPMENT_LANGUAGE: 'es_PE', WA_SHIPMENT_TEST_IMAGE_ID: imageId },
    async (_url, { body }) => {
      messages.push(JSON.parse(body));
      return accepted();
    });
  assert.deepEqual(messages.slice(1), [{
    messaging_product: 'whatsapp',
    to: `51${testPhone}`,
    type: 'template',
    template: {
      name: 'pedido_en_shalom',
      language: { code: 'es_PE' },
      components: [
        { type: 'header', parameters: [{ type: 'image', image: { id: imageId } }] },
        { type: 'body', parameters: [{ type: 'text', text: allowed }] },
      ],
    },
  }]);
});

test('registra la hora al aceptar un aviso y conserva la anterior si el reenvío falla', async t => {
  const { env, database } = testEnv(t);
  const codigo = await createOrder(env, authorized);
  await prepare(env, codigo);
  await request(env, '/api/panel/lote', 'PATCH', {
    accion: 'enviar', avisar_whatsapp: true, pedidos: [{ codigo }],
  });
  const { despachado_en: shipmentDate } = (await request(env, '/api/panel/pedidos', 'GET')).pedidos[0];
  const status = async () => (await request(env, `/api/panel/aviso-whatsapp?pedidos=${codigo}`, 'GET')).avisos[0];
  database.exec("UPDATE avisos_whatsapp SET estado = 'aceptado', meta_id = 'wamid.historico'");
  database.exec("INSERT INTO entregas_aviso_whatsapp VALUES ('wamid.historico', 'fallo_entrega')");
  const delivery = state => database.exec(`INSERT INTO entregas_aviso_whatsapp SELECT meta_id, '${state}' FROM avisos_whatsapp`);
  assert.equal((await status()).ultimo_aviso_en, null);
  const resend = revision_aviso => request(env, '/api/panel/lote', 'PATCH', {
    accion: 'notificar', pedidos: [{ codigo, revision_aviso }],
  });
  await resend(0);
  const before = Date.now();
  await processNotices(env, async () => accepted());
  const firstDate = (await status()).ultimo_aviso_en;
  assert.ok(Date.parse(firstDate) >= before && Date.parse(firstDate) <= Date.now());
  assert.ok(Date.parse(firstDate) >= Date.parse(shipmentDate));

  delivery('fallo_entrega');
  await resend(1);
  await processNotices(env, async () => Response.json({ error: { code: 132001 } }, { status: 400 }));
  assert.equal((await status()).aviso_whatsapp, 'error');
  assert.equal((await status()).ultimo_aviso_en, firstDate);
  await resend(2);
  await processNotices(env, async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    return Response.json({ messages: [{ id: 'wamid.reenvio' }] });
  });
  assert.ok(Date.parse((await status()).ultimo_aviso_en) > Date.parse(firstDate));
  assert.equal((await request(env, '/api/panel/pedidos', 'GET')).pedidos[0].despachado_en, shipmentDate);
  delivery('entregado');
  assert.equal((await status()).aviso_whatsapp, 'entregado');
  assert.deepEqual((await resend(3)).conflictos, [codigo]);
});

test('verifica el webhook y conserva la entrega aunque llegue antes que la respuesta de Meta', async t => {
  const { env, database } = testEnv(t);
  const webhook = `${origin}/webhook`;
  const challenge = await noticeWorker.fetch(new Request(
    `${webhook}?hub.mode=subscribe&hub.verify_token=${env.WA_WEBHOOK_VERIFY_TOKEN}&hub.challenge=42`,
  ), env);
  assert.equal(challenge.status, 200);
  assert.equal(await challenge.text(), '42');

  const notify = (status, secret = env.WA_META_APP_SECRET, phone = env.WA_SHIPMENT_PHONE_NUMBER_ID) => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: phone },
        statuses: [{ id: 'wamid.test', status }],
      } }] }],
    });
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    return noticeWorker.fetch(new Request(webhook, {
      method: 'POST', body, headers: { 'X-Hub-Signature-256': `sha256=${signature}` },
    }), env);
  };

  const codigo = await createOrder(env, { notificar_whatsapp: true });
  await prepare(env, codigo);
  await request(env, '/api/panel/lote', 'PATCH', { accion: 'enviar', avisar_whatsapp: true, pedidos: [{ codigo }] });
  assert.equal((await notify('failed', 'otro-secreto')).status, 403);
  assert.equal((await notify('failed', env.WA_META_APP_SECRET, '1111')).status, 200);
  assert.equal(database.prepare('SELECT count(*) AS total FROM entregas_aviso_whatsapp').get().total, 0);

  await processNotices(env, async () => {
    assert.equal(database.prepare('SELECT meta_id FROM avisos_whatsapp').get().meta_id, null);
    assert.equal((await notify('failed')).status, 200);
    return accepted();
  });
  const order = async () => (await request(env, '/api/panel/pedidos', 'GET')).pedidos[0];
  const failed = await order();
  assert.equal(failed.aviso_whatsapp, 'fallo_entrega');
  assert.ok(failed.ultimo_aviso_en);
  assert.equal((await notify('delivered')).status, 200);
  assert.equal((await notify('failed')).status, 200);
  assert.equal((await order()).aviso_whatsapp, 'entregado');
  assert.equal((await order()).ultimo_aviso_en, failed.ultimo_aviso_en);
});

test('agrupa las direcciones IPv6 de una misma red /64 en el límite del formulario', async t => {
  const { env } = testEnv(t);
  const submit = ip => send(env, '/api/pedidos', 'POST', orderData(), { 'CF-Connecting-IP': ip });
  const sameNetwork = await Promise.all(Array.from({ length: 13 }, (_, index) => submit(`2001:db8:10:20::${(index + 1).toString(16)}`)));
  assert.equal(sameNetwork.filter(result => result.status === 429).length, 1);
  assert.equal((await submit('2001:0db8:0010:0020:ffff::9')).status, 429);
  assert.equal((await submit('2001:db8:10:21::1')).status, 200);
  assert.equal((await submit('192.0.2.50')).status, 200);
});

test('un equipo donde ya se ingresó entra aunque otros agoten los intentos de la cuenta', async t => {
  const { env } = testEnv(t);
  const login = (ip, password, cookie = '') =>
    send(env, '/api/panel/sesion', 'POST', { usuario: 'yiwu', password }, { 'CF-Connecting-IP': ip, Cookie: cookie });
  const first = await login('192.0.2.1', 'test password');
  assert.equal(first.status, 200);
  const cookies = first.headers.getSetCookie();
  assert.ok(cookies.some(cookie => cookie.startsWith('__Host-yiwu_owner=')));
  const device = cookies.find(cookie => cookie.startsWith('__Host-yiwu_equipo='));
  assert.match(device, /Secure; HttpOnly; SameSite=Strict; Max-Age=15552000$/);

  const attempts = await Promise.all(Array.from({ length: 64 }, (_, index) => login(`198.51.100.${index + 1}`, 'contraseña incorrecta')));
  assert.equal(attempts.filter(result => result.status === 401).length, 63);
  const blocked = await login('203.0.113.7', 'test password');
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /equipo donde ya iniciaste sesión/);
  assert.equal((await login('203.0.113.7', 'test password', device.split(';')[0])).status, 200);
  const forged = '__Host-yiwu_equipo=' + 'A'.repeat(22) + '.' + 'A'.repeat(43);
  assert.equal((await login('203.0.113.8', 'test password', forged)).status, 429);
  assert.equal((await login('203.0.113.9', 'contraseña incorrecta', device.split(';')[0])).status, 401);
});

test('renueva la sesión mientras se usa el panel y la cierra al vencer', async t => {
  const { env, database } = testEnv(t);
  const renewed = await send(env, '/api/panel/pedidos', 'GET');
  assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get('Set-Cookie'), /^__Host-yiwu_owner=.+; Max-Age=14400$/);
  assert.equal(renewed.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(renewed.headers.get('Strict-Transport-Security'), 'max-age=31536000');
  const expires = database.prepare('SELECT vence_en FROM sesiones_panel').get().vence_en;
  assert.ok(expires >= Math.floor(Date.now() / 1000) + 14400 - 5);
  assert.equal((await send(env, '/api/panel/pedidos', 'GET')).headers.get('Set-Cookie'), null);
  database.exec('UPDATE sesiones_panel SET vence_en = unixepoch() - 1');
  assert.equal((await send(env, '/api/panel/pedidos', 'GET')).status, 401);
});

test('busca pedidos por celular y documento, y entrega el mensaje del aviso manual', async t => {
  const { env } = testEnv(t);
  const first = await createOrder(env, { celular: '987654321', dni: '44556677' });
  await createOrder(env, { celular: '912345678', dni: '11223344' });
  const find = async term => (await request(env, `/api/panel/pedidos?buscar=${encodeURIComponent(term)}`, 'GET')).pedidos.map(order => order.codigo);
  assert.deepEqual(await find('987 654 321'), [first]);
  assert.deepEqual(await find('44556677'), [first]);
  assert.ok((await request(env, '/api/panel/pedidos', 'GET')).mensaje_despacho.startsWith('🎉 ¡Buenas noticias!'));
});

test('el webhook de Meta rechaza un token incorrecto y un cuerpo demasiado grande', async t => {
  const { env } = testEnv(t);
  const webhook = `${origin}/webhook`;
  const wrong = await noticeWorker.fetch(new Request(webhook + '?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1'), env);
  assert.equal(wrong.status, 403);
  const body = 'x'.repeat(1048577);
  const signature = createHmac('sha256', env.WA_META_APP_SECRET).update(body).digest('hex');
  const large = await noticeWorker.fetch(new Request(webhook, {
    method: 'POST', body, headers: { 'X-Hub-Signature-256': 'sha256=' + signature },
  }), env);
  assert.equal(large.status, 413);
});
