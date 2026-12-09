-- Avisos automáticos por WhatsApp Cloud API.
-- Un aviso solo entra a la cola si el cliente lo autorizó (notificar_whatsapp) y el asesor
-- pidió avisar al confirmar el despacho (avisar_al_despachar). Ambos empiezan en 0.

ALTER TABLE pedidos_despacho ADD COLUMN avisar_al_despachar INTEGER NOT NULL DEFAULT 0
  CHECK (avisar_al_despachar IN (0, 1));

ALTER TABLE avisos_whatsapp ADD COLUMN revision_reenvio INTEGER NOT NULL DEFAULT 0
  CHECK (revision_reenvio >= 0);

ALTER TABLE avisos_whatsapp ADD COLUMN ultimo_aceptado_en TEXT;

-- Confirmaciones de entrega que envía Meta por webhook, por identificador de mensaje.
CREATE TABLE IF NOT EXISTS entregas_aviso_whatsapp (
  meta_id TEXT PRIMARY KEY,
  estado TEXT NOT NULL CHECK (estado IN ('entregado', 'fallo_entrega'))
);

DROP TRIGGER IF EXISTS generar_aviso_whatsapp;

CREATE TRIGGER generar_aviso_whatsapp
AFTER UPDATE OF despachado_en ON pedidos_despacho
WHEN OLD.despachado_en IS NULL AND NEW.despachado_en IS NOT NULL
  AND NEW.avisar_al_despachar = 1 AND NEW.notificar_whatsapp = 1
  AND NEW.whatsapp_preparado_en IS NULL
BEGIN
  INSERT INTO avisos_whatsapp (pedido_id) VALUES (NEW.id) ON CONFLICT (pedido_id) DO NOTHING;
END;
