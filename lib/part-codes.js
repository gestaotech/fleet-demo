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
  // Valide os códigos informados manualmente antes de atribuir os automáticos.
  const fixed = next.filter(p => byId.has(p.id) || p.codigoAutomatico !== true);
  const seen = new Set();
  for (const p of fixed) {
    const code = String(p.codigo || "").trim();
    if (!byId.has(p.id) && (!code || code.length > 100)) {
      throw new ApiError(422, "CODIGO_PECA_INVALIDO", "Informe um código de peça válido, com até 100 caracteres.");
    }
    const key = code.toLowerCase();
    if (key && seen.has(key)) throw new ApiError(422, "CODIGO_PECA_DUPLICADO", `Código de peça já cadastrado: ${code}.`);
    if (key) seen.add(key);
  }
  const reserved = old.concat(fixed);
  // Um código personalizado que segue a sequência também conta para a numeração futura.
  for (const p of reserved) {
    const match = /^([A-Z]+)-(\d+)$/i.exec(String(p.codigo || "").trim());
    if (!match || !Catalog.validCategory(match[1].toUpperCase())) continue;
    const n = Number(match[2]), cat = match[1].toUpperCase();
    if (Number.isSafeInteger(n) && n < Number.MAX_SAFE_INTEGER) last[cat] = Math.max(last[cat] || 0, n);
  }
  for (const p of next) {
    if (byId.has(p.id) || p.codigoAutomatico !== true) continue;
    if (!Catalog.validCategory(p.categoria)) throw new ApiError(422, "CATEGORIA_INVALIDA", "Selecione uma categoria de peça válida.");
    const code = Catalog.nextCode(p.categoria, reserved, last[p.categoria]);
    p.codigo = code;
    last[p.categoria] = Number(code.split("-")[1]);
    reserved.push(p);
    assigned.push({ id: p.id, codigo: code });
  }
  if (atual.sequenciasPecas || assigned.length || Object.keys(last).length) novo.sequenciasPecas = last;
  return assigned;
}
module.exports = { assignPartCodes };
