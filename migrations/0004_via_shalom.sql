ALTER TABLE pedidos_despacho ADD COLUMN via_shalom TEXT NOT NULL DEFAULT 'terrestre'
  CHECK (via_shalom IN ('terrestre', 'aereo'));
