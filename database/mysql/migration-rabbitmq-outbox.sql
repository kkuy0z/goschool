-- Outbox transacional para publicação confiável de eventos no RabbitMQ.
-- Seguro para executar em bancos onde a tabela já foi criada.

CREATE TABLE IF NOT EXISTS outbox_eventos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    chave_evento VARCHAR(190) NOT NULL,
    tipo_evento VARCHAR(120) NOT NULL,
    payload JSON NOT NULL,
    status ENUM('pendente','processando','enviado','falha') NOT NULL DEFAULT 'pendente',
    tentativas INT UNSIGNED NOT NULL DEFAULT 0,
    disponivel_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    enviado_em DATETIME DEFAULT NULL,
    ultimo_erro TEXT DEFAULT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_outbox_chave_evento (chave_evento),
    KEY idx_outbox_status_disponivel (status, disponivel_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
