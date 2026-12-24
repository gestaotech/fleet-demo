/*
 * Regras de veículos.
 * Situação cadastral (Ativo/Inativo) é informada pelo usuário.
 * Situação operacional (Disponível/Em manutenção) é calculada a partir das manutenções abertas.
 */
const Vehicles = (function () {
  const SITUACOES = ['Ativo', 'Inativo'];
  const PLACA_PATTERN = /^(?:[A-Z]{3}\d{4}|[A-Z]{3}\d[A-Z]\d{2})$/;

  function find(state, id) {
    return state.veiculos.find(v => v.id === id) || null;
  }

  function isActive(vehicle) {
    return Boolean(vehicle) && vehicle.situacao === 'Ativo';
  }

  function operationalStatus(state, veiculoId) {
    return Maintenance.hasOpen(state, veiculoId) ? 'Em manutenção' : 'Disponível';
  }

  /*
   * Quilometragem atual conhecida do veículo: a maior quilometragem registrada em
   * abastecimentos, trocas de óleo e manutenções. Não existe hodômetro próprio do veículo,
   * por isso o valor é derivado dos registros e pode ficar desatualizado.
   */
  function currentKm(state, veiculoId) {
    const valores = [];
    const abastecimentos = state.abastecimentos || [];
    const trocas = state.trocasOleo || [];
    const manutencoes = state.manutencoes || [];
    abastecimentos.forEach(a => { if (a.veiculoId === veiculoId && Number.isInteger(a.quilometragem)) valores.push(a.quilometragem); });
    trocas.forEach(t => { if (t.veiculoId === veiculoId && Number.isInteger(t.quilometragem)) valores.push(t.quilometragem); });
    manutencoes.forEach(m => { if (m.veiculoId === veiculoId && Number.isInteger(m.quilometragem)) valores.push(m.quilometragem); });
    const veiculo = find(state, veiculoId);
    if (veiculo && Number.isInteger(veiculo.quilometragemCadastro)) valores.push(veiculo.quilometragemCadastro);
    return valores.length ? Math.max(...valores) : null;
  }

  /* Data do registro mais recente que informou quilometragem (para exibir a origem do dado). */
  function currentKmSource(state, veiculoId) {
    const candidatos = [];
    (state.abastecimentos || []).forEach(a => {
      if (a.veiculoId === veiculoId && Number.isInteger(a.quilometragem)) candidatos.push({ km: a.quilometragem, data: a.dataHora, origem: 'Abastecimento' });
    });
    (state.trocasOleo || []).forEach(t => {
      if (t.veiculoId === veiculoId && Number.isInteger(t.quilometragem)) candidatos.push({ km: t.quilometragem, data: `${t.data}T00:00`, origem: 'Troca de óleo' });
    });
    (state.manutencoes || []).forEach(m => {
      if (m.veiculoId === veiculoId && Number.isInteger(m.quilometragem)) candidatos.push({ km: m.quilometragem, data: m.dataEntrada, origem: 'Manutenção' });
    });
    const veiculo = find(state, veiculoId);
    if (veiculo && Number.isInteger(veiculo.quilometragemCadastro)) {
      candidatos.push({ km: veiculo.quilometragemCadastro, data: `${veiculo.dataEntrada}T00:00`, origem: 'Cadastro do veículo' });
    }
    if (!candidatos.length) return null;
    return candidatos.reduce((maior, atual) => (atual.km > maior.km ? atual : maior));
  }

  function validate(state, data, editingId) {
    const errors = [];
    const marca = Utils.normalizeText(data.marca);
    const identificacao = Utils.normalizeText(data.identificacao);
    const placa = Utils.normalizePlate(data.placa);
    const dataEntrada = data.dataEntrada;
    const situacao = data.situacao;
    const quilometragemTexto = String(data.quilometragemCadastro ?? '').trim();
    const quilometragemCadastro = quilometragemTexto === '' ? null : Utils.parseInteger(quilometragemTexto);

    if (!marca) errors.push('Informe a marca do veículo.');
    if (quilometragemCadastro !== null && !Number.isInteger(quilometragemCadastro)) {
      errors.push('Informe a quilometragem como número inteiro (zero ou maior), ou deixe o campo em branco.');
    }
    if (!identificacao) errors.push('Informe o número ou identificação interna.');
    if (!PLACA_PATTERN.test(placa)) errors.push('Placa inválida. Use o padrão antigo (ABC1234) ou Mercosul (ABC1D23).');
    if (!Utils.isValidDate(dataEntrada)) errors.push('Informe uma data de entrada na frota válida.');
    if (!SITUACOES.includes(situacao)) errors.push('Selecione a situação: Ativo ou Inativo.');
    if (identificacao && state.veiculos.some(v => v.id !== editingId && Utils.sameText(v.identificacao, identificacao))) {
      errors.push('Já existe um veículo com este número de identificação.');
    }
    if (PLACA_PATTERN.test(placa) && state.veiculos.some(v => v.id !== editingId && v.placa === placa)) {
      errors.push('Já existe um veículo com esta placa.');
    }

    return { errors, value: { marca, identificacao, placa, dataEntrada, situacao, quilometragemCadastro } };
  }

  function create(state, data) {
    const checked = validate(state, data, null);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    const vehicle = { id: Utils.nextId('VEI', state.veiculos, 3), ...checked.value };
    state.veiculos.push(vehicle);
    return { ok: true, value: vehicle };
  }

  function update(state, id, data) {
    const vehicle = find(state, id);
    if (!vehicle) return { ok: false, errors: ['Veículo não encontrado.'] };
    const checked = validate(state, data, id);
    if (checked.errors.length) return { ok: false, errors: checked.errors };
    Object.assign(vehicle, checked.value);
    return { ok: true, value: vehicle };
  }

  /* Veículo com registros de histórico não é excluído: a frota precisa manter custos e quilometragens. */
  function remove(state, id) {
    const vehicle = find(state, id);
    if (!vehicle) return { ok: false, errors: ['Veículo não encontrado.'] };
    const temHistorico = ['movimentacoes', 'manutencoes', 'pecasExternas', 'abastecimentos', 'trocasOleo']
      .some(colecao => (state[colecao] || []).some(r => r.veiculoId === id));
    if (temHistorico) {
      return { ok: false, errors: ['Este veículo tem registros de histórico e não pode ser excluído. Inative o cadastro para preservá-lo.'] };
    }
    state.veiculos.splice(state.veiculos.indexOf(vehicle), 1);
    return { ok: true, value: vehicle };
  }

  // Correções do histórico mantêm o veículo, o identificador e os vínculos originais.
  const HISTORY_COLLECTIONS = { manutencao:'manutencoes', retirada:'movimentacoes', externa:'pecasExternas', despesa:'despesas', oleo:'trocasOleo', abastecimento:'abastecimentos' };
  function historyRecord(state, vehicleId, type, id) {
    const collection = HISTORY_COLLECTIONS[type];
    if (!collection) return null;
    const r = (state[collection] || []).find(item => item.id === id);
    if (!r || (type === 'retirada' && r.tipo !== 'Saida')) return null;
    const owner = type === 'despesa' ? Maintenance.find(state, r.manutencaoId)?.veiculoId : r.veiculoId;
    return owner === vehicleId ? r : null;
  }
  function linkedWithdrawal(state, id) {
    return (state.trocasOleo || []).some(t => t.movimentacaoId === id || (t.extraMovimentacaoIds || []).includes(id))
      || (state.gastosExternos || []).some(g => g.retiradaEstoque && (g.movimentacaoId === id || g.id === (state.movimentacoes || []).find(m => m.id === id)?.gastoExternoId));
  }
  function editHistoryRecord(state, vehicleId, type, id, data) {
    const r = historyRecord(state, vehicleId, type, id);
    if (!r) return {ok:false,errors:['Registro não encontrado neste veículo.']};
    const errors = [], value = {};
    function str(key, label, required = true) {
      value[key] = Utils.normalizeText(data[key]);
      if (required && !value[key]) errors.push('Informe ' + label + '.');
    }
    function date(key, label, time = false) {
      value[key] = data[key];
      if (!(time ? Utils.isValidDateTime(data[key]) : Utils.isValidDate(data[key]))) errors.push('Informe ' + label + ' válida.');
    }
    function quantity(key, label, parser, min, optional = false) {
      value[key] = optional && (data[key] === '' || data[key] == null) ? null : parser(data[key]);
      if (!(optional && value[key] === null) && (!Number.isFinite(value[key]) || value[key] < min)) errors.push('Informe ' + label + ' válido(a).');
    }
    if (type === 'manutencao') {
      str('descricaoProblema','a descrição'); str('responsavel','o responsável'); str('observacoes','as observações',false);
      date('dataEntrada','a data de entrada',true);
      quantity('quilometragem','a quilometragem',Utils.parseInteger,0,true);
      if (r.dataConclusao) {
        date('dataConclusao','a data de conclusão',true);
        if (value.dataConclusao < value.dataEntrada) errors.push('A conclusão não pode ser anterior à entrada.');
      }
    } else if (type === 'despesa') {
      str('descricao','a descrição'); date('data','a data'); quantity('valor','o valor',Utils.parseMoney,0);
    } else if (type === 'externa') {
      str('descricao','a descrição'); date('data','a data'); str('responsavel','o responsável'); str('motivo','o motivo',false);
      quantity('quantidade','a quantidade',Utils.parseInteger,1); quantity('valorUnitario','o valor unitário',Utils.parseMoney,0);
    } else if (type === 'retirada') {
      if (Warehouse.findPart(state,r.pecaId)?.exclusao) return {ok:false,errors:['O histórico de peça excluída não pode ser alterado.']};
      if (linkedWithdrawal(state,id)) return {ok:false,errors:['Retirada vinculada a outra operação. Corrija o registro de origem.']};
      date('data','a data'); str('responsavel','o responsável'); str('observacao','a observação',false);
      quantity('quantidade','a quantidade',Utils.parseQuantidade,0.001); quantity('valorUnitario','o valor unitário',Utils.parseMoney,0);
      if (value.quantidade > Utils.round3(Warehouse.balance(state,r.pecaId) + r.quantidade)) errors.push('Saldo insuficiente para corrigir a retirada.');
    } else if (type === 'oleo') {
      // A retirada e os valores já registrados não são alterados por esta correção.
      quantity('quilometragem','a quilometragem',Utils.parseInteger,0);
      quantity('intervaloKm','o intervalo em km',Utils.parseInteger,1,true);
      quantity('intervaloMeses','o intervalo em meses',Utils.parseInteger,1,true);
      str('observacao','a observação',false);
    } else return {ok:false,errors:['Use o formulário de edição do abastecimento.']};
    if (errors.length) return {ok:false,errors};
    Object.assign(r,value);
    if (type === 'manutencao') r.historico = [...(r.historico || []), {data:Utils.nowIso(),texto:'Dados da manutenção corrigidos na ficha do veículo.'}];
    return {ok:true,value:r};
  }
  function deleteHistoryRecord(state, vehicleId, type, id) {
    const r = historyRecord(state,vehicleId,type,id);
    if (!r) return {ok:false,errors:['Registro não encontrado neste veículo.']};
    if (type === 'retirada') return Warehouse.deleteWithdrawal(state,id);
    if (type === 'externa') return Warehouse.deleteExternalPart(state,id);
    if (type === 'abastecimento') return Fuel.remove(state,id);
    if (type === 'oleo') return Oil.remove(state,id);
    if (type === 'manutencao' && ['movimentacoes','pecasExternas','despesas','trocasOleo'].some(c => (state[c] || []).some(item => item.manutencaoId === id))) {
      return {ok:false,errors:['Exclua primeiro os registros vinculados a esta manutenção. Nenhum dado foi alterado.']};
    }
    const collection = state[HISTORY_COLLECTIONS[type]];
    collection.splice(collection.indexOf(r),1);
    return {ok:true,value:r};
  }

  function summary(state) {
    const total = state.veiculos.length;
    const ativos = state.veiculos.filter(v => v.situacao === 'Ativo').length;
    const inativos = total - ativos;
    const emManutencao = state.veiculos.filter(v => operationalStatus(state, v.id) === 'Em manutenção').length;
    return { total, ativos, inativos, emManutencao };
  }

  /* filtros: { termo, situacao: 'Todos'|'Ativo'|'Inativo', operacional: 'Todos'|'Disponível'|'Em manutenção' } */
  function filter(state, filters = {}) {
    const termo = Utils.searchKey(filters.termo);
    return state.veiculos.filter(v => {
      if (termo) {
        const haystack = Utils.searchKey(`${v.placa} ${v.marca} ${v.identificacao}`);
        if (!haystack.includes(termo)) return false;
      }
      if (filters.situacao && filters.situacao !== 'Todos' && v.situacao !== filters.situacao) return false;
      if (filters.operacional && filters.operacional !== 'Todos' && operationalStatus(state, v.id) !== filters.operacional) return false;
      return true;
    });
  }

  return { SITUACOES, find, isActive, operationalStatus, currentKm, currentKmSource, validate, create, update, remove, summary, filter, historyRecord, linkedWithdrawal, editHistoryRecord, deleteHistoryRecord };
})();
