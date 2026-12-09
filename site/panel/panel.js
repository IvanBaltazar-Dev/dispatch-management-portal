import { exportShalom } from './shalom-export.js';
import { createPackagePreview } from './paquete-3d.js';
import { createBatchEditor } from './lote.js';
import { createShalomReview } from './revision-shalom.js';
import { createPackageList, fillEmptyMeasures, showPackageMeasures as measureUnits } from './bultos.js';
import { declarationForEditing, hasDeclarations, packagesOf } from './preparacion.js';
import { tipoDocumento } from '../documento-destinatario.js';

const byId = id => document.getElementById(id);
const login = byId('login');
const loginSubmit = byId('ingresar');
const password = byId('clave');
const showPassword = byId('ver-clave');
const logout = byId('salir');
const panel = byId('panel');
const topbar = byId('barra-panel');
const ordersTable = byId('filas');
const all = byId('marcar-todos');
const form = byId('datos-envio');
const dialog = byId('preparacion');
const declaration = byId('declaracion');
const declarationCaption = byId('declaracion-vista');
const orderAddress = byId('pedido-direccion-desplegable');
const compactOrderDetails = matchMedia('(max-width: 36rem)');
const exportButton = byId('exportar');
const batchActions = byId('acciones-lote');
const selectedCount = byId('cantidad-seleccionada');
const selectedLabel = byId('texto-seleccion');
const prepareBatch = byId('preparar-lote');
const sendBatch = byId('enviar-lote');
const notifyBatch = byId('notificar-lote');
const deleteBatch = byId('eliminar-lote');
const clearBatch = byId('limpiar-lote');
const maxBatchOrders = 100;
const ordersPerLoad = 25;
const editorSave = byId('guardar');
const editorCancel = byId('cancelar');
const editorClose = byId('cerrar-preparacion');
const search = byId('buscar-pedido');
const regionFilter = byId('filtro-departamento');
const channelFilter = byId('filtro-canal');
const modalityFilter = byId('filtro-modalidad');
const channelLabels = { tiktok: 'TikTok', compra_web: 'Compra web', formulario: 'Formulario de despacho' };
// En la etiqueta de la fila el logo ya identifica el origen: «Formulario» basta y cabe en una línea.
const channelChips = { ...channelLabels, formulario: 'Formulario' };
const stageButtons = [...byId('filtro-etapa').querySelectorAll('button')];
const dateButtons = [...byId('filtro-fecha').querySelectorAll('button')];
const dateRange = byId('filtro-rango');
const dateFrom = byId('fecha-desde');
const dateTo = byId('fecha-hasta');
const rangeToggle = byId('abrir-rango');
const rangeSummary = byId('rango-aplicado');
const clearDate = byId('limpiar-fecha');
const refresh = byId('actualizar');
const results = byId('resultados-pedidos');
const feed = byId('pie-pedidos');
const feedStatus = byId('conteo-pedidos');
const retryOrders = byId('reintentar-pedidos');
const shipmentDialog = byId('confirmar-despacho');
const shipmentSave = byId('guardar-despacho');
const shipmentCancel = byId('cancelar-despacho');
const filtersToggle = byId('mostrar-filtros');
const manualBatch = byId('confirmar-lote');
const manualDialog = byId('avisos-manuales');
const manualList = byId('lista-avisos');
const manualProgress = byId('progreso-avisos');
const ordersCard = document.querySelector('.orders-card');
const deletionDialog = byId('confirmar-eliminacion');
const deletionSave = byId('guardar-eliminacion');
const deletionCancel = byId('cancelar-eliminacion');
const stages = [['recibido', 'Recibido'], ['preparado', 'Preparado'], ['enviado', 'Enviado']];
const noticeLabels = new Map([
  ['pendiente', 'Aviso pendiente'],
  ['procesando', 'Enviando aviso'],
  ['aceptado', 'Aviso aceptado por Meta'],
  ['entregado', 'Aviso entregado'],
  ['fallo_entrega', 'Aviso no entregado'],
  ['error', 'No se pudo enviar el aviso'],
  ['incierto', 'Envío del aviso sin confirmar'],
]);
// Estados en los que el Worker todavía puede cambiar el aviso.
const activeNotices = new Set(['pendiente', 'procesando']);
const resendableNotices = new Set(['error', 'incierto', 'fallo_entrega']);
// Causas de Meta traducidas para el operador.
const noticeCauses = new Map([
  ['meta_190', 'venció el acceso a WhatsApp, renueva el token'],
  ['meta_132001', 'la plantilla no existe o no está aprobada'],
  ['meta_132000', 'la plantilla no coincide con los datos enviados'],
  ['meta_131026', 'el número no puede recibir mensajes de WhatsApp'],
  ['meta_131049', 'Meta limitó este aviso para cuidar al cliente'],
  ['meta_131056', 'demasiados mensajes seguidos a este número'],
  ['meta_130429', 'se superó el límite de envíos por segundo'],
  ['sin_confirmacion', 'Meta no confirmó el envío, revisa el chat antes de reenviar'],
]);
const noticeCause = code => !code ? '' : noticeCauses.get(code) ??
  (code.startsWith('http_') ? `Meta respondió con el error ${code.slice(5)}` : `código ${code.replace(/^meta_/, '')}`);
const noticePollSeconds = 5;
const requestSeconds = 20;
const maxNoticePolls = 36;
const measureKeys = ['alto', 'ancho', 'largo', 'peso'];
const customMeasurePanel = byId('medidas-personalizadas');
const customMeasures = measureKeys.map(byId);
const drawPackage = createPackagePreview(byId('caja-3d'));
const batchEditor = createBatchEditor(saveBatch);
const exportReview = createShalomReview(downloadReviewedExcel);
const selected = new Map();
const orders = new Map();
// Fechas legibles: «6 dic. · 9:19 a. m.»; el año solo aparece si no es el actual.
const limaDay = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', timeZone: 'America/Lima' });
const limaDayYear = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Lima' });
const limaYear = new Intl.DateTimeFormat('es-PE', { year: 'numeric', timeZone: 'America/Lima' });
const limaTime = new Intl.DateTimeFormat('es-PE', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Lima' });
const readableDate = date => `${(limaYear.format(date) === limaYear.format(new Date()) ? limaDay : limaDayYear).format(date)} · ${limaTime.format(date)}`;
const rangeDate = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'UTC' });
const fileDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' });
const measureFormat = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 2 });
let catalog;
let activeFilters;
let nextCursor = null;
let listRequest;
let loadFailure;
let draft;
let loading = false;
let exporting = false;
let filterStage = '';
let filterDate = { period: '' };
let filterTimer;
let shipment;
let deletionCodes = [];
let extraPackages;
let shipmentPackages;
let noticesEnabled = false;
let noticePoll;
let shipmentText = '';

const hasPackage = order => Boolean(order.shalom_mercaderia && order.shalom_cantidad);
const isReady = order => hasPackage(order) && !order.despachado_en;
const isAerial = order => order.via_shalom === 'aereo';
const hasExcelDestination = order => isReady(order) && order.shalom_exportable === true;
const isExportable = order => hasExcelDestination(order) && hasDeclarations(order, catalog);
const canPrepare = order => !order.despachado_en;
const canNotify = order => noticesEnabled && order.aviso_automatico_disponible;
// Se reenvía el aviso automático solo si nunca salió o si falló: no se repite a quien ya lo recibió.
const canRenotify = order => canNotify(order) && order.despachado_en &&
  (!order.aviso_whatsapp || resendableNotices.has(order.aviso_whatsapp));
const canRetryNotice = order => noticesEnabled && order.aviso_whatsapp === 'error' && !order.whatsapp_preparado_en;
// El aviso manual abre el chat del cliente; solo se espera si el aviso automático se está enviando.
const canManualNotice = order => Boolean(shipmentText && order.despachado_en) && !activeNotices.has(order.aviso_whatsapp);
const needsNotice = order => order.despachado_en && !order.whatsapp_preparado_en && !order.aviso_whatsapp;
const orderStage = order => order.despachado_en ? 'enviado' : hasPackage(order) ? 'preparado' : 'recibido';
const hasFilter = () => Boolean(search.value.trim() || regionFilter.value || channelFilter.value || modalityFilter.value || filterStage || filterDate.period);

if (window.location.protocol === 'https:') {
  byId('seguridad').textContent = 'Acceso privado · Conexión cifrada';
}

function setPasswordVisible(visible) {
  password.type = visible ? 'text' : 'password';
  showPassword.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
  showPassword.querySelector('.icon').classList.toggle('eye-off-icon', visible);
}
showPassword.addEventListener('click', () => setPasswordVisible(password.type === 'password'));

// Avisa si Bloq Mayús está activado mientras se escribe la contraseña.
const capsHint = byId('aviso-mayusculas');
const updateCapsHint = event => { if (event.getModifierState) capsHint.hidden = !event.getModifierState('CapsLock'); };
password.addEventListener('keydown', updateCapsHint);
password.addEventListener('keyup', updateCapsHint);
password.addEventListener('blur', () => { capsHint.hidden = true; });

// Saludo según la hora de Lima.
const limaHour = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Lima' });
function greetLogin() {
  const hour = Number(limaHour.format(new Date()));
  const greeting = hour >= 5 && hour < 12 ? 'Buenos días' : hour >= 12 && hour < 19 ? 'Buenas tardes' : 'Buenas noches';
  byId('saludo-login').textContent = greeting;
}
greetLogin();

// Movimiento del acceso: la escena se inclina con el mouse y la hora de Lima corre en vivo.
const loginShell = byId('acceso');
const limaClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'America/Lima' });
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let loginClockTimer;
let tiltFrame;
function tickLoginClock() {
  const [hours, minutes, seconds] = limaClock.format(new Date()).split(':');
  byId('reloj-login').textContent = `${hours}:${minutes}`;
  byId('reloj-segundos').textContent = `:${seconds}`;
  byId('reloj-barra').textContent = `${hours}:${minutes}:${seconds}`;
}
// Estado de la conexión en la barra del acceso.
function updateNetworkStatus() {
  const online = navigator.onLine !== false;
  byId('estado-red').dataset.online = String(online);
  byId('texto-red').textContent = online ? 'Conectado' : 'Sin conexión';
}
updateNetworkStatus();
window.addEventListener('online', updateNetworkStatus);
window.addEventListener('offline', updateNetworkStatus);
function startLoginMotion() {
  tickLoginClock();
  clearInterval(loginClockTimer);
  loginClockTimer = setInterval(tickLoginClock, 1000);
}
function stopLoginMotion() {
  clearInterval(loginClockTimer);
  loginClockTimer = undefined;
  loginShell.style.removeProperty('--tilt-x');
  loginShell.style.removeProperty('--tilt-y');
}
loginShell.addEventListener('pointermove', event => {
  if (!finePointer.matches || reducedMotion.matches || tiltFrame) return;
  const { clientX, clientY } = event;
  tiltFrame = requestAnimationFrame(() => {
    tiltFrame = undefined;
    const x = clientX / window.innerWidth - 0.5;
    const y = clientY / window.innerHeight - 0.5;
    loginShell.style.setProperty('--tilt-x', `${(-y * 6).toFixed(2)}deg`);
    loginShell.style.setProperty('--tilt-y', `${(x * 9).toFixed(2)}deg`);
  });
});
loginShell.addEventListener('pointerleave', () => {
  loginShell.style.removeProperty('--tilt-x');
  loginShell.style.removeProperty('--tilt-y');
});

function status(id, message = '', error = false) {
  const text = byId(id);
  text.textContent = message;
  text.classList.toggle('error', error);
  text.hidden = !message;
}

// Todas las peticiones del panel tienen un tiempo máximo y devuelven errores en español,
// también cuando falla la red o Cloudflare responde con una página en lugar de JSON.
async function api(path, options = {}) {
  const { signal, ...settings } = options;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, requestSeconds * 1000);
  signal?.addEventListener('abort', cancel, { once: true });
  const request = { cache: 'no-store', ...settings, signal: controller.signal };
  if (request.body) request.headers = { 'Content-Type': 'application/json' };
  let response;
  let data = null;
  try {
    response = await fetch(`/api/panel/${path}`, request);
    data = await response.json().catch(() => null);
  } catch {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  if (!response || (controller.signal.aborted && !data)) {
    throw new Error(controller.signal.aborted
      ? 'El panel tardó demasiado en responder. Revisa tu conexión y vuelve a intentarlo.'
      : 'No hay conexión con el panel. Revisa tu internet y vuelve a intentarlo.');
  }
  if (response.ok && data) return data;
  const message = typeof data?.error === 'string' && data.error ? data.error
    : response.status === 429 ? 'Hay demasiadas solicitudes. Espera un momento y vuelve a intentarlo.'
    : response.ok ? 'El panel recibió una respuesta incompleta. Vuelve a intentarlo.'
    : `El servidor no pudo responder (error ${response.status}). Vuelve a intentarlo en un momento.`;
  throw Object.assign(new Error(message), { status: response.status });
}

function setLogin(message = '') {
  listRequest?.abort();
  listRequest = undefined;
  loadFailure = undefined;
  loading = false;
  refresh.disabled = false;
  refresh.setAttribute('aria-busy', 'false');
  results.setAttribute('aria-busy', 'false');
  draft = undefined;
  form.reset();
  if (dialog.open) dialog.close();
  if (shipmentDialog.open) shipmentDialog.close();
  if (deletionDialog.open) deletionDialog.close();
  if (manualDialog.open) manualDialog.close();
  batchEditor.close();
  exportReview.close();
  clearOrders();
  clearTimeout(filterTimer);
  filterTimer = undefined;
  search.value = '';
  regionFilter.value = '';
  channelFilter.value = '';
  modalityFilter.value = '';
  filterStage = '';
  resetDateFilter();
  updateFilterControls();
  status('estado-panel');
  status('estado-inicial');
  status('error-login', message, true);
  panel.hidden = true;
  topbar.hidden = true;
  greetLogin();
  document.body.classList.add('en-acceso');
  byId('acceso').hidden = false;
  startLoginMotion();
  updateFeed();
  updateSelection();
}

function optionsFor(list, values) {
  list.append(...values.map(value => new Option(value, value)));
}

async function loadCatalog() {
  if (catalog) return;
  const response = await fetch('/panel/shalom-catalogo.json', { cache: 'no-cache' }).catch(() => null);
  if (!response?.ok) throw new Error('No se pudo cargar el catálogo de Shalom Pro. Revisa tu conexión y vuelve a intentarlo.');
  catalog = await response.json();
  optionsFor(byId('mercaderia'), catalog.mercaderias);
  optionsFor(declaration, catalog.declaraciones);
}

function updateSelection() {
  all.disabled = loading || !orders.size;
  all.checked = orders.size > 0 && selected.size === orders.size;
  all.indeterminate = selected.size > 0 && !all.checked;
  const selection = [...selected.values()];
  const ready = selection.filter(isReady).length;
  const editable = selection.filter(canPrepare).length;
  if (selectedCount.textContent !== String(selected.size)) {
    selectedCount.textContent = selected.size;
    selectedLabel.textContent = selected.size === 1 ? 'seleccionado' : 'seleccionados';
  }
  batchActions.hidden = !selected.size;
  clearBatch.disabled = loading;
  deleteBatch.disabled = loading;
  deleteBatch.textContent = `Eliminar seleccionados (${selected.size})`;
  prepareBatch.hidden = !editable;
  prepareBatch.disabled = loading;
  prepareBatch.querySelector('span').textContent = `${ready ? 'Editar preparación' : 'Preparar'} (${editable})`;
  sendBatch.hidden = !ready;
  sendBatch.disabled = loading;
  sendBatch.querySelector('span').textContent = `Marcar enviados (${ready})`;
  const manual = selection.filter(canManualNotice).length;
  manualBatch.hidden = !manual;
  manualBatch.disabled = loading;
  manualBatch.querySelector('span').textContent = `Reconfirmar envío (${manual})`;
  const renotifiable = selection.filter(canRenotify).length;
  notifyBatch.hidden = !renotifiable;
  notifyBatch.disabled = loading;
  notifyBatch.querySelector('span').textContent = `Notificar por WhatsApp (${renotifiable})`;
  const eligible = selection.filter(isExportable);
  const exportable = eligible.length;
  const aerial = eligible.filter(isAerial).length;
  const withinTemplate = selection.filter(hasExcelDestination).length;
  const outsideTemplate = ready - withinTemplate;
  const missingDeclarations = withinTemplate - exportable;
  exportButton.hidden = !exportable;
  exportButton.disabled = exporting || loading || !exportable;
  exportButton.querySelector('span').textContent = `Exportar Excel (${exportable})`;
  const note = byId('lote-excluido-excel');
  const messages = [];
  if (aerial) messages.push(aerial === 1
    ? '1 pedido aéreo se incluye en el Excel. Cambia su destino a «- AEREO» en Shalom Pro.'
    : `${aerial} pedidos aéreos se incluyen en el Excel. Cambia sus destinos a «- AEREO» en Shalom Pro.`);
  if (outsideTemplate) messages.push(outsideTemplate === 1
    ? '1 pedido tiene un destino fuera del formato masivo.'
    : `${outsideTemplate} pedidos tienen destinos fuera del formato masivo.`);
  if (missingDeclarations) messages.push(missingDeclarations === 1
    ? 'Completa la declaración jurada de 1 pedido para incluirlo en el Excel.'
    : `Completa la declaración jurada de ${missingDeclarations} pedidos para incluirlos en el Excel.`);
  note.hidden = !messages.length;
  note.textContent = messages.join(' ');
}

function updateFilterControls() {
  for (const button of stageButtons) button.setAttribute('aria-pressed', String(button.dataset.stage === filterStage));
  for (const button of dateButtons) button.setAttribute('aria-pressed', String(button.dataset.period === filterDate.period));
  rangeSummary.hidden = filterDate.period !== 'rango' || !dateRange.hidden;
  clearDate.hidden = !filterDate.period;
  if (filterDate.period === 'rango') {
    rangeSummary.textContent = rangeDate.formatRange(new Date(filterDate.from), new Date(filterDate.to));
  }
  byId('limpiar-filtros').hidden = !hasFilter();
  ordersCard.classList.toggle('has-filters', hasFilter());
  const secondary = [regionFilter.value, channelFilter.value, modalityFilter.value, filterDate.period].filter(Boolean).length;
  filtersToggle.textContent = secondary ? `Filtros (${secondary})` : 'Filtros';
}

filtersToggle.addEventListener('click', () => {
  const open = !ordersCard.classList.contains('filters-open');
  ordersCard.classList.toggle('filters-open', open);
  filtersToggle.setAttribute('aria-expanded', String(open));
});

function showDateRange(open) {
  dateRange.hidden = !open;
  rangeToggle.setAttribute('aria-expanded', String(open));
  rangeSummary.hidden = open || filterDate.period !== 'rango';
}

function resetDateFilter() {
  filterDate = { period: '' };
  dateRange.reset();
  dateTo.setCustomValidity('');
  showDateRange(false);
}

function applyFilters() {
  clearTimeout(filterTimer);
  filterTimer = undefined;
  void loadOrders(null, 'filter');
}

// Fecha con su etiqueta, para que se sepa qué marca: «Registrado» bajo el pedido y «Enviado el» bajo las etapas.
function dateCaption(className, label, value, icon) {
  const caption = document.createElement('small');
  caption.className = className;
  const name = document.createElement('span');
  name.className = 'date-label';
  name.textContent = label;
  const time = document.createElement('time');
  const date = new Date(value);
  time.dateTime = date.toISOString();
  time.textContent = readableDate(date);
  caption.title = `${label} ${time.textContent}`;
  if (icon) {
    const mark = document.createElement('i');
    mark.className = `icon ${icon}`;
    mark.setAttribute('aria-hidden', 'true');
    caption.append(mark);
  }
  caption.append(name, ' ', time);
  return caption;
}

function textCell(row, text, detail) {
  const cell = row.insertCell();
  cell.setAttribute('role', 'cell');
  cell.textContent = text;
  if (detail) {
    const caption = document.createElement('small');
    caption.textContent = detail;
    cell.append(caption);
  }
  return cell;
}

function phoneLabel(phone) {
  return `Cel. ${phone?.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3') || '—'}`;
}

// Los tres pasos siempre a la vista, en orden: los hechos con ✓, el actual en color y los que faltan con su número.
// Así se entiende el proceso sin leyendas ni manual.
function timeline(order) {
  const stage = orderStage(order);
  const current = stages.findIndex(([key]) => key === stage);
  const list = document.createElement('ol');
  list.className = 'order-steps';
  list.dataset.stage = stage;
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', `Etapas del pedido: paso ${current + 1} de ${stages.length}`);
  stages.forEach(([, label], index) => {
    const item = document.createElement('li');
    const marker = document.createElement('i');
    marker.setAttribute('aria-hidden', 'true');
    if (index < current) item.className = 'complete';
    else if (index === current) {
      item.className = 'current';
      item.setAttribute('aria-current', 'step');
    } else marker.textContent = String(index + 1);
    const text = document.createElement('span');
    text.textContent = label;
    item.append(marker, text);
    list.append(item);
  });
  return list;
}

function orderButton(label, order, onClick, appearance) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button ${appearance}`;
  button.textContent = label;
  button.setAttribute('aria-label', `${label} ${order.numero_pedido ?? order.codigo}`);
  button.addEventListener('click', event => onClick(order, event));
  return button;
}

function cardField(cell, field, icon, label) {
  cell.className = field;
  const caption = document.createElement('span');
  caption.className = 'mobile-card-label';
  const tile = document.createElement('span');
  tile.className = 'field-tile';
  const marker = document.createElement('i');
  marker.className = `icon ${icon}-icon`;
  marker.setAttribute('aria-hidden', 'true');
  tile.append(marker);
  caption.append(tile, label);
  cell.prepend(caption);
}

function renderOrder(order) {
  const row = document.createElement('tr');
  row.id = order.codigo;
  row.dataset.estado = orderStage(order);
  if (isAerial(order)) row.dataset.via = 'aereo';
  row.setAttribute('role', 'row');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', `Seleccionar ${order.numero_pedido ?? order.codigo}`);
  checkbox.checked = selected.has(order.codigo);
  checkbox.addEventListener('change', () => {
    if (loading) {
      checkbox.checked = selected.has(order.codigo);
      return;
    }
    if (checkbox.checked) selected.set(order.codigo, order);
    else selected.delete(order.codigo);
    status('error-seleccion');
    updateSelection();
  });
  const selectionCell = textCell(row, '');
  selectionCell.className = 'cell-select';
  selectionCell.append(checkbox);
  const orderCell = textCell(row, '');
  orderCell.className = 'order-code';
  const number = document.createElement('span');
  number.className = 'order-number';
  number.textContent = order.numero_pedido ?? order.codigo;
  orderCell.append(number, dateCaption('order-date', 'Registrado el', order.creado_en, 'calendar-icon'));
  const channel = document.createElement('span');
  channel.className = 'order-channel';
  channel.dataset.canal = order.canal;
  channel.textContent = channelChips[order.canal];
  channel.title = channelLabels[order.canal];
  orderCell.append(channel);
  const recipient = textCell(row, order.nombre);
  const recipientDetails = document.createElement('small');
  for (const value of [`${tipoDocumento(order.dni)} ${order.dni}`, phoneLabel(order.celular)]) {
    const detail = document.createElement('span');
    detail.textContent = value;
    recipientDetails.append(detail);
  }
  recipient.append(recipientDetails);
  cardField(recipient, 'recipient', 'person', 'Destinatario');
  const destination = textCell(row, order.agencia, order.shalom_ubicacion || order.departamento);
  cardField(destination, 'destination', 'pin', 'Destino');
  const badge = document.createElement('span');
  badge.className = 'order-modality';
  badge.dataset.via = isAerial(order) ? 'aereo' : 'terrestre';
  badge.textContent = isAerial(order) ? 'Aéreo' : 'Terrestre';
  destination.append(badge);
  const bundles = packagesOf(order);
  const units = bundles.reduce((total, bundle) => total + bundle.cantidad, 0);
  const sizes = new Set(bundles.map(bundle => bundle.mercaderia));
  const size = sizes.size > 1 ? `${sizes.size} tamaños` : order.shalom_mercaderia || 'Sin preparar';
  const packageDetail = units ? `${units} ${units === 1 ? 'bulto' : 'bultos'}` : '';
  const merchandise = textCell(row, size, packageDetail);
  if (hasDeclarations(order, catalog)) {
    const labels = [...new Set(bundles.map(bundle => bundle.declaracion))];
    const caption = document.createElement('small');
    caption.textContent = labels.length === 1
      ? labels[0].replace(/ \(USO PERSONAL\)$/, '')
      : `${labels.length} categorías declaradas`;
    caption.title = labels.join('\n');
    caption.className = 'merch-declaration';
    merchandise.append(caption);
  } else if (units && !order.despachado_en) {
    const caption = document.createElement('small');
    caption.className = 'merch-declaration';
    caption.dataset.pendiente = '';
    caption.textContent = 'Declaración pendiente';
    merchandise.append(caption);
  }
  cardField(merchandise, 'merchandise', 'box', 'Mercadería');
  const state = textCell(row, '');
  state.className = 'preparation';
  state.append(timeline(order));
  if (!order.shalom_destino && !order.despachado_en) {
    const warning = document.createElement('small');
    warning.className = 'destination-warning';
    warning.textContent = 'Revisar destino';
    state.append(warning);
  }
  if (order.despachado_en) state.append(dateCaption('sent-date', 'Enviado el', order.despachado_en, 'check-icon'));
  // Pasar por «Confirmar envío» ya es la confirmación: solo se informa el aviso automático (cuando esté activo),
  // porque ese estado sí lo reporta Meta.
  if (noticeLabels.has(order.aviso_whatsapp) && !order.whatsapp_preparado_en) {
    const notice = document.createElement('small');
    const cause = noticeCause(order.error_aviso);
    notice.className = 'notice-state';
    if (order.aviso_whatsapp === 'entregado') notice.dataset.tono = 'listo';
    else if (resendableNotices.has(order.aviso_whatsapp)) notice.dataset.tono = 'error';
    notice.textContent = `WhatsApp · ${noticeLabels.get(order.aviso_whatsapp)}${cause ? `: ${cause}` : ''}`;
    state.append(notice);
  }
  const action = textCell(row, '');
  action.className = 'order-action';
  const actions = document.createElement('div');
  actions.className = 'row-actions';
  // Cada fila muestra solo la acción siguiente; lo demás va en «Más acciones», y «Eliminar» siempre queda ahí,
  // separado y con confirmación, para que no se toque por error al preparar.
  const more = [];
  if (order.despachado_en) {
    actions.append(orderButton('Ver pedido', order, editOrder, 'view-action'));
    if (!activeNotices.has(order.aviso_whatsapp)) actions.append(orderButton('Reconfirmar envío', order, confirmShipment, 'notice-action'));
    if (canRetryNotice(order)) more.push({ label: 'Reintentar aviso', run: retryNotice });
  } else if (isReady(order)) {
    actions.append(orderButton('Marcar enviado', order, confirmShipment, 'dispatch-action'));
    actions.append(orderButton('Editar', order, editOrder, 'view-action'));
  } else {
    actions.append(orderButton('Preparar', order, editOrder, 'prepare-action'));
  }
  // Un pedido enviado ya es parte de la gestión comercial: solo se elimina seleccionándolo a propósito.
  if (!order.despachado_en) more.push({ label: 'Eliminar pedido', run: target => confirmDeletion([target]), danger: true });
  if (more.length) actions.append(rowMenu(order, more));
  action.append(actions);
  return row;
}

// Menú «Más acciones» de cada fila. Solo uno abierto a la vez; se cierra con Escape, al tocar fuera o al elegir.
let openMenu = null;

function closeRowMenu(returnFocus = false) {
  if (!openMenu) return;
  const { trigger, list } = openMenu;
  openMenu = null;
  list.hidden = true;
  list.classList.remove('opens-up');
  trigger.setAttribute('aria-expanded', 'false');
  if (returnFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
}

function rowMenu(order, items) {
  const reference = order.numero_pedido ?? order.codigo;
  const wrapper = document.createElement('div');
  wrapper.className = 'row-menu';
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'icon-button row-menu-trigger';
  trigger.title = 'Más acciones';
  trigger.setAttribute('aria-label', `Más acciones para ${reference}`);
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  const dots = document.createElement('i');
  dots.className = 'icon dots-icon';
  dots.setAttribute('aria-hidden', 'true');
  trigger.append(dots);
  const list = document.createElement('div');
  list.className = 'row-menu-list';
  list.id = `menu-${order.codigo}`;
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', `Acciones para ${reference}`);
  list.hidden = true;
  trigger.setAttribute('aria-controls', list.id);
  items.forEach((item, index) => {
    if (item.danger && index > 0) {
      const separator = document.createElement('div');
      separator.setAttribute('role', 'separator');
      list.append(separator);
    }
    const option = document.createElement('button');
    option.type = 'button';
    option.tabIndex = -1;
    option.setAttribute('role', 'menuitem');
    if (item.danger) {
      option.className = 'danger-item';
      option.setAttribute('aria-haspopup', 'dialog');
    }
    option.textContent = item.label;
    option.addEventListener('click', event => {
      closeRowMenu();
      item.run(order, event);
    });
    list.append(option);
  });
  const options = () => [...list.querySelectorAll('[role="menuitem"]')];
  const open = focusLast => {
    closeRowMenu();
    list.hidden = false;
    // Si no cabe debajo (últimas filas o barra del lote), se abre hacia arriba.
    const space = window.innerHeight - trigger.getBoundingClientRect().bottom;
    list.classList.toggle('opens-up', space < list.offsetHeight + 96);
    trigger.setAttribute('aria-expanded', 'true');
    openMenu = { trigger, list };
    const choices = options();
    choices[focusLast ? choices.length - 1 : 0].focus({ preventScroll: true });
  };
  trigger.addEventListener('click', () => {
    if (openMenu?.trigger === trigger) closeRowMenu();
    else open(false);
  });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open(event.key === 'ArrowUp');
  });
  list.addEventListener('keydown', event => {
    const choices = options();
    const index = choices.indexOf(document.activeElement);
    const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: choices.length - 1 };
    if (event.key in moves) {
      event.preventDefault();
      choices[(moves[event.key] + choices.length) % choices.length].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeRowMenu(true);
    } else if (event.key === 'Tab') {
      closeRowMenu();
    }
  });
  wrapper.append(trigger, list);
  return wrapper;
}

document.addEventListener('pointerdown', event => {
  if (openMenu && !openMenu.list.parentElement.contains(event.target)) closeRowMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && openMenu) closeRowMenu(true);
});

function clearOrders() {
  orders.clear();
  nextCursor = null;
  selected.clear();
  ordersTable.replaceChildren();
  status('error-seleccion');
}

function appendOrders(batch) {
  const rows = document.createDocumentFragment();
  for (const order of batch) {
    if (orders.has(order.codigo)) continue;
    orders.set(order.codigo, order);
    rows.append(renderOrder(order));
  }
  ordersTable.append(rows);
}

function updateFeed() {
  const count = orders.size;
  const busy = Boolean(listRequest);
  const visible = count > 0 || busy || Boolean(nextCursor || loadFailure);
  byId('sin-pedidos').hidden = visible;
  results.hidden = !visible;
  if (!visible) {
    byId('sin-pedidos-titulo').textContent = hasFilter() ? 'Sin resultados' : 'Aún no hay pedidos';
    byId('sin-pedidos-texto').textContent = hasFilter() ? 'Prueba con otros filtros.' :
      'Los pedidos aparecerán aquí cuando el cliente complete el formulario.';
  }
  feed.hidden = !visible;
  retryOrders.hidden = !loadFailure;
  const countText = count === 1 ? '1 pedido' : `${count} pedidos`;
  const message = busy ? (loading ? 'Cargando pedidos…' : 'Cargando más pedidos…') :
    loadFailure ? loadFailure.message : nextCursor ? `${countText} cargados` : countText;
  if (feedStatus.textContent !== message) feedStatus.textContent = message;
  feed.dataset.loading = String(busy);
  if (!panel.hidden && nextCursor && !busy && !loadFailure && !filterTimer) {
    ordersObserver.observe(feed);
  } else {
    ordersObserver.unobserve(feed);
  }
}

function orderFilters() {
  const params = new URLSearchParams({ por_pagina: ordersPerLoad });
  if (search.value.trim()) params.set('buscar', search.value.trim());
  if (regionFilter.value) params.set('departamento', regionFilter.value);
  if (channelFilter.value) params.set('canal', channelFilter.value);
  if (modalityFilter.value) params.set('via_shalom', modalityFilter.value);
  if (filterStage) params.set('estado', filterStage);
  if (filterDate.period) params.set('periodo', filterDate.period);
  if (filterDate.period === 'rango') {
    params.set('desde', filterDate.from);
    params.set('hasta', filterDate.to);
  }
  return params;
}

async function loadOrders(target = null, change = '') {
  if (target && (listRequest || filterTimer)) return;
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loadFailure = undefined;
  loading = !target;
  if (change === 'filter') clearOrders();
  if (!target) {
    status('estado-panel');
    refresh.disabled = true;
    refresh.setAttribute('aria-busy', String(change === 'refresh'));
    logout.disabled = true;
  }
  results.setAttribute('aria-busy', 'true');
  updateFeed();
  updateSelection();

  const params = target ? new URLSearchParams(activeFilters) : orderFilters();
  if (target) params.set('antes', target);
  try {
    const data = await api(`pedidos?${params}`, { signal: request.signal });
    await loadCatalog();
    if (listRequest !== request) return;
    if (regionFilter.options.length === 1) optionsFor(regionFilter, data.departamentos);
    if (!target) {
      activeFilters = params;
      clearOrders();
    }
    nextCursor = data.siguiente === target ? null : data.siguiente;
    noticesEnabled = data.avisos_whatsapp_habilitados === true;
    if (typeof data.mensaje_despacho === 'string') shipmentText = data.mensaje_despacho;
    appendOrders(data.pedidos);
    status('estado-inicial');
    byId('acceso').hidden = true;
    document.body.classList.remove('en-acceso');
    stopLoginMotion();
    topbar.hidden = false;
    panel.hidden = false;
  } catch (error) {
    if (listRequest !== request) return;
    if (error.status === 401) setLogin();
    else if (panel.hidden) setLogin(error.message);
    else loadFailure = { target, change, message: target ? 'No pudimos cargar más pedidos.' : 'No pudimos cargar los pedidos.' };
  } finally {
    if (listRequest === request) {
      listRequest = undefined;
      loading = false;
      if (!target) {
        refresh.disabled = false;
        refresh.setAttribute('aria-busy', 'false');
        logout.disabled = exporting;
      }
      results.setAttribute('aria-busy', 'false');
      updateFeed();
      updateSelection();
    }
  }
}

function showMeasures() {
  const preset = catalog.medidas[form.elements.mercaderia.value];
  const values = form.elements.modo.value === 'personalizado'
    ? customMeasures.map(field => field.valueAsNumber)
    : preset ? measureUnits(preset) : [];
  measureKeys.forEach((key, index) => {
    const value = values[index];
    const valid = Number.isFinite(value) && (index === 3 ? value >= 0 : value > 0);
    const unit = index < 3 ? 'cm' : 'kg';
    byId(`vista-${key}`).textContent = valid ? `${measureFormat.format(value)} ${unit}` : '—';
  });
  drawPackage(values.length ? values : null);
}

function updateMeasurePreset() {
  if (!customMeasurePanel.hidden) {
    fillEmptyMeasures(customMeasures, catalog.medidas[form.elements.mercaderia.value]);
  }
  showMeasures();
}

function switchMeasureMode() {
  const custom = form.elements.modo.value === 'personalizado';
  customMeasurePanel.hidden = !custom;
  customMeasures.forEach(field => { field.disabled = !custom || Boolean(draft?.despachado_en); });
  byId('etiqueta-mercaderia').textContent = custom ? 'Tipo de mercadería en Shalom' : 'Tamaño de Shalom';
  form.elements.mercaderia.options[0].textContent = custom ? 'Selecciona un tipo de mercadería' : 'Selecciona un tamaño';
  updateMeasurePreset();
}

function showDeclaration() {
  declarationCaption.hidden = !declaration.value;
  declarationCaption.textContent = declaration.value;
}

function editOrder(order) {
  if (loading) return;
  draft = order;
  const sent = Boolean(order.despachado_en);
  dialog.dataset.vista = sent ? 'consultar' : 'preparar';
  byId('pedido-codigo').textContent = order.numero_pedido ?? order.codigo;
  byId('titulo-preparacion').textContent = sent ? 'Detalle del despacho' : hasPackage(order) ? 'Editar bulto' : 'Preparar bulto';
  byId('pedido-estado').replaceChildren(timeline(order));
  byId('pedido-agencia').textContent = `${order.agencia} · ${order.shalom_ubicacion || order.departamento}`;
  byId('pedido-direccion').textContent = order.direccion;
  orderAddress.open = !compactOrderDetails.matches;
  byId('pedido-destinatario').textContent = order.nombre;
  byId('pedido-documento').textContent = `${tipoDocumento(order.dni)} ${order.dni} · ${phoneLabel(order.celular)}`;
  const aerial = isAerial(order);
  const modality = byId('pedido-modalidad');
  modality.dataset.via = aerial ? 'aereo' : 'terrestre';
  modality.textContent = aerial ? 'Aéreo' : 'Terrestre';
  byId('pedido-registro-aereo').hidden = sent || !aerial;
  byId('pedido-destino-fuera-formato').hidden = sent || order.shalom_exportable;
  const [first, ...others] = packagesOf(order);
  form.elements.mercaderia.value = first?.mercaderia || '';
  declaration.value = sent ? first?.declaracion || '' : declarationForEditing(catalog, first);
  declaration.disabled = sent;
  declaration.options[0].textContent = sent ? 'Declaración jurada sin registrar' : 'Selecciona una categoría';
  showDeclaration();
  form.elements.cantidad.value = first?.cantidad ?? 1;
  byId('modo-medidas').disabled = sent;
  form.elements.mercaderia.disabled = sent;
  form.elements.cantidad.disabled = sent;
  editorSave.hidden = sent;
  editorCancel.textContent = sent ? 'Cerrar' : 'Cancelar';
  const measures = first?.medidas;
  form.elements.modo.value = measures ? 'personalizado' : 'estandar';
  const customValues = measures ? measureUnits(measures) : [];
  customMeasures.forEach((field, index) => { field.value = customValues[index] ?? ''; });
  extraPackages?.dispose();
  extraPackages = createPackageList(byId('bultos-adicionales'), catalog, order.codigo);
  for (const bundle of others) extraPackages.add(bundle, { readOnly: sent });
  byId('agregar-bulto').hidden = sent;
  status('error-envio');
  switchMeasureMode();
  dialog.showModal();
}

function confirmShipment(order) {
  if (loading) return;
  shipment = order;
  const sent = Boolean(order.despachado_en);
  byId('codigo-despacho').textContent = order.numero_pedido ?? order.codigo;
  byId('titulo-despacho').textContent = sent ? 'Reconfirmar envío' : 'Marcar como enviado';
  byId('detalle-despacho').textContent = sent
    ? 'Se abrirá WhatsApp otra vez con el mensaje listo para enviar.'
    : 'Confirma que entregaste este pedido a Shalom. Se abrirá WhatsApp con el mensaje listo para enviar.';
  shipmentSave.textContent = sent ? 'Abrir WhatsApp' : 'Confirmar envío';
  status('error-despacho');
  shipmentPackages?.dispose();
  shipmentPackages = createPackageList(byId('bultos-despacho'), catalog, order.codigo);
  for (const bundle of packagesOf(order)) shipmentPackages.add(bundle, { readOnly: true });
  shipmentDialog.showModal();
}

function confirmDeletion(targets) {
  if (loading || filterTimer || !targets.length) return;
  if (targets.length > maxBatchOrders) {
    status('error-seleccion', `Selecciona hasta ${maxBatchOrders} pedidos para eliminar por vez.`, true);
    return;
  }
  deletionCodes = targets.map(order => order.codigo);
  const single = targets.length === 1;
  byId('resumen-eliminacion').textContent = single ? '1 pedido' : `${targets.length} pedidos seleccionados`;
  byId('titulo-eliminacion').textContent = single ? 'Eliminar pedido' : 'Eliminar pedidos';
  byId('detalle-eliminacion').textContent = single ? 'Este pedido se borrará del panel de forma permanente.' :
    'Estos pedidos se borrarán del panel de forma permanente.';
  byId('lista-eliminacion').replaceChildren(...targets.map(order => {
    const item = document.createElement('li');
    const code = document.createElement('strong');
    const details = document.createElement('span');
    const stage = stages.find(([key]) => key === orderStage(order))[1];
    code.textContent = order.numero_pedido ?? order.codigo;
    details.textContent = `${order.nombre} · ${stage}`;
    item.append(code, details);
    return item;
  }));
  deletionSave.textContent = single ? 'Eliminar pedido' : `Eliminar ${targets.length} pedidos`;
  status('error-eliminacion');
  deletionDialog.showModal();
}

function removeListedOrder(codigo) {
  orders.delete(codigo);
  selected.delete(codigo);
  byId(codigo)?.remove();
}

function updateOrders(pedidos) {
  for (const pedido of pedidos) {
    const previous = orders.get(pedido.codigo);
    if (!previous) continue;
    const row = byId(pedido.codigo);
    if (filterStage && orderStage(pedido) !== filterStage) {
      removeListedOrder(pedido.codigo);
      continue;
    }
    orders.set(pedido.codigo, pedido);
    if (selected.has(pedido.codigo)) selected.set(pedido.codigo, pedido);
    row.replaceWith(renderOrder(pedido));
  }
  status('error-seleccion');
  updateFeed();
  updateSelection();
}

function updateOrder(pedido) {
  updateOrders([pedido]);
  (byId(pedido.codigo)?.querySelector('.row-actions button') ?? search).focus({ preventScroll: true });
}

async function retryNotice(order, event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { pedido } = await api('aviso-whatsapp', { method: 'PATCH', body: JSON.stringify({ codigo: order.codigo }) });
    updateOrder(pedido);
    status('estado-panel', `Se programó un nuevo intento de WhatsApp para ${order.numero_pedido ?? order.codigo}.`);
  } catch (error) {
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    else status('estado-panel', error.message, true);
  } finally {
    button.disabled = false;
  }
}

function manualChat(order) {
  return `https://api.whatsapp.com/send?phone=51${order.celular}&text=${encodeURIComponent(shipmentText)}`;
}

function updateManualProgress() {
  const total = manualList.children.length;
  const opened = manualList.querySelectorAll('li[data-estado="abierto"]').length;
  manualProgress.textContent = `${opened} de ${total} ${total === 1 ? 'listo' : 'listos'}`;
}

async function recordManualNotice(codigo, item, state) {
  item.dataset.estado = 'abierto';
  state.classList.remove('error');
  state.textContent = 'Listo';
  updateManualProgress();
  [...manualList.children].find(next => next.dataset.estado !== 'abierto')?.querySelector('a').focus();
  try {
    const { pedido } = await api('despacho', { method: 'PATCH', body: JSON.stringify({ codigo }) });
    updateOrders([pedido]);
  } catch (error) {
    if (error.status === 401) return setLogin('La sesión venció. Vuelve a ingresar.');
    state.classList.add('error');
    state.textContent = `WhatsApp se abrió, pero el panel no registró la confirmación: ${error.message}`;
  }
}

function manualItem(order) {
  const item = document.createElement('li');
  const info = document.createElement('div');
  const title = document.createElement('strong');
  const reference = order.numero_pedido ?? order.codigo;
  title.textContent = `${reference} · ${order.nombre}`;
  const phone = document.createElement('small');
  phone.textContent = `Cel. ${order.celular.replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3')}`;
  const state = document.createElement('small');
  state.className = 'manual-notice-state';
  state.textContent = order.whatsapp_preparado_en ? '' : noticeLabels.get(order.aviso_whatsapp) ?? '';
  info.append(title, phone, state);
  const link = document.createElement('a');
  link.className = 'button whatsapp-open';
  link.href = manualChat(order);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Abrir WhatsApp';
  link.setAttribute('aria-label', `Abrir WhatsApp de ${reference}`);
  link.addEventListener('click', () => recordManualNotice(order.codigo, item, state));
  item.append(info, link);
  return item;
}

// Un enlace real por pedido: el navegador lo abre sin bloquearlo y en el celular abre la app de WhatsApp.
function openManualNotices(list) {
  if (!list.length || manualDialog.open) return;
  const pendingFirst = [...list].sort((first, second) => Number(!needsNotice(first)) - Number(!needsNotice(second)));
  manualList.replaceChildren(...pendingFirst.map(manualItem));
  byId('conteo-avisos').textContent = `${list.length} ${list.length === 1 ? 'pedido enviado' : 'pedidos enviados'}`;
  updateManualProgress();
  manualDialog.showModal();
  manualList.querySelector('a')?.focus();
}

function openBatch(action) {
  if (loading) return;
  const filters = { preparar: canPrepare, enviar: isReady, notificar: canRenotify };
  const candidates = [...selected.values()].filter(filters[action]);
  if (candidates.length > maxBatchOrders) {
    status('error-seleccion', `Selecciona hasta ${maxBatchOrders} pedidos por lote.`, true);
    return;
  }
  if (candidates.length) batchEditor.open(action, candidates, catalog, candidates.filter(canNotify).length);
}

// Mientras haya avisos en cola, consulta su estado para reflejar lo que hace el Worker.
function watchNotices(codes) {
  clearTimeout(noticePoll);
  let polls = 0;
  const check = async () => {
    const pending = codes.filter(code => activeNotices.has(orders.get(code)?.aviso_whatsapp));
    if (!pending.length || ++polls > maxNoticePolls) return;
    try {
      const { avisos } = await api(`aviso-whatsapp?pedidos=${pending.join(',')}`);
      const changed = avisos.filter(aviso => orders.get(aviso.codigo)?.aviso_whatsapp !== aviso.aviso_whatsapp)
        .map(aviso => ({ ...orders.get(aviso.codigo), ...aviso }));
      if (changed.length) updateOrders(changed);
    } catch (error) {
      if (error.status === 401) return setLogin('La sesión venció. Vuelve a ingresar.');
    }
    noticePoll = setTimeout(check, noticePollSeconds * 1000);
  };
  noticePoll = setTimeout(check, noticePollSeconds * 1000);
}

async function saveBatch(action, batch, notify = false) {
  try {
    const { pedidos, conflictos } = await api('lote', {
      method: 'PATCH', body: JSON.stringify({ accion: action, pedidos: batch, ...(notify && { avisar_whatsapp: true }) }),
    });
    if (pedidos.length) {
      updateOrders(pedidos);
      const noun = pedidos.length === 1 ? 'pedido' : 'pedidos';
      const queued = pedidos.filter(order => activeNotices.has(order.aviso_whatsapp));
      const state = { preparar: 'preparado', enviar: 'enviado', notificar: 'con aviso programado' }[action];
      const plural = pedidos.length === 1 || action === 'notificar' ? '' : 's';
      const notices = action === 'enviar' && queued.length ? ` Se programaron ${queued.length} avisos por WhatsApp.` : '';
      status('estado-panel', `${pedidos.length} ${noun} ${state}${plural}.${notices}`);
      if (queued.length) watchNotices(queued.map(order => order.codigo));
      // Tras marcar enviados, los pedidos sin aviso automático pasan directo al aviso manual por WhatsApp.
      const pending = action === 'enviar' ? pedidos.filter(order => needsNotice(order) && canManualNotice(order)) : [];
      if (pending.length) setTimeout(() => openManualNotices(pending));
    }
    return conflictos;
  } catch (error) {
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    throw error;
  }
}

// Validación propia: mensaje en español junto al formulario y foco en el primer campo vacío.
login.addEventListener('input', event => event.target.removeAttribute('aria-invalid'));
login.addEventListener('submit', async event => {
  event.preventDefault();
  if (loginSubmit.disabled) return;
  const { usuario, password } = login.elements;
  usuario.removeAttribute('aria-invalid');
  password.removeAttribute('aria-invalid');
  const emptyField = !usuario.value.trim() ? usuario : !password.value ? password : null;
  if (emptyField) {
    emptyField.setAttribute('aria-invalid', 'true');
    status('error-login', emptyField === usuario ? 'Escribe tu usuario.' : 'Escribe tu contraseña.', true);
    emptyField.focus();
    return;
  }
  const label = loginSubmit.querySelector('.login-submit-label');
  const liveStatus = byId('estado-login');
  loginSubmit.disabled = true;
  loginSubmit.setAttribute('aria-busy', 'true');
  label.textContent = 'Ingresando…';
  liveStatus.textContent = 'Verificando acceso.';
  status('error-login');
  const credentials = Object.fromEntries(new FormData(login));
  try {
    await api('sesion', { method: 'POST', body: JSON.stringify(credentials) });
    login.reset();
    setPasswordVisible(false);
    capsHint.hidden = true;
    await loadOrders();
  } catch (error) {
    status('error-login', error.message, true);
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.removeAttribute('aria-busy');
    label.textContent = 'Ingresar';
    liveStatus.textContent = '';
  }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    await api('sesion', { method: 'DELETE' });
    setLogin();
    login.elements.usuario.focus();
  } catch (error) {
    status('estado-panel', error.message, true);
  } finally {
    logout.disabled = false;
  }
});

refresh.addEventListener('click', () => {
  clearTimeout(filterTimer);
  filterTimer = undefined;
  void loadOrders(null, 'refresh');
});
retryOrders.addEventListener('click', () => {
  if (loadFailure) void loadOrders(loadFailure.target, loadFailure.change);
});
// En el celular el texto guía completo no entra en el buscador: se usa uno corto para que no se vea cortado.
const narrowSearch = matchMedia('(max-width: 46rem)');
const updateSearchHint = () => { search.placeholder = narrowSearch.matches ? 'Pedido, DNI o celular' : 'Pedido, agencia, celular o DNI'; };
narrowSearch.addEventListener('change', updateSearchHint);
updateSearchHint();
search.addEventListener('input', () => {
  clearTimeout(filterTimer);
  updateFilterControls();
  filterTimer = setTimeout(applyFilters, 220);
});
byId('filtros-pedidos').addEventListener('submit', event => { event.preventDefault(); applyFilters(); });
for (const filter of [regionFilter, channelFilter, modalityFilter]) {
  filter.addEventListener('change', () => { updateFilterControls(); applyFilters(); });
}
for (const button of stageButtons) {
  button.addEventListener('click', () => {
    if (filterStage === button.dataset.stage) return;
    filterStage = button.dataset.stage;
    updateFilterControls();
    applyFilters();
  });
}
for (const button of dateButtons) {
  button.addEventListener('click', () => {
    const { period } = button.dataset;
    if (period === 'rango') {
      showDateRange(dateRange.hidden);
      if (!dateRange.hidden) dateFrom.focus();
      return;
    }
    showDateRange(false);
    if (filterDate.period === period) return;
    filterDate = { period };
    updateFilterControls();
    applyFilters();
  });
}
dateRange.addEventListener('input', () => dateTo.setCustomValidity(''));
dateRange.addEventListener('submit', event => {
  event.preventDefault();
  if (dateFrom.value > dateTo.value) {
    dateTo.setCustomValidity('La fecha Hasta debe ser igual o posterior a Desde.');
    dateTo.reportValidity();
    return;
  }
  filterDate = { period: 'rango', from: dateFrom.value, to: dateTo.value };
  showDateRange(false);
  updateFilterControls();
  rangeToggle.focus();
  applyFilters();
});
clearDate.addEventListener('click', () => {
  resetDateFilter();
  updateFilterControls();
  dateButtons[0].focus();
  applyFilters();
});
byId('limpiar-filtros').addEventListener('click', () => {
  search.value = '';
  regionFilter.value = '';
  channelFilter.value = '';
  modalityFilter.value = '';
  filterStage = '';
  resetDateFilter();
  updateFilterControls();
  search.focus();
  applyFilters();
});
all.addEventListener('change', () => {
  for (const order of orders.values()) {
    if (all.checked) selected.set(order.codigo, order);
    else selected.delete(order.codigo);
    byId(order.codigo).querySelector('.cell-select input').checked = all.checked;
  }
  status('error-seleccion');
  updateSelection();
});
prepareBatch.addEventListener('click', () => openBatch('preparar'));
sendBatch.addEventListener('click', () => openBatch('enviar'));
notifyBatch.addEventListener('click', () => openBatch('notificar'));
manualBatch.addEventListener('click', () => {
  if (loading) return;
  const list = [...selected.values()].filter(canManualNotice);
  if (list.length > maxBatchOrders) status('error-seleccion', `Selecciona hasta ${maxBatchOrders} pedidos por lote.`, true);
  else openManualNotices(list);
});
byId('cerrar-avisos').addEventListener('click', () => manualDialog.close());
deleteBatch.addEventListener('click', () => confirmDeletion([...selected.values()]));
clearBatch.addEventListener('click', () => {
  for (const code of selected.keys()) byId(code).querySelector('.cell-select input').checked = false;
  selected.clear();
  status('error-seleccion');
  updateSelection();
  results.focus({ preventScroll: true });
});
byId('lote-pedidos').addEventListener('close', () => {
  if (!panel.hidden && document.activeElement === document.body) results.focus({ preventScroll: true });
});

byId('mercaderia').addEventListener('change', updateMeasurePreset);
declaration.addEventListener('change', showDeclaration);
compactOrderDetails.addEventListener('change', event => { orderAddress.open = !event.matches; });
form.querySelector('.measure-mode').addEventListener('change', switchMeasureMode);
customMeasures.forEach(field => field.addEventListener('input', showMeasures));
byId('agregar-bulto').addEventListener('click', () => extraPackages.add({}, { focus: true }));
editorCancel.addEventListener('click', () => dialog.close());
editorClose.addEventListener('click', () => dialog.close());
shipmentCancel.addEventListener('click', () => shipmentDialog.close());
shipmentDialog.addEventListener('cancel', event => { if (shipmentSave.disabled) event.preventDefault(); });
shipmentDialog.addEventListener('close', () => {
  if (shipmentDialog.open) return;
  shipmentPackages?.dispose();
  shipment = undefined;
});
shipmentSave.addEventListener('click', async () => {
  if (!shipment || shipmentSave.disabled) return;
  const { codigo } = shipment;
  const buttonLabel = shipmentSave.textContent;
  shipmentSave.disabled = true;
  shipmentCancel.disabled = true;
  shipmentSave.textContent = 'Abriendo WhatsApp…';
  status('error-despacho');
  // Reserva la pestaña durante el clic para que el navegador permita abrirla.
  const chat = window.open('', '_blank');
  if (chat) chat.opener = null;
  try {
    const { pedido, enlace_whatsapp } = await api('despacho', { method: 'PATCH', body: JSON.stringify({ codigo }) });
    shipmentDialog.close();
    updateOrder(pedido);
    status('estado-panel', `${pedido.numero_pedido ?? codigo} · Envío confirmado. Se abrió WhatsApp con el mensaje listo para enviar.`);
    if (chat && !chat.closed) chat.location.replace(enlace_whatsapp);
    else window.location.assign(enlace_whatsapp);
  } catch (error) {
    chat?.close();
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    else status('error-despacho', error.message, true);
  } finally {
    shipmentSave.disabled = false;
    shipmentCancel.disabled = false;
    shipmentSave.textContent = buttonLabel;
  }
});
deletionCancel.addEventListener('click', () => deletionDialog.close());
deletionDialog.addEventListener('cancel', event => { if (deletionSave.disabled) event.preventDefault(); });
deletionDialog.addEventListener('close', () => {
  if (deletionDialog.open) return;
  deletionCodes = [];
  byId('lista-eliminacion').replaceChildren();
});
deletionSave.addEventListener('click', async () => {
  if (!deletionCodes.length || deletionSave.disabled) return;
  const codes = deletionCodes;
  const single = codes.length === 1;
  const label = deletionSave.textContent;
  deletionSave.disabled = true;
  deletionCancel.disabled = true;
  deletionSave.textContent = 'Eliminando…';
  status('error-eliminacion');
  try {
    await api('pedidos', { method: 'DELETE', body: JSON.stringify({ pedidos: codes }) });
    const row = single ? byId(codes[0]) : null;
    const neighbor = row?.nextElementSibling ?? row?.previousElementSibling;
    deletionDialog.close();
    for (const codigo of codes) removeListedOrder(codigo);
    status('error-seleccion');
    updateFeed();
    updateSelection();
    status('estado-panel', single ? `Pedido ${codes[0]} eliminado.` : `${codes.length} pedidos eliminados.`);
    (neighbor?.querySelector('.row-actions button') ?? (results.hidden ? search : results)).focus({ preventScroll: true });
  } catch (error) {
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    else status('error-eliminacion', error.status ? error.message : 'No se pudo completar la eliminación. Vuelve a intentarlo.', true);
  } finally {
    deletionSave.disabled = false;
    deletionCancel.disabled = false;
    deletionSave.textContent = label;
  }
});
dialog.addEventListener('cancel', event => {
  if (editorSave.disabled) event.preventDefault();
});
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  for (const id of ['pedido-agencia', 'pedido-direccion', 'pedido-destinatario', 'pedido-documento', 'pedido-codigo']) {
    byId(id).textContent = '';
  }
  byId('pedido-estado').replaceChildren();
  extraPackages?.dispose();
  draft = undefined;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!draft || draft.despachado_en || editorSave.disabled) return;
  const fields = Object.fromEntries(new FormData(form));
  const medidas = fields.modo === 'personalizado'
    ? customMeasures.map((field, index) => field.valueAsNumber / (index < 3 ? 100 : 1))
    : null;
  editorSave.disabled = true;
  editorSave.querySelector('span').textContent = 'Guardando…';
  editorCancel.disabled = true;
  editorClose.disabled = true;
  status('error-envio');
  try {
    const bultos = [{
      mercaderia: fields.mercaderia,
      cantidad: Number(fields.cantidad),
      medidas,
      declaracion: fields.declaracion,
    }, ...extraPackages.read()];
    const { pedido } = await api('pedidos', {
      method: 'PATCH', body: JSON.stringify({ codigo: draft.codigo, bultos, version: draft.preparacion_version }),
    });
    dialog.close();
    updateOrder(pedido);
    status('estado-panel', `Preparación de ${pedido.numero_pedido ?? pedido.codigo} guardada.`);
  } catch (error) {
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    else status('error-envio', error.message, true);
  } finally {
    editorSave.disabled = false;
    editorSave.querySelector('span').textContent = 'Guardar bulto';
    editorCancel.disabled = false;
    editorClose.disabled = false;
  }
});

exportButton.addEventListener('click', () => {
  const batch = [...selected.values()].filter(isExportable);
  if (!batch.length) return;
  const rowCount = batch.reduce((total, order) => total + packagesOf(order).length, 0);
  if (rowCount > catalog.maximo) {
    status('error-seleccion', `La selección necesita ${rowCount} filas. La plantilla admite ${catalog.maximo} por archivo.`, true);
    return;
  }
  exportReview.open(batch, catalog, rowCount);
});

async function downloadReviewedExcel(batch) {
  exporting = true;
  logout.disabled = true;
  updateSelection();
  try {
    const { pedidos } = await api('exportacion', {
      method: 'PATCH', body: JSON.stringify(batch),
    });
    updateOrders(pedidos);
    const file = await exportShalom(pedidos, batch.origen, catalog);
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = `Shalom-Pro-YIWU-${fileDate.format(new Date())}.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    status('estado-panel', pedidos.length === 1 ? 'Excel con 1 pedido descargado.' : `Excel con ${pedidos.length} pedidos descargado.`);
    return pedidos;
  } catch (error) {
    if (error.status === 401) setLogin('La sesión venció. Vuelve a ingresar.');
    throw error;
  } finally {
    exporting = false;
    logout.disabled = false;
    updateSelection();
  }
}

const ordersObserver = new IntersectionObserver(entries => {
  if (nextCursor && !loadFailure && entries.some(entry => entry.isIntersecting)) void loadOrders(nextCursor);
}, { rootMargin: '0px 0px 240px' });

loadOrders();
