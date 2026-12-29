"use strict";
const Catalog = require("../js/core/parts");
const { ApiError } = require("./errors");

/* Executado na revisão corrente antes da gravação CAS do workspace.
 * O contador vive no mesmo documento e não é alterável pelo cliente.
 */
function assignPartCodes(atual, novo, allowAdminCorrection = false) {
  const old = Array.isArray(atual.pecas) ? atual.pecas : [];
  const next = Array.isArray(novo.pecas) ? novo.pecas : [];
  const byId = new Map(old.map(p => [p.id, p]));
  const last = {};
  for (const cat of ['NUM', ...Object.keys(Catalog.categories)]) {
    const n = atual.sequenciasPecas?.[cat];
    if (Number.isSafeInteger(n) && n >= 0) last[cat] = n;
  }
  const assigned = [];
  for (const p of next) {
    if (p.categoria !== undefined && !Catalog.validCategory(p.categoria)) {
      throw new ApiError(422, "CATEGORIA_INVALIDA", "Selecione uma categoria de peça válida.");
    }
  }
  // Valide os códigos informados manualmente antes de atribuir os automáticos.
  const fixed = next.filter(p => byId.has(p.id) || p.codigoAutomatico !== true);
  const counts = new Map();
  for (const p of fixed) {
    const key = String(p.codigo || "").trim().toLowerCase();
    if (key) counts.set(key,(counts.get(key) || 0)+1);
  }
  for (const p of fixed) {
    const code = String(p.codigo || "").trim();
    const previous = byId.get(p.id);
    if ((!previous || p.codigo !== previous.codigo) && (typeof p.codigo !== "string" || !code || code.length > 100)) {
      throw new ApiError(422, "CODIGO_PECA_INVALIDO", "Informe um código de peça válido, com até 100 caracteres.");
    }
    const key = code.toLowerCase();
    // Repetições existentes não impedem outras operações. Somente o ADM pode
    // atribuir um código usado a uma peça já cadastrada; novos cadastros nunca.
    if (key && counts.get(key) > 1 && (!previous || previous.codigo !== p.codigo) &&
        !(allowAdminCorrection && previous && !previous.exclusao && !p.exclusao)) {
      throw new ApiError(422, "CODIGO_PECA_DUPLICADO", `Código de peça já cadastrado: ${code}.`);
    }
  }
  // Use as versões atuais das peças existentes (inclusive arquivadas), não
  // os códigos antigos que acabaram de ser corrigidos. Preserve a reserva
  // de registros fisicamente ausentes por compatibilidade com dados legados.
  const nextIds = new Set(next.map(p => p.id));
  const reserved = fixed.concat(old.filter(p => !nextIds.has(p.id)));
  const currentMax = {};
  for (const p of reserved) {
    const info = Catalog.sequenceCode(p.codigo);
    if (info) currentMax[info.key] = Math.max(currentMax[info.key] || 0, info.n);
  }
  // Reconciliar o contador com o catálogo em vez de perpetuar números errados.
  Object.assign(last,currentMax);
  for (const p of next) {
    if (byId.has(p.id) || p.codigoAutomatico !== true) continue;
    if (!Catalog.validCategory(p.categoria)) throw new ApiError(422, "CATEGORIA_INVALIDA", "Selecione uma categoria de peça válida.");
    const code = Catalog.nextCode(p.categoria, reserved, last);
    p.codigo = code;
    const info = Catalog.sequenceCode(code);
    if (info) last[info.key] = info.n;
    reserved.push(p);
    assigned.push({ id: p.id, codigo: code });
  }
  if (atual.sequenciasPecas || assigned.length || Object.keys(last).length) novo.sequenciasPecas = last;
  return assigned;
}
module.exports = { assignPartCodes };
