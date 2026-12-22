"use strict";
const Catalog = require("../js/core/parts");
const { ApiError } = require("./errors");

/* Executado na revisão corrente antes da gravação CAS do workspace.
 * O contador vive no mesmo documento e não é alterável pelo cliente.
 */
function assignPartCodes(atual, novo) {
  const old = Array.isArray(atual.pecas) ? atual.pecas : [];
  const next = Array.isArray(novo.pecas) ? novo.pecas : [];
  const byId = new Map(old.map(p => [p.id, p]));
  const last = {};
  for (const cat of Object.keys(Catalog.categories)) {
    const n = atual.sequenciasPecas?.[cat];
    if (Number.isSafeInteger(n) && n >= 0) last[cat] = n;
  }
  const assigned = [];
  for (const p of next) {
    const previous = byId.get(p.id);
    if (p.categoria !== undefined && !Catalog.validCategory(p.categoria)) {
      throw new ApiError(422, "CATEGORIA_INVALIDA", "Selecione uma categoria de peça válida.");
    }
    if (previous?.codigoAutomatico && (p.codigo !== previous.codigo || p.codigoAutomatico !== true)) {
      throw new ApiError(422, "CODIGO_IMUTAVEL", "O código automático da peça não pode ser alterado.");
    }
  }
  const reserved = old.concat(next.filter(p => byId.has(p.id) || p.codigoAutomatico !== true));
  for (const p of next) {
    if (byId.has(p.id) || p.codigoAutomatico !== true) continue;
    if (!Catalog.validCategory(p.categoria)) throw new ApiError(422, "CATEGORIA_INVALIDA", "Selecione uma categoria de peça válida.");
    const code = Catalog.nextCode(p.categoria, reserved, last[p.categoria]);
    p.codigo = code;
    last[p.categoria] = Number(code.split("-")[1]);
    reserved.push(p);
    assigned.push({ id: p.id, codigo: code });
  }
  if (atual.sequenciasPecas || assigned.length) novo.sequenciasPecas = last;
  return assigned;
}
module.exports = { assignPartCodes };
