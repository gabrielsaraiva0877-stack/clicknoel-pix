// Backend Click Store -> PushinPay
// Variáveis de ambiente (configure no Railway):
//   PUSHINPAY_TOKEN   = seu token da PushinPay (Painel > API)
//   PUSHINPAY_SANDBOX = "true" para testar no sandbox (opcional)
//   PUBLIC_URL        = URL pública deste backend, ex: https://seuapp.up.railway.app (opcional, ativa o webhook)
//   ALLOWED_ORIGIN    = domínio do seu site, ex: https://clickstore.com.br (opcional, padrão "*")

const express = require("express");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.ALLOWED_ORIGIN || "*" }));

const TOKEN = process.env.PUSHINPAY_TOKEN;
const BASE = process.env.PUSHINPAY_SANDBOX === "true"
  ? "https://api-sandbox.pushinpay.com.br/api"
  : "https://api.pushinpay.com.br/api";

const headers = () => ({
  Authorization: `Bearer ${TOKEN}`,
  Accept: "application/json",
  "Content-Type": "application/json",
});

// Guarda status recebidos via webhook (memória; reinicia junto com o servidor)
const statusCache = new Map();

function imgBase64(b64) {
  if (!b64) return "";
  return b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
}

// Cria a cobrança PIX
app.post("/gerar-pix", async (req, res) => {
  try {
    if (!TOKEN) return res.status(500).json({ message: "PUSHINPAY_TOKEN não configurado." });

    const amount = Number(req.body?.amount);
    const centavos = Math.round(amount * 100);
    if (!Number.isFinite(centavos) || centavos < 50) {
      return res.status(400).json({ message: "Valor mínimo é R$ 0,50." });
    }

    const body = { value: centavos };
    if (process.env.PUBLIC_URL) body.webhook_url = `${process.env.PUBLIC_URL}/webhook`;

    const r = await fetch(`${BASE}/pix/cashIn`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));

    if (!r.ok || !j.id) {
      return res.status(r.status || 500).json({ message: j.message || "Erro ao gerar PIX na PushinPay." });
    }

    statusCache.set(j.id, j.status);
    res.json({
      data: {
        id: j.id,
        status: j.status,
        copyPaste: j.qr_code,
        qrCodeBase64: imgBase64(j.qr_code_base64),
      },
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Erro de conexão com a PushinPay." });
  }
});

// Consulta status (o front chama a cada poucos segundos)
app.get("/status/:id", async (req, res) => {
  const id = req.params.id;
  const cached = statusCache.get(id);
  if (cached === "paid") return res.json({ status: "paid" });

  try {
    const r = await fetch(`${BASE}/transactions/${encodeURIComponent(id)}`, { headers: headers() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json({ status: cached || "unknown" });
    statusCache.set(id, j.status);
    res.json({ status: j.status });
  } catch {
    res.json({ status: cached || "unknown" });
  }
});

// Webhook da PushinPay (enviado quando o status muda)
app.post("/webhook", express.urlencoded({ extended: true }), (req, res) => {
  const { id, status } = req.body || {};
  if (id && status) {
    statusCache.set(id, status);
    console.log(`Webhook PushinPay: ${id} -> ${status}`);
  }
  res.sendStatus(200);
});

// Página de pagamento (index.html na mesma pasta do server.js)
const path = require("path");
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "index.html")));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor rodando na porta ${PORT}`));
