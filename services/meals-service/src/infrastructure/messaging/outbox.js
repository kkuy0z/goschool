async function enqueueOutboxEvent(conn, { chaveEvento, tipoEvento, payload }) {
  if (!chaveEvento || !tipoEvento || payload == null) {
    throw new Error("Evento Outbox inválido.");
  }

  await conn.execute(
    "INSERT INTO outbox_eventos (chave_evento,tipo_evento,payload) VALUES (?,?,?)",
    [chaveEvento, tipoEvento, JSON.stringify(payload)],
  );
}

module.exports = { enqueueOutboxEvent };
