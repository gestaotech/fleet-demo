/*
 * Regras do almoxarifado.
 * O saldo nunca é digitado: é sempre a soma das movimentações (Entrada - Saida).
 * Cada retirada guarda o valor unitário vigente no momento, para preservar os custos históricos.
 * Validações são feitas antes de qualquer alteração; em caso de erro, nada é gravado.
 */
const Warehouse = (function () {
  function findPart(state, id) {
    return state.pecas.find(p => p.id === id) || null;
  }

  function activePart(state, id) {
    const part = findPart(state, id);
    return part && !part.exclusao ? part : null;
  }

  /* Entrada soma; Saida subtrai; Ajuste já traz o sinal (positivo ou negativo) da correção. */
  function variacao(m) {
    if (m.tipo === 'Entrada') return m.quantidade;
    if (m.tipo === 'Saida') return -m.quantidade;
    return m.quantidade;
  }

  function balance(state, pecaId) {
    return Utils.round3(state.movimentacoes.reduce((acc, m) => {
      if (m.pecaId !== pecaId) return acc;
      return acc + variacao(m);
    }, 0));
  }

  function isLowStock(part, saldo) {
    return saldo <= part.estoqueMinimo;
  }

  /* Uma linha por peça com saldo, valor estimado e situação. */
  function situacaoUso(entradas, retiradas) {
    if (retiradas > 0 && entradas > retiradas) return 'Nova e usada';
    if (retiradas > 0) return 'Usada';
    return 'Nova';
  }

  function inventory(state) {
    return state.pecas.filter(p => !p.exclusao).map(p => {
      const saldo = balance(state, p.id);
      const entradas = state.movimentacoes.filter(m => m.pecaId === p.id && m.tipo === 'Entrada').reduce((a, m) => a + m.quantidade, 0);
      const retiradas = state.movimentacoes.filter(m => m.pecaId === p.id && m.tipo === 'Saida').reduce((a, m) => a + m.quantidade, 0);
      return {
        ...p,
        saldo,
        entradas,
        retiradas,
        valorEstimado: Utils.round2(saldo * p.valorUnitario),
        baixo: isLowStock(p, saldo),
        situacaoUso: situacaoUso(entradas, retiradas),
      };
    });
  }

  /* filtros: { termo, from, to, situacao: 'Todas'|'Baixo'|'Zerado', uso: 'Todos'|'Nova'|'Usada'|'Nova e usada' } */
  function filterInventory(rows, filters = {}) {
    const termo = Utils.searchKey(filters.termo);
    return rows.filter(r => {
      const fields = [r.codigo, r.descricao, r.palavrasChave, r.codigoFabricante,
        PartsCatalog.categories[PartsCatalog.categoryFor(r)], r.observacao];
      // Mesma pesquisa livre das peças externas, sem perder os sinônimos do catálogo.
      if (termo && !termo.split(/\s+/).every(word =>
        Utils.matchesSearchWords(fields, word) || PartsCatalog.matches(r, word))) return false;
      if ((filters.from || filters.to) && !Utils.inPeriod(r.dataEntrada, filters.from, filters.to)) return false;
      if (filters.categoria && filters.categoria !== 'Todas' && PartsCatalog.categoryFor(r) !== filters.categoria) return false;
      if (filters.situacao === 'Baixo' && !r.baixo) return false;
      if (filters.situacao === 'Zerado' && r.saldo > 0) return false;
      if (filters.uso && filters.uso !== 'Todos' && r.situacaoUso !== filters.uso) return false;
      return true;
    });
  }

  function validatePartCode(state, codigoInformado, editingId, allowDuplicate = false) {
    const codigo = Utils.normalizeText(codigoInformado);
    const existing = editingId ? findPart(state, editingId) : null;
    const errors = [];
    if (!codigo) errors.push('Informe o código da peça.');
    else if (codigo !== existing?.codigo && codigo.length > 100) errors.push('O código da peça deve ter no máximo 100 caracteres.');
    else if (codigo !== existing?.codigo && !(existing && allowDuplicate) && state.pecas.some(p => p.id !== editingId && Utils.sameText(p.codigo, codigo))) errors.push('Já existe uma peça com este código.');
    return {errors,value:codigo};
  }

  function updatePartCode(state, id, codigoInformado, allowDuplicate = false) {
    const part = activePart(state,id);
    if (!part) return {ok:false,errors:['Peça não encontrada ou excluída.']};
    const checked = validatePartCode(state,codigoInformado,id,allowDuplicate);
    if (checked.errors.length) return {ok:false,errors:checked.errors};
    part.codigo = checked.value;
    return {ok:true,value:part};
  }

  /* Aplica as alterações de código em conjunto. A unicidade é verificada no estado final,
   * permitindo trocar os códigos entre peças sem criar uma duplicidade intermediária. */
  function updatePartCodes(state, edits, allowDuplicate = false) {
    if (!Array.isArray(edits) || !edits.length) return {ok:false,errors:['Informe pelo menos um código para alterar.']};
    const byId = new Map((state.pecas || []).map(p => [p.id,p]));
    const draft = new Map(), errors = [];
    for (const edit of edits) {
      const part = byId.get(edit?.id);
      if (!part || part.exclusao) { errors.push('Peça não encontrada ou excluída.'); continue; }
      if (draft.has(part.id)) { errors.push('Peça repetida na alteração.'); continue; }
      const code = Utils.normalizeText(edit.codigo);
      if (!code || code.length > 100) { errors.push('Informe um código válido (até 100 caracteres) para ' + part.descricao + '.'); continue; }
      draft.set(part.id,code);
    }
    if (!allowDuplicate) {
      for (const [id,code] of draft) {
        if (code === byId.get(id).codigo) continue;
        if ([...byId.values()].some(p => p.id !== id && Utils.sameText(draft.has(p.id) ? draft.get(p.id) : p.codigo,code))) {
          errors.push('Código ' + code + ' já está em uso.');
        }
      }
    }
    if (errors.length) return {ok:false,errors};
    const result = [];
    for (const [id,codigo] of draft) {
      const part = byId.get(id);
      if (part.codigo === codigo) continue;
      result.push({id,anterior:part.codigo,codigo});
      part.codigo = codigo;
    }
    return {ok:true,value:result};
  }

  function validatePart(state, data, editingId, allowDuplicate = false) {
    const errors = [];
    const automatico = !editingId && (data.codigoAutomatico === true || data.codigoAutomatico === 'true');
    const existente = editingId ? findPart(state, editingId) : null;
    const categoria = data.categoria || (existente?.categoria || '');
    const codigo = automatico && PartsCatalog.validCategory(categoria) ? PartsCatalog.nextCode(categoria, state.pecas, state.sequenciasPecas) : Utils.normalizeText(data.codigo);
    const descricao = Utils.normalizeText(data.descricao);
    const valorUnitario = Utils.parseMoney(data.valorUnitario);
    const estoqueMinimo = Utils.parseInteger(data.estoqueMinimo);
    const dataEntrada = data.dataEntrada;

    if ((automatico || categoria) && !PartsCatalog.validCategory(categoria)) errors.push('Selecione uma categoria válida.');
    errors.push(...validatePartCode(state,codigo,editingId,allowDuplicate).errors);
    if (!descricao) errors.push('Informe a descrição da peça.');
    if (!Number.isFinite(valorUnitario)) errors.push('Informe um valor unitário válido (zero ou maior).');
    if (!Number.isFinite(estoqueMinimo)) errors.push('Informe o estoque mínimo como número inteiro (zero ou maior).');
    if (!Utils.isValidDate(dataEntrada)) errors.push('Informe uma data de entrada válida.');

    const palavrasChave = Utils.normalizeText(data.palavrasChave);
    if (palavrasChave.length > 300) errors.push('As palavras-chave devem ter no máximo 300 caracteres.');

    const codigoFabricante = Utils.normalizeText(data.codigoFabricante ?? existente?.codigoFabricante);
    if (codigoFabricante.length > 100) errors.push('O código do fabricante deve ter no máximo 100 caracteres.');
    return { errors, value: { codigo, descricao, palavrasChave, valorUnitario, estoqueMinimo, dataEntrada, observacao: Utils.normalizeText(data.observacao), ...(categoria ? { categoria } : {}), ...(codigoFabricante || data.codigoFabricante !== undefined ? { codigoFabricante } : {}), ...(automatico ? { codigoAutomatico: true } : {}) } };
  }

  function createPart(state, data, independentId = false) {
    const checked = validatePart(state, data, null);
    const quantidadeInicial = Utils.parseInteger(data.quantidadeInicial ?? 0);
    if (!Number.isFinite(quantidadeInicial)) checked.errors.push('Informe a quantidade inicial como número inteiro (zero ou maior).');
    if (checked.errors.length) return { ok: false, errors: checked.errors };

    const uniqueId = independentId || checked.value.codigoAutomatico;
    const part = { id: uniqueId ? `PEC-${crypto.randomUUID()}` : Utils.nextId('PEC', state.pecas, 3), ...checked.value };
    state.pecas.push(part);
    if (quantidadeInicial > 0) {
      state.movimentacoes.push({
        id: uniqueId ? `MOV-${crypto.randomUUID()}` : Utils.nextId('MOV', state.movimentacoes, 3),
        tipo: 'Entrada',
        pecaId: part.id,
        quantidade: quantidadeInicial,
        valorUnitario: part.valorUnitario,
        data: part.dataEntrada,
        veiculoId: null,
        manutencaoId: null,
        responsavel: 'Almoxarifado',
        observacao: 'Estoque inicial no cadastro',
      });
    }
    return { ok: true, value: part };
  }

  /* Cadastro em lote: os itens são validados e preparados em listas isoladas.
   * Só alteramos o estado de trabalho quando todas as peças forem válidas.
   * Os códigos definitivos continuam sendo atribuídos pelo servidor na gravação.
   */
  function createParts(state, items) {
    if (!Array.isArray(items) || !items.length) return { ok: false, errors: ['Adicione ao menos uma peça.'] };
    const staged = { ...state, pecas: state.pecas.slice(), movimentacoes: state.movimentacoes.slice() };
    const created = new Array(items.length);
    const errors = [];
    // Reserve primeiro os códigos personalizados, independentemente da posição no lote.
    const indexed = items.map((item, index) => ({ item, index, automatico: item.codigoAutomatico !== false && item.codigoAutomatico !== 'false' }));
    indexed.sort((a, b) => Number(a.automatico) - Number(b.automatico));
    indexed.forEach(({ item, index, automatico }) => {
      if (!PartsCatalog.validCategory(item.categoria)) {
        errors.push(`Peça ${index + 1}: Selecione uma categoria válida.`);
        return;
      }
      const result = createPart(staged, { ...item, codigoAutomatico: automatico }, true);
      if (result.ok) created[index] = result.value;
      else errors.push(...result.errors.map(error => `Peça ${index + 1}: ${error}`));
    });
    if (errors.length) return { ok: false, errors };
    state.pecas.push(...created);
    const movements = new Map(staged.movimentacoes.slice(state.movimentacoes.length).map(m => [m.pecaId, m]));
    created.forEach(p => { if (movements.has(p.id)) state.movimentacoes.push(movements.get(p.id)); });
    return { ok: true, value: created };
  }

  /* Alterar cadastro não altera movimentações nem valores já registrados. */
  function updatePart(state, id, data, allowDuplicate = false) {
    const part = activePart(state, id);
    if (!part) return { ok: false, errors: ['Peça não encontrada ou excluída.'] };
    const checked = validatePart(state, data, id, allowDuplicate);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    Object.assign(part, checked.value);
    return { ok: true, value: part };
  }

  /* Exclusão lógica: mantém o cadastro e todas as referências históricas. */
  function deletePart(state, id, motivo, usuario) {
    const part = activePart(state, id);
    if (!part) return { ok: false, errors: ['Peça não encontrada ou já excluída.'] };
    const reason = Utils.normalizeText(motivo);
    if (!usuario || !usuario.permissoes?.includes('admin')) return {ok:false,errors:['Somente administradores podem excluir peças.']};
    if (!reason || reason.length > 500) return {ok:false,errors:['Informe o motivo da exclusão (até 500 caracteres).']};
    part.exclusao = { motivo:reason, data:Utils.todayIso(), em:new Date().toISOString(), usuarioId:usuario.id, responsavel:usuario.nome, saldo:balance(state,id) };
    return {ok:true,value:part};
  }

  /*
   * Ajuste de saldo (somente administrador; a senha é confirmada no servidor antes de gravar).
   * Não é retirada nem entrada: não tem veículo, não entra em custos e fica no histórico com o motivo.
   */
  function validateAdjustment(state, data) {
    const errors = [];
    const part = activePart(state, data.pecaId);
    const novaQuantidade = Utils.parseQuantidade(data.novaQuantidade);
    const motivo = Utils.normalizeText(data.motivoAjuste);
    let delta = 0;

    if (!part) errors.push('Peça não encontrada para o ajuste.');
    if (!Number.isFinite(novaQuantidade) || novaQuantidade < 0) errors.push('Informe a nova quantidade em estoque (zero ou maior).');
    if (!motivo) errors.push('Informe o motivo do ajuste.');
    if (part && Number.isFinite(novaQuantidade)) {
      delta = Utils.round3(novaQuantidade - balance(state, part.id));
      if (delta === 0) errors.push('A nova quantidade é igual à atual: não há ajuste a registrar.');
    }
    return { errors, value: { part, delta, motivo } };
  }

  function addAdjustment(state, data, responsavel) {
    const checked = validateAdjustment(state, data);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const { part, delta, motivo } = checked.value;
    const movement = {
      id: Utils.nextId('MOV', state.movimentacoes, 3),
      tipo: 'Ajuste',
      pecaId: part.id,
      quantidade: delta,
      valorUnitario: part.valorUnitario,
      data: Utils.todayIso(),
      veiculoId: null,
      manutencaoId: null,
      responsavel: Utils.normalizeText(responsavel),
      observacao: motivo,
    };
    state.movimentacoes.push(movement);
    return { ok: true, value: movement };
  }

  function validateEntry(state, data) {
    const errors = [];
    const part = activePart(state, data.pecaId);
    const quantidade = Utils.parseInteger(data.quantidade);
    const valorUnitario = Utils.parseMoney(data.valorUnitario);
    const responsavel = Utils.normalizeText(data.responsavel);

    if (!part) errors.push('Selecione a peça.');
    if (!Number.isInteger(quantidade) || quantidade <= 0) errors.push('Informe uma quantidade recebida maior que zero.');
    if (!Number.isFinite(valorUnitario)) errors.push('Informe o valor unitário da entrada (zero ou maior).');
    if (!Utils.isValidDate(data.data)) errors.push('Informe a data de entrada.');
    if (!responsavel) errors.push('Informe o responsável pelo recebimento.');
    return { errors, value: { part, quantidade, valorUnitario, responsavel, observacao: Utils.normalizeText(data.observacao) } };
  }

  function addEntry(state, data) {
    const checked = validateEntry(state, data);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const { part, quantidade, valorUnitario, responsavel, observacao } = checked.value;
    const movement = {
      id: Utils.nextId('MOV', state.movimentacoes, 3),
      tipo: 'Entrada',
      pecaId: part.id,
      quantidade,
      valorUnitario,
      data: data.data,
      veiculoId: null,
      manutencaoId: null,
      responsavel,
      observacao,
    };
    state.movimentacoes.push(movement);
    return { ok: true, value: movement };
  }

  /* Valida o lote completo antes de registrar qualquer movimentação. */
  function addEntries(state, data) {
    const items = Array.isArray(data.itens) ? data.itens : [];
    if (!items.length) return { ok: false, errors: ['Adicione ao menos uma peça à entrada.'] };
    const errors = [];
    const prepared = items.map((item, index) => {
      const checked = validateEntry(state, { ...item, data: data.data, responsavel: data.responsavel, observacao: data.observacao });
      errors.push(...checked.errors.map(error => `Peça ${index + 1}: ${error}`));
      return checked.value;
    });
    if (errors.length) return { ok: false, errors };
    const movements = prepared.map(({ part, quantidade, valorUnitario, responsavel, observacao }) => ({
      // IDs independentes permitem conciliar entradas de usuários simultâneos sem colisões.
      id: `MOV-${crypto.randomUUID()}`,
      tipo: 'Entrada',
      pecaId: part.id,
      quantidade,
      valorUnitario,
      data: data.data,
      veiculoId: null,
      manutencaoId: null,
      responsavel,
      observacao,
    }));
    state.movimentacoes.push(...movements);
    return { ok: true, value: movements };
  }

  function validateWithdrawal(state, data) {
    const errors = [];
    const part = activePart(state, data.pecaId);
    const veiculo = Vehicles.find(state, data.veiculoId);
    const quantidade = Utils.parseQuantidade(data.quantidade);
    const responsavel = Utils.normalizeText(data.responsavel);
    const manutencao = data.manutencaoId ? Maintenance.find(state, data.manutencaoId) : null;

    if (!part) errors.push('Informe o código ou a descrição da peça retirada.');
    if (!veiculo) errors.push('Informe a placa do veículo de destino.');
    else if (!Vehicles.isActive(veiculo)) errors.push('Veículo inativo não pode receber peças do almoxarifado.');
    if (data.manutencaoId && !manutencao) errors.push('A manutenção informada não foi encontrada.');
    else if (manutencao && !Maintenance.isOpen(manutencao)) errors.push('A manutenção informada não está aberta.');
    else if (manutencao && veiculo && manutencao.veiculoId !== veiculo.id) errors.push('A manutenção informada pertence a outro veículo.');
    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      errors.push('Informe uma quantidade maior que zero (use fração, como 1/2, se necessário).');
    } else if (part) {
      const saldo = balance(state, part.id);
      if (quantidade > saldo) {
        errors.push(`Saldo insuficiente para ${part.descricao}: disponível ${saldo}, solicitado ${quantidade}.`);
      }
    }
    if (!responsavel) errors.push('Informe o responsável pela solicitação.');
    if (!Utils.isValidDate(data.data)) errors.push('Informe a data da retirada.');

    return { errors, value: { part, veiculo, quantidade, responsavel, observacao: Utils.normalizeText(data.observacao) } };
  }

  function registerWithdrawal(state, data) {
    const checked = validateWithdrawal(state, data);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const { part, quantidade, responsavel, observacao } = checked.value;
    const movement = {
      id: Utils.nextId('MOV', state.movimentacoes, 3),
      tipo: 'Saida',
      pecaId: part.id,
      quantidade,
      valorUnitario: part.valorUnitario,
      data: data.data,
      veiculoId: data.veiculoId,
      manutencaoId: data.manutencaoId || null,
      responsavel,
      observacao,
    };
    state.movimentacoes.push(movement);
    return { ok: true, value: movement };
  }

  function registerWithdrawals(state, data) {
    const items = Array.isArray(data.itens) ? data.itens : [];
    const errors = [];
    const vehicle = Vehicles.find(state, data.veiculoId);
    const maintenance = data.manutencaoId ? Maintenance.find(state, data.manutencaoId) : null;
    const responsible = Utils.normalizeText(data.responsavel);
    const prepared = [];
    const totals = new Map();
    if (!vehicle) errors.push('Informe o veículo de destino.');
    else if (!Vehicles.isActive(vehicle)) errors.push('Veículo inativo não pode receber peças do almoxarifado.');
    if (data.manutencaoId && !maintenance) errors.push('A manutenção informada não foi encontrada.');
    else if (maintenance && !Maintenance.isOpen(maintenance)) errors.push('A manutenção informada não está aberta.');
    else if (maintenance && vehicle && maintenance.veiculoId !== vehicle.id) errors.push('A manutenção informada pertence a outro veículo.');
    if (!responsible) errors.push('Informe o responsável pela solicitação.');
    if (!Utils.isValidDate(data.data)) errors.push('Informe a data da retirada.');
    if (!items.length) errors.push('Adicione ao menos uma peça à retirada.');
    items.forEach((item, index) => {
      const part = activePart(state, item.pecaId);
      const quantity = Utils.parseQuantidade(item.quantidade);
      if (!part) errors.push(`Selecione uma peça na linha ${index + 1}.`);
      if (!Number.isFinite(quantity) || quantity <= 0) errors.push(`Informe uma quantidade válida na linha ${index + 1}.`);
      if (part && Number.isFinite(quantity) && quantity > 0) {
        totals.set(part.id, (totals.get(part.id) || 0) + quantity);
        prepared.push({ part, quantity });
      }
    });
    for (const [partId, quantity] of totals) {
      const part = findPart(state, partId);
      const available = balance(state, partId);
      if (quantity > available) errors.push(`Saldo insuficiente para ${part.descricao}: disponível ${available}, solicitado ${quantity}.`);
    }
    if (errors.length) return { ok: false, errors };
    const movements = [];
    for (const { part, quantity } of prepared) {
      movements.push({
        id: Utils.nextId('MOV', state.movimentacoes.concat(movements), 3),
        tipo: 'Saida', pecaId: part.id, quantidade: quantity, valorUnitario: part.valorUnitario,
        data: data.data, veiculoId: vehicle.id, manutencaoId: maintenance ? maintenance.id : null,
        responsavel: responsible, observacao: Utils.normalizeText(data.observacao),
      });
    }
    state.movimentacoes.push(...movements);
    return { ok: true, value: movements };
  }

  function listTools(state) {
    const toolsList = Array.isArray(state.ferramentas) ? state.ferramentas : [];
    const loans = Array.isArray(state.retiradasFerramentas) ? state.retiradasFerramentas : [];
    return toolsList.map(tool => {
      const activeLoan = loans.find(loan => loan.ferramentaId === tool.id && !loan.devolvidaEm) || null;
      return { ...tool, activeLoan, situacao: activeLoan ? 'Emprestada' : (tool.ativa === false ? 'Inativa' : 'Disponível') };
    });
  }

  function createTool(state, data) {
    state.ferramentas = Array.isArray(state.ferramentas) ? state.ferramentas : [];
    const codigo = Utils.normalizeText(data.codigo);
    const descricao = Utils.normalizeText(data.descricao);
    const patrimonio = Utils.normalizeText(data.patrimonio);
    const errors = [];
    if (!codigo) errors.push('Informe o código da ferramenta.');
    if (!descricao) errors.push('Informe a descrição da ferramenta.');
    if (state.ferramentas.some(tool => Utils.sameText(tool.codigo, codigo))) errors.push('Já existe uma ferramenta com este código.');
    if (patrimonio && state.ferramentas.some(tool => tool.patrimonio && Utils.sameText(tool.patrimonio, patrimonio))) errors.push('Já existe uma ferramenta com este patrimônio.');
    if (errors.length) return { ok: false, errors };
    const tool = { id: Utils.nextId('FER', state.ferramentas, 3), codigo, descricao, patrimonio, observacao: Utils.normalizeText(data.observacao), ativa: true, criadaEm: Utils.todayIso() };
    state.ferramentas.push(tool);
    return { ok: true, value: tool };
  }

  function loanTool(state, data) {
    state.ferramentas = Array.isArray(state.ferramentas) ? state.ferramentas : [];
    state.retiradasFerramentas = Array.isArray(state.retiradasFerramentas) ? state.retiradasFerramentas : [];
    const tool = state.ferramentas.find(item => item.id === data.ferramentaId);
    const responsible = Utils.normalizeText(data.responsavel);
    const errors = [];
    if (!tool || tool.ativa === false) errors.push('Selecione uma ferramenta ativa.');
    if (tool && state.retiradasFerramentas.some(loan => loan.ferramentaId === tool.id && !loan.devolvidaEm)) errors.push('Esta ferramenta já está emprestada.');
    if (!responsible) errors.push('Informe o responsável pela retirada.');
    if (!Utils.isValidDate(data.dataRetirada)) errors.push('Informe a data da retirada.');
    if (!Utils.isValidDate(data.previsaoDevolucao)) errors.push('Informe a previsão de devolução.');
    if (Utils.isValidDate(data.dataRetirada) && Utils.isValidDate(data.previsaoDevolucao) && data.previsaoDevolucao < data.dataRetirada) errors.push('A previsão de devolução não pode ser anterior à retirada.');
    if (errors.length) return { ok: false, errors };
    const loan = { id: Utils.nextId('RET-FER', state.retiradasFerramentas, 3), ferramentaId: tool.id, responsavel: responsible, finalidade: Utils.normalizeText(data.finalidade), dataRetirada: data.dataRetirada, previsaoDevolucao: data.previsaoDevolucao, devolvidaEm: null, condicaoDevolucao: '', observacao: Utils.normalizeText(data.observacao) };
    state.retiradasFerramentas.push(loan);
    return { ok: true, value: loan };
  }

  function returnTool(state, loanId, data) {
    const loan = (state.retiradasFerramentas || []).find(item => item.id === loanId);
    if (!loan) return { ok: false, errors: ['Retirada de ferramenta não encontrada.'] };
    if (loan.devolvidaEm) return { ok: false, errors: ['Esta ferramenta já foi devolvida.'] };
    if (!Utils.isValidDate(data.devolvidaEm)) return { ok: false, errors: ['Informe a data da devolução.'] };
    const condition = Utils.normalizeText(data.condicaoDevolucao);
    if (!condition) return { ok: false, errors: ['Informe a condição da ferramenta na devolução.'] };
    if (data.devolvidaEm < loan.dataRetirada) return { ok: false, errors: ['A devolução não pode ser anterior à retirada.'] };
    loan.devolvidaEm = data.devolvidaEm;
    loan.condicaoDevolucao = condition;
    loan.observacaoDevolucao = Utils.normalizeText(data.observacaoDevolucao);
    return { ok: true, value: loan };
  }

  /* Baixa vinculada a gasto externo: não exige veículo e não entra em custos de manutenção. */
  function registerSpendingWithdrawal(state, data) {
    const part = activePart(state, data.pecaId);
    const quantidade = Utils.parseQuantidade(data.quantidade);
    const responsavel = Utils.normalizeText(data.responsavel);
    const errors = [];
    if (!part) errors.push('Selecione uma peça cadastrada no estoque.');
    if (!Number.isFinite(quantidade) || quantidade <= 0) errors.push('Informe uma quantidade maior que zero.');
    if (part && Number.isFinite(quantidade) && quantidade > 0) {
      const saldo = balance(state, part.id);
      if (quantidade > saldo) errors.push(`Saldo insuficiente para ${part.descricao}: disponível ${saldo}, solicitado ${quantidade}.`);
    }
    if (!Utils.isValidDate(data.data)) errors.push('Informe a data da retirada.');
    if (!responsavel) errors.push('Informe o responsável pela retirada.');
    if (errors.length) return { ok: false, errors };
    const movement = {
      id: Utils.nextId('MOV', state.movimentacoes, 3),
      tipo: 'Saida',
      pecaId: part.id,
      quantidade,
      valorUnitario: part.valorUnitario,
      data: data.data,
      veiculoId: null,
      manutencaoId: null,
      responsavel,
      observacao: [Utils.normalizeText(data.observacao), `Baixa vinculada ao gasto externo ${data.gastoId || ''}`].filter(Boolean).join(' · '),
      gastoExternoId: data.gastoId || null,
    };
    state.movimentacoes.push(movement);
    return { ok: true, value: movement };
  }

  /* Peça de fora do almoxarifado: não altera saldo; entra apenas nos custos do veículo. */
  function registerExternalPart(state, data, existingId = null, independentId = false) {
    const errors = [];
    const existing = existingId ? (state.pecasExternas || []).find(item => item.id === existingId) : null;
    if (existingId && !existing) return { ok: false, errors: ['Peça externa não encontrada.'] };
    const veiculo = Vehicles.find(state, data.veiculoId);
    const manutencao = data.manutencaoId ? Maintenance.find(state, data.manutencaoId) : null;
    const descricao = Utils.normalizeText(data.descricao);
    const quantidade = Utils.parseInteger(data.quantidade);
    const valorUnitario = Utils.parseMoney(data.valorUnitario);
    const responsavel = Utils.normalizeText(data.responsavel);

    if (!veiculo) errors.push('Selecione o veículo.');
    else if (!Vehicles.isActive(veiculo)) errors.push('Veículo inativo não pode receber peças externas.');
    if (data.manutencaoId && !manutencao) errors.push('A manutenção informada não foi encontrada.');
    else if (manutencao && !Maintenance.isOpen(manutencao) && !(existing && existing.manutencaoId === manutencao.id && existing.veiculoId === data.veiculoId)) errors.push('A manutenção informada não está aberta.');
    else if (manutencao && veiculo && manutencao.veiculoId !== veiculo.id) errors.push('A manutenção informada pertence a outro veículo.');
    if (!descricao) errors.push('Descreva a peça adquirida fora do almoxarifado.');
    if (!Number.isInteger(quantidade) || quantidade <= 0) errors.push('Informe uma quantidade maior que zero.');
    if (!Number.isFinite(valorUnitario)) errors.push('Informe o valor unitário (zero ou maior).');
    if (!Utils.isValidDate(data.data)) errors.push('Informe a data de aquisição ou utilização.');
    if (!responsavel) errors.push('Informe o responsável pela solicitação.');
    if (errors.length) return { ok: false, errors };

    const external = {
      id: existing ? existing.id : (independentId ? `EXT-${crypto.randomUUID()}` : Utils.nextId('EXT', state.pecasExternas, 3)),
      veiculoId: veiculo.id,
      manutencaoId: manutencao ? manutencao.id : null,
      descricao,
      quantidade,
      valorUnitario,
      data: data.data,
      responsavel,
      motivo: Utils.normalizeText(data.motivo),
    };
    if (existing) {
      const index = state.pecasExternas.findIndex(item => item.id === existing.id);
      state.pecasExternas[index] = external;
    } else {
      state.pecasExternas.push(external);
    }
    return { ok: true, value: external };
  }

  /* Prepara todas as peças antes de persistir: uma linha inválida rejeita o lote completo.
   * Cada item é uma despesa independente e não cria peça nem movimento no estoque. */
  function registerExternalParts(state, data) {
    if (!Array.isArray(data.itens) || !data.itens.length) return {ok:false,errors:['Adicione ao menos uma peça externa.']};
    const staged = {...state, pecasExternas:[...(state.pecasExternas || [])]};
    const errors = [], created = [];
    data.itens.forEach((item,index) => {
      const result = registerExternalPart(staged, {
        veiculoId:data.veiculoId, manutencaoId:data.manutencaoId, data:data.data, responsavel:data.responsavel,
        descricao:item.descricao, quantidade:item.quantidade, valorUnitario:item.valorUnitario, motivo:item.motivo,
      }, null, true);
      if (result.ok) created.push(result.value);
      else errors.push(...result.errors.map(message => `Peça ${index + 1}: ${message}`));
    });
    if (errors.length) return {ok:false,errors};
    if (!Array.isArray(state.pecasExternas)) state.pecasExternas = [];
    state.pecasExternas.push(...created);
    return {ok:true,value:created};
  }

  function updateExternalPart(state, id, data) {
    return registerExternalPart(state, data, id);
  }

  function deleteExternalPart(state, id) {
    const index = (state.pecasExternas || []).findIndex(item => item.id === id);
    if (index < 0) return { ok: false, errors: ['Peça externa não encontrada.'] };
    const [removed] = state.pecasExternas.splice(index, 1);
    return { ok: true, value: removed };
  }

  /* Histórico da peça em ordem cronológica estável, com saldo acumulado após cada movimento. */
  function movementsOf(state, pecaId) {
    const ordered = state.movimentacoes
      .map((m, index) => ({ m, index }))
      .filter(item => item.m.pecaId === pecaId)
      .sort((a, b) => a.m.data.localeCompare(b.m.data) || a.index - b.index)
      .map(item => item.m);
    let saldo = 0;
    return ordered.map(m => {
      saldo = Utils.round3(saldo + variacao(m));
      return { ...m, saldoApos: saldo };
    });
  }

  /* Não permite apagar uma saída que sustenta um gasto ou uma troca de óleo. */
  function deleteWithdrawal(state, movementId) {
    const index = state.movimentacoes.findIndex(m => m.id === movementId && m.tipo === 'Saida');
    if (index < 0) return { ok: false, errors: ['Retirada não encontrada.'] };
    const movement = state.movimentacoes[index];
    if (findPart(state,movement.pecaId)?.exclusao) return {ok:false,errors:['O histórico de peça excluída está preservado e não pode ser alterado.']};
    const gastoVinculado = (state.gastosExternos || []).some(g =>
      g.retiradaEstoque && (g.id === movement.gastoExternoId || g.movimentacaoId === movementId)
    );
    if (gastoVinculado) {
      return { ok: false, errors: ['Esta retirada está vinculada a um gasto externo e não pode ser excluída.'] };
    }
    const trocaVinculada = (state.trocasOleo || []).some(t => t.movimentacaoId === movementId || (Array.isArray(t.extraMovimentacaoIds) && t.extraMovimentacaoIds.includes(movementId)));
    if (trocaVinculada) {
      return { ok: false, errors: ['Esta retirada está vinculada a uma troca de óleo e não pode ser excluída.'] };
    }
    const [removed] = state.movimentacoes.splice(index, 1);
    return { ok: true, value: removed };
  }

  /* filtros: { from, to, veiculoId, pecaId } */
  function withdrawals(state, filters = {}) {
    // A ordenação por data é estável: para retiradas do mesmo dia,
    // exiba primeiro as últimas registradas, sem modificar o estado original.
    return state.movimentacoes.slice().reverse()
      .filter(m => m.tipo === 'Saida')
      .filter(m => Utils.inPeriod(m.data, filters.from, filters.to))
      .filter(m => !filters.veiculoId || filters.veiculoId === 'Todos' || m.veiculoId === filters.veiculoId)
      .filter(m => !filters.pecaId || filters.pecaId === 'Todas' || (Array.isArray(filters.pecaId) ? filters.pecaId.includes(m.pecaId) : m.pecaId === filters.pecaId))
      .map(m => {
        const part = findPart(state, m.pecaId);
        return {
          ...m,
          pecaDescricao: part ? part.descricao : m.pecaId,
          valorTotal: Utils.round2(m.quantidade * m.valorUnitario),
          origem: m.manutencaoId ? `Manutenção ${m.manutencaoId}` : 'Retirada direta',
        };
      })
      .sort((a, b) => b.data.localeCompare(a.data));
  }

  function externalParts(state, filters = {}) {
    return state.pecasExternas
      .filter(e => Utils.inPeriod(e.data, filters.from, filters.to))
      .filter(e => !filters.veiculoId || filters.veiculoId === 'Todos' || e.veiculoId === filters.veiculoId)
      .map(e => ({ ...e, valorTotal: Utils.round2(e.quantidade * e.valorUnitario) }))
      .sort((a, b) => b.data.localeCompare(a.data));
  }

  return {
    findPart, activePart, balance, isLowStock, inventory, filterInventory,
    validatePart, validatePartCode, updatePartCode, updatePartCodes, createPart, createParts, updatePart, deletePart, addEntry, addEntries, validateAdjustment, addAdjustment,
    validateWithdrawal, registerWithdrawal, registerWithdrawals, registerSpendingWithdrawal, listTools, createTool, loanTool, returnTool, registerExternalPart, registerExternalParts, updateExternalPart, deleteExternalPart,
    movementsOf, withdrawals, deleteWithdrawal, externalParts,
  };
})();

