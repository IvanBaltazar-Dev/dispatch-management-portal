ALTER TABLE pedidos_despacho ADD COLUMN canal_compra TEXT
  CHECK (canal_compra IS NULL OR canal_compra = 'tiktok');
