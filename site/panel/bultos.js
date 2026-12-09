import { declarationForEditing } from './preparacion.js';

const format = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 2 });

export function showPackageMeasures(values) {
  return values.map((value, index) => index < 3 ? Number((value * 100).toFixed(8)) : value);
}

export function fillEmptyMeasures(inputs, source) {
  if (!source) return;
  showPackageMeasures(source).forEach((value, index) => {
    const input = inputs[index];
    if (input.value === '' && !input.validity.badInput) input.value = value;
  });
}

// Medidas en una línea («30 × 30 × 12 cm · 2 kg»): las personalizadas o, si no hay, las del tamaño elegido.
// Devuelve '' si faltan datos.
function measureText({ mercaderia, medidas }, catalog) {
  const source = medidas ?? catalog.medidas[mercaderia];
  const metrics = source ? showPackageMeasures(source) : [];
  const valid = metrics.length === 4 && metrics.every((value, index) =>
    Number.isFinite(value) && (index === 3 ? value >= 0 : value > 0));
  if (!valid) return '';
  return `${metrics.slice(0, 3).map(value => format.format(value)).join(' × ')} cm · ${format.format(metrics[3])} kg`;
}

export function createPackageList(host, catalog, reference) {
  const template = document.getElementById('fila-preparacion-lote');
  const entries = [];

  function add(bundle = {}, { removable = true, readOnly = false, focus = false } = {}) {
    if (readOnly) {
      const summary = document.createElement('div');
      summary.className = 'package-line package-readonly';
      const tile = document.createElement('span');
      tile.className = 'package-tile';
      tile.innerHTML = '<i class="icon box-icon" aria-hidden="true"></i>';
      const description = document.createElement('p');
      const type = document.createElement('strong');
      type.textContent = bundle.mercaderia;
      description.append(type, ` · ${bundle.cantidad} ${bundle.cantidad === 1 ? 'bulto' : 'bultos'}`);
      const declaration = document.createElement('small');
      declaration.className = 'readonly-declaration';
      declaration.innerHTML = '<i class="icon tag-icon" aria-hidden="true"></i>';
      declaration.append(bundle.declaracion || 'Declaración jurada pendiente');
      description.append(declaration);
      const measures = document.createElement('span');
      measures.className = 'package-measures';
      const size = measureText(bundle, catalog);
      measures.hidden = !size;
      measures.innerHTML = '<i class="icon ruler-icon" aria-hidden="true"></i>';
      measures.append(size);
      summary.append(tile, description, measures);
      host.append(summary);
      entries.push({ line: summary, read: () => bundle });
      return;
    }

    const line = template.content.firstElementChild.cloneNode(true);
    const type = line.querySelector('[name=mercaderia]');
    const declaration = line.querySelector('[name=declaracion]');
    const quantity = line.querySelector('[name=cantidad]');
    const custom = line.querySelector('.batch-custom');
    const dimensions = [...custom.querySelectorAll('input')];
    const toggle = line.querySelector('.batch-measure-toggle');
    const remove = line.querySelector('.remove-package');
    const summary = toggle.querySelector('.measure-summary');
    line.querySelector('legend').textContent = `Bultos de ${reference}`;
    for (const field of line.querySelectorAll('[name]')) field.removeAttribute('name');
    type.append(...catalog.mercaderias.map(value => new Option(value, value)));
    type.value = bundle.mercaderia ?? '';
    declaration.append(...catalog.declaraciones.map(value => new Option(value, value)));
    declaration.value = declarationForEditing(catalog, bundle);
    quantity.value = bundle.cantidad ?? 1;

    const read = () => ({
      mercaderia: type.value,
      cantidad: quantity.valueAsNumber,
      medidas: custom.hidden ? null : dimensions.map((input, index) => input.valueAsNumber / (index < 3 ? 100 : 1)),
      declaracion: declaration.value,
    });
    const update = () => {
      const current = read();
      summary.textContent = measureText(current, catalog)
        || (!current.mercaderia ? 'Elige un tamaño' : custom.hidden ? 'Sin medidas' : 'Completa las medidas');
    };
    function updateType() {
      if (!custom.hidden) fillEmptyMeasures(dimensions, catalog.medidas[type.value]);
      update();
    }
    function toggleMeasures(enabled, source = catalog.medidas[type.value]) {
      custom.hidden = !enabled;
      toggle.setAttribute('aria-expanded', String(enabled));
      dimensions.forEach(input => { input.disabled = !enabled; });
      if (enabled) fillEmptyMeasures(dimensions, source);
      update();
    }
    const entry = { line, type, declaration, read, updateType };
    remove.hidden = !removable;
    remove.addEventListener('click', () => {
      const index = entries.indexOf(entry);
      entries[index === 0 ? 1 : index - 1]?.type?.focus();
      entries.splice(index, 1);
      line.remove();
    });
    toggle.addEventListener('click', () => toggleMeasures(custom.hidden));
    type.addEventListener('change', updateType);
    line.addEventListener('input', update);
    entries.push(entry);
    host.append(line);
    toggleMeasures(Boolean(bundle.medidas), bundle.medidas ?? undefined);
    if (focus) type.focus();
  }

  return {
    add,
    read: () => entries.map(entry => entry.read()),
    setDeclaration(value) {
      for (const entry of entries) entry.declaration.value = value;
      return entries.length;
    },
    setFirstType(type) {
      const first = entries[0];
      if (!first?.type) return;
      first.type.value = type;
      first.updateType();
    },
    dispose() {
      for (const { line } of entries) line.remove();
      entries.length = 0;
    },
  };
}
