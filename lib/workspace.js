"use strict";

/*
 * Estado operacional da empresa (veículos, almoxarifado, manutenção, óleo,
 * combustível e configurações), guardado em fleet_workspace_state.
 *
 * Este módulo valida o que é gravado no servidor. A interface pode mostrar regras
 * de negócio, mas quem decide se o dado entra no banco é o servidor:
 *  - formato do estado e ausência de credenciais dentro dele;
 *  - permissão por módulo para cada coleção alterada;
 *  - invariantes: referências entre registros, valores positivos e estoque não negativo.
 *
 * Controle de concorrência: a gravação informa a revisão que o cliente leu. O banco
 * só aceita se a revisão ainda for a atual (ver api/v1/workspace.js).
 */

const { ApiError } = require("./errors");
const { COLECAO_MODULO, COLECOES } = require("./permissions");

// "configuracoes" é um objeto; todas as demais coleções são listas de registros.
const COLECOES_LISTA = COLECOES.filter((c) => c !== "configuracoes");
const CHAVES_PERMITIDAS = new Set(["schemaVersion", "configuracoes", "sequenciasPecas", ...COLECOES]);
const CHAVES_SENSIVEIS = /senha|password|token|secret|hash|credencial/i;
const LIMITE_ITENS_POR_COLECAO = 5000;
const LIMITE_MENSAGENS = 20;

function ehObjeto(valor) {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor);
}

/* Quantidades de estoque aceitam até 3 casas decimais (ex.: 1/2 = 0,5). */
function quantidadeComTresCasas(valor) {
  return typeof valor === "number" && Number.isFinite(valor) && Math.round(valor * 1000) / 1000 === valor;
}

/*
 * Ajustes de estoque: os já gravados não podem ser alterados nem excluídos; os novos
 * precisam de administrador com senha confirmada (a regra de quem pode fazer fica em api/v1/workspace.js).
 */
function ajustesDaAlteracao(atual, novo) {
  const idsAtuais = new Map((atual.movimentacoes || []).filter((m) => m && m.tipo === "Ajuste").map((m) => [m.id, JSON.stringify(m)]));
  const movimentosNovos = (novo.movimentacoes || []).filter((m) => m && m.tipo === "Ajuste");
  const alterados = [...idsAtuais.keys()].filter((id) => {
    const registro = (novo.movimentacoes || []).find((m) => m && m.id === id);
    return !registro || JSON.stringify(registro) !== idsAtuais.get(id);
  });
  const novos = movimentosNovos.filter((m) => !idsAtuais.has(m.id));
  return { alterados, novos };
}

/* Procura chaves sensíveis em qualquer nível. Credenciais nunca vão para o estado. */
function chavesSensiveis(valor, caminho = "", profundidade = 0) {
  if (profundidade > 12) return [];
  const achados = [];
  if (Array.isArray(valor)) {
    valor.forEach((item, indice) => achados.push(...chavesSensiveis(item, `${caminho}[${indice}]`, profundidade + 1)));
  } else if (ehObjeto(valor)) {
    for (const [chave, conteudo] of Object.entries(valor)) {
      if (CHAVES_SENSIVEIS.test(chave)) achados.push(`${caminho}.${chave}`.replace(/^\./, ""));
      achados.push(...chavesSensiveis(conteudo, `${caminho}.${chave}`.replace(/^\./, ""), profundidade + 1));
    }
  }
  return achados;
}

function validarFormato(estado) {
  const erros = [];
  if (!ehObjeto(estado)) return ["O estado enviado deve ser um objeto."];

  if ("usuarios" in estado) {
    erros.push("Usuários não são armazenados no estado. Use o cadastro de usuários.");
  }
  for (const chave of Object.keys(estado)) {
    if (!CHAVES_PERMITIDAS.has(chave)) erros.push(`Campo não reconhecido no estado: ${chave}.`);
  }
  const sensiveis = chavesSensiveis(estado);
  if (sensiveis.length) erros.push("O estado não pode conter credenciais ou segredos.");

  for (const colecao of COLECOES_LISTA) {
    const itens = estado[colecao];
    if (itens === undefined) continue; // coleção ausente = vazia (compatibilidade com estados antigos)
    if (!Array.isArray(itens)) {
      erros.push(`A coleção ${colecao} deve ser uma lista.`);
      continue;
    }
    if (itens.length > LIMITE_ITENS_POR_COLECAO) {
      erros.push(`A coleção ${colecao} excede o limite de ${LIMITE_ITENS_POR_COLECAO} registros.`);
    }
    if (itens.some((item) => !ehObjeto(item))) {
      erros.push(`Todos os registros de ${colecao} devem ser objetos.`);
    }
  }

  const config = estado.configuracoes;
  if (config !== undefined) {
    if (!ehObjeto(config)) {
      erros.push("configuracoes deve ser um objeto.");
    } else {
      for (const chave of ["alertaTrocaOleoKm", "alertaTrocaOleoDias"]) {
        if (config[chave] !== undefined && (!Number.isFinite(config[chave]) || config[chave] < 0)) {
          erros.push(`${chave} deve ser um número zero ou maior.`);
        }
      }
    }
  }
  return erros;
}

function idsUnicos(colecao, itens, erros) {
  const vistos = new Set();
  for (const item of itens) {
    if (typeof item.id !== "string" || !item.id) {
      erros.push(`Registro sem identificador em ${colecao}.`);
      continue;
    }
    if (vistos.has(item.id)) erros.push(`Identificador duplicado em ${colecao}: ${item.id}.`);
    vistos.add(item.id);
  }
  return vistos;
}

/*
 * Invariantes entre registros. Espelham as regras já aprovadas na demonstração
 * (js/core) em nível de integridade: referências existentes, quantidades positivas
 * e saldo de estoque nunca negativo.
 */
function validarInvariantes(estado) {
  const erros = [];
  const veiculos = idsUnicos("veiculos", estado.veiculos || [], erros);
  const pecas = idsUnicos("pecas", estado.pecas || [], erros);
  const ferramentas = idsUnicos("ferramentas", estado.ferramentas || [], erros);
  idsUnicos("retiradasFerramentas", estado.retiradasFerramentas || [], erros);
  const manutencoes = new Map();
  for (const m of estado.manutencoes || []) {
    if (m && typeof m.id === "string") manutencoes.set(m.id, m);
  }
  idsUnicos("movimentacoes", estado.movimentacoes || [], erros);
  idsUnicos("pecasExternas", estado.pecasExternas || [], erros);
  idsUnicos("manutencoes", estado.manutencoes || [], erros);
  idsUnicos("despesas", estado.despesas || [], erros);
  idsUnicos("abastecimentos", estado.abastecimentos || [], erros);
  idsUnicos("entradasCombustivel", estado.entradasCombustivel || [], erros);
  idsUnicos("trocasOleo", estado.trocasOleo || [], erros);
  const movimentacoesPorId = new Map((estado.movimentacoes || []).map((m) => [m.id, m]));
  const codigosFerramentas = new Set();
  const patrimoniosFerramentas = new Set();
  for (const ferramenta of estado.ferramentas || []) {
    const codigo = String(ferramenta.codigo || "").trim().toLowerCase();
    if (!codigo) erros.push(`Ferramenta ${ferramenta.id} sem código.`);
    if (codigo && codigosFerramentas.has(codigo)) erros.push(`Código de ferramenta duplicado: ${ferramenta.codigo}.`);
    codigosFerramentas.add(codigo);
    const patrimonio = String(ferramenta.patrimonio || "").trim().toLowerCase();
    if (patrimonio && patrimoniosFerramentas.has(patrimonio)) erros.push(`Patrimônio de ferramenta duplicado: ${ferramenta.patrimonio}.`);
    if (patrimonio) patrimoniosFerramentas.add(patrimonio);
  }
  const emprestimosAtivos = new Set();
  for (const retirada of estado.retiradasFerramentas || []) {
    if (!ferramentas.has(retirada.ferramentaId)) erros.push(`Retirada de ferramenta ${retirada.id} referencia ferramenta inexistente.`);
    if (!String(retirada.responsavel || "").trim()) erros.push(`Retirada de ferramenta ${retirada.id} sem responsável.`);
    if (typeof retirada.dataRetirada !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(retirada.dataRetirada)) erros.push(`Data inválida na retirada de ferramenta ${retirada.id}.`);
    if (typeof retirada.previsaoDevolucao !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(retirada.previsaoDevolucao) || retirada.previsaoDevolucao < retirada.dataRetirada) erros.push(`Previsão inválida na retirada de ferramenta ${retirada.id}.`);
    if (!retirada.devolvidaEm) {
      if (emprestimosAtivos.has(retirada.ferramentaId)) erros.push(`Ferramenta ${retirada.ferramentaId} possui mais de um empréstimo ativo.`);
      emprestimosAtivos.add(retirada.ferramentaId);
    } else if (typeof retirada.devolvidaEm !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(retirada.devolvidaEm) || retirada.devolvidaEm < retirada.dataRetirada || !String(retirada.condicaoDevolucao || "").trim()) {
      erros.push(`Devolução inválida na retirada de ferramenta ${retirada.id}.`);
    }
  }

  // Código de peça é um atributo editável, não a chave de identidade.
  // Duplicidades novas são controladas por assignPartCodes na transição de estado.

  const saldo = new Map();
  for (const m of estado.movimentacoes || []) {
    if (!["Entrada", "Saida", "Ajuste"].includes(m.tipo)) erros.push(`Tipo de movimentação inválido: ${m.id}.`);
    if (!pecas.has(m.pecaId)) erros.push(`Movimentação ${m.id} referencia peça inexistente.`);
    const quantidadeOk = m.tipo === "Ajuste"
      ? quantidadeComTresCasas(m.quantidade) && m.quantidade !== 0
      : quantidadeComTresCasas(m.quantidade) && m.quantidade > 0;
    if (!quantidadeOk) erros.push(`Quantidade inválida na movimentação ${m.id}.`);
    if (m.veiculoId && !veiculos.has(m.veiculoId)) erros.push(`Movimentação ${m.id} referencia veículo inexistente.`);
    if (m.manutencaoId && !manutencoes.has(m.manutencaoId)) erros.push(`Movimentação ${m.id} referencia manutenção inexistente.`);
    if (!quantidadeOk) continue;
    // Milésimos inteiros: a soma não sofre erro de ponto flutuante (0,1 + 0,2).
    const milesimos = Math.round(m.quantidade * 1000);
    const variacao = m.tipo === "Saida" ? -milesimos : milesimos;
    saldo.set(m.pecaId, (saldo.get(m.pecaId) || 0) + variacao);
  }
  for (const [pecaId, valor] of saldo) {
    if (valor < 0) erros.push(`Saldo negativo no estoque da peça ${pecaId}.`);
  }

  for (const m of estado.manutencoes || []) {
    if (!veiculos.has(m.veiculoId)) erros.push(`Manutenção ${m.id} referencia veículo inexistente.`);
  }
  for (const d of estado.despesas || []) {
    if (!manutencoes.has(d.manutencaoId)) erros.push(`Despesa ${d.id} referencia manutenção inexistente.`);
    if (!Number.isFinite(d.valor) || d.valor < 0) erros.push(`Valor inválido na despesa ${d.id}.`);
  }
  idsUnicos("gastosExternos", estado.gastosExternos || [], erros);
  for (const g of estado.gastosExternos || []) {
    if (!["Peça", "Insumo"].includes(g.tipo)) erros.push(`Tipo inválido no gasto externo ${g.id}.`);
    if (!quantidadeComTresCasas(g.quantidade) || !(g.quantidade > 0)) erros.push(`Quantidade inválida no gasto externo ${g.id}.`);
    if (!Number.isFinite(g.valorTotal) || g.valorTotal < 0) erros.push(`Valor inválido no gasto externo ${g.id}.`);
  }
  for (const e of estado.pecasExternas || []) {
    if (!veiculos.has(e.veiculoId)) erros.push(`Peça externa ${e.id} referencia veículo inexistente.`);
    if (e.manutencaoId) {
      const manutencao = manutencoes.get(e.manutencaoId);
      if (!manutencao) erros.push(`Peça externa ${e.id} referencia manutenção inexistente.`);
      else if (manutencao.veiculoId !== e.veiculoId) erros.push(`Peça externa ${e.id} pertence a manutenção de outro veículo.`);
    }
  }
  for (const a of estado.abastecimentos || []) {
    if (!veiculos.has(a.veiculoId)) erros.push(`Abastecimento ${a.id} referencia veículo inexistente.`);
    if (!(a.litros > 0)) erros.push(`Litros inválidos no abastecimento ${a.id}.`);
  }
  for (const e of estado.entradasCombustivel || []) {
    if (!(e.quantidade > 0)) erros.push(`Quantidade inválida na entrada de combustível ${e.id}.`);
    if (e.valorTotal !== undefined && e.valorTotal !== null && (!Number.isFinite(e.valorTotal) || e.valorTotal < 0)) {
      erros.push(`Valor inválido na entrada de combustível ${e.id}.`);
    }
    if (e.valorUnitario !== undefined && e.valorUnitario !== null && (!Number.isFinite(e.valorUnitario) || e.valorUnitario < 0)) {
      erros.push(`Preço por litro inválido na entrada de combustível ${e.id}.`);
    }
  }
  for (const t of estado.trocasOleo || []) {
    if (!veiculos.has(t.veiculoId)) erros.push(`Troca de óleo ${t.id} referencia veículo inexistente.`);
    if (t.manutencaoId && !manutencoes.has(t.manutencaoId)) erros.push(`Troca de óleo ${t.id} referencia manutenção inexistente.`);
    if (t.movimentacaoId && !movimentacoesPorId.has(t.movimentacaoId)) erros.push(`Troca de óleo ${t.id} referencia retirada inexistente.`);
    if (t.extraMovimentacaoIds != null && (!Array.isArray(t.extraMovimentacaoIds) || t.extraMovimentacaoIds.some(id => !movimentacoesPorId.has(id)))) erros.push(`Troca de óleo ${t.id} referencia retirada adicional inexistente ou inválida.`);
    if (t.origem === "Externo") {
      if (!String(t.especificacao || "").trim()) erros.push(`Óleo externo ${t.id} sem especificação.`);
      if (typeof t.quantidade !== "number" || !Number.isFinite(t.quantidade) || t.quantidade <= 0) erros.push(`Quantidade inválida no óleo externo ${t.id}.`);
      if (typeof t.valorUnitario !== "number" || !Number.isFinite(t.valorUnitario) || t.valorUnitario < 0) erros.push(`Valor unitário inválido no óleo externo ${t.id}.`);
      if (typeof t.data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t.data)) erros.push(`Data inválida no óleo externo ${t.id}.`);
      if (!String(t.responsavel || "").trim()) erros.push(`Óleo externo ${t.id} sem responsável.`);
    }
  }
  return erros;
}

/* Lista de mensagens de validação (formato + invariantes), limitada para resposta. */
function validarEstado(estado) {
  const formato = validarFormato(estado);
  if (formato.length) return formato.slice(0, LIMITE_MENSAGENS);
  return validarInvariantes(estado).slice(0, LIMITE_MENSAGENS);
}

/* JSON canônico (chaves ordenadas) para comparar coleções sem depender da ordem. */
function serializarCanonico(valor) {
  if (Array.isArray(valor)) return `[${valor.map(serializarCanonico).join(",")}]`;
  if (ehObjeto(valor)) {
    return `{${Object.keys(valor).sort().map((k) => `${JSON.stringify(k)}:${serializarCanonico(valor[k])}`).join(",")}}`;
  }
  return JSON.stringify(valor === undefined ? null : valor);
}

/* Exceção restrita para administrador sem acesso operacional ao Almoxarifado:
 * apenas códigos de peças ativas já existentes podem mudar. IDs, demais campos
 * e todas as outras coleções continuam sujeitos às permissões normais. */
function alteracoesExclusivasCodigoPecas(atual, novo) {
  const a = atual.pecas || [], b = novo.pecas || [];
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return null;
  const edits = [];
  for (let i = 0; i < a.length; i++) {
    const {codigo:anterior,...antes} = a[i];
    const {codigo,...depois} = b[i];
    if (serializarCanonico(antes) !== serializarCanonico(depois)) return null;
    if (anterior !== codigo) {
      if (a[i].exclusao || b[i].exclusao) return null;
      edits.push({id:a[i].id,anterior,codigo});
    }
  }
  return edits;
}

function podeEditarCodigosSemAlmoxarifado(atual, novo, permissoes, colecoesNegadas) {
  return Array.isArray(permissoes) && permissoes.includes("admin") &&
    colecoesNegadas.length === 1 && colecoesNegadas[0] === "pecas" &&
    Boolean(alteracoesExclusivasCodigoPecas(atual,novo)?.length);
}

/* Exclusão lógica, com auditoria emitida exclusivamente pelo servidor.
 * O cadastro e os movimentos de peças excluídas são imutáveis.
 * Uma exclusão não pode ser combinada com alterações de movimentos da mesma peça. */
function processarExclusoesPecas(atual, novo, sessao, agora = new Date()) {
  const anteriores = new Map((atual.pecas || []).map(p => [p.id,p]));
  const seguintes = new Map((novo.pecas || []).map(p => [p.id,p]));
  const excluidas = [];
  const erro = (msg) => { throw new ApiError(422,"PECA_EXCLUIDA",msg); };
  const movimentos = (state,id) => (state.movimentacoes || []).filter(m => m.pecaId === id).sort((a,b) => String(a.id).localeCompare(String(b.id)));
  const mesmasMovimentacoes = id => serializarCanonico(movimentos(atual,id)) === serializarCanonico(movimentos(novo,id));
  for (const [id, antes] of anteriores) {
    const depois = seguintes.get(id);
    if (!depois) erro("Exclusão física de peça não permitida. Utilize o botão Excluir peça para preservar o histórico.");
    if (antes.exclusao) {
      if (serializarCanonico(antes) !== serializarCanonico(depois) || !mesmasMovimentacoes(id)) erro("O cadastro e o histórico de peça excluída não podem ser alterados.");
      continue;
    }
    if (!Object.hasOwn(depois,"exclusao")) continue;
    if (!sessao.permissoes.includes("admin")) throw new ApiError(403,"EXCLUSAO_RESTRITA","Somente administradores podem excluir peças.");
    const {exclusao, ...cadastro} = depois;
    const motivo = typeof exclusao?.motivo === "string" ? exclusao.motivo.trim() : "";
    if (!motivo || motivo.length > 500) erro("Informe o motivo da exclusão (até 500 caracteres).");
    if (serializarCanonico(antes) !== serializarCanonico(cadastro) || !mesmasMovimentacoes(id)) erro("A exclusão não pode alterar o cadastro ou as movimentações da peça na mesma operação.");
    const saldo = movimentos(atual,id).reduce((sum,m) => sum + (m.tipo === "Saida" ? -1 : 1) * Math.round(m.quantidade*1000),0)/1000;
    const data = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(agora);
    depois.exclusao = {motivo, data, em:agora.toISOString(),usuarioId:sessao.usuario.id,responsavel:sessao.usuario.nome,saldo};
    excluidas.push({id,exclusao:depois.exclusao});
  }
  for (const [id,p] of seguintes) {
    if (!anteriores.has(id) && Object.hasOwn(p,"exclusao")) erro("Não é possível criar peça diretamente no arquivo de exclusões.");
  }
  return excluidas;
}

/* Coleções cujo conteúdo muda entre o estado guardado e o enviado. */
function colecoesAlteradas(anterior, novo) {
  const alteradas = [];
  for (const colecao of Object.keys(COLECAO_MODULO)) {
    const valorPadrao = colecao === "configuracoes" ? null : [];
    const antes = serializarCanonico(anterior ? anterior[colecao] ?? valorPadrao : valorPadrao);
    const depois = serializarCanonico(novo[colecao] ?? valorPadrao);
    if (antes !== depois) alteradas.push(colecao);
  }
  return alteradas;
}

/* Módulos necessários para gravar as coleções alteradas (sem repetição). */
function modulosNecessarios(colecoes) {
  return [...new Set(colecoes.map((c) => COLECAO_MODULO[c]))];
}

/* Novos vínculos não podem apontar para manutenção concluída nem de outro veículo.
 * O histórico já gravado permanece válido após o encerramento da manutenção. */
function validarNovosVinculosPecas(atual, novo) {
  const erros = [];
  const manutencoes = new Map((novo.manutencoes || []).map(m => [m.id,m]));
  for (const colecao of ["movimentacoes","pecasExternas","trocasOleo"]) {
    const anteriores = new Map((atual[colecao] || []).map(p => [p.id,p]));
    for (const p of novo[colecao] || []) {
      if (!p.manutencaoId || (colecao === "movimentacoes" && p.tipo !== "Saida")) continue;
      const anterior = anteriores.get(p.id);
      if (anterior && anterior.manutencaoId === p.manutencaoId && anterior.veiculoId === p.veiculoId) continue;
      const m = manutencoes.get(p.manutencaoId);
      if (!m || m.veiculoId !== p.veiculoId || !["Aberta","Em andamento"].includes(m.status)) {
        erros.push(`O vínculo da peça ${p.id} exige uma manutenção aberta do veículo selecionado.`);
      }
    }
  }
  return erros;
}

/* Uma retirada vinculada pode ser corrigida sem romper seus vínculos.
 * Apenas campos operacionais são editáveis; a exclusão atômica continua permitida. */
const CAMPOS_CORRECAO_RETIRADA = new Set(["data","quantidade","valorUnitario","responsavel","observacao"]);
function validarRetiradasVinculadas(atual, novo) {
  const anteriores = new Map((atual.movimentacoes || []).map(m=>[m.id,m]));
  const seguintes = new Map((novo.movimentacoes || []).map(m=>[m.id,m]));
  const oleos = new Map((novo.trocasOleo || []).map(t=>[t.id,t]));
  const gastos = new Map((novo.gastosExternos || []).map(g=>[g.id,g]));
  const ids = new Set();
  for (const t of atual.trocasOleo || []) if (oleos.has(t.id)) {
    for (const id of [t.movimentacaoId,...(t.extraMovimentacaoIds || [])]) if (id) ids.add(id);
  }
  for (const g of atual.gastosExternos || []) if (g.retiradaEstoque && gastos.has(g.id)) {
    if (g.movimentacaoId) ids.add(g.movimentacaoId);
    for (const m of anteriores.values()) if (m.gastoExternoId === g.id) ids.add(m.id);
  }
  const fixos = m => Object.fromEntries(Object.entries(m).filter(([k])=>!CAMPOS_CORRECAO_RETIRADA.has(k)));
  return [...ids].filter(id=>{
    const antes = anteriores.get(id), depois = seguintes.get(id);
    if (!antes || serializarCanonico(antes) === serializarCanonico(depois)) return false;
    if (!depois || depois.tipo !== "Saida" || serializarCanonico(fixos(antes)) !== serializarCanonico(fixos(depois))) return true;
    const data = typeof depois.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(depois.data) ? new Date(depois.data+"T00:00:00Z") : null;
    return !quantidadeComTresCasas(depois.quantidade) || depois.quantidade <= 0 ||
      !Number.isFinite(depois.valorUnitario) || depois.valorUnitario < 0 ||
      !data || !Number.isFinite(data.getTime()) || data.toISOString().slice(0,10) !== depois.data ||
      typeof depois.responsavel !== "string" || !depois.responsavel.trim() ||
      (depois.observacao != null && typeof depois.observacao !== "string");
  });
}

/* Sincronização exclusivamente no servidor após a verificação das permissões:
 * os custos derivados não exigem que o almoxarife tenha acesso à manutenção.
 * Data e responsável de uma troca de óleo são do serviço, não da saída física.
 * Para gasto externo, a própria baixa representa o gasto. */
function sincronizarRetiradasVinculadas(atual, novo) {
  const anteriores = new Map((atual.movimentacoes || []).map(m=>[m.id,m]));
  const movimentos = new Map((novo.movimentacoes || []).map(m=>[m.id,m]));
  const mudou = id => anteriores.has(id) && movimentos.has(id) &&
    serializarCanonico(anteriores.get(id)) !== serializarCanonico(movimentos.get(id));
  const trocasOleo = [], gastosExternos = [];
  const precos = m => ({quantidade:m.quantidade,valorUnitario:m.valorUnitario});
  const pecas = new Map((novo.pecas || []).map(p=>[p.id,p]));
  novo.trocasOleo = (novo.trocasOleo || []).map(original => {
    const t = {...original}, patch = {id:t.id};
    let alterou = false;
    if (mudou(t.movimentacaoId)) {
      Object.assign(patch,precos(movimentos.get(t.movimentacaoId)));
      alterou = true;
    }
    const ids = Array.isArray(t.extraMovimentacaoIds) ? t.extraMovimentacaoIds : [];
    if (ids.some(mudou)) {
      const anterioresPecas = t.pecasEstoque || [];
      patch.pecasEstoque = ids.map((id,i)=>{
        const m = movimentos.get(id), item = anterioresPecas[i];
        if (!m) return item; // referência inválida será rejeitada pelas invariantes
        const base = item?.pecaId === m.pecaId ? item : {pecaId:m.pecaId,descricao:pecas.get(m.pecaId)?.descricao || m.pecaId};
        return {...base,...precos(m)};
      });
      alterou = true;
    }
    if (alterou) trocasOleo.push(patch);
    return alterou ? {...t,...patch} : original;
  });
  novo.gastosExternos = (novo.gastosExternos || []).map(g => {
    if (!g.retiradaEstoque) return g;
    const m = movimentos.get(g.movimentacaoId) || [...movimentos.values()].find(m=>m.gastoExternoId === g.id);
    if (!m || !mudou(m.id)) return g;
    const patch = {id:g.id,...precos(m),valorTotal:Math.round((m.quantidade*m.valorUnitario+Number.EPSILON)*100)/100,
      data:m.data,responsavel:m.responsavel,observacao:m.observacao || ""};
    gastosExternos.push(patch);
    return {...g,...patch};
  });
  return {trocasOleo,gastosExternos};
}

/* Dados mínimos para localizar placas e vincular manutenções, sem acesso a documentos,
 * histórico interno, cadastros completos ou edição de módulos não autorizados. */
function dadosApoioAlmoxarifado(estado, colecao) {
  const campos = colecao === "veiculos" ? ["id","placa","marca","situacao","identificacao"]
    : colecao === "manutencoes" ? ["id","veiculoId","status","dataEntrada","descricaoProblema"] : null;
  if (!campos) return [];
  return (estado[colecao] || []).map(item => Object.fromEntries(campos.filter(c => Object.hasOwn(item,c)).map(c => [c,item[c]])));
}

module.exports = {
  dadosApoioAlmoxarifado,
  validarNovosVinculosPecas,
  validarRetiradasVinculadas,
  sincronizarRetiradasVinculadas,
  validarEstado,
  validarFormato,
  validarInvariantes,
  colecoesAlteradas,
  modulosNecessarios,
  ajustesDaAlteracao,
  processarExclusoesPecas,
  alteracoesExclusivasCodigoPecas,
  podeEditarCodigosSemAlmoxarifado,
  quantidadeComTresCasas,
  serializarCanonico,
  chavesSensiveis,
  LIMITE_ITENS_POR_COLECAO,
};

