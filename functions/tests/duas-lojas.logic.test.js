"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const D = require("../../duas-lojas.js");
const L = require("../../lucro-mes.js");

const albert = (campos = {}) => ({ id: 555, nome: "Albert Araújo", empresa: "Bar Araújo", tipo: "Mensal", salario: 2000, passagem: 0, statusFuncionario: "Ativo", ...campos });
const albertVentura = (campos = {}) => ({ id: 556, nome: "Albert Ventura", empresa: "Ventura", tipo: "Diaria", salario: 80, statusFuncionario: "Ativo", ...campos });
const taxaDe = (e) => Number(String(e.obs).match(/^(\d+)%/)?.[1] ?? 7) / 100;
const comissao = (campos) => ({ tipo: "Comissao", categoria: "Vendas", data: "2026-12-10", ...campos });

test("lojas onde vende: a de origem primeiro, sem repetir", () => {
  assert.deepEqual(D.lojasDeVenda(albert()), ["Bar Araújo"]);
  assert.deepEqual(D.lojasDeVenda(albert({ lojasVenda: ["Ventura", "Bar Araujo", "Ventura"] })), ["Bar Araújo", "Ventura"]);
  assert.equal(D.vendeEmMaisDeUma(albert({ lojasVenda: ["Ventura"] })), true);
  assert.equal(D.vendeEmMaisDeUma(albert()), false);
});

test("resumo por loja soma as vendas das duas lojas na mesma pessoa; diária em outra loja não conta como venda", () => {
  const func = albert({ nome: "Albert", lojasVenda: ["Ventura"] });
  const extras = [
    comissao({ id: 1, idFunc: "555", beneficiario: "Albert", valor: 400, obs: "5% sobre R$ 8.000,00" }),
    comissao({ id: 2, idFunc: "555", beneficiario: "Albert", valor: 300, obs: "5% sobre R$ 6.000,00", lojaVenda: "Ventura" }),
    comissao({ id: 3, idFunc: "555", beneficiario: "Albert", valor: 80, categoria: "Diaria", lojaVenda: "Ventura", obs: "Diária em Ventura" }),
    comissao({ id: 4, idFunc: "555", beneficiario: "Albert", valor: 999, data: "2026-11-30", obs: "5% sobre x" }),
    comissao({ id: 5, idFunc: "777", beneficiario: "Bianca", valor: 50, obs: "5% sobre x" }),
    { id: 6, tipo: "Despesa", beneficiario: "Albert", valor: 10, data: "2026-12-10" },
  ];
  const r = D.resumoPorLoja({ extras, func, dentro: (d) => d.startsWith("2026-12"), taxaDe });
  assert.deepEqual(r, [
    { loja: "Bar Araújo", vendas: 8000, comissao: 400, diarias: 0, qtdDiarias: 0 },
    { loja: "Ventura", vendas: 6000, comissao: 300, diarias: 80, qtdDiarias: 1 },
  ]);
  assert.equal(D.ehVenda(extras[2]), false);
  assert.equal(D.ehVenda(extras[0]), true);
});

test("extrato: cada linha com a loja de origem e o total a receber no fim", () => {
  const func = albert({ nome: "Albert", lojasVenda: ["Ventura"] });
  const porLoja = [
    { loja: "Bar Araújo", vendas: 8000, comissao: 400, diarias: 0, qtdDiarias: 0 },
    { loja: "Ventura", vendas: 6000, comissao: 300, diarias: 0, qtdDiarias: 0 },
  ];
  const e = D.montarExtrato({ func, porLoja, salarioBase: 2000, valesDescontados: 100, jaPago: 500, valesPendentes: 100 });
  assert.deepEqual(e.linhas.map((x) => [x.rotulo, x.loja, x.sinal * x.valor]), [
    ["Salário", "Bar Araújo", 2000],
    ["Comissão das vendas: Bar Araújo", "Bar Araújo", 400],
    ["Comissão das vendas: Ventura", "Ventura", 300],
    ["Desconto: vales", "Bar Araújo", -100],
    ["Já pago no período", "Bar Araújo", -500],
  ]);
  assert.equal(e.ganhos, 2700);
  assert.equal(e.descontos, 600);
  assert.equal(e.total, 2100);
  assert.equal(e.vendas, 14000);
  assert.equal(e.valesPendentes, 100);

  // Diarista com dívida anterior e diária em outra loja.
  const d = D.montarExtrato({
    func: albertVentura(), porLoja: [{ loja: "Ventura", vendas: 0, comissao: 0, diarias: 0, qtdDiarias: 0 }, { loja: "Nuvens", vendas: 0, comissao: 0, diarias: 160, qtdDiarias: 2 }],
    diarias: 240, diasDiarias: 3, saldoAnterior: -50,
  });
  assert.deepEqual(d.linhas.map((x) => [x.rotulo, x.loja, x.sinal * x.valor]), [
    ["Diárias", "Ventura", 240], ["Diárias: Nuvens", "Nuvens", 160], ["Dívida do mês anterior", "Ventura", -50],
  ]);
  assert.equal(d.total, 350);
});

test("sugere pares pelo nome sem a loja, com o de salário fixo como principal", () => {
  const funcionarios = [
    albertVentura(), albert(),
    { id: 1, nome: "Bianca Souza", empresa: "Ventura", tipo: "Mensal", salario: 1500 },
    { id: 2, nome: "Carlos (Ventura)", empresa: "Ventura", tipo: "Diaria", salario: 90 },
    { id: 3, nome: "Carlos - Bar Araújo", empresa: "Bar Araújo", tipo: "Diaria", salario: 90 },
    { id: 4, nome: "Dora Ventura", empresa: "Ventura", tipo: "Diaria", salario: 0, juntadoEm: "9" },
    { id: 9, nome: "Dora", empresa: "Bar Araújo", tipo: "Mensal", salario: 1800 },
  ];
  assert.equal(D.nomeBase("Albert Araújo"), "albert");
  assert.equal(D.nomeBase("Carlos - Bar Araújo"), "carlos");
  assert.equal(D.nomeBase("Ventura"), "ventura");
  assert.equal(D.nomeSugerido("Albert Araújo"), "Albert");
  const pares = D.sugerirPares(funcionarios);
  assert.deepEqual(pares.map((p) => [p.principal.id, p.secundario.id]), [[555, 556], [2, 3]]);
});

const dadosDoPar = () => ({
  presencas: {
    "2026-12-01": [{ id: 555, status: "Presente" }, { id: 556, status: "Presente" }],
    "2026-12-02": [{ id: 556, status: "Atrasado" }],
    "2026-12-03": [{ id: 556, status: "Falta" }, { id: 1, status: "Presente" }],
  },
  pagamentos: [
    { id: 10, idFunc: "555", nomeFunc: "Albert Araújo", tipo: "Pagamento", valor: 500, data: "2026-12-05", status: "PAGO" },
    { id: 11, idFunc: "556", nomeFunc: "Albert Ventura", tipo: "Vale", valor: 60, data: "2026-12-06", status: "PENDENTE" },
  ],
  extras: [
    comissao({ id: 20, idFunc: "555", beneficiario: "Albert Araújo", valor: 400, obs: "5% sobre R$ 8.000,00" }),
    comissao({ id: 21, idFunc: "556", beneficiario: "Albert Ventura", valor: 300, obs: "5% sobre R$ 6.000,00" }),
    comissao({ id: 22, beneficiario: "Albert Ventura", valor: 50, obs: "5% sobre R$ 1.000,00" }),
    { id: 23, tipo: "Despesa", beneficiario: "Albert Ventura", valor: 10, data: "2026-12-10" },
  ],
  entregas: [{ id: 30, idFunc: "556", nomeFunc: "Albert Ventura", valorTotal: 20, data: "2026-12-02" }],
});

test("juntar: o histórico do duplicado passa para o principal, com a loja da venda, e o duplicado fica inativo", () => {
  const plano = D.planoJuncao({ principal: albert(), secundario: albertVentura({ salario: 0 }), dados: dadosDoPar(), agora: 9000, hoje: "2026-12-14" });
  assert.equal(plano.bloqueio, null);
  assert.equal(plano.nomeFinal, "Albert");
  assert.deepEqual(plano.lojasVenda, ["Ventura"]);
  assert.deepEqual(plano.contagem.secundario, { presencas: 3, pagamentos: 1, comissoes: 2, entregas: 1 });
  assert.deepEqual(plano.diasEmComum, ["2026-12-01"]);
  assert.equal(plano.precisaEscolherDiarias, false);
  assert.deepEqual(plano.criar, []);

  const por = (id) => plano.gravar.find((g) => g.id === String(id));
  assert.deepEqual(por(11), { colecao: "rh_pagamentos", id: "11", dados: { idFunc: "555", nomeFunc: "Albert" } });
  assert.deepEqual(por(21).dados, { idFunc: "555", beneficiario: "Albert", lojaVenda: "Ventura" });
  assert.deepEqual(por(22).dados, { idFunc: "555", beneficiario: "Albert", lojaVenda: "Ventura" });
  assert.deepEqual(por(30).dados, { idFunc: "555", nomeFunc: "Albert" });
  // O nome mudou: os lançamentos do principal acompanham, sem ganhar loja de venda.
  assert.deepEqual(por(10).dados, { nomeFunc: "Albert" });
  assert.deepEqual(por(20).dados, { idFunc: "555", beneficiario: "Albert" });
  assert.equal(por(23), undefined);
  // Os cadastros vão por último; o duplicado não é apagado e as presenças não são mexidas.
  assert.deepEqual(plano.gravar.slice(-2), [
    { colecao: "rh_funcionarios", id: "555", dados: { nome: "Albert", lojasVenda: ["Ventura"] } },
    { colecao: "rh_funcionarios", id: "556", dados: { statusFuncionario: "Inativo", juntadoEm: "555", juntadoNome: "Albert", juntadoData: "2026-12-14" } },
  ]);
  assert.equal(plano.gravar.some((g) => g.colecao === "rh_presencas"), false);
  assert.equal(plano.copia.lancamentosDoSecundario.presencas.length, 3);
});

test("juntar com diária na outra loja: não assume nada; levar transforma as diárias em ganhos do principal", () => {
  const base = { principal: albert(), secundario: albertVentura(), dados: dadosDoPar(), agora: 9000, hoje: "2026-12-14" };
  const semEscolha = D.planoJuncao(base);
  assert.equal(semEscolha.precisaEscolherDiarias, true);
  assert.deepEqual(semEscolha.diarias, { qtd: 2, valor: 120, valorDiaria: 80 });
  assert.deepEqual(semEscolha.criar, []);

  const leva = D.planoJuncao({ ...base, levarDiarias: true });
  assert.equal(leva.precisaEscolherDiarias, false);
  assert.deepEqual(leva.criar.map((c) => [c.id, c.dados.data, c.dados.valor, c.dados.lojaVenda, c.dados.categoria, c.dados.idFunc]), [
    ["9000", "2026-12-01", 80, "Ventura", "Diaria", "555"],
    ["9001", "2026-12-02", 40, "Ventura", "Diaria", "555"],
  ]);
  assert.deepEqual(D.planoJuncao({ ...base, levarDiarias: false }).criar, []);
});

test("juntar: bloqueia o que não dá para fazer com segurança", () => {
  const dados = dadosDoPar();
  assert.match(D.planoJuncao({ principal: albert(), secundario: albert(), dados }).bloqueio, /mesmo cadastro/);
  assert.match(D.planoJuncao({ principal: albert(), secundario: albertVentura({ tipo: "Mensal", salario: 1500 }), dados }).bloqueio, /salário fixo/);
  assert.match(D.planoJuncao({ principal: albert(), secundario: albertVentura({ juntadoEm: "555" }), dados }).bloqueio, /já foi juntado/);
});

test("lucro por loja: a comissão vai para a loja da venda; salário e reserva ficam na loja de origem", () => {
  const func = albert({ nome: "Albert", lojasVenda: ["Ventura"], entrada: "2025-03-10" });
  const extras = [
    comissao({ id: 1, idFunc: "555", beneficiario: "Albert", valor: 400, data: "2026-11-10", obs: "5% sobre x" }),
    comissao({ id: 2, idFunc: "555", beneficiario: "Albert", valor: 300, data: "2026-11-11", obs: "5% sobre x", lojaVenda: "Ventura" }),
  ];
  const c = L.custosPorLoja({ mes: "2026-11", hoje: "2026-12-14", funcionarios: [func], presencas: {}, extras, entregas: [], boletos: [] });
  assert.equal(c["Bar Araújo"].pessoal, 2000);
  assert.equal(c["Bar Araújo"].comissoes, 400);
  assert.equal(c.Ventura.comissoes, 300);
  assert.equal(c.Ventura.pessoal, 0);
  assert.equal(c.Ventura.reserva, 0);
  // Cadastro juntado (inativo) não gera custo nem reserva.
  const juntado = albertVentura({ tipo: "Mensal", salario: 900, statusFuncionario: "Inativo", juntadoEm: "555" });
  const c2 = L.custosPorLoja({ mes: "2026-11", hoje: "2026-12-14", funcionarios: [func, juntado], presencas: {}, extras: [], entregas: [], boletos: [] });
  assert.equal(c2.Ventura?.pessoal ?? 0, 0);
  assert.equal(c2.Ventura?.reserva ?? 0, 0);
  assert.equal(L.filtrarPorLoja({ funcionarios: [func], extras }, "Ventura").extras.length, 1);
});

test('anotação entre parênteses no nome não impede achar o par', () => {
  const D = require('../../duas-lojas.js');
  const pares = D.sugerirPares([
    { id: 1, nome: 'ALBERT MARIANO (VENDEDOR)', empresa: 'Contento', tipo: 'Diaria', salario: 0 },
    { id: 2, nome: 'Albert Mariano', empresa: 'Bar Araújo', tipo: 'Quinzenal', salario: 2000 },
    { id: 3, nome: 'Alberto Lima', empresa: 'Bar Araújo', tipo: 'Diaria', salario: 0 },
  ]);
  assert.equal(pares.length, 1);
  assert.equal(pares[0].principal.id, 2);
  assert.equal(pares[0].secundario.id, 1);
  assert.equal(D.nomeSugerido('ALBERT MARIANO (VENDEDOR)'), 'ALBERT MARIANO');
});
