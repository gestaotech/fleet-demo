/*
 * Regras de troca de óleo.
 *
 * Intervalos: NÃO existe intervalo universal. O intervalo em quilômetros e em meses é
 * informado em cada troca (ou fica pendente de configuração). O sistema apenas projeta os
 * próximos limites e classifica a situação.
 *
 * Situações possíveis:
 *   - 'Em dia'
 *   - 'Próxima da troca' (dentro da antecedência configurada, em km ou em dias)
 *   - 'Vencida por quilometragem'
 *   - 'Vencida por tempo'
 *   - 'Vencida por ambos'
 *   - 'Pendente de dados' (sem quilometragem da troca, sem intervalos ou sem km atual)
 *
 * Custo: quando a troca usa óleo do almoxarifado, o custo vem da movimentação de retirada
 * (movimentacaoId) e a troca não soma custo próprio — assim não há contagem duplicada.
 */
const Oil = (function () {
  const SITUACOES = [
    'Em dia',
    'Próxima da troca',
    'Vencida por quilometragem',
    'Vencida por tempo',
    'Vencida por ambos',
    'Pendente de dados',
  ];

  function find(state, id) {
    return state.trocasOleo.find(t => t.id === id) || null;
  }

  function recordsOf(state, veiculoId) {
    return state.trocasOleo
      .filter(t => t.veiculoId === veiculoId)
      .slice()
      .sort((a, b) => b.data.localeCompare(a.data) || b.id.localeCompare(a.id));
  }

  /* Última troca registrada para o veículo (a mais recente por data). */
  function lastChange(state, veiculoId) {
    return recordsOf(state, veiculoId)[0] || null;
  }

  function defaultConfiguracoes() {
    return { alertaTrocaOleoKm: 1000, alertaTrocaOleoDias: 30 };
  }

  function configuracoes(state) {
    const defaults = defaultConfiguracoes();
    const atual = state.configuracoes || {};
    const km = Number(atual.alertaTrocaOleoKm);
    const dias = Number(atual.alertaTrocaOleoDias);
    return {
      alertaTrocaOleoKm: Number.isFinite(km) && km >= 0 ? km : defaults.alertaTrocaOleoKm,
      alertaTrocaOleoDias: Number.isFinite(dias) && dias >= 0 ? dias : defaults.alertaTrocaOleoDias,
    };
  }

  /* Custo próprio da troca (zero quando o óleo veio do almoxarifado). */
  function ownCost(troca) {
    if (troca.movimentacaoId) return 0;
    const quantidade = Number(troca.quantidade);
    const valorUnitario = Number(troca.valorUnitario);
    if (!Number.isFinite(quantidade) || !Number.isFinite(valorUnitario)) return 0;
    return Utils.round2(quantidade * valorUnitario);
  }

  function withdrawalCost(state, troca) {
    if (!troca.movimentacaoId) return 0;
    const movimento = state.movimentacoes.find(m => m.id === troca.movimentacaoId);
    if (!movimento) return 0;
    return Utils.round2(Number(movimento.quantidade) * Number(movimento.valorUnitario));
  }

  /* Custo total da troca, considerando a origem (própria ou retirada do estoque). */
  function totalCost(state, troca) {
    const principal = troca.movimentacaoId ? withdrawalCost(state, troca) : ownCost(troca);
    const extrasEstoque = Array.isArray(troca.extraMovimentacaoIds) ? troca.extraMovimentacaoIds.reduce((sum, id) => {
      const movement = state.movimentacoes.find(item => item.id === id);
      return sum + (movement ? Utils.round2(Number(movement.quantidade) * Number(movement.valorUnitario)) : 0);
    }, 0) : 0;
    const extrasExternas = Array.isArray(troca.pecasExtras) ? troca.pecasExtras.reduce((sum, item) => {
      const quantidade = Number(item.quantidade);
      const valorUnitario = Number(item.valorUnitario);
      return sum + (Number.isFinite(quantidade) && Number.isFinite(valorUnitario) ? Utils.round2(quantidade * valorUnitario) : 0);
    }, 0) : 0;
    return Utils.round2(principal + extrasEstoque + extrasExternas);
  }

  /*
   * Situação da troca. `options.hoje` permite congelar a data de referência (usado nos testes).
   */
  function status(state, troca, options = {}) {
    const hoje = options.hoje || Utils.todayIso();
    const conf = configuracoes(state);
    const kmTroca = Number.isInteger(troca.quilometragem) ? troca.quilometragem : null;
    const intervaloKm = Number.isInteger(troca.intervaloKm) && troca.intervaloKm > 0 ? troca.intervaloKm : null;
    const intervaloMeses = Number.isInteger(troca.intervaloMeses) && troca.intervaloMeses > 0 ? troca.intervaloMeses : null;

    const limiteKm = kmTroca !== null && intervaloKm !== null ? kmTroca + intervaloKm : null;
    const limiteData = intervaloMeses !== null && Utils.isValidDate(troca.data) ? Utils.addMonths(troca.data, intervaloMeses) : null;

    const kmAtual = Vehicles.currentKm(state, troca.veiculoId);
    const kmRestante = limiteKm !== null && kmAtual !== null ? limiteKm - kmAtual : null;
    const diasRestantes = limiteData !== null ? Utils.daysBetween(hoje, limiteData) : null;

    const vencidaKm = kmRestante !== null && kmRestante <= 0;
    const vencidaTempo = diasRestantes !== null && diasRestantes <= 0;

    let situacao;
    if (vencidaKm && vencidaTempo) situacao = 'Vencida por ambos';
    else if (vencidaKm) situacao = 'Vencida por quilometragem';
    else if (vencidaTempo) situacao = 'Vencida por tempo';
    else if (kmRestante !== null && kmRestante <= conf.alertaTrocaOleoKm) situacao = 'Próxima da troca';
    else if (diasRestantes !== null && diasRestantes <= conf.alertaTrocaOleoDias) situacao = 'Próxima da troca';
    else if (limiteKm === null && limiteData === null) situacao = 'Pendente de dados';
    else if (limiteKm !== null && kmAtual === null) situacao = 'Pendente de dados';
    else situacao = 'Em dia';

    return {
      situacao,
      limiteKm,
      limiteData,
      kmTroca,
      kmAtual,
      kmRestante,
      diasRestantes,
      intervaloKm,
      intervaloMeses,
      avaliavel: limiteKm !== null || limiteData !== null,
    };
  }

  function withdrawalAllowed(state, veiculoId) {
    const veiculo = Vehicles.find(state, veiculoId);
    return Vehicles.isActive(veiculo);
  }

  function validate(state, data, editingId) {
    const errors = [];
    const existing = editingId ? find(state, editingId) : null;
    const veiculo = Vehicles.find(state, data.veiculoId);
    const dataTroca = data.data;
    const quilometragem = Utils.parseInteger(data.quilometragem);
    const pecaId = data.pecaId && data.pecaId !== 'Nenhuma' ? data.pecaId : null;
    const pecaSelecionada = pecaId ? Warehouse.findPart(state, pecaId) : null;
    const especificacao = pecaSelecionada ? pecaSelecionada.descricao : Utils.normalizeText(data.especificacao);
    const quantidade = Utils.parseDecimal(data.quantidade);
    const valorUnitarioInformado = Utils.parseMoney(data.valorUnitario);
    const dataCompra = data.dataCompra || data.data;
    const valorTotalCompraInformado = Utils.parseMoney(data.valorTotalCompra);
    const valorTotalCompra = Number.isFinite(valorTotalCompraInformado)
      ? valorTotalCompraInformado
      : (Number.isFinite(quantidade) && Number.isFinite(valorUnitarioInformado) ? Utils.round2(quantidade * valorUnitarioInformado) : NaN);
    const valorUnitario = data.origemExterna === true || data.origem === 'Externo'
      ? (Number.isFinite(quantidade) && quantidade > 0 && Number.isFinite(valorTotalCompra) ? valorTotalCompra / quantidade : valorUnitarioInformado)
      : valorUnitarioInformado;
    const responsavel = Utils.normalizeText(data.responsavel);
    const origemExterna = data.origemExterna === true || data.origem === 'Externo';
    const fornecedor = Utils.normalizeText(data.fornecedor);
    const formaPagamento = Utils.normalizeText(data.formaPagamento);
    const documentoCompra = Utils.normalizeText(data.documentoCompra);
    const motivo = Utils.normalizeText(data.motivo);
    const intervaloKm = data.intervaloKm === '' || data.intervaloKm === undefined || data.intervaloKm === null
      ? null : Utils.parseInteger(data.intervaloKm);
    const intervaloMeses = data.intervaloMeses === '' || data.intervaloMeses === undefined || data.intervaloMeses === null
      ? null : Utils.parseInteger(data.intervaloMeses);
    const manutencaoId = data.manutencaoId && data.manutencaoId !== 'Nenhuma' ? data.manutencaoId : null;

    if (!veiculo) errors.push('Selecione o veículo.');
    else if (!Vehicles.isActive(veiculo) && (!existing || existing.veiculoId !== veiculo.id)) {
      errors.push('Veículo inativo não pode receber novas trocas de óleo.');
    }
    if (!Utils.isValidDate(dataTroca)) errors.push('Informe a data da troca de óleo.');
    if (data.quilometragem !== '' && data.quilometragem !== undefined && data.quilometragem !== null) {
      if (!Number.isInteger(quilometragem) || quilometragem < 0) errors.push('A quilometragem da troca deve ser um número inteiro maior ou igual a zero.');
    } else {
      errors.push('Informe a quilometragem da troca de óleo.');
    }
    if (!especificacao) errors.push(origemExterna ? 'Informe a especificação do óleo comprado fora da empresa.' : 'Selecione a especificação do óleo no almoxarifado.');
    if (!Number.isFinite(quantidade) || quantidade <= 0) errors.push('Informe a quantidade de óleo em litros maior que zero.');
    if (!responsavel) errors.push('Informe o responsável pela troca.');
    if (intervaloKm !== null && (!Number.isInteger(intervaloKm) || intervaloKm <= 0)) errors.push('O intervalo em quilômetros deve ser um número inteiro maior que zero.');
    if (intervaloMeses !== null && (!Number.isInteger(intervaloMeses) || intervaloMeses <= 0)) errors.push('O intervalo em meses deve ser um número inteiro maior que zero.');

    if (!existing && !pecaId && !origemExterna) errors.push('Digite e selecione um óleo cadastrado no almoxarifado.');
    if (origemExterna && !Utils.isValidDate(dataCompra)) errors.push('Informe a data da compra do óleo.');
    if (origemExterna && !fornecedor) errors.push('Informe o fornecedor onde o óleo foi comprado.');
    if (origemExterna && (!Number.isFinite(valorTotalCompra) || valorTotalCompra <= 0)) errors.push('Informe o valor total pago pelo óleo (maior que zero).');
    if (origemExterna && (!Number.isFinite(valorUnitario) || valorUnitario <= 0)) errors.push('Não foi possível calcular o valor por litro do óleo externo.');

    if (pecaId) {
      const peca = Warehouse.activePart(state, pecaId);
      if (!peca) errors.push('Óleo selecionado não encontrado no almoxarifado.');
      else if (!Number.isInteger(quantidade) || quantidade <= 0) {
        errors.push('Para retirar óleo do almoxarifado, a quantidade deve ser um número inteiro de litros.');
      } else {
        const saldo = Warehouse.balance(state, peca.id);
        if (quantidade > saldo) errors.push(`Estoque insuficiente de ${peca.descricao}: disponível ${saldo} L, solicitado ${quantidade} L.`);
      }
    } else if (data.valorUnitario !== '' && data.valorUnitario !== undefined && data.valorUnitario !== null) {
      if (!Number.isFinite(valorUnitario) || valorUnitario < 0) errors.push('Informe um valor unitário válido (zero ou maior).');
    }

    const extras = Array.isArray(data.pecasExtras) ? data.pecasExtras : [];
    const pecasExtras = [];
    extras.forEach((item, index) => {
      const descricao = Utils.normalizeText(item && item.descricao);
      const qty = Utils.parseQuantidade(item && item.quantidade);
      const preco = Utils.parseMoney(item && item.valorUnitario);
      if (!descricao) errors.push('Informe a descrição da peça externa na linha ' + (index + 1) + '.');
      if (!Number.isFinite(qty) || qty <= 0) errors.push('Informe uma quantidade válida para a peça externa na linha ' + (index + 1) + '.');
      if (!Number.isFinite(preco) || preco < 0) errors.push('Informe um valor unitário válido para a peça externa na linha ' + (index + 1) + '.');
      if (descricao && Number.isFinite(qty) && qty > 0 && Number.isFinite(preco) && preco >= 0) {
        pecasExtras.push({ descricao, quantidade: qty, valorUnitario: preco });
      }
    });
    if (pecasExtras.length && !manutencaoId) {
      errors.push('Vincule a troca a uma manutenção para registrar peças externas somente nela.');
    }

    // Peças adicionais retiradas do almoxarifado. Cada linha gera sua própria saída.
    const extrasEstoque = Array.isArray(data.pecasEstoque) ? data.pecasEstoque : [];
    const pecasEstoque = [];
    const demandaEstoque = new Map();
    if (pecaId && Number.isFinite(quantidade) && quantidade > 0) {
      demandaEstoque.set(pecaId, quantidade);
    }
    extrasEstoque.forEach((item, index) => {
      const id = Utils.normalizeText(item && item.pecaId);
      const part = id ? Warehouse.activePart(state, id) : null;
      const qty = Utils.parseQuantidade(item && item.quantidade);
      if (!part) errors.push('Selecione uma peça cadastrada no almoxarifado na linha ' + (index + 1) + '.');
      if (!Number.isFinite(qty) || qty <= 0) errors.push('Informe uma quantidade válida para a peça do almoxarifado na linha ' + (index + 1) + '.');
      if (part && Number.isFinite(qty) && qty > 0) {
        pecasEstoque.push({ pecaId: part.id, descricao: part.descricao, quantidade: qty, valorUnitario: part.valorUnitario });
        demandaEstoque.set(part.id, (demandaEstoque.get(part.id) || 0) + qty);
      }
    });
    for (const [id, solicitada] of demandaEstoque) {
      const part = Warehouse.findPart(state, id);
      const saldo = part ? Warehouse.balance(state, id) : 0;
      const extrasDaPeca = pecasEstoque.some(item => item.pecaId === id);
      if (extrasDaPeca && solicitada > saldo) {
        errors.push('Estoque insuficiente para ' + part.descricao + ' considerando todas as linhas: disponível ' + Utils.formatQuantity(saldo) + ', solicitado ' + Utils.formatQuantity(solicitada) + '.');
      }
    }

    if (manutencaoId) {
      const manutencao = Maintenance.find(state, manutencaoId);
      if (!manutencao) errors.push('Manutenção vinculada não encontrada.');
      else if (manutencao.veiculoId !== data.veiculoId) errors.push('A manutenção vinculada pertence a outro veículo.');
      else if (manutencao.status === 'Concluída' && (!existing || existing.manutencaoId !== manutencaoId || existing.veiculoId !== data.veiculoId || pecaId || pecasExtras.length || pecasEstoque.length)) errors.push('Não é possível registrar uma troca ou peças em uma manutenção concluída.');
    }

    return {
      errors,
      value: {
        veiculoId: data.veiculoId,
        data: dataTroca,
        quilometragem,
        especificacao,
        quantidade,
        valorUnitario: Number.isFinite(valorUnitario) ? valorUnitario : 0,
        dataCompra: origemExterna ? dataCompra : null,
        valorTotalCompra: origemExterna && Number.isFinite(valorTotalCompra) ? Utils.round2(valorTotalCompra) : null,
        formaPagamento: origemExterna ? formaPagamento : '',
        documentoCompra: origemExterna ? documentoCompra : '',
        responsavel,
        observacao: Utils.normalizeText(data.observacao),
        intervaloKm,
        intervaloMeses,
        manutencaoId,
        pecaId,
        origem: origemExterna ? 'Externo' : (pecaId ? 'Estoque' : (existing?.origem || 'Externo')),
        fornecedor,
        motivo,
        pecasExtras,
        pecasEstoque,
      },
    };
  }

  /*
   * Registra uma troca. Quando a peça vem do almoxarifado, cria a retirada vinculada
   * (o custo passa a ser o da movimentação) para não duplicar valores.
   */
  function create(state, data) {
    const checked = validate(state, data, null);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const veiculo = Vehicles.find(state, checked.value.veiculoId);
    const movimentacoesAntes = state.movimentacoes.length;
    let movimentacaoId = null;
    let valorUnitario = checked.value.valorUnitario;
    const extraMovimentacaoIds = [];
    const observacaoBase = `Troca de óleo em ${veiculo ? veiculo.placa : checked.value.veiculoId}`;

    if (checked.value.pecaId) {
      const peca = state.pecas.find(p => p.id === checked.value.pecaId);
      const retirada = Warehouse.registerWithdrawal(state, {
        pecaId: checked.value.pecaId,
        quantidade: checked.value.quantidade,
        veiculoId: checked.value.veiculoId,
        manutencaoId: checked.value.manutencaoId || null,
        responsavel: checked.value.responsavel,
        data: checked.value.data,
        observacao: `Óleo para ${observacaoBase}`,
      });
      if (!retirada.ok) {
        state.movimentacoes.splice(movimentacoesAntes);
        return { ok: false, errors: retirada.errors };
      }
      movimentacaoId = retirada.value.id;
      valorUnitario = peca.valorUnitario;
    }

    for (const item of checked.value.pecasEstoque || []) {
      const retirada = Warehouse.registerWithdrawal(state, {
        pecaId: item.pecaId,
        quantidade: item.quantidade,
        veiculoId: checked.value.veiculoId,
        manutencaoId: checked.value.manutencaoId || null,
        responsavel: checked.value.responsavel,
        data: checked.value.data,
        observacao: `Peça utilizada na ${observacaoBase}`,
      });
      if (!retirada.ok) {
        state.movimentacoes.splice(movimentacoesAntes);
        return { ok: false, errors: retirada.errors };
      }
      extraMovimentacaoIds.push(retirada.value.id);
    }

    const record = {
      id: Utils.nextId('OLE', state.trocasOleo, 4),
      ...checked.value, valorUnitario, movimentacaoId, extraMovimentacaoIds,
    };
    state.trocasOleo.push(record);
    return { ok: true, value: record };
  }

  function createExternal(state, data) {
    return create(state, { ...data, origemExterna: true });
  }

  function update(state, id, data) {
    const record = find(state, id);
    if (!record) return { ok: false, errors: ['Troca de óleo não encontrada.'] };
    if (record.movimentacaoId) {
      return { ok: false, errors: ['Esta troca usa óleo do almoxarifado. Corrija os campos permitidos nos detalhes do veículo; a retirada vinculada é protegida.'] };
    }
    const checked = validate(state, data, id);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const idsAntigos = Array.isArray(record.extraMovimentacaoIds) ? record.extraMovimentacaoIds : [];
    const pecasAntigas = Array.isArray(record.pecasEstoque) ? record.pecasEstoque : [];
    const assinatura = items => JSON.stringify(items.map(item => ({ pecaId: item.pecaId, quantidade: Number(item.quantidade) })).sort((a, b) => String(a.pecaId).localeCompare(String(b.pecaId))));
    const pecasSemAlteracao = assinatura(pecasAntigas) === assinatura(checked.value.pecasEstoque || []);
    const dadosDaRetiradaAlterados = idsAntigos.length && (
      record.veiculoId !== checked.value.veiculoId ||
      record.data !== checked.value.data ||
      (record.manutencaoId || null) !== (checked.value.manutencaoId || null) ||
      record.responsavel !== checked.value.responsavel
    );
    if (dadosDaRetiradaAlterados) {
      return { ok: false, errors: ['As peças do almoxarifado já geraram retiradas. Para preservar o histórico, não altere veículo, data, manutenção ou responsável nesta edição; a retirada vinculada permanece protegida.'] };
    }
    if (idsAntigos.length && !pecasSemAlteracao) {
      return { ok: false, errors: ['As peças do almoxarifado desta troca já geraram retiradas. Para preservar o histórico, não é possível alterá-las nesta tela; a retirada vinculada permanece protegida.'] };
    }
    const extraMovimentacaoIds = idsAntigos.slice();
    if (!idsAntigos.length) {
      const antes = state.movimentacoes.length;
      for (const item of checked.value.pecasEstoque || []) {
        const retirada = Warehouse.registerWithdrawal(state, {
          pecaId: item.pecaId,
          quantidade: item.quantidade,
          veiculoId: checked.value.veiculoId,
          manutencaoId: checked.value.manutencaoId || null,
          responsavel: checked.value.responsavel,
          data: checked.value.data,
          observacao: `Peça utilizada na troca de óleo ${record.id}`,
        });
        if (!retirada.ok) {
          state.movimentacoes.splice(antes);
          return { ok: false, errors: retirada.errors };
        }
        extraMovimentacaoIds.push(retirada.value.id);
      }
    }
    Object.assign(record, checked.value, {
      movimentacaoId: null,
      extraMovimentacaoIds,
      pecasEstoque: pecasSemAlteracao && idsAntigos.length ? pecasAntigas : checked.value.pecasEstoque,
    });
    return { ok: true, value: record };
  }

  function externalList(state, filters = {}) {
    return list(state, filters).filter(item => item.origem === 'Externo');
  }

  function remove(state, id) {
    const record = find(state,id);
    if (!record) return {ok:false,errors:['Troca de óleo não encontrada.']};
    const ids = new Set([record.movimentacaoId, ...(record.extraMovimentacaoIds || [])].filter(Boolean));
    for (const movementId of ids) {
      const movement = (state.movimentacoes || []).find(m => m.id === movementId);
      if (movement && Warehouse.findPart(state,movement.pecaId)?.exclusao) return {ok:false,errors:['Esta troca possui retirada de peça excluída, cujo histórico está preservado.']};
      const other = (state.trocasOleo || []).some(t => t.id !== id && (t.movimentacaoId === movementId || (t.extraMovimentacaoIds || []).includes(movementId)));
      const gasto = (state.gastosExternos || []).some(g => g.retiradaEstoque && (g.movimentacaoId === movementId || g.id === movement?.gastoExternoId));
      if (!movement || movement.tipo !== 'Saida' || movement.veiculoId !== record.veiculoId || (movement.manutencaoId || null) !== (record.manutencaoId || null) || other || gasto) {
        return {ok:false,errors:['Não foi possível excluir: uma retirada vinculada está ausente ou pertence a outra operação.']};
      }
    }
    state.trocasOleo.splice(state.trocasOleo.indexOf(record),1);
    // Remover as saídas da mesma operação recompõe o estoque sem criar lançamentos duplicados.
    if (ids.size) state.movimentacoes = state.movimentacoes.filter(m => !ids.has(m.id));
    return {ok:true,value:record};
  }
  function deleteExternal(state, id) {
    const record = find(state,id);
    if (!record || record.origem !== 'Externo') return {ok:false,errors:['Registro de óleo externo não encontrado.']};
    return remove(state,id);
  }

  /* filtros: { veiculoId, situacao } */
  function list(state, filters = {}, options = {}) {
    return state.trocasOleo
      .filter(t => !filters.veiculoId || filters.veiculoId === 'Todos' || t.veiculoId === filters.veiculoId)
      .map(t => {
        const vehicle = Vehicles.find(state, t.veiculoId);
        const info = status(state, t, options);
        return {
          ...t,
          veiculoPlaca: vehicle ? vehicle.placa : t.veiculoId,
          situacao: info.situacao,
          limiteKm: info.limiteKm,
          limiteData: info.limiteData,
          kmRestante: info.kmRestante,
          custoTotal: totalCost(state, t),
          custoOrigem: t.movimentacaoId ? 'Retirada do estoque' : (t.origem === 'Externo' ? 'Externo' : 'Própria'),
        };
      })
      .filter(t => !filters.situacao || filters.situacao === 'Todas' || t.situacao === filters.situacao)
      .sort((a, b) => b.data.localeCompare(a.data) || b.id.localeCompare(a.id));
  }

  /* Situação mais recente por veículo (usada nos cartões e relatórios). */
  function statusByVehicle(state, options = {}) {
    return state.veiculos
      .map(veiculo => {
        const ultima = lastChange(state, veiculo.id);
        const info = ultima ? status(state, ultima, options) : null;
        return {
          veiculoId: veiculo.id,
          placa: veiculo.placa,
          kmAtual: Vehicles.currentKm(state, veiculo.id),
          ultimaTroca: ultima,
          situacao: info ? info.situacao : 'Pendente de dados',
          limiteKm: info ? info.limiteKm : null,
          limiteData: info ? info.limiteData : null,
          kmRestante: info ? info.kmRestante : null,
          diasRestantes: info ? info.diasRestantes : null,
          custoTotal: ultima ? totalCost(state, ultima) : 0,
        };
      });
  }

  function summary(state, options = {}) {
    const rows = list(state, {}, options);
    const porSituacao = {};
    SITUACOES.forEach(s => { porSituacao[s] = 0; });
    rows.forEach(r => { porSituacao[r.situacao] = (porSituacao[r.situacao] || 0) + 1; });
    return {
      total: rows.length,
      custoTotal: Utils.sum(rows, r => r.custoTotal),
      porSituacao,
      pendentes: porSituacao['Pendente de dados'] || 0,
      vencidas: (porSituacao['Vencida por quilometragem'] || 0) + (porSituacao['Vencida por tempo'] || 0) + (porSituacao['Vencida por ambos'] || 0),
      proximas: porSituacao['Próxima da troca'] || 0,
    };
  }

  return {
    SITUACOES, find, recordsOf, lastChange, configuracoes, ownCost, withdrawalCost, totalCost,
    status, validate, create, createExternal, update, externalList, deleteExternal, remove, list, statusByVehicle, summary,
  };
})();

