/*
 * Regras das barras de pesquisa digitada (placa de veículo, código ou descrição de peça).
 * Usadas por filtros e formulários, para que todas as telas resolvam a busca do mesmo modo:
 * correspondência exata tem prioridade; senão, só uma correspondência parcial é aceita.
 * Com duas ou mais, nenhum registro é escolhido e o usuário precisa completar a busca.
 */
const Search = (function () {
  function resolveIn(registros, termo, codigoDe, textoDe) {
    if (!termo) return { id: null, count: 0 };
    const exato = registros.find(r => codigoDe(r) === termo);
    if (exato) return { id: exato.id, count: 1 };
    const parciais = registros.filter(r => codigoDe(r).includes(termo) || textoDe(r).includes(termo));
    return { id: parciais.length === 1 ? parciais[0].id : null, count: parciais.length };
  }

  /* options.apenasAtivos: formulários de operação só aceitam veículos ativos. */
  function vehicle(state, busca, options = {}) {
    const registros = state.veiculos.filter(v => !options.apenasAtivos || v.situacao === 'Ativo');
    return resolveIn(registros, Utils.normalizePlate(busca), v => Utils.normalizePlate(v.placa), () => '');
  }

  function partLabels(registros) {
    const counts = new Map();
    for (const p of registros) {
      const key = Utils.searchKey(p.codigo);
      counts.set(key,(counts.get(key) || 0)+1);
    }
    return new Map(registros.map(p => [p.id, counts.get(Utils.searchKey(p.codigo)) > 1
      ? p.codigo + ' — ' + p.descricao + ' [' + p.id + ']' : p.codigo]));
  }

  function partLabel(part, registros) {
    return partLabels(registros).get(part.id) || part.codigo;
  }

  function partMatches(state, busca, options = {}) {
    const termo = Utils.searchKey(busca);
    if (!termo) return [];
    const registros = state.pecas.filter(p => options.incluirExcluidas || !p.exclusao);
    const exact = registros.filter(p => Utils.searchKey(p.codigo) === termo);
    if (exact.length) return exact;
    const labels = partLabels(registros);
    const selected = registros.filter(p => Utils.searchKey(labels.get(p.id)) === termo);
    if (selected.length === 1) return selected;
    return registros.filter(p => PartsCatalog.matches(p,busca));
  }

  function part(state, busca, options = {}) {
    const matches = partMatches(state,busca,options);
    return { id: matches.length === 1 ? matches[0].id : null, count: matches.length };
  }

  /* Filtros: campo vazio ou "Todos" não filtra; texto sem correspondência não encontra registros. */
  function vehicleFilter(state, busca) {
    const texto = Utils.searchKey(busca);
    if (!texto || texto === 'todos' || texto === 'todas') return 'Todos';
    return vehicle(state, busca).id || busca;
  }

  function partFilter(state, busca) {
    const texto = Utils.searchKey(busca);
    if (!texto || texto === 'todas' || texto === 'todos') return 'Todas';
    const matches = partMatches(state,busca,{incluirExcluidas:true});
    return matches.length > 1 ? matches.map(p=>p.id) : matches[0]?.id || busca;
  }

  return { vehicle, part, partLabel, partLabels, vehicleFilter, partFilter };
})();

