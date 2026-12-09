"use strict";

async function enqueueOutboxEvent(conn, { chaveEvento, tipoEvento, payload }) {
  const escolaId = Number(payload?.escolaId);
  if (!chaveEvento || !tipoEvento || payload == null ||
      !Number.isSafeInteger(escolaId) || escolaId <= 0) {
    throw new Error("Evento Outbox inválido ou sem escolaId.");
  }

  await conn.execute(
    "INSERT INTO outbox_eventos (escola_id,chave_evento,tipo_evento,payload) VALUES (?,?,?,?)",
    [escolaId,chaveEvento,tipoEvento,JSON.stringify(payload)],
  );
}

module.exports = { enqueueOutboxEvent };
