import { createPackageList } from './bultos.js';
import { declarationForEditing, packagesOf } from './preparacion.js';

const byId = id => document.getElementById(id);
const actions = {
  preparar: ['Editar preparación del lote', 'Revisa el tamaño, los bultos y la declaración jurada de cada pedido.', 'Guardar preparación', 'Guardando…'],
  enviar: ['Marcar lote como enviado', 'Confirma que estos pedidos ya fueron entregados a Shalom.', 'Confirmar envíos', 'Registrando…'],
  notificar: ['Notificar por WhatsApp', 'Se enviará el aviso automático a estos pedidos autorizados que aún no lo recibieron.', 'Programar avisos', 'Programando…'],
};
// La vista de reenvío usa el mismo arte que la de envío.
const views = { preparar: 'preparar', enviar: 'enviar', notificar: 'enviar' };

function iconText(icon, text) {
  const item = document.createElement('span');
  const mark = document.createElement('i');
  mark.className = `icon ${icon}-icon`;
  mark.setAttribute('aria-hidden', 'true');
  item.append(mark, text);
  return item;
}

export function createBatchEditor(save) {
  const dialog = byId('lote-pedidos');
  const form = byId('form-lote');
  const list = byId('lista-lote');
  const common = byId('tipo-lote');
  const apply = byId('aplicar-tipo-lote');
  const declaration = byId('declaracion-lote');
  const applyDeclaration = byId('aplicar-declaracion-lote');
  const declarationNotice = byId('resultado-declaracion-lote');
  const submit = byId('guardar-lote');
  const cancel = byId('cancelar-lote');
  const closeButton = byId('cerrar-lote');
  const notice = byId('error-lote');
  const noticeOption = byId('opcion-aviso-lote');
  const noticeCheckbox = byId('avisar-lote');
  let action;
  let catalog;
  let entries = [];

  function setNotice(message = '') {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function removeEntry(entry) {
    entry.groups.dispose();
    entry.row.remove();
  }

  function renderEntry(order) {
    const row = document.createElement('li');
    row.className = 'batch-item';
    const heading = document.createElement('div');
    heading.className = 'batch-order';
    const code = document.createElement('strong');
    code.textContent = order.numero_pedido ?? order.codigo;
    const details = document.createElement('span');
    details.className = 'batch-order-details';
    details.append(iconText('person', order.nombre), iconText('pin', order.agencia));
    const via = document.createElement('span');
    via.className = 'order-modality';
    via.dataset.via = order.via_shalom === 'aereo' ? 'aereo' : 'terrestre';
    via.textContent = order.via_shalom === 'aereo' ? 'Aéreo' : 'Terrestre';
    details.append(via);
    const host = document.createElement('div');
    host.className = 'package-groups';
    const groups = createPackageList(host, catalog, order.codigo);
    heading.append(code, details);
    row.append(heading, host);
    if (action !== 'preparar') {
      for (const bundle of packagesOf(order)) groups.add(bundle, { readOnly: true });
    } else {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'button secondary add-package';
      const plus = document.createElement('i');
      plus.className = 'icon plus-icon';
      plus.setAttribute('aria-hidden', 'true');
      add.append(plus, 'Agregar paquete');
      add.setAttribute('aria-label', `Agregar paquete a ${order.numero_pedido ?? order.codigo}`);
      add.addEventListener('click', () => groups.add({}, { focus: true }));
      heading.append(add);
      const [first, ...others] = packagesOf(order);
      groups.add(first, { removable: false });
      for (const bundle of others) groups.add(bundle);
    }
    return { order, row, groups };
  }

  // Totales del lote (pedidos, bultos y aéreos) para revisar de un vistazo antes de confirmar.
  function renderTotals(orders) {
    const totals = byId('totales-lote');
    totals.hidden = action === 'preparar';
    if (totals.hidden) return totals.replaceChildren();
    const units = orders.reduce((sum, order) => sum + packagesOf(order).reduce((count, bundle) => count + bundle.cantidad, 0), 0);
    const aerial = orders.filter(order => order.via_shalom === 'aereo').length;
    const items = [
      ['check', orders.length, orders.length === 1 ? 'pedido' : 'pedidos'],
      ['box', units, units === 1 ? 'bulto' : 'bultos'],
      ...(aerial ? [['plane', aerial, aerial === 1 ? 'aéreo' : 'aéreos']] : []),
    ];
    totals.replaceChildren(...items.map(([icon, value, label]) => {
      const item = document.createElement('li');
      const mark = document.createElement('i');
      mark.className = `icon ${icon}-icon`;
      mark.setAttribute('aria-hidden', 'true');
      const number = document.createElement('strong');
      number.textContent = value;
      item.append(mark, number, ` ${label}`);
      return item;
    }));
  }

  function updateCount() {
    byId('resumen-lote').textContent = `${entries.length} ${entries.length === 1 ? 'pedido' : 'pedidos'}`;
  }

  function setBusy(busy) {
    submit.disabled = busy;
    cancel.disabled = busy;
    closeButton.disabled = busy;
    common.disabled = busy;
    apply.disabled = busy || !common.value;
    declaration.disabled = busy;
    applyDeclaration.disabled = busy || !declaration.value;
    list.inert = busy;
    form.setAttribute('aria-busy', String(busy));
    submit.textContent = actions[action][busy ? 3 : 2];
  }

  closeButton.addEventListener('click', () => dialog.close());
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    entries.forEach(removeEntry);
    entries = [];
    setNotice();
  });
  common.addEventListener('change', () => { apply.disabled = !common.value; });
  apply.addEventListener('click', () => {
    for (const entry of entries) entry.groups.setFirstType(common.value);
  });
  declaration.addEventListener('change', () => {
    applyDeclaration.disabled = !declaration.value;
    declarationNotice.textContent = '';
  });
  applyDeclaration.addEventListener('click', () => {
    const groups = entries.reduce((count, entry) => count + entry.groups.setDeclaration(declaration.value), 0);
    declarationNotice.textContent = `Categoría aplicada a ${groups} ${groups === 1 ? 'grupo' : 'grupos'} de bultos.`;
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !entries.length) return;
    const payload = entries.map(({ order, groups }) => ({
      codigo: order.codigo,
      ...(action === 'preparar' && { bultos: groups.read(), version: order.preparacion_version }),
      ...(action === 'notificar' && { revision_aviso: order.revision_aviso }),
    }));
    const notify = action === 'enviar' && !noticeOption.hidden && noticeCheckbox.checked;
    setNotice();
    setBusy(true);
    try {
      const conflicts = new Set(await save(action, payload, notify));
      if (!conflicts.size) {
        dialog.close();
        return;
      }
      entries = entries.filter(entry => {
        if (conflicts.has(entry.order.codigo)) {
          if (!entry.row.classList.contains('batch-conflict')) {
            entry.row.classList.add('batch-conflict');
            const warning = document.createElement('p');
            warning.className = 'batch-conflict-label';
            warning.textContent = 'Revisa el estado de este pedido.';
            entry.row.append(warning);
          }
          return true;
        }
        removeEntry(entry);
        return false;
      });
      updateCount();
      setNotice(`Quedaron ${entries.length} ${entries.length === 1 ? 'pedido pendiente' : 'pedidos pendientes'}. Actualiza el listado para revisar los pedidos señalados.`);
    } catch (error) {
      if (dialog.open) setNotice(error.message || 'Intenta guardar el lote nuevamente.');
    } finally {
      setBusy(false);
    }
  });

  return {
    // noticeOrders: pedidos del lote que pueden recibir el aviso automático (0 si los avisos están apagados).
    open(nextAction, orders, source, noticeOrders = 0) {
      action = nextAction;
      catalog = source;
      dialog.dataset.vista = views[action];
      const [title, instruction] = actions[action];
      byId('titulo-lote').textContent = title;
      byId('instruccion-lote').textContent = instruction;
      noticeOption.hidden = action !== 'enviar' || !noticeOrders;
      noticeCheckbox.checked = true;
      byId('texto-aviso-lote').textContent = noticeOrders === 1
        ? 'Avisar por WhatsApp al pedido autorizado'
        : `Avisar por WhatsApp a los ${noticeOrders} pedidos autorizados`;
      byId('opciones-lote').hidden = action !== 'preparar';
      common.replaceChildren(new Option('Selecciona un tamaño', ''), ...catalog.mercaderias.map(type => new Option(type, type)));
      declaration.replaceChildren(new Option('Selecciona una categoría', ''),
        ...catalog.declaraciones.map(value => new Option(value, value)));
      declaration.value = declarationForEditing(catalog);
      declarationNotice.textContent = '';
      entries.forEach(removeEntry);
      entries = orders.map(renderEntry);
      list.replaceChildren(...entries.map(entry => entry.row));
      renderTotals(orders);
      updateCount();
      setNotice();
      setBusy(false);
      dialog.showModal();
      if (action === 'preparar') common.focus();
      else cancel.focus();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}
