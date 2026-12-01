import { originPicker } from './origen-picker.js';
import { shalomRows } from './shalom-export.js';

const byId = id => document.getElementById(id);
const normalize = text => text.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^A-Z0-9]+/g, ' ').trim();
const normalizeOrigin = name => normalize(name).replace(/\b(?:ANTONIO )?RA[IY]MONDI\b/g, 'RAYMONDI');
const defaultOrigin = 'JR. LUNA PIZARRO';
const phoneKey = 'yiwu-shalom-telefono-contacto';

function nationalPhone(value) {
  const number = value.replace(/[\s().-]/g, '').replace(/^\+51/, '').replace(/^51(?=\d{8,9}$)/, '');
  return /^[1-9]\d{7,8}$/.test(number) ? number : '';
}

export function createShalomReview(download) {
  const dialog = byId('revision-excel');
  const form = byId('form-revision-excel');
  const title = byId('titulo-revision-excel');
  const origin = byId('origen');
  const phone = byId('telefono-contacto');
  const dni = byId('documento-lote');
  const grr = byId('grr-lote');
  const submit = byId('descargar-excel');
  const cancel = byId('cancelar-revision-excel');
  const closeButton = byId('cerrar-revision-excel');
  const notice = byId('error-revision-excel');
  const airSection = byId('revision-aereos');
  const airSummary = byId('resumen-revision-aereos');
  const airTitle = byId('titulo-revision-aereos');
  const airView = byId('ver-revision-aereos');
  const airList = byId('lista-revision-aereos');
  const downloaded = byId('revision-excel-descargado');
  const picker = originPicker(origin, byId('menu-origen'), byId('lista-origenes'), byId('sin-origenes'), normalizeOrigin);
  let orders = [];
  let catalog;

  function selectedOrigin() {
    const agencies = catalog.origenes;
    if (agencies.includes(origin.value)) return origin.value;
    const matches = agencies.filter(name => normalize(name) === normalize(origin.value));
    return matches.length === 1 ? matches[0] : '';
  }

  function showAirOrders() {
    const airOrders = orders.filter(order => order.via_shalom === 'aereo');
    airSection.hidden = !airOrders.length;
    if (!airOrders.length) {
      airList.replaceChildren();
      return;
    }
    airTitle.textContent = airOrders.length === 1
      ? '1 pedido aéreo'
      : `${airOrders.length} pedidos aéreos`;
    airView.textContent = airOrders.length === 1 ? 'Ver pedido' : 'Ver todos';
    const positions = new Map(airOrders.map(order => [order.codigo, []]));
    const agency = selectedOrigin();
    if (agency) {
      try {
        shalomRows(orders, agency, catalog).forEach(({ order }, index) => positions.get(order.codigo)?.push(index + 2));
      } catch { /* La descarga muestra el límite de la plantilla si no se puede ordenar el lote. */ }
    }
    const scroll = airList.scrollTop;
    airList.replaceChildren(...airOrders.map(order => {
      const row = document.createElement('li');
      const id = document.createElement('strong');
      const destination = document.createElement('span');
      const rows = positions.get(order.codigo);
      const rowText = rows.length === 1 ? `Fila ${rows[0]} del Excel` : `Filas ${rows.join(', ')} del Excel`;
      id.textContent = [rows.length && rowText, order.numero_pedido ?? order.codigo, order.nombre].filter(Boolean).join(' · ');
      destination.textContent = `${order.shalom_destino} - AEREO`;
      row.append(id, destination);
      return row;
    }));
    airList.scrollTop = scroll;
  }

  function showError(message = '') {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function setBusy(busy) {
    for (const control of [origin, phone, dni, grr, submit, cancel, closeButton]) control.disabled = busy;
    form.setAttribute('aria-busy', String(busy));
    submit.querySelector('span').textContent = busy ? 'Preparando Excel…' : 'Descargar Excel';
  }

  function invalid(field, message) {
    field.setCustomValidity(message);
    field.reportValidity();
  }

  form.addEventListener('input', event => {
    event.target.setCustomValidity('');
    showError();
    downloaded.hidden = true;
  });
  for (const event of ['input', 'change']) origin.addEventListener(event, () => {
    downloaded.hidden = true;
    showAirOrders();
  });
  dni.addEventListener('paste', event => {
    const pasted = event.clipboardData?.getData('text');
    if (!pasted) return;
    const retained = dni.value.length - (dni.selectionEnd - dni.selectionStart);
    if (/^[0-9]+$/.test(pasted) && retained + pasted.length <= dni.maxLength) return;
    event.preventDefault();
    showError('Pega solo los dígitos del DNI, hasta completar 8.');
  });
  cancel.addEventListener('click', () => dialog.close());
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (submit.disabled || !byId('menu-origen').hidden) event.preventDefault();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) picker.close(); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !orders.length) return;
    showError();
    const agency = selectedOrigin();
    if (!agency) return invalid(origin, 'Selecciona una agencia de origen de la lista.');
    const number = nationalPhone(phone.value);
    if (!number) return invalid(phone, 'Ingresa un teléfono peruano válido.');
    const document = dni.value.trim();
    if (!/^[0-9]{8}$/.test(document) || document === '00000000') {
      return invalid(dni, 'Ingresa los 8 dígitos del DNI de quien envía.');
    }
    const guide = grr.value.trim().toUpperCase().replace(/\s*-\s*/g, '-');
    if (guide && !/^[A-Z0-9]+-\d+$/.test(guide)) {
      return invalid(grr, 'Indica la serie y el número de la GRR, separados por un guion.');
    }
    picker.close();
    setBusy(true);
    try {
      shalomRows(orders, agency, catalog);
      const exported = await download({ origen: agency, telefono: number, documento: document, grr: guide, pedidos: orders.map(order => order.codigo) });
      orders = exported;
      showAirOrders();
      if (airSection.hidden) dialog.close();
      else {
        downloaded.hidden = false;
        airSummary.focus();
      }
    } catch (error) {
      if (dialog.open) showError(error.message || 'Vuelve a intentar la descarga.');
    } finally {
      setBusy(false);
    }
  });

  return {
    open(batch, shipmentCatalog, rowCount) {
      orders = batch;
      catalog = shipmentCatalog;
      const agencies = catalog.origenes;
      picker.setOptions(agencies);
      form.reset();
      airSection.open = false;
      origin.value = agencies.includes(defaultOrigin) ? defaultOrigin : '';
      for (const field of [origin, phone, dni, grr]) field.setCustomValidity('');
      try {
        const preferredPhone = localStorage.getItem(phoneKey) ?? '';
        if (nationalPhone(preferredPhone)) phone.value = preferredPhone;
      } catch { /* Se conservan los valores del formulario. */ }
      const count = orders.length === 1 ? '1 pedido seleccionado' : `${orders.length} pedidos seleccionados`;
      byId('resumen-revision-excel').textContent = rowCount === orders.length ? count : `${count} · ${rowCount} filas en el Excel`;
      downloaded.hidden = true;
      showAirOrders();
      showError();
      setBusy(false);
      dialog.showModal();
      title.focus();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
