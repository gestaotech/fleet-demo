"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { configuracaoProducaoCompleta } = require("../../lib/security");

function comAmbiente(ambiente, executar) {
  const chaves = ["VERCEL_ENV", "NODE_ENV", "IP_HASH_SALT"];
  const anteriores = Object.fromEntries(chaves.map((chave) => [chave, process.env[chave]]));
  try {
    for (const chave of chaves) {
      if (Object.prototype.hasOwnProperty.call(ambiente, chave)) process.env[chave] = ambiente[chave];
      else delete process.env[chave];
    }
    executar();
  } finally {
    for (const chave of chaves) {
      if (anteriores[chave] === undefined) delete process.env[chave];
      else process.env[chave] = anteriores[chave];
    }
  }
}

test("Vercel Preview não é tratado como Production só porque NODE_ENV é production", () => {
  comAmbiente({ VERCEL_ENV: "preview", NODE_ENV: "production" }, () => {
    assert.equal(configuracaoProducaoCompleta(), true);
  });
});

test("Vercel Production continua exigindo IP_HASH_SALT", () => {
  comAmbiente({ VERCEL_ENV: "production", NODE_ENV: "production" }, () => {
    assert.equal(configuracaoProducaoCompleta(), false);
    process.env.IP_HASH_SALT = "salt-de-teste";
    assert.equal(configuracaoProducaoCompleta(), true);
  });
});

test("fora da Vercel, NODE_ENV production continua exigindo IP_HASH_SALT", () => {
  comAmbiente({ NODE_ENV: "production" }, () => {
    assert.equal(configuracaoProducaoCompleta(), false);
    process.env.IP_HASH_SALT = "salt-de-teste";
    assert.equal(configuracaoProducaoCompleta(), true);
  });
});
