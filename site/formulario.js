import { tipoDocumento } from './documento-destinatario.js';

const form = document.getElementById('despacho');
const search = document.getElementById('busqueda');
const searchStatus = document.getElementById('estado-busqueda');
const results = document.getElementById('resultados');
const scrollHint = document.getElementById('ayuda-desplazamiento');
const finder = document.getElementById('buscador');
const selection = document.getElementById('agencia-elegida');
const modeLabels = { terrestre: 'Terrestre', aereo: 'Aéreo' };
const nameInput = document.getElementById('nombre');
const dniInput = document.getElementById('dni');
const phoneInput = document.getElementById('celular');
const advisorLink = document.querySelector('.header-channel');
const review = document.getElementById('revision');
// iOS 15.0–15.3 no tiene <dialog> (llegó en Safari 15.4): ahí el resumen se muestra como una capa fija.
const nativeDialog = typeof review.showModal === 'function';
if (!nativeDialog) review.classList.add('sin-dialogo');
const confirmButton = document.getElementById('confirmar-pedido');
const confirmLabel = confirmButton.querySelector('span');
const editButton = document.getElementById('editar');
const whatsappLink = document.getElementById('abrir-whatsapp');
const whatsappLabel = whatsappLink.querySelector('span');
const orderStatus = document.getElementById('estado-pedido');
const labelCode = document.getElementById('codigo-etiqueta');
const summaryDocumentType = document.getElementById('resumen-tipo-documento');
const summaryFields = Object.fromEntries(['agencia', 'ubicacion', 'direccion', 'modalidad', 'nombre', 'dni', 'celular']
  .map(field => [field, document.getElementById(`resumen-${field}`)]));

const normalize = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\bmega plaza\b/g, 'megaplaza').trim();

function formatAgencyText(text) {
  return text.trim().replace(/\s+/g, ' ')
    .replace(/\bcon con\b/gi, 'con')
    .replace(/\s(al|con|de|del|el|en|la|las|los|para|por|y)\b/gi, word => word.toLowerCase());
}

function splitAddress(address) {
  const marker = /[\s,.;–-]+\bref(?:erencias?)?\b[\s.:–-]*/i.exec(address);
  if (!marker) return { street: formatAgencyText(address), reference: '' };
  const street = formatAgencyText(address.slice(0, marker.index));
  const reference = formatAgencyText(address.slice(marker.index + marker[0].length));
  return { street, reference: reference.charAt(0).toUpperCase() + reference.slice(1) };
}

const directory = Object.entries(window.yiwuShalomAgencies || {}).flatMap(([department, branches]) =>
  branches.filter(([, , proName, detail = {}]) => proName && (detail.terrestre !== false || detail.aereo === true))
    .map(([name, address, proName, detail = {}]) => {
      const title = normalize(name);
      const place = [...new Set([detail.distrito, detail.provincia, department].filter(Boolean))].join(' · ');
      const location = normalize(`${place} ${address} ${proName}`);
      return {
        name,
        department,
        address,
        place,
        ...splitAddress(address),
        map: detail.mapa,
        hasAir: detail.aereo === true,
        hasGround: detail.terrestre !== false,
        title: ` ${title} `,
        location: ` ${location} `,
        titleWords: title.split(' '),
        locationWords: location.split(' '),
      };
    })
);

let selectedAgency;
let order;
let savingOrder = false;

function showReference(id, value) {
  const field = document.getElementById(id);
  field.hidden = !value;
  field.lastElementChild.textContent = value;
}

function selectAgency(agency, via) {
  selectedAgency = { ...agency, via };
  document.getElementById('agencia-nombre').textContent = agency.name;
  document.getElementById('agencia-ubicacion').textContent = agency.place;
  document.getElementById('agencia-direccion').textContent = agency.street;
  const mode = document.getElementById('agencia-modalidad');
  mode.dataset.via = via;
  mode.textContent = modeLabels[via];
  showReference('agencia-referencia', agency.reference);
  const mapLink = document.getElementById('agencia-mapa');
  if (agency.map) mapLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(agency.map)}`;
  mapLink.hidden = !agency.map;
  finder.hidden = true;
  selection.hidden = false;
  updateLabel();
  selection.focus();
}

function matchesSimilarWord(word, term) {
  if (word.startsWith(term)) return true;
  if (word.length < 4 || term.length < 4 || Math.abs(word.length - term.length) > 1) return false;

  let difference = 0;
  const shorterLength = Math.min(word.length, term.length);
  while (difference < shorterLength && word[difference] === term[difference]) difference += 1;

  const wordTail = word.slice(difference);
  const termTail = term.slice(difference);
  if (wordTail.length > termTail.length) return wordTail.slice(1) === termTail;
  if (termTail.length > wordTail.length) return termTail.slice(1) === wordTail;

  return wordTail.slice(1) === termTail.slice(1) || (
    wordTail[0] === termTail[1] && wordTail[1] === termTail[0] && wordTail.slice(2) === termTail.slice(2)
  );
}

function similarAgencyRank(agency, terms) {
  let rank = 0;
  for (const term of terms) {
    if (matchesSimilarWord(agency.titleWords[0], term)) rank += 3;
    else if (agency.titleWords.some(word => matchesSimilarWord(word, term))) rank += 2;
    else if (agency.locationWords.some(word => matchesSimilarWord(word, term))) rank += 1;
    else return 0;
  }
  return rank;
}

function findAgencies(terms, query) {
  if (query.length < 2) return { matches: [], similar: false };

  const exact = directory.filter(agency => terms.every(term =>
    agency.title.includes(` ${term}`) || agency.location.includes(` ${term}`)
  ));
  if (exact.length) {
    const rank = agency => {
      if (agency.title.startsWith(` ${query} `)) return 3;
      if (agency.title.includes(` ${query} `)) return 2;
      return Number(agency.title.includes(` ${query}`));
    };
    exact.sort((left, right) => rank(right) - rank(left));
    return { matches: exact, similar: false };
  }

  const matches = directory.map(agency => ({ agency, rank: similarAgencyRank(agency, terms) }))
    .filter(result => result.rank > 0)
    .sort((left, right) => right.rank - left.rank)
    .map(result => result.agency);
  return { matches, similar: true };
}

function renderAgencies() {
  const terms = normalize(search.value).split(' ').filter(term => term && term !== 'shalom');
  const query = terms.join(' ');
  const { matches, similar } = findAgencies(terms, query);

  const options = matches.flatMap(agency => Object.keys(modeLabels)
    .filter(via => via === 'aereo' ? agency.hasAir : agency.hasGround)
    .map(via => ({ agency, via })));
  const items = options.map(({ agency, via }) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const label = document.createElement('strong');
    const location = document.createElement('span');
    const address = document.createElement('span');
    const mode = document.createElement('span');
    button.type = 'button';
    button.className = 'agency-option';
    label.textContent = agency.name;
    location.className = 'agency-location';
    location.textContent = agency.place;
    address.className = 'agency-address';
    address.textContent = agency.street;
    mode.className = 'agency-mode';
    mode.dataset.via = via;
    mode.textContent = modeLabels[via];
    button.append(label, mode, location, address);
    button.addEventListener('click', () => selectAgency(agency, via));
    item.append(button);
    return item;
  });

  results.replaceChildren(...items);
  results.hidden = !items.length;
  results.scrollTop = 0;
  scrollHint.hidden = results.scrollHeight <= results.clientHeight;
  searchStatus.classList.remove('error');

  if (query.length < 2) {
    searchStatus.textContent = 'Escribe al menos 2 caracteres.';
  } else if (!items.length) {
    searchStatus.textContent = 'No encontramos una agencia disponible. Prueba con otro lugar o consulta a tu asesor.';
  } else if (similar) {
    searchStatus.textContent = options.length === 1 ? '1 opción similar' : `${options.length} opciones similares`;
  } else {
    searchStatus.textContent = options.length === 1 ? '1 opción de envío' : `${options.length} opciones de envío`;
  }
}

function verifyName() {
  const fullName = /^\p{L}[\p{L}\p{M}.'’\-]*(?:\s+\p{L}[\p{L}\p{M}.'’\-]*)+$/u;
  const invalid = nameInput.value && !fullName.test(nameInput.value.trim());
  nameInput.setCustomValidity(invalid ? 'Ingresa los nombres y apellidos de la persona que recoge.' : '');
}

function bindDigitLimit(input) {
  function fits(text) {
    const retained = input.value.length - (input.selectionEnd - input.selectionStart);
    return /^[0-9]+$/.test(text) && retained + text.length <= input.maxLength;
  }

  const hint = input.parentElement.parentElement.querySelector('.field-hint');
  function showHint(message = '') {
    hint.textContent = message;
    hint.hidden = !message;
  }

  input.addEventListener('beforeinput', event => {
    if (event.data && !fits(event.data)) event.preventDefault();
  });
  input.addEventListener('input', () => showHint());

  // Acepta lo que se copia de WhatsApp o de una agenda («+51 987 654 321», «987-654-321») y deja solo los dígitos.
  input.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text');
    if (!text || fits(text)) return;
    event.preventDefault();
    let digits = text.trim().replace(/[\s().-]/g, '');
    if (input === phoneInput) digits = digits.replace(/^(?:\+|00)?51(?=9\d{8}$)/, '');
    if (!fits(digits)) {
      showHint(input === phoneInput
        ? 'Pega un celular de 9 dígitos que empiece con 9.'
        : 'Pega solo los dígitos del documento: 8 para DNI, 9 para carné de extranjería u 11 para RUC.');
      return;
    }
    input.setRangeText(digits, input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function bindFieldCheck(input) {
  const control = input.parentElement;
  const check = control.querySelector('.field-check');
  const status = control.querySelector('.field-status');
  let completed = input !== nameInput;

  function updateCheck() {
    if (input === nameInput) verifyName();
    const valid = completed && input.validity.valid;
    control.classList.toggle('is-valid', valid);
    if (check.hidden === !valid) return;
    check.hidden = !valid;
    status.textContent = valid ? `Campo válido: ${input.labels[0].textContent.trim()}.` : '';
  }

  input.addEventListener('input', updateCheck);
  input.addEventListener('blur', () => {
    completed = true;
    updateCheck();
  });
}

function shipmentDetails() {
  const cleanText = text => text.trim().replace(/\s+/g, ' ');
  return {
    agencia: cleanText(selectedAgency.name),
    departamento: cleanText(selectedAgency.department),
    direccion: cleanText(selectedAgency.address),
    via_shalom: selectedAgency.via,
    nombre: cleanText(nameInput.value),
    dni: dniInput.value,
    celular: phoneInput.value,
    // El resumen muestra la autorización al aviso de despacho junto a «Confirmar pedido».
    notificar_whatsapp: true,
  };
}

// Sin código, el mensaje avisa al asesor que el pedido no quedó registrado en el panel.
function buildMessage(shipment, code) {
  return [
    '📦 *Datos de envío Shalom*',
    code ? `🧾 *Pedido:* ${code}` : '⚠️ *No pude registrar el pedido en el formulario.*',
    '',
    '📍 *Agencia de destino*',
    `*Agencia:* ${shipment.agencia}`,
    `*Departamento:* ${shipment.departamento}`,
    `*Dirección:* ${shipment.direccion}`,
    `*Modalidad:* ${modeLabels[shipment.via_shalom]}`,
    '',
    '👤 *Datos de recojo*',
    `*Recoge:* ${shipment.nombre}`,
    `🪪 *${tipoDocumento(shipment.dni)}:* ${shipment.dni}`,
    `📱 *Celular:* ${shipment.celular}`,
  ].join('\n');
}

search.addEventListener('input', renderAgencies);

search.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    results.querySelector('button')?.focus();
  }
});

document.getElementById('cambiar-agencia').addEventListener('click', () => {
  selectedAgency = undefined;
  selection.hidden = true;
  finder.hidden = false;
  search.focus();
  search.select();
});

[dniInput, phoneInput].forEach(bindDigitLimit);
[nameInput, dniInput, phoneInput].forEach(bindFieldCheck);

// Etiqueta en vivo: la caja de la izquierda muestra lo que el cliente va llenando (solo visual).
const shipLabel = document.getElementById('etiqueta');
const labelCount = document.getElementById('etiqueta-cuenta');
const labelParts = Object.fromEntries([...shipLabel.querySelectorAll('[data-etiqueta]')]
  .map(part => [part.dataset.etiqueta, part]));
const agencyStep = document.getElementById('paso-agencia');
const personStep = document.getElementById('paso-persona');
const shortDocument = { 8: 'DNI', 9: 'CE', 11: 'RUC' };
const labelInputs = { nombre: nameInput, documento: dniInput, celular: phoneInput };
let labelReady = {};
const dock = document.querySelector('.label-dock');
const dockText = dock.querySelector('.dock-text');
const dockPips = [...dock.querySelectorAll('[data-dato]')];
let writingPart = null;

// El avance fijo muestra lo que se está escribiendo, así la etiqueta se ve llenarse aunque la caja quede arriba.
function updateDock() {
  const writing = Boolean(writingPart) && !labelParts[writingPart].classList.contains('is-empty');
  dockText.textContent = writing ? labelParts[writingPart].textContent : labelCount.textContent;
}

function setLabelPart(part, text) {
  const element = labelParts[part];
  element.textContent = text || element.dataset.vacio;
  element.classList.toggle('is-empty', !text);
}

function inkLabelPart(part) {
  const element = labelParts[part];
  element.classList.remove('is-inked');
  void element.offsetWidth;
  element.classList.add('is-inked');
}

function updateLabel() {
  const dni = dniInput.value;
  const phone = phoneInput.value;
  setLabelPart('nombre', nameInput.value.trim().replace(/\s+/g, ' '));
  setLabelPart('documento', dni && `${shortDocument[dni.length] ?? 'Doc.'} ${dni}`);
  setLabelPart('celular', phone && `Cel. ${phone.replace(/(\d{3})(?=\d)/g, '$1 ')}`);
  setLabelPart('agencia', selectedAgency?.name);
  setLabelPart('direccion', selectedAgency?.street);
  setLabelPart('lugar', selectedAgency?.place);
  setLabelPart('modalidad', selectedAgency && modeLabels[selectedAgency.via]);
  labelParts.modalidad.dataset.via = selectedAgency?.via ?? '';

  const ready = {
    agencia: Boolean(selectedAgency),
    nombre: Boolean(nameInput.value.trim()) && nameInput.validity.valid,
    documento: dniInput.validity.valid,
    celular: phoneInput.validity.valid,
  };
  for (const part of Object.keys(ready)) {
    if (ready[part] && !labelReady[part]) inkLabelPart(part);
  }
  labelReady = ready;
  const total = Object.values(ready).filter(Boolean).length;
  const complete = total === 4;
  labelCount.textContent = complete ? 'Lista para confirmar' : `Tu etiqueta · ${total} de 4 datos`;
  labelCount.parentElement.classList.toggle('is-ready', complete);
  shipLabel.classList.toggle('is-ready', complete);
  updateDock();
  dock.classList.toggle('is-ready', complete);
  for (const pip of dockPips) pip.classList.toggle('is-ready', ready[pip.dataset.dato]);
  agencyStep.classList.toggle('is-done', ready.agencia);
  personStep.classList.toggle('is-done', ready.nombre && ready.documento && ready.celular);
}

for (const [part, input] of Object.entries(labelInputs)) {
  input.addEventListener('input', updateLabel);
  input.addEventListener('focus', () => { writingPart = part; updateDock(); });
  input.addEventListener('blur', () => { writingPart = null; updateDock(); });
}
document.getElementById('cambiar-agencia').addEventListener('click', updateLabel);
updateLabel();

// En una sola columna la caja queda arriba: cuando sale de la pantalla, el avance se fija en el borde superior.
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => {
    dock.classList.toggle('is-docked', !entry.isIntersecting && entry.boundingClientRect.top < 0);
  }).observe(document.querySelector('.parcel'));
}

// La caja se inclina con el mouse, como la escena del acceso.
const shell = document.querySelector('.shell');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let tiltFrame;
shell.addEventListener('pointermove', event => {
  if (!finePointer.matches || reducedMotion.matches || tiltFrame) return;
  const { clientX, clientY } = event;
  tiltFrame = requestAnimationFrame(() => {
    tiltFrame = undefined;
    const x = clientX / window.innerWidth - 0.5;
    const y = clientY / window.innerHeight - 0.5;
    shell.style.setProperty('--tilt-x', `${(-y * 6).toFixed(2)}deg`);
    shell.style.setProperty('--tilt-y', `${(x * 9).toFixed(2)}deg`);
  });
});
shell.addEventListener('pointerleave', () => {
  shell.style.removeProperty('--tilt-x');
  shell.style.removeProperty('--tilt-y');
});

// En celular el teclado tapa la mitad de abajo y la lista de agencias quedaba escondida bajo la caja:
// al buscar, el buscador sube al borde de arriba y la lista se recorta para terminar antes del teclado.
const singleColumn = matchMedia('(max-width: 56rem)');
let revealTimer;
function revealResults() {
  if (!singleColumn.matches || document.activeElement !== search) return;
  const viewport = window.visualViewport;
  const viewTop = viewport ? viewport.offsetTop : 0;
  const viewHeight = viewport ? viewport.height : window.innerHeight;
  // Queda justo bajo el avance fijo de arriba; el título del paso se esconde entero detrás, sin quedar cortado.
  const gap = dock.offsetHeight + 6;
  const finderTop = finder.getBoundingClientRect().top - viewTop;
  if (finderTop < gap - 4 || finderTop > gap + 24) {
    window.scrollBy({ top: finderTop - gap, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }
  if (results.hidden) return;
  const listTop = gap + results.getBoundingClientRect().top - finder.getBoundingClientRect().top;
  const room = Math.floor(viewHeight - listTop - 12);
  const fullHeight = 16 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  if (room >= fullHeight) results.style.removeProperty('max-height');
  else results.style.setProperty('max-height', `${Math.max(150, room)}px`);
  scrollHint.hidden = results.scrollHeight <= results.clientHeight;
}
function revealSoon(delay) {
  clearTimeout(revealTimer);
  revealTimer = setTimeout(revealResults, delay);
}
search.addEventListener('input', revealResults);
// El teclado tarda en abrirse: se vuelve a medir cuando termina de cambiar el alto visible.
search.addEventListener('focus', () => revealSoon(350));
window.visualViewport?.addEventListener('resize', () => {
  if (document.activeElement === search) revealSoon(120);
  else results.style.removeProperty('max-height');
});

form.addEventListener('submit', event => {
  event.preventDefault();
  if (!selectedAgency) {
    searchStatus.textContent = 'Elige una agencia de la lista para continuar.';
    searchStatus.classList.add('error');
    search.focus();
    return;
  }

  verifyName();
  if (!form.reportValidity()) return;

  const shipment = shipmentDetails();
  if (!order || !Object.keys(shipment).every(field => order.shipment[field] === shipment[field])) {
    order = { id: newRequestId(), shipment };
  }
  for (const field of ['nombre', 'dni', 'celular']) summaryFields[field].textContent = shipment[field];
  summaryDocumentType.textContent = tipoDocumento(shipment.dni);
  summaryFields.agencia.textContent = selectedAgency.name;
  summaryFields.ubicacion.textContent = selectedAgency.place;
  summaryFields.direccion.textContent = selectedAgency.street;
  summaryFields.modalidad.textContent = modeLabels[shipment.via_shalom];
  showReference('resumen-referencia', selectedAgency.reference);
  if (nativeDialog) review.showModal();
  else review.setAttribute('open', '');
  // En pantallas bajas la hoja se abre desde arriba: primero se lee la etiqueta, luego se baja a confirmar.
  confirmButton.focus({ preventScroll: true });
  review.scrollTop = 0;
});

function closeReview() {
  if (order?.code) {
    order = undefined;
    selectedAgency = undefined;
    form.reset();
    selection.hidden = true;
    finder.hidden = false;
    [nameInput, dniInput, phoneInput].forEach(input => input.dispatchEvent(new Event('input')));
    renderAgencies();
  }
  Object.values(summaryFields).forEach(field => { field.textContent = ''; });
  labelCode.textContent = '';
  orderStatus.hidden = true;
  orderStatus.textContent = '';
  orderStatus.classList.remove('error');
  confirmButton.hidden = false;
  confirmLabel.textContent = 'Confirmar pedido';
  whatsappLink.hidden = true;
  whatsappLink.removeAttribute('href');
  whatsappLabel.textContent = 'Abrir WhatsApp';
  editButton.textContent = 'Volver a editar';
  if (nativeDialog) review.close();
  else review.removeAttribute('open');
}

// iOS 15 no tiene AbortSignal.timeout (llegó en Safari 16): sin este respaldo, el guardado fallaba siempre.
function timeoutSignal(milliseconds) {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(milliseconds);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), milliseconds);
  return controller.signal;
}

function newRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function advisorChat(number, message) {
  // El redireccionamiento de wa.me puede sustituir los emojis del mensaje.
  return new URL(`https://api.whatsapp.com/send?phone=${number}&text=${encodeURIComponent(message)}`).href;
}

const validNumber = /^[1-9]\d{7,14}$/;
const linkedAdvisor = () => new URL(advisorLink.href).pathname.slice(1);

editButton.addEventListener('click', closeReview);
review.addEventListener('cancel', event => {
  event.preventDefault();
  if (!savingOrder) closeReview();
});

confirmButton.addEventListener('click', async () => {
  if (!order || order.code || savingOrder || !review.hasAttribute('open')) return;
  savingOrder = true;
  confirmButton.disabled = true;
  editButton.disabled = true;
  confirmLabel.textContent = 'Guardando pedido…';
  whatsappLink.hidden = true;
  orderStatus.hidden = true;
  orderStatus.classList.remove('error');

  let receipt;
  // Ante saturación, caída o falta de red, el cliente puede enviar sus datos al asesor por WhatsApp.
  let offerChat = true;
  try {
    const response = await fetch('/api/pedidos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ solicitud: order.id, ...order.shipment }),
      signal: timeoutSignal(15000),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && /^YIWU-\d{6,}$/.test(data?.codigo)) receipt = data;
    if (!receipt) {
      const errors = {
        409: 'Estos datos cambiaron mientras se guardaban. Vuelve a editar y confirma otra vez.',
        422: 'Revisa los datos y la agencia elegida antes de volver a guardar.',
      };
      offerChat = !errors[response.status];
      orderStatus.textContent = errors[response.status] ??
        (response.status === 429 && typeof data?.error === 'string' && data.error.length <= 240 ? data.error : null) ??
        'No pudimos guardar tu pedido. Vuelve a intentarlo o envía tus datos por WhatsApp.';
    }
  } catch {
    orderStatus.textContent = 'No pudimos conectar con el formulario. Revisa tu internet y vuelve a intentarlo, o envía tus datos por WhatsApp.';
  } finally {
    savingOrder = false;
    confirmButton.disabled = false;
    editButton.disabled = false;
    orderStatus.hidden = false;
  }

  if (!receipt) {
    confirmLabel.textContent = 'Volver a intentar';
    orderStatus.classList.add('error');
    if (offerChat && validNumber.test(linkedAdvisor())) {
      whatsappLink.href = advisorChat(linkedAdvisor(), buildMessage(order.shipment, null));
      whatsappLabel.textContent = 'Enviar mis datos por WhatsApp';
      whatsappLink.hidden = false;
    }
    confirmButton.focus();
    return;
  }

  order.code = receipt.codigo;
  labelCode.textContent = order.code;
  confirmButton.hidden = true;
  editButton.textContent = 'Cerrar';
  const advisorNumber = validNumber.test(receipt.numeroWhatsApp) ? receipt.numeroWhatsApp : linkedAdvisor();
  if (!validNumber.test(advisorNumber)) {
    whatsappLink.hidden = true;
    orderStatus.textContent = `Pedido ${order.code} guardado. El WhatsApp del asesor no está disponible en este momento.`;
    orderStatus.classList.add('error');
    editButton.focus();
    return;
  }

  orderStatus.classList.remove('error');
  orderStatus.textContent = `Pedido ${order.code} guardado. Toca Enviar en WhatsApp.`;
  whatsappLink.href = advisorChat(advisorNumber, buildMessage(order.shipment, order.code));
  whatsappLabel.textContent = 'Abrir WhatsApp';
  whatsappLink.hidden = false;
  whatsappLink.focus();
  window.location.assign(whatsappLink.href);
});

if (!directory.length) {
  search.disabled = true;
  document.getElementById('revisar').disabled = true;
  searchStatus.classList.add('error');
  searchStatus.textContent = 'No se pudo cargar el directorio. Recarga la página o contacta a tu asesor.';
}

form.hidden = false;
