CREATE TABLE limites_solicitudes (
  origen TEXT PRIMARY KEY NOT NULL,
  vence_en INTEGER NOT NULL,
  intentos INTEGER NOT NULL CHECK (intentos > 0)
) WITHOUT ROWID;

CREATE INDEX limites_solicitudes_vencimiento ON limites_solicitudes (vence_en);

CREATE TABLE pedidos_jumpseller_recibidos (
  solicitud TEXT PRIMARY KEY NOT NULL
) WITHOUT ROWID;

INSERT INTO pedidos_jumpseller_recibidos (solicitud)
SELECT solicitud FROM pedidos_despacho WHERE solicitud GLOB 'jumpseller:*';

CREATE TRIGGER registrar_pedido_jumpseller
AFTER INSERT ON pedidos_despacho
WHEN NEW.solicitud GLOB 'jumpseller:*'
BEGIN
  INSERT INTO pedidos_jumpseller_recibidos (solicitud) VALUES (NEW.solicitud);
END;
