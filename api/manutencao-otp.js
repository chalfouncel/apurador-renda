export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST." });
  }

  const endereco = process.env.VISTORIA_URL?.trim();
  if (!endereco) {
    return falha(res, "CONFIG_AUSENTE", "VISTORIA_URL não está disponível neste deploy do Apurador.");
  }

  let destino;
  try {
    const site = new URL(endereco);
    if (site.protocol !== "https:" || site.username || site.password) throw new Error();
    destino = new URL("/api/manutencao-otp", site.origin);
  } catch {
    return falha(res, "CONFIG_INVALIDA", "VISTORIA_URL precisa ser uma URL HTTPS válida no Apurador.");
  }

  let resposta;
  try {
    resposta = await fetch(destino, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(25000)
    });
  } catch (erro) {
    const timeout = erro.name === "TimeoutError" || erro.name === "AbortError";
    return timeout
      ? falha(res, "TEMPO_ESGOTADO", "O Vistoria não respondeu a tempo. Confira os logs antes de solicitar outro código.")
      : falha(res, "CONEXAO", "O Apurador não conseguiu conectar à rota de manutenção do Vistoria.");
  }

  if (resposta.status >= 300 && resposta.status < 400) {
    return falha(res, "REDIRECIONAMENTO", "A rota do Vistoria redirecionou a chamada. Use o domínio final de produção em VISTORIA_URL.", resposta.status);
  }

  const dados = await resposta.json().catch(() => null);
  if (resposta.ok && dados?.success === true) return res.status(200).json({ success: true });

  const motivo = String(dados?.error ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (motivo.includes("variaveis de ambiente incompletas")) {
    return falha(res, "CONFIG_VISTORIA", "Faltam variáveis de ambiente no projeto Vistoria.", resposta.status);
  }
  if (motivo.includes("erro resend")) {
    return falha(res, "RESEND", "O Resend recusou o e-mail de manutenção. Consulte o erro no painel do Resend.", resposta.status);
  }
  if (/erro ao (criar usuario|atualizar senha|atualizar profile)/.test(motivo)) {
    return falha(res, "SUPABASE", "O Vistoria não conseguiu preparar a conta de manutenção no Supabase.", resposta.status);
  }
  if (resposta.status === 401 || resposta.status === 403) {
    return falha(res, "VISTORIA_BLOQUEADO", "A rota de manutenção do Vistoria recusou a chamada do Apurador.", resposta.status);
  }
  if (resposta.status === 404 || resposta.status === 405) {
    return falha(res, "ROTA_VISTORIA", "A rota publicada no Vistoria não aceitou o pedido de manutenção.", resposta.status);
  }
  return falha(res, "RESPOSTA_VISTORIA", "O Vistoria não confirmou o envio. Confira os logs da função de manutenção no Vistoria.", resposta.status);
}

function falha(res, etapa, mensagem, statusVistoria) {
  console.error("Falha na manutenção", { etapa, statusVistoria });
  return res.status(503).json({ error: mensagem, etapa });
}
