"use strict";

/*
 * GET /api/v1/workspace  -> estado operacional da empresa da sessão, com revisão atual.
 * PUT /api/v1/workspace  -> grava o estado. Corpo: { "baseRevision": 7, "state": { ... } }
 *
 * Leitura: qualquer usuário autenticado com ao menos um módulo liberado da empresa.
 * Escrita: somente coleções cujo módulo o usuário possui (lib/permissions.js).
 *
 * Concorrência: a gravação só ocorre se baseRevision ainda for a revisão do banco.
 * Caso contrário a resposta é 409 REVISAO_DESATUALIZADA e nada é alterado; a
 * interface deve recarregar o estado antes de gravar de novo.
 *
 * A atualização e o registro de auditoria acontecem em uma única instrução SQL:
 * ou ambos existem ou nenhum existe.
 *
 * Respostas: 200, 400 (JSON), 401, 403 (módulo), 404 (empresa sem estado),
 * 409 (conflito), 413 (tamanho), 422 (estado inválido), 405, 503.
 */

const { ApiError } = require("../../lib/errors");
const { consultar } = require("../../lib/db");
const {
  comErros,
  exigirMetodo,
  protegerAlteracao,
  lerCorpoJson,
  enviarDados,
  hashIp,
  userAgent,
} = require("../../lib/http");
const { exigirSessao, exigirPermissao, exigirAlgumaPermissao } = require("../../lib/auth");
const { registrarAuditoria } = require("../../lib/audit");
const { MODULOS, COLECAO_MODULO } = require("../../lib/permissions");
const {
  validarFormato,
  validarInvariantes,
  colecoesAlteradas,
  modulosNecessarios,
  ajustesDaAlteracao,
  processarExclusoesPecas,
  alteracoesExclusivasCodigoPecas,
  podeEditarCodigosSemAlmoxarifado,
  serializarCanonico,
  dadosApoioAlmoxarifado,
  validarNovosVinculosPecas,
  validarRetiradasVinculadas,
  sincronizarRetiradasVinculadas,
} = require("../../lib/workspace");

const { assignPartCodes } = require("../../lib/part-codes");

const LIMITE_CORPO_BYTES = 1500 * 1024;

const NOMES_MODULO = {
  admin: "Administrador",
  almoxarifado: "Almoxarifado",
  veiculos: "Veículos",
  manutencao: "Manutenção",
  combustivel: "Combustível",
  relatorios: "Relatórios",
};

const SQL_LER_ESTADO = "SELECT revision, state FROM fleet_workspace_state WHERE company_id = $1";

const ESTADO_VAZIO = JSON.stringify({
  schemaVersion: 2,
  configuracoes: { alertaTrocaOleoKm: 1000, alertaTrocaOleoDias: 30 },
  veiculos: [],
  pecas: [],
  ferramentas: [],
  retiradasFerramentas: [],
  movimentacoes: [],
  pecasExternas: [],
  manutencoes: [],
  despesas: [],
  abastecimentos: [],
  entradasCombustivel: [],
  trocasOleo: [],
});

/*
 * Atualização atômica: só altera se a revisão ainda for a esperada, e registra a
 * auditoria apenas quando a alteração ocorreu (a CTE de auditoria lê de "atualizado").
 */
const SQL_GRAVAR_ESTADO = `
WITH atualizado AS (
  UPDATE fleet_workspace_state
     SET state = $2::jsonb, revision = revision + 1, updated_at = NOW(), updated_by = $3::uuid
   WHERE company_id = $1::uuid AND revision = $4::bigint
  RETURNING revision
), auditoria AS (
  INSERT INTO audit_logs (company_id, actor_user_id, action, entity, entity_id, result, metadata, ip_hash, user_agent)
  SELECT $1::uuid, $3::uuid, 'ESTADO_ATUALIZADO', 'fleet_workspace_state', $1::text, 'SUCCESS', $5::jsonb, $6::text, $7::text
    FROM atualizado
  RETURNING id
)
SELECT revision FROM atualizado`;

/*
 * Lê o estado da empresa. Se não existir, cria um estado vazio automaticamente
 * (idempotente: só cria se não existir). Assim o primeiro acesso não mostra erro
 * e o usuário pode cadastrar dados reais.
 */
async function lerEstadoAtual(empresaId, usuarioId) {
  const linhas = await consultar(SQL_LER_ESTADO, [empresaId], { leitura: true });
  if (linhas[0]) {
    return { revision: Number(linhas[0].revision), state: linhas[0].state };
  }
  // Cria estado vazio (idempotente: ON CONFLICT DO NOTHING)
  const criado = await consultar(
    `INSERT INTO fleet_workspace_state (company_id, schema_version, state, revision, updated_by)
     VALUES ($1::uuid, 2, $2::jsonb, 1, $3::uuid)
     ON CONFLICT (company_id) DO NOTHING
     RETURNING revision, state`,
    [empresaId, ESTADO_VAZIO, usuarioId],
  );
  if (criado[0]) {
    return { revision: Number(criado[0].revision), state: criado[0].state };
  }
  // Outro request criou ao mesmo tempo: reler
  const relido = await consultar(SQL_LER_ESTADO, [empresaId], { leitura: true });
  if (!relido[0]) {
    throw new ApiError(500, "BANCO_ERRO", "Não foi possível inicializar os dados da empresa.");
  }
  return { revision: Number(relido[0].revision), state: relido[0].state };
}


/* Retorna somente dados dos módulos liberados na sessão. Relatórios/admin têm leitura global. */
function filtrarEstadoPorPermissao(estado, permissoes) {
  const todas = permissoes.includes("admin") || permissoes.includes("relatorios");
  const visiveis = new Set();
  if (todas) {
    Object.keys(COLECAO_MODULO).forEach((colecao) => visiveis.add(colecao));
  } else {
    if (permissoes.includes("veiculos")) visiveis.add("veiculos");
    if (permissoes.includes("almoxarifado")) {
      ["pecas", "ferramentas", "retiradasFerramentas", "movimentacoes", "pecasExternas", "gastosExternos"].forEach((c) => visiveis.add(c));
    }
    if (permissoes.includes("manutencao")) {
      ["manutencoes", "despesas", "trocasOleo", "pecasExternas", "veiculos", "pecas", "movimentacoes"].forEach((c) => visiveis.add(c));
    }
    if (permissoes.includes("combustivel")) {
      ["abastecimentos", "entradasCombustivel", "veiculos"].forEach((c) => visiveis.add(c));
    }
  }
  const filtrado = { schemaVersion: estado.schemaVersion };
  for (const colecao of Object.keys(COLECAO_MODULO)) {
    if (colecao === "configuracoes") {
      filtrado.configuracoes = permissoes.includes("admin") ? (estado.configuracoes || {}) : {};
    } else {
      filtrado[colecao] = visiveis.has(colecao) ? (estado[colecao] || [])
        : permissoes.includes("almoxarifado") ? dadosApoioAlmoxarifado(estado, colecao) : [];
    }
  }
  if (visiveis.has("pecas") && estado.sequenciasPecas) filtrado.sequenciasPecas = estado.sequenciasPecas;
  return filtrado;
}

async function responderLeitura(req, res, sessao) {
  exigirAlgumaPermissao(sessao);
  const atual = await lerEstadoAtual(sessao.empresa.id, sessao.usuario.id);
  enviarDados(res, 200, { revision: atual.revision, state: filtrarEstadoPorPermissao(atual.state, sessao.permissoes) });
}

async function responderGravacao(req, res, sessao) {
  const corpo = await lerCorpoJson(req, LIMITE_CORPO_BYTES);
  const base = corpo.baseRevision;
  if (!Number.isInteger(base) || base < 1) {
    throw new ApiError(400, "DADOS_INVALIDOS", "Informe a revisão lida (baseRevision).");
  }
  const recebido = corpo.state;
  if (!recebido || typeof recebido !== "object" || Array.isArray(recebido)) {
    throw new ApiError(400, "DADOS_INVALIDOS", "Informe o estado a ser gravado (state).");
  }

  const atual = await lerEstadoAtual(sessao.empresa.id, sessao.usuario.id);
  if (atual.revision !== base) {
    throw new ApiError(409, "REVISAO_DESATUALIZADA", "Os dados foram alterados por outro usuário. Recarregue antes de salvar.", {
      revisaoAtual: atual.revision,
    });
  }

  const novo = { ...recebido };
  // Metadado reservado ao servidor; jamais aceite um contador enviado pelo cliente.
  delete novo.sequenciasPecas;
  if (atual.state.sequenciasPecas) novo.sequenciasPecas = atual.state.sequenciasPecas;
  // Campos ocultos na leitura são preservados no servidor; o cliente não pode apagá-los
  // ao salvar um módulo para o qual não possui permissão de escrita.
  const visivel = filtrarEstadoPorPermissao(atual.state, sessao.permissoes);
  for (const [colecao, modulo] of Object.entries(COLECAO_MODULO)) {
    if (sessao.permissoes.includes("admin") || sessao.permissoes.includes(modulo)) continue;
    const valorPadrao = colecao === "configuracoes" ? {} : [];
    const recebidoColecao = recebido[colecao] ?? valorPadrao;
    const atualColecao = atual.state[colecao] ?? valorPadrao;
    const podeLerColecao = sessao.permissoes.includes("admin") ||
      sessao.permissoes.includes("relatorios") ||
      (sessao.permissoes.includes("manutencao") && ["veiculos", "pecas", "movimentacoes", "pecasExternas"].includes(colecao)) ||
      (sessao.permissoes.includes("combustivel") && colecao === "veiculos") ||
      (sessao.permissoes.includes("almoxarifado") && ["veiculos", "manutencoes"].includes(colecao));
    if (podeLerColecao && serializarCanonico(recebidoColecao) !== serializarCanonico(visivel[colecao] ?? valorPadrao)) {
      throw new ApiError(403, "SEM_PERMISSAO", `Seu perfil não pode alterar a coleção ${colecao}.`);
    }
    // Coleções ocultas na leitura são preservadas; coleções visíveis de apoio são somente leitura.
    novo[colecao] = atualColecao;
  }

  const formato = validarFormato(novo);
  if (formato.length) {
    throw new ApiError(422, "ESTADO_INVALIDO", formato[0], { erros: formato });
  }

  const alteradas = colecoesAlteradas(atual.state, novo);
  for (const modulo of modulosNecessarios(alteradas)) {
    if (!MODULOS.includes(modulo) || !sessao.permissoes.includes(modulo)) {
      const colecoesNegadas = alteradas.filter((c) => COLECAO_MODULO[c] === modulo);
      if (modulo === "almoxarifado" && podeEditarCodigosSemAlmoxarifado(atual.state, novo, sessao.permissoes, colecoesNegadas)) continue;
      // Tentativas negadas também ficam registradas: são sinal relevante de uso indevido.
      await registrarAuditoria({
        acao: "ESTADO_NEGADO",
        entidade: "fleet_workspace_state",
        entidadeId: sessao.empresa.id,
        resultado: "DENIED",
        usuarioId: sessao.usuario.id,
        empresaId: sessao.empresa.id,
        metadados: { colecoes: colecoesNegadas, modulo },
        ipHash: hashIp(req),
        userAgent: userAgent(req),
      });
      throw new ApiError(403, "SEM_PERMISSAO", `Seu perfil não pode alterar ${colecoesNegadas.join(", ")} (módulo ${NOMES_MODULO[modulo] || modulo}).`);
    }
  }

  const idsTrocasOleoNovas = new Set((novo.trocasOleo || []).map((troca) => troca.id));
  const trocasOleoExcluidas = (atual.state.trocasOleo || []).filter((troca) => !idsTrocasOleoNovas.has(troca.id));
  if (trocasOleoExcluidas.length) {
    if (!sessao.permissoes.includes("admin")) {
      await registrarAuditoria({
        acao: "OLEO_EXTERNO_EXCLUSAO_NEGADA",
        entidade: "trocasOleo",
        entidadeId: sessao.empresa.id,
        resultado: "DENIED",
        usuarioId: sessao.usuario.id,
        empresaId: sessao.empresa.id,
        metadados: { ids: trocasOleoExcluidas.map((troca) => troca.id) },
        ipHash: hashIp(req),
        userAgent: userAgent(req),
      });
      throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir registros de troca de óleo.");
    }
  }

  // A exclusão de troca e das saídas correspondentes é uma única atualização atômica.
  const movimentosRemanescentes = new Set((novo.movimentacoes || []).map(m => m.id));
  for (const troca of trocasOleoExcluidas) {
    const ids = [troca.movimentacaoId, ...(troca.extraMovimentacaoIds || [])].filter(Boolean);
    if (ids.some(id => movimentosRemanescentes.has(id))) {
      throw new ApiError(422, "RETIRADA_VINCULADA", "Exclua a troca de óleo juntamente com todas as retiradas vinculadas para recompor o estoque.");
    }
  }
  for (const collection of ["manutencoes", "despesas"]) {
    const remaining = new Set((novo[collection] || []).map(item => item.id));
    if (!sessao.permissoes.includes("admin") && (atual.state[collection] || []).some(item => !remaining.has(item.id))) {
      throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir manutenções e despesas.");
    }
  }

  const idsPecasExternasNovas = new Set((novo.pecasExternas || []).map((peca) => peca.id));
  const pecasExternasExcluidas = (atual.state.pecasExternas || []).filter((peca) => !idsPecasExternasNovas.has(peca.id));
  if (pecasExternasExcluidas.length && !sessao.permissoes.includes("admin")) {
    await registrarAuditoria({
      acao: "PECA_EXTERNA_EXCLUSAO_NEGADA",
      entidade: "pecasExternas",
      entidadeId: sessao.empresa.id,
      resultado: "DENIED",
      usuarioId: sessao.usuario.id,
      empresaId: sessao.empresa.id,
      metadados: { ids: pecasExternasExcluidas.map((peca) => peca.id) },
      ipHash: hashIp(req),
      userAgent: userAgent(req),
    });
    throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir registros de peças externas.");
  }

  const idsMovimentacoesNovas = new Set((novo.movimentacoes || []).map((movimento) => movimento.id));
  const retiradasExcluidas = (atual.state.movimentacoes || []).filter((movimento) =>
    movimento.tipo === "Saida" && !idsMovimentacoesNovas.has(movimento.id)
  );
  if (retiradasExcluidas.length && !sessao.permissoes.includes("admin")) {
    await registrarAuditoria({
      acao: "RETIRADA_PECA_EXCLUSAO_NEGADA",
      entidade: "movimentacoes",
      entidadeId: sessao.empresa.id,
      resultado: "DENIED",
      usuarioId: sessao.usuario.id,
      empresaId: sessao.empresa.id,
      metadados: { ids: retiradasExcluidas.map((movimento) => movimento.id) },
      ipHash: hashIp(req),
      userAgent: userAgent(req),
    });
    throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir retiradas de peças.");
  }

  const abastecimentosAtuais = atual.state.abastecimentos || [];
  const abastecimentosNovos = novo.abastecimentos || [];
  const idsAbastecimentosNovos = new Set(abastecimentosNovos.map((abastecimento) => abastecimento.id));
  const abastecimentosExcluidos = abastecimentosAtuais.filter((abastecimento) => !idsAbastecimentosNovos.has(abastecimento.id));
  if (abastecimentosExcluidos.length && !sessao.permissoes.includes("admin")) {
    await registrarAuditoria({
      acao: "ABASTECIMENTO_EXCLUSAO_NEGADA",
      entidade: "abastecimentos",
      entidadeId: sessao.empresa.id,
      resultado: "DENIED",
      usuarioId: sessao.usuario.id,
      empresaId: sessao.empresa.id,
      metadados: { ids: abastecimentosExcluidos.map((abastecimento) => abastecimento.id) },
      ipHash: hashIp(req),
      userAgent: userAgent(req),
    });
    throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir abastecimentos.");
  }

  const entradasAtuais = atual.state.entradasCombustivel || [];
  const entradasNovas = novo.entradasCombustivel || [];
  const idsEntradasNovas = new Set(entradasNovas.map((entrada) => entrada.id));
  const entradasExcluidas = entradasAtuais.filter((entrada) => !idsEntradasNovas.has(entrada.id));
  if (entradasExcluidas.length && !sessao.permissoes.includes("admin")) {
    await registrarAuditoria({
      acao: "ENTRADA_COMBUSTIVEL_EXCLUSAO_NEGADA",
      entidade: "entradasCombustivel",
      entidadeId: sessao.empresa.id,
      resultado: "DENIED",
      usuarioId: sessao.usuario.id,
      empresaId: sessao.empresa.id,
      metadados: { ids: entradasExcluidas.map((entrada) => entrada.id) },
      ipHash: hashIp(req),
      userAgent: userAgent(req),
    });
    throw new ApiError(403, "EXCLUSAO_RESTRITA", "Somente administradores podem excluir entradas de combustível.");
  }
  if (entradasExcluidas.length) {
    const litrosDisponiveis = entradasNovas.reduce((total, entrada) => total + Number(entrada.quantidade || 0), 0);
    const litrosConsumidos = (novo.abastecimentos || []).reduce((total, abastecimento) => total + Number(abastecimento.litros || 0), 0);
    if (litrosDisponiveis - litrosConsumidos < -0.001) {
      throw new ApiError(422, "ENTRADA_COMBUSTIVEL_EM_USO", "Não é possível excluir esta entrada: o saldo de combustível ficaria negativo.");
    }
  }

  const ajustes = ajustesDaAlteracao(atual.state, novo);
  if (ajustes.alterados.length) {
    throw new ApiError(422, "AJUSTE_IMUTAVEL", "Ajustes de estoque já registrados não podem ser alterados ou excluídos.");
  }
  if (ajustes.novos.length) {
    if (!sessao.permissoes.includes("admin")) {
      throw new ApiError(403, "AJUSTE_RESTRITO", "Somente administradores podem ajustar a quantidade em estoque.");
    }
    if (!sessao.reauthAte || new Date(sessao.reauthAte) <= new Date()) {
      throw new ApiError(403, "REAUTENTICACAO_NECESSARIA", "Confirme sua senha de administrador para registrar o ajuste.");
    }
  }

  if (validarRetiradasVinculadas(atual.state, novo).length) {
    throw new ApiError(422, "RETIRADA_VINCULADA", "Não é possível excluir ou alterar os vínculos de uma retirada vinculada. Verifique também os campos da correção.");
  }
  const pecasExcluidas = processarExclusoesPecas(atual.state, novo, sessao);
  const sincronizadas = sincronizarRetiradasVinculadas(atual.state, novo);
  const codigosPecas = assignPartCodes(atual.state, novo, sessao.permissoes.includes("admin"));
  const invariantes = [...validarInvariantes(novo), ...validarNovosVinculosPecas(atual.state, novo)];
  if (invariantes.length) {
    throw new ApiError(422, "ESTADO_INVALIDO", invariantes[0], { erros: invariantes });
  }

  const gravado = await consultar(SQL_GRAVAR_ESTADO, [
    sessao.empresa.id,
    JSON.stringify(novo),
    sessao.usuario.id,
    base,
    JSON.stringify({ colecoesAlteradas: colecoesAlteradas(atual.state, novo), revisaoAnterior: base, ajustesRegistrados: ajustes.novos.map((m) => m.id), pecasExcluidas: pecasExcluidas.map(p => p.id), codigosPecasAlterados: alteracoesExclusivasCodigoPecas(atual.state, novo) || [] }),
    hashIp(req),
    userAgent(req),
  ]);

  if (!gravado[0]) {
    const agora = await lerEstadoAtual(sessao.empresa.id, sessao.usuario.id);
    throw new ApiError(409, "REVISAO_DESATUALIZADA", "Os dados foram alterados por outro usuário. Recarregue antes de salvar.", {
      revisaoAtual: agora.revision,
    });
  }

  const podeLerPecas = sessao.permissoes.some(p => ["admin", "almoxarifado", "manutencao", "relatorios"].includes(p));
  const visiveisAposGravar = filtrarEstadoPorPermissao(novo, sessao.permissoes);
  const retiradasAtualizadas = Object.fromEntries(Object.entries(sincronizadas).map(([key, rows]) => [key, rows.filter(r => visiveisAposGravar[key].some(v => v.id === r.id))]));
  enviarDados(res, 200, { retiradasAtualizadas, revision: Number(gravado[0].revision), ...(codigosPecas.length ? { codigosPecas } : {}), ...(pecasExcluidas.length ? { pecasExcluidas } : {}), ...(podeLerPecas && novo.sequenciasPecas ? { sequenciasPecas: novo.sequenciasPecas } : {}) });
}

async function handler(req, res) {
  exigirMetodo(req, ["GET", "PUT"]);
  if (req.method === "PUT") protegerAlteracao(req);

  const sessao = await exigirSessao(req);
  if (req.method === "GET") return responderLeitura(req, res, sessao);
  exigirAlgumaPermissao(sessao);
  return responderGravacao(req, res, sessao);
}

module.exports = comErros(handler);

