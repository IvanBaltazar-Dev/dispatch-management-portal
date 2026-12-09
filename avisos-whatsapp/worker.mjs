const batchSize = 5;
const maxBatches = 8;
const maxAttempts = 5;

function settings(env) {
  const token = env.WA_SHIPMENT_ACCESS_TOKEN?.trim();
  const phoneId = env.WA_SHIPMENT_PHONE_NUMBER_ID?.trim();
  const version = env.WA_SHIPMENT_API_VERSION?.trim();
  const testRecipient = env.WA_SHIPMENT_TEST_RECIPIENT?.trim() || null;
  if (!token || !/^\d+$/.test(phoneId ?? '') || !/^v\d+\.\d+$/.test(version ?? '') ||
      (testRecipient && !/^9\d{8}$/.test(testRecipient))) {
    throw new Error('Completa la configuración de los avisos de WhatsApp.');
  }
  const common = { url: `https://graph.facebook.com/${version}/${phoneId}/messages`, token, testRecipient };
  const testImageId = testRecipient ? env.WA_SHIPMENT_TEST_IMAGE_ID?.trim() : null;
  if (testRecipient && !testImageId) return { ...common, template: 'hello_world', language: 'en_US' };

  const template = env.WA_SHIPMENT_TEMPLATE?.trim();
  const language = env.WA_SHIPMENT_LANGUAGE?.trim();
  const imageUrl = testImageId ? null : URL.parse(env.WA_SHIPMENT_IMAGE_URL ?? '');
  if (!template || !language || (testImageId ? !/^\d+$/.test(testImageId) : imageUrl?.protocol !== 'https:')) {
    throw new Error('Completa la configuración de los avisos de WhatsApp.');
  }
  const image = testImageId ? { id: testImageId } : { link: imageUrl.href };
  return { ...common, template, language, image };
}

async function sendNotice(order, config, fetchMessage) {
  const template = { name: config.template, language: { code: config.language } };
  if (config.image) {
    template.components = [
      { type: 'header', parameters: [{ type: 'image', image: config.image }] },
      { type: 'body', parameters: [{ type: 'text', text: order.codigo }] },
    ];
  }
  try {
    const response = await fetchMessage(config.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `51${order.celular}`,
        type: 'template',
        template,
      }),
    });
    const data = await response.json().catch(() => null);
    const messageId = data?.messages?.[0]?.id;
    if (response.ok && typeof messageId === 'string' && messageId) return ['aceptado', 0, messageId, null, new Date().toISOString()];

    const metaCode = data?.error?.code;
    const code = Number.isInteger(metaCode) ? `meta_${metaCode}` : `http_${response.status}`;
    if ((response.status === 429 || metaCode === 130429 || metaCode === 131056) && order.intentos < maxAttempts) {
      return ['pendiente', Math.floor(Date.now() / 1000) + 60 * 2 ** (order.intentos - 1), null, code];
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408) return ['error', 0, null, code];
    return ['incierto', 0, null, code];
  } catch {
    return ['incierto', 0, null, 'sin_respuesta'];
  }
}

export async function processNotices(env, fetchMessage = fetch) {
  const config = settings(env);
  await env.DB.prepare(`
    UPDATE avisos_whatsapp SET estado = 'incierto', proximo_intento = 0, error_codigo = 'sin_confirmacion'
    WHERE estado = 'procesando' AND proximo_intento <= unixepoch()
      AND (? IS NULL OR pedido_id IN (SELECT id FROM pedidos_despacho WHERE celular = ?))
  `).bind(config.testRecipient, config.testRecipient).run();

  for (let batch = 0; batch < maxBatches; batch++) {
    const { results: orders } = await env.DB.prepare(`
      WITH candidatos AS MATERIALIZED (
        SELECT pedido_id FROM avisos_whatsapp JOIN pedidos_despacho ON id = pedido_id
        WHERE avisos_whatsapp.estado = 'pendiente' AND proximo_intento <= unixepoch()
          AND notificar_whatsapp = 1
          AND (revision_reenvio > 0 OR (avisar_al_despachar = 1 AND whatsapp_preparado_en IS NULL))
          AND (? IS NULL OR celular = ?)
        ORDER BY proximo_intento, pedido_id LIMIT ?
      )
      UPDATE avisos_whatsapp SET estado = 'procesando', intentos = intentos + 1, proximo_intento = unixepoch() + 120
      WHERE pedido_id IN (SELECT pedido_id FROM candidatos)
      RETURNING pedido_id, intentos, revision_reenvio,
        (SELECT codigo FROM pedidos_despacho WHERE id = pedido_id) AS codigo,
        (SELECT celular FROM pedidos_despacho WHERE id = pedido_id) AS celular
    `).bind(config.testRecipient, config.testRecipient, batchSize).all();
    if (!orders.length) return;

    const outcomes = await Promise.all(orders.map(order => sendNotice(order, config, fetchMessage)));
    await env.DB.batch(outcomes.map(([state, nextAttempt, messageId, error, acceptedAt = null], index) => {
      const order = orders[index];
      return env.DB.prepare(`
      UPDATE avisos_whatsapp SET estado = ?, proximo_intento = ?, meta_id = ?, error_codigo = ?,
        ultimo_aceptado_en = coalesce(?, ultimo_aceptado_en)
      WHERE pedido_id = ? AND estado = 'procesando' AND intentos = ? AND revision_reenvio = ?
      `).bind(state, nextAttempt, messageId, error, acceptedAt, order.pedido_id, order.intentos, order.revision_reenvio);
    }));
  }
}

const maxWebhookBytes = 1048576;

async function readLimited(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function sameText(given, expected) {
  const encoder = new TextEncoder();
  const first = encoder.encode(given);
  const second = encoder.encode(expected);
  return first.byteLength === second.byteLength && crypto.subtle.timingSafeEqual(first, second);
}

async function receiveWebhook(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/webhook') return new Response(null, { status: 404 });
  if (request.method === 'GET') {
    const token = env.WA_WEBHOOK_VERIFY_TOKEN;
    const challenge = url.searchParams.get('hub.challenge');
    if (!token || !challenge || url.searchParams.get('hub.mode') !== 'subscribe' ||
        !sameText(url.searchParams.get('hub.verify_token') ?? '', token)) {
      return new Response(null, { status: 403 });
    }
    return new Response(challenge);
  }
  if (request.method !== 'POST') return new Response(null, { status: 405 });

  const secret = env.WA_META_APP_SECRET;
  const signature = /^sha256=([a-f0-9]{64})$/i.exec(request.headers.get('X-Hub-Signature-256') ?? '');
  if (!secret || !signature) return new Response(null, { status: 403 });
  // El cuerpo se lee con un tope antes de verificar la firma.
  const bytes = await readLimited(request, maxWebhookBytes);
  if (!bytes) return new Response(null, { status: 413 });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = Uint8Array.from(signature[1].match(/../g), byte => Number.parseInt(byte, 16));
  if (!await crypto.subtle.verify('HMAC', key, signed, bytes)) return new Response(null, { status: 403 });

  let event;
  try {
    event = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (event?.object !== 'whatsapp_business_account') return new Response(null, { status: 400 });
  const changes = (event.entry ?? []).flatMap(entry => entry.changes ?? []);
  const statuses = changes.flatMap(({ field, value }) =>
    field === 'messages' && value?.metadata?.phone_number_id === env.WA_SHIPMENT_PHONE_NUMBER_ID
      ? value.statuses ?? [] : []);
  const receipts = statuses.filter(status => typeof status.id === 'string' && status.id.startsWith('wamid.') &&
    ['delivered', 'read', 'failed'].includes(status.status));
  if (receipts.length) {
    await env.DB.batch(receipts.map(status => env.DB.prepare(`
      INSERT INTO entregas_aviso_whatsapp (meta_id, estado) VALUES (?, ?)
      ON CONFLICT (meta_id) DO UPDATE SET estado = excluded.estado
      WHERE entregas_aviso_whatsapp.estado <> 'entregado'
    `).bind(status.id, status.status === 'failed' ? 'fallo_entrega' : 'entregado')));
  }
  return new Response(null, { status: 200 });
}

export default {
  fetch: receiveWebhook,
  async scheduled(_event, env) {
    if (env.WA_SHIPMENT_ENABLED !== 'true') return;
    await processNotices(env);
  },
};
