"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const P = require("../../vale-parcelas.js");

const vale = (campos = {}) => ({
  id: 1765200000000, idFunc: "111", nomeFunc: "Alejandro", tipo: "Vale", valor: 200,
  data: "2026-12-08", desc: "Loja Nuvens, venda #12: 2x Perfume", status: "PENDENTE",
  origem: "Loja Nuvens", ...campos,
});

test("divide em partes iguais e põe os centavos que sobram nas primeiras", () => {
  assert.deepEqual(P.dividirCentavos(20000, 3), [6667, 6667, 6666]);
  assert.deepEqual(P.dividirCentavos(20000, 2), [10000, 10000]);
  assert.deepEqual(P.dividirCentavos(100, 3), [34, 33, 33]);
});

test("datas nos meses seguintes, sem pular o fim do mês", () => {
  assert.equal(P.somarMeses("2026-12-08", 1), "2027-01-08");
  assert.equal(P.somarMeses("2026-01-31", 1), "2026-02-28");
  assert.equal(P.somarMeses("2026-11-30", 2), "2027-01-30");
});

test("parcela em 3x: o original vira a parcela 1 e mantém o id", () => {
  const { patchOriginal, novas } = P.montarParcelas(vale(), 3, [11, 12]);
  assert.deepEqual(patchOriginal, {
    parcela: 1, parcelas: 3, grupoParcelas: "1765200000000", valorTotal: 200,
    valor: 66.67, desc: "Loja Nuvens, venda #12: 2x Perfume (parcela 1/3)",
  });
  assert.equal(novas.length, 2);
  assert.deepEqual(novas.map((n) => [n.id, n.parcela, n.valor, n.data, n.status]), [
    [11, 2, 66.67, "2027-01-08", "PENDENTE"],
    [12, 3, 66.66, "2027-02-08", "PENDENTE"],
  ]);
  assert.ok(novas.every((n) => n.origem === "Loja Nuvens" && n.grupoParcelas === "1765200000000" && n.idFunc === "111"));
  // Nada de campos de controle de status (as regras do Firestore recusam).
  assert.ok(novas.every((n) => !("statusVersion" in n)));
  const soma = Math.round((patchOriginal.valor + novas.reduce((s, n) => s + n.valor, 0)) * 100);
  assert.equal(soma, 20000);
});

test("não parcela vale descontado, já parcelado, nem mais de 3x", () => {
  assert.match(P.motivoNaoParcelar(vale({ status: "PAGO" }), 2), /descontado/);
  assert.match(P.motivoNaoParcelar(vale({ grupoParcelas: "1" }), 2), /já está parcelado/);
  assert.match(P.motivoNaoParcelar(vale(), 4), /2 a 3/);
  assert.match(P.motivoNaoParcelar(vale(), 1), /2 a 3/);
  assert.match(P.motivoNaoParcelar(vale({ tipo: "Pagamento" }), 2), /Só vale/);
  assert.equal(P.motivoNaoParcelar(vale(), 2), null);
  assert.throws(() => P.montarParcelas(vale({ status: "PAGO" }), 2, [1]), /descontado/);
});

test("juntar parcelas volta ao vale único, só se nenhuma foi descontada", () => {
  const v = vale();
  const { patchOriginal, novas } = P.montarParcelas(v, 3, [11, 12]);
  const parcelas = [{ ...v, ...patchOriginal }, ...novas];
  const grupo = P.parcelasDoGrupo([...parcelas, vale({ id: 99 })], v.id);
  assert.deepEqual(grupo.map((p) => p.parcela), [1, 2, 3]);

  const j = P.montarJuncao(grupo);
  assert.equal(j.idOriginal, "1765200000000");
  assert.deepEqual(j.patchOriginal, { valor: 200, desc: "Loja Nuvens, venda #12: 2x Perfume" });
  assert.deepEqual(j.apagar, ["11", "12"]);

  grupo[1].status = "PAGO";
  assert.throws(() => P.montarJuncao(grupo), /já foi descontada/);
  assert.throws(() => P.montarJuncao(parcelas.slice(1).map((p) => ({ ...p, status: "PENDENTE" }))), /parcela 1 não existe/);
});

test("rótulo da parcela", () => {
  assert.equal(P.rotuloParcela({ grupoParcelas: "1", parcela: 2, parcelas: 3 }), "Parcela 2/3");
  assert.equal(P.rotuloParcela(vale()), "");
});

test("escolha de 1x, 2x ou 3x: mostra o desconto de cada mês e a opção atual", () => {
  const v = vale({ valor: 200, data: "2026-12-14" });
  const o = P.opcoesDeParcelas(v, [v]);
  assert.equal(o.atual, 1);
  assert.deepEqual(o.opcoes.map((x) => x.n), [1, 2, 3]);
  assert.deepEqual(o.opcoes[0].plano, [{ parcela: 1, parcelas: 1, valor: 200, data: "2026-12-14" }]);
  assert.deepEqual(o.opcoes[1].plano.map((x) => [x.valor, x.data]), [[100, "2026-12-14"], [100, "2027-01-14"]]);
  assert.deepEqual(o.opcoes[2].plano.map((x) => [x.valor, x.data]), [[66.67, "2026-12-14"], [66.67, "2027-01-14"], [66.66, "2027-02-14"]]);

  // Já em 3x: o total e as opções continuam os do vale inteiro, a partir da parcela 1.
  const { patchOriginal, novas } = P.montarParcelas(v, 3, [11, 12]);
  const grupo = [{ ...v, ...patchOriginal }, ...novas];
  const o3 = P.opcoesDeParcelas(grupo[0], grupo);
  assert.equal(o3.atual, 3);
  assert.equal(o3.total, 200);
  assert.equal(o3.idOriginal, String(v.id));
  assert.deepEqual(o3.opcoes[1].plano.map((x) => x.valor), [100, 100]);

  // Com uma parcela já descontada, não muda mais.
  const comDesconto = grupo.map((x, i) => (i === 1 ? { ...x, status: "DESCONTADO" } : x));
  assert.match(P.opcoesDeParcelas(comDesconto[0], comDesconto).bloqueio, /já foi descontada/);
  // Vale de 2 centavos não divide em 3.
  const pequeno = vale({ valor: 0.02 });
  assert.equal(P.opcoesDeParcelas(pequeno, [pequeno]).opcoes[2].bloqueio, "Valor pequeno demais.");
});
