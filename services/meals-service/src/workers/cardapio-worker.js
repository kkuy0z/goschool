require("dotenv").config({path:require("path").resolve(__dirname,"../../../../.env")});
const mysql=require("mysql2/promise");
const amqp=require("amqplib");

const pool=mysql.createPool({
  host:process.env.MYSQL_HOST||"127.0.0.1",
  port:Number(process.env.MYSQL_PORT||3306),
  user:process.env.MYSQL_USER,
  password:process.env.MYSQL_PASSWORD,
  database:process.env.MYSQL_DATABASE||"goschool",
  ssl: process.env.MYSQL_SSL === "true"
    ? {
        ca: process.env.MYSQL_SSL_CA || undefined,
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== "false",
      }
    : undefined,
  waitForConnections:true,
  connectionLimit:5
});
const QUEUE="goschool.cardapio.import";
const allowedDays=new Set(["segunda","terca","quarta","quinta","sexta","sabado"]);
const allowedCategories=new Set(["cafe_manha","almoco","lanche"]);

function numberOrNull(value){
  if(value===undefined||value===null||String(value).trim()==="") return null;
  const n=Number(String(value).replace(",","."));
  if(!Number.isFinite(n)||n<0) throw new Error("Valor nutricional inválido.");
  return n;
}
function parseAllergens(value){
  if(!value) return [];
  if(Array.isArray(value)) return value;
  const text=String(value).trim();
  if(!text) return [];
  try { const parsed=JSON.parse(text); if(Array.isArray(parsed)) return parsed; } catch {}
  return text.split(/[;,]/).map(x=>x.trim()).filter(Boolean);
}
async function processImport(message){
  const {importacaoId,usuarioId,rows}=message;
  let escolaId = Number(message.escolaId) || null;
  const conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [existing] = await conn.execute("SELECT escola_id,status,criado_por FROM cardapio_importacoes WHERE id=? FOR UPDATE", [importacaoId]);
    if (!existing.length) throw new Error("Importação não encontrada.");
    escolaId = Number(existing[0].escola_id);
    if (!Number.isSafeInteger(escolaId) || escolaId <= 0 ||
        (message.escolaId != null && Number(message.escolaId) !== escolaId)) {
      throw new Error("Contexto escolar da importação inválido.");
    }
    if (Number(existing[0].criado_por) !== Number(usuarioId)) {
      throw new Error("O usuário do evento não corresponde ao criador da importação.");
    }
    const [memberships] = await conn.execute(
      "SELECT 1 FROM escola_usuarios WHERE escola_id=? AND usuario_id=? AND papel='admin_escolar' AND status='ativo' LIMIT 1",
      [escolaId,usuarioId],
    );
    if (!memberships.length) throw new Error("O criador não possui acesso administrativo ativo nesta escola.");
    if (existing[0].status === "concluida") {
      await conn.commit();
      return;
    }
    await conn.execute("UPDATE cardapio_importacoes SET status='processando' WHERE id=? AND escola_id=?",[importacaoId, escolaId]);
    for(let i=0;i<rows.length;i++){
      const row=rows[i];
      const nome=String(row.nome||"").trim();
      const categoria=String(row.categoria||"").trim();
      const dia=String(row.dia_semana||"").trim().toLowerCase();
      if(nome.length<2||nome.length>180||!allowedCategories.has(categoria)||!allowedDays.has(dia)) throw new Error("Linha "+(i+2)+": nome, categoria ou dia inválido.");
      const horario=String(row.horario||"").trim()||null;
      const calorias=numberOrNull(row.calorias);
      const proteina=numberOrNull(row.proteina);
      const carboidrato=numberOrNull(row.carboidrato);
      const imagem=String(row.imagem||"").trim()||null;
      const alergicos=parseAllergens(row.alergicos);
      const [result]=await conn.execute(
        "INSERT INTO refeicoes(escola_id,nome,descricao,categoria,dia_semana,horario,calorias,proteina,carboidrato,imagem,alergicos,observacoes,criado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [escolaId,nome,String(row.descricao||"").trim()||null,categoria,dia,horario,calorias,proteina,carboidrato,imagem,JSON.stringify(alergicos),String(row.observacoes||"").trim()||null,usuarioId]
      );
    }
    await conn.execute("UPDATE cardapio_importacoes SET status='concluida',linhas_importadas=?,concluido_em=CURRENT_TIMESTAMP WHERE id=? AND escola_id=?",[rows.length,importacaoId,escolaId]);
    await conn.commit();
  } catch(error) {
    await conn.rollback();
    const [retryRows] = await pool.execute(
      "INSERT INTO cardapio_import_tentativas(importacao_id,tentativas,ultimo_erro) VALUES(?,1,?) ON DUPLICATE KEY UPDATE tentativas=tentativas+1,ultimo_erro=VALUES(ultimo_erro)",
      [importacaoId, String(error.message || "Falha no processamento").slice(0, 1000)],
    );
    const [attemptRows] = await pool.execute("SELECT tentativas FROM cardapio_import_tentativas WHERE importacao_id=? LIMIT 1", [importacaoId]);
    const attempts = Number(attemptRows[0]?.tentativas || retryRows.insertId || 1);
    if (attempts >= 5) {
      await pool.execute("UPDATE cardapio_importacoes SET status='falhou',linhas_importadas=0,erros=?,concluido_em=CURRENT_TIMESTAMP WHERE id=? AND escola_id=?",[JSON.stringify([{erro:String(error.message || "Falha no processamento"),tentativas:attempts}]),importacaoId,escolaId]);
      console.error("[cardapio-worker] importação marcada como falha após tentativas:",importacaoId,error.message);
      return;
    }
    await pool.execute("UPDATE cardapio_importacoes SET status='recebida',linhas_importadas=0,erros=? WHERE id=? AND escola_id=?",[JSON.stringify([{erro:String(error.message || "Falha no processamento"),tentativa:attempts}]),importacaoId,escolaId]);
    throw error;
  } finally { conn.release(); }
}
async function main(){
  if(!process.env.RABBITMQ_URL) throw new Error("Configure RABBITMQ_URL.");
  const connection=await amqp.connect(process.env.RABBITMQ_URL);
  const channel=await connection.createChannel();
  await channel.assertQueue(QUEUE,{durable:true});
  channel.prefetch(1);
  console.log("[cardapio-worker] aguardando importações Excel...");
  channel.consume(QUEUE,async msg=>{
    if(!msg) return;
    let payload;
    try {
      payload=JSON.parse(msg.content.toString("utf8"));
    } catch(error) {
      console.error("[cardapio-worker] mensagem JSON inválida; descartada:",error.message);
      channel.nack(msg,false,false);
      return;
    }
    try {
      await processImport(payload);
      channel.ack(msg);
    } catch(error) {
      console.error("[cardapio-worker] falha temporária; tarefa será reenfileirada:",error.message);
      channel.nack(msg,false,true);
    }
  });
}
main().catch(error=>{console.error("[cardapio-worker] inicialização:",error);process.exit(1);});
