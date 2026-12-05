export function declarationForEditing(catalog, bundle) {
  const declaration = bundle?.declaracion || 'JUGUETES (USO PERSONAL)';
  return catalog.declaraciones.includes(declaration) ? declaration : '';
}

export function packagesOf(order) {
  if (order.shalom_bultos?.length) return order.shalom_bultos;
  return order.shalom_mercaderia && order.shalom_cantidad
    ? [{ mercaderia: order.shalom_mercaderia, cantidad: order.shalom_cantidad, medidas: order.shalom_medidas }]
    : [];
}

export function hasDeclarations(order, catalog) {
  const bundles = packagesOf(order);
  return bundles.length > 0 && bundles.every(bundle => catalog.declaraciones.includes(bundle.declaracion));
}
