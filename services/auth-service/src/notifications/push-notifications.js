"use strict";

const webpush = require("web-push");

let configured = false;
function configure() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return false;
  if (!configured) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  }
  return true;
}

function getPublicKey() {
  return configure() ? process.env.VAPID_PUBLIC_KEY : null;
}

async function sendToUser(pool, userId, payload) {
  if (!configure()) {
    return { configured: false, total: 0, sent: 0, failed: 0 };
  }

  const [rows] = await pool.execute(
    "SELECT id, endpoint, p256dh, auth FROM notificacoes_push_dispositivos WHERE usuario_id=? AND ativo=1",
    [userId],
  );

  const result = {
    configured: true,
    total: rows.length,
    sent: 0,
    failed: 0,
  };

  for (const row of rows) {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 },
      );
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      if (error.statusCode === 404 || error.statusCode === 410) {
        await pool.execute(
          "UPDATE notificacoes_push_dispositivos SET ativo=0 WHERE id=?",
          [row.id],
        );
      } else {
        console.error("[push] Falha no envio:", error.statusCode || error.message);
      }
    }
  }

  return result;
}

module.exports = { configure, getPublicKey, sendToUser };
