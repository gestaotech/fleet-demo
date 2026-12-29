/* Catálogo compartilhado pela interface e pelo servidor. Sem dependências externas. */
(function (root) {
  'use strict';
  const categories = Object.freeze({ FLT:'Filtros', OLE:'Óleos e lubrificantes', PNE:'Pneus', FRE:'Freios', SUS:'Suspensão', ELE:'Elétrica', BAT:'Baterias', MOT:'Motor', TRM:'Transmissão', COR:'Correias', DIV:'Diversos' });
  const aliases = [
    ['filtro','filtros','elemento filtrante'], ['óleo','oleos','lubrificante','lubrificantes'],
    ['pneu','pneus','pneumático'], ['pastilha','pastilhas'], ['freio','freios','frenagem'],
    ['bateria','baterias','acumulador'], ['correia','correias'], ['amortecedor','amortecedores'],
    ['combustível','combustiveis'], ['farol','farois'], ['motor','motores'], ['rolamento','rolamentos'],
    ['diesel','óleo diesel'], ['transmissão','transmissoes'], ['câmbio','cambios','caixa de marcha'],
  ];
  const normalize = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const tokens = v => normalize(v).match(/[a-z0-9]+/g) || [];
  const stopwords = new Set(['de','da','do','das','dos','e','para','com']);
  const groups = aliases.map(group => group.map(normalize));
  function validCategory(cat) { return Object.hasOwn(categories, cat); }
  function suggestCategory(desc) {
    const t = tokens(desc);
    const has = (...terms) => terms.some(term => t.includes(term));
    if (has('filtro','filtros','filtrante')) return 'FLT';
    if (has('pneu','pneus','pneumatico')) return 'PNE';
    if (has('pastilha','pastilhas','freio','freios','lona','lonas')) return 'FRE';
    if (has('bateria','baterias','acumulador')) return 'BAT';
    if (has('correia','correias')) return 'COR';
    if (has('amortecedor','amortecedores','suspensao','mola','molas')) return 'SUS';
    if (has('farol','farois','lampada','lampadas','alternador','eletrica','fusivel')) return 'ELE';
    if (has('cambio','transmissao','embreagem','diferencial')) return 'TRM';
    if (has('oleo','oleos','lubrificante','lubrificantes','graxa')) return 'OLE';
    if (has('motor','motores','pistao','junta','biela','valvula')) return 'MOT';
    return 'DIV';
  }
  function categoryFor(part) {
    if (validCategory(part.categoria)) return part.categoria;
    const prefix = String(part.codigo || '').split('-')[0].toUpperCase();
    return validCategory(prefix) ? prefix : suggestCategory(part.descricao);
  }
  function keywords(desc) {
    const words = tokens(desc).filter(t => !stopwords.has(t));
    const result = new Set(words);
    for (const group of groups) if (group.some(term => words.includes(term) || normalize(desc).includes(term) && term.includes(' '))) group.forEach(term => result.add(term));
    return [...result].join(', ').slice(0, 300);
  }
  function matches(part, query) {
    const q = tokens(query).filter(t => !stopwords.has(t));
    if (!q.length) return !normalize(query) || tokens(query).every(t => stopwords.has(t));
    const fields = [part.codigo, part.descricao, part.palavrasChave, part.codigoFabricante, categories[categoryFor(part)]].join(' ');
    const hay = tokens(fields);
    const exactCode = normalize(part.codigo);
    if (exactCode.includes(normalize(query)) && normalize(query)) return true;
    if (normalize(part.codigoFabricante) === normalize(query) && normalize(query)) return true;
    return q.every(word => {
      if (hay.some(t => t === word || (!/\d/.test(word) && ((t.startsWith(word) && word.length >= 2) || (word.length > 4 && word.endsWith('s') && t === word.slice(0, -1)))))) return true;
      const group = groups.find(g => g.includes(word));
      return Boolean(group && group.some(term => term.split(' ').every(t => hay.includes(t))));
    });
  }
  // Estoques legados com códigos numéricos usam uma única sequência, não uma por categoria.
  function sequenceCode(code) {
    const text = String(code ?? '').trim();
    const numeric = /^(\d+)$/.exec(text);
    const prefixed = /^([A-Z]+)-(\d+)$/i.exec(text);
    const key = numeric ? 'NUM' : prefixed && validCategory(prefixed[1].toUpperCase()) ? prefixed[1].toUpperCase() : null;
    const digits = numeric?.[1] || prefixed?.[2];
    const n = Number(digits);
    return key && Number.isSafeInteger(n) && n < Number.MAX_SAFE_INTEGER ? { key, n, width: digits.length } : null;
  }
  function nextCode(category, parts, sequences = {}) {
    if (!validCategory(category)) throw new Error('Categoria de peça inválida.');
    const codes = parts.map(p => sequenceCode(p.codigo)).filter(Boolean);
    const counters = typeof sequences === 'number' ? { [category]: sequences } : (sequences || {});
    const validCounter = key => Number.isSafeInteger(counters[key]) && counters[key] >= 0;
    const numeric = codes.some(c => c.key === 'NUM') || (!codes.length && validCounter('NUM'));
    const key = numeric ? 'NUM' : category;
    const matching = codes.filter(c => c.key === key);
    // O catálogo atual é a autoridade; um contador antigo pode conter um erro
    // já corrigido pelo ADM. Use o contador apenas quando a série não tem registros.
    const max = matching.length ? matching.reduce((n, c) => Math.max(n, c.n), 0) : (validCounter(key) ? counters[key] : 0);
    const width = numeric ? matching.reduce((w, c) => Math.max(w, c.width), 3) : 4;
    if (!Number.isSafeInteger(max + 1)) throw new Error('Limite da sequência de peças atingido.');
    return (numeric ? '' : category + '-') + String(max + 1).padStart(width, '0');
  }
  function duplicates(parts, data, editingId) {
    const desc = tokens(data.descricao).filter(t => !stopwords.has(t)).sort().join(' ');
    const ref = normalize(data.codigoFabricante);
    return parts.filter(p => !p.exclusao && p.id !== editingId && (
      (desc && tokens(p.descricao).filter(t => !stopwords.has(t)).sort().join(' ') === desc) ||
      (ref && normalize(p.codigoFabricante) === ref)
    ));
  }
  const api = Object.freeze({ categories, validCategory, suggestCategory, categoryFor, keywords, matches, sequenceCode, nextCode, duplicates });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PartsCatalog = api;
})(globalThis);
