"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const L = require("../../lucro-mes.js");
const I = require("../../importar-vendas.js");

const func = (campos = {}) => ({ id: 1, nome: "Alejandro", empresa: "Nuvens", tipo: "Mensal", salario: 3000, passagem: 10, entrada: "2025-03-10", ...campos });

const dados = () => ({
  funcionarios: [
    func(),
    func({ id: 2, nome: "Bia", empresa: "Bar Araújo", tipo: "Diaria", salario: 100, passagem: 0, entrada: "" }),
    func({ id: 3, nome: "Caio", empresa: "", tipo: "Quinzenal", salario: 2000, passagem: 0, entrada: "" }),
    func({ id: 4, nome: "Dudu Moto", empresa: "Bar Araújo", tipo: "Diaria", salario: 0, passagem: 0, entrada: "" }),
    func({ id: 5, nome: "Ex", empresa: "Nuvens", statusFuncionario: "Inativo / Demitido", salario: 5000 }),
  ],
  presencas: {
    "2026-11-03": [{ id: 1, status: "Presente" }, { id: 2, status: "Presente" }],
    "2026-11-04": [{ id: 1, status: "Atrasado" }, { id: 2, status: "Atrasado" }, { id: 1, status: "Falta" }],
    "2026-12-01": [{ id: 2, status: "Presente" }],
  },
  extras: [
    { tipo: "Comissao", idFunc: 1, beneficiario: "Alejandro", valor: 70, data: "2026-11-10" },
    { tipo: "Comissao", idFunc: "999", beneficiario: "Fulano que saiu", valor: 30, data: "2026-11-11" },
    { tipo: "Despesa", idFunc: "LOJA", beneficiario: "Limpeza", valor: 150, data: "2026-11-12", empresa: "Nuvens" },
    { tipo: "Despesa", idFunc: "LOJA", beneficiario: "DJ", valor: 400, data: "2026-11-13" },
    { tipo: "Despesa", idFunc: "LOJA", beneficiario: "DJ", valor: 999, data: "2026-10-13" },
  ],
  entregas: [{ idFunc: "4", nomeFunc: "Dudu Moto", data: "2026-11-05", valorTotal: 85 }],
  boletos: [
    { desc: "Aluguel", valor: 1000, vencimento: "2026-11-10", status: "PAGO", empresa: "Nuvens" },
    { desc: "Luz", valor: 200, vencimento: "2026-11-20", status: "PENDENTE" },
  ],
});

test("custos do mês ficam na loja de cada um; o que não tem loja vai para 'Sem loja'", () => {
  const c = L.custosPorLoja({ ...dados(), mes: "2026-11", hoje: "2026-12-08" });
  // Nuvens: salário cheio do Alejandro + 2 passagens (presente e atrasado); o inativo não conta salário.
  assert.equal(c.Nuvens.pessoal, 3020);
  assert.equal(c.Nuvens.comissoes, 70);
  assert.equal(c.Nuvens.despesas, 150);
  assert.equal(c.Nuvens.boletos, 1000);
  assert.equal(c.Nuvens.boletosPagos, 1000);
  // Reserva: 1/12 do 13º + 1/12 das férias com 1/3 = salário × 0,19444...
  assert.equal(Math.round(c.Nuvens.reserva * 100) / 100, 583.33);
  // Bar Araújo: diária cheia + meia diária, e o motoboy.
  assert.equal(c["Bar Araújo"].pessoal, 150);
  assert.equal(c["Bar Araújo"].motoboy, 85);
  assert.equal(c["Bar Araújo"].reserva, 0);
  // Sem loja: o quinzenal sem empresa, a comissão de quem não está no cadastro, a despesa e o boleto sem loja.
  assert.equal(c[L.SEM_LOJA].pessoal, 2000);
  assert.equal(c[L.SEM_LOJA].comissoes, 30);
  assert.equal(c[L.SEM_LOJA].despesas, 400);
  assert.deepEqual(c[L.SEM_LOJA].despesasCategorias, { DJ: 400 });
  assert.equal(c[L.SEM_LOJA].boletosPendentes, 200);
});

test("mês em andamento conta o salário fixo só até hoje, e quem entrou no meio do mês conta da entrada", () => {
  const base = { presencas: {}, extras: [], entregas: [], boletos: [] };
  const c = L.custosPorLoja({ ...base, funcionarios: [func()], mes: "2026-12", hoje: "2026-12-08" });
  assert.equal(Math.round(c.Nuvens.pessoal * 100) / 100, Math.round(3000 * 8 / 31 * 100) / 100);
  const novo = L.custosPorLoja({ ...base, funcionarios: [func({ entrada: "2026-11-16" })], mes: "2026-11", hoje: "2026-12-08" });
  assert.equal(novo.Nuvens.pessoal, 1500);
  const antes = L.custosPorLoja({ ...base, funcionarios: [func({ entrada: "2026-11-16" })], mes: "2026-10", hoje: "2026-12-08" });
  assert.equal(antes.Nuvens.pessoal, 0);
  assert.equal(antes.Nuvens.reserva, 0);
});

test("painel: lucro por loja, total geral e comparação com o mês anterior, sem inventar faturamento", () => {
  const receitas = {
    "2026-11": {
      Nuvens: { faturamento: 20000, custoMercadoria: 12000, taxas: 300, origem: "sistema" },
      "Bar Araújo": { faturamento: 5000, custoMercadoria: null, taxas: 0, origem: "importado" },
    },
    "2026-10": { Nuvens: { faturamento: 10000, custoMercadoria: 6000, taxas: 100, origem: "sistema" } },
  };
  const p = L.painel({ mes: "2026-11", hoje: "2026-12-08", dados: dados(), receitas });
  assert.equal(p.mesAnterior, "2026-10");
  assert.deepEqual(p.lojas.slice(0, 2), ["Nuvens", "Bar Araújo"]);
  assert.deepEqual(p.lojas, L.LOJAS);
  assert.equal(p.semLoja, true);

  const n = p.porLoja.Nuvens.atual;
  assert.equal(n.lucroBruto, 7700);
  assert.equal(n.totalDespesas, 3020 + 70 + 150 + 1000 + 583.33);
  assert.equal(n.lucroLiquido, 7700 - 4823.33);
  assert.equal(n.origem, "sistema");
  assert.equal(p.porLoja.Nuvens.anterior.lucroBruto, 3900);

  // Loja com faturamento importado: sem custo de mercadoria conhecido.
  const bar = p.porLoja["Bar Araújo"].atual;
  assert.equal(bar.temFaturamento, true);
  assert.equal(bar.temCusto, false);
  assert.equal(bar.lucroBruto, 5000);
  assert.equal(bar.lucroLiquido, 5000 - 150 - 85);

  // Loja sem nada lançado: só custos, faturamento não é inventado.
  const ventura = p.porLoja.Ventura.atual;
  assert.equal(ventura.temFaturamento, false);
  assert.equal(ventura.faturamento, 0);

  const sem = p.porLoja[L.SEM_LOJA].atual;
  assert.equal(sem.temFaturamento, false);
  assert.equal(sem.lucroLiquido, -(2000 + 30 + 400 + 200 + 388.89));

  assert.equal(p.total.atual.faturamento, 25000);
  assert.equal(p.total.atual.origem, "misto");
  // "Sem loja" fica de fora do total até ser classificado.
  const soma = p.lojas.reduce((s, l) => s + p.porLoja[l].atual.lucroLiquido, 0);
  assert.ok(Math.abs(p.total.atual.lucroLiquido - soma) < 0.02);
});

test("férias e 13º: quanto guardar por mês e quando vence", () => {
  const r = L.feriasEDecimo(func(), "2026-12-08");
  assert.equal(r.elegivel, true);
  assert.equal(r.guardarDecimo, 250);
  assert.equal(r.guardarFerias, 333.33);
  assert.equal(r.guardarMes, 583.33);
  assert.deepEqual(r.decimo, { ano: 2026, meses: 12, valor: 3000, parcelas: [{ vence: "2026-11-30", valor: 1500 }, { vence: "2026-12-20", valor: 1500 }] });
  // Entrou em 10/03/2025: completou 1 ano em 10/03/2026; o período atual vence em 10/03/2027.
  assert.equal(r.ferias.valor, 4000);
  assert.equal(r.ferias.periodoDe, "2026-03-10");
  assert.equal(r.ferias.direitoEm, "2027-03-10");
  assert.equal(r.ferias.limite, "2028-03-10");
  assert.deepEqual(r.ferias.vencida, { direitoDesde: "2026-03-10", limite: "2027-03-10" });

  // Entrou este ano no dia 20/08: agosto não conta (menos de 15 dias), 13º proporcional a 4 meses.
  const novo = L.feriasEDecimo(func({ entrada: "2026-08-20" }), "2026-12-08");
  assert.equal(novo.decimo.meses, 4);
  assert.equal(novo.decimo.valor, 1000);
  assert.equal(novo.ferias.direitoEm, "2027-08-20");
  assert.equal(novo.ferias.vencida, null);

  // Depois de 20/12 já olha o 13º do ano seguinte.
  assert.equal(L.feriasEDecimo(func(), "2026-12-21").decimo.ano, 2027);
  // Sem data de entrada: guarda o mesmo valor, mas não dá para dizer quando as férias vencem.
  const sem = L.feriasEDecimo(func({ entrada: "" }), "2026-12-08");
  assert.equal(sem.semEntrada, true);
  assert.equal(sem.ferias, null);
  assert.equal(L.feriasEDecimo(func({ tipo: "Diaria" }), "2026-12-08").elegivel, false);
  assert.equal(L.feriasEDecimo(func({ statusFuncionario: "Inativo / Demitido" }), "2026-12-08").elegivel, false);
  // 29/02: nos anos comuns vira 28/02.
  assert.equal(L.feriasEDecimo(func({ entrada: "2024-02-29" }), "2026-12-08").ferias.direitoEm, "2027-02-28");
});

test("previsão de caixa: 30 dias, com boletos, folha, reserva, média de vendas e aviso de saldo negativo", () => {
  // 08/12/2026 é terça-feira.
  const hoje = "2026-12-08";
  const base = {
    hoje, saldoInicial: 1000,
    funcionarios: [func(), func({ id: 6, nome: "Quinzena", tipo: "Quinzenal", salario: 2000 }), func({ id: 7, nome: "Semana", tipo: "Semanal", salario: 1200 })],
    presencas: {}, extras: [], entregas: [],
    boletos: [
      { desc: "Atrasado", valor: 300, vencimento: "2026-12-01", status: "PENDENTE" },
      { desc: "Luz", valor: 200, vencimento: "2026-12-10", status: "PENDENTE" },
      { desc: "Já pago", valor: 999, vencimento: "2026-12-11", status: "PAGO" },
      { desc: "Longe", valor: 999, vencimento: "2027-02-01", status: "PENDENTE" },
    ],
    vendasPorDiaDaSemana: [0, 100, 100, 100, 100, 100, 200],
  };
  const p = L.previsaoCaixa(base);
  assert.equal(p.dias.length, 30);
  assert.equal(p.dias[0].data, "2026-12-08");
  assert.equal(p.dias.at(-1).data, "2027-01-06");
  const dia = (d) => p.dias.find((x) => x.data === d);
  // Hoje: vende 100 e sai o boleto vencido.
  assert.equal(dia(hoje).saldo, 800);
  assert.match(dia(hoje).saidas[0].descricao, /vencido em 01\/12/);
  assert.equal(dia("2026-12-10").totalSaidas, 200);
  // Segunda 14/12: semana do semanal (1200 / 4).
  assert.deepEqual(dia("2026-12-14").saidas.map((s) => [s.descricao, s.valor]), [["Semana de Semana", 300]]);
  // Dia 20: quinzena. Dia 31: reserva de férias e 13º de todos os fixos. Dia 5: salário mensal e quinzena.
  assert.ok(dia("2026-12-20").saidas.some((s) => s.descricao === "Quinzena de Quinzena" && s.valor === 1000));
  assert.deepEqual(dia("2026-12-31").saidas.map((s) => s.tipo), ["reserva"]);
  assert.equal(dia("2026-12-31").totalSaidas, Math.round((3000 + 2000 + 1200) * (1 / 12 + (4 / 3) / 12) * 100) / 100);
  assert.ok(dia("2027-01-05").saidas.some((s) => s.descricao === "Salário de Alejandro" && s.valor === 3000));
  assert.ok(!p.dias.some((d) => d.saidas.some((s) => s.descricao === "Já pago" || s.descricao === "Longe")));
  // O saldo fica negativo em algum dia, e o painel sabe dizer qual foi o primeiro.
  assert.ok(p.primeiroNegativo);
  assert.ok(dia(p.primeiroNegativo).saldo < 0);
  assert.ok(p.dias.filter((d) => d.data < p.primeiroNegativo).every((d) => d.saldo >= 0));
  assert.equal(Math.round((p.saldoInicial + p.totalEntradas - p.totalSaidas) * 100) / 100, p.saldoFinal);

  // Com saldo folgado não tem aviso.
  assert.equal(L.previsaoCaixa({ ...base, saldoInicial: 50000 }).primeiroNegativo, null);

  // Diárias, comissões e motoboy entram pela média dos últimos 28 dias, pagos às segundas.
  const variavel = L.previsaoCaixa({
    hoje, saldoInicial: 0, boletos: [],
    funcionarios: [func({ id: 2, tipo: "Diaria", salario: 100 })],
    presencas: { "2026-12-01": [{ id: 2, status: "Presente" }], "2026-12-02": [{ id: 2, status: "Presente" }] },
    extras: [{ tipo: "Comissao", valor: 80, data: "2026-11-20" }], entregas: [],
  });
  const segunda = variavel.dias.find((d) => d.data === "2026-12-14");
  assert.equal(segunda.saidas[0].tipo, "variavel");
  assert.equal(segunda.saidas[0].valor, 70);
});

test("média de vendas por dia da semana e progresso da meta", () => {
  // 08/12/2026 é terça. As 8 terças anteriores venderam 80 cada; o resto, nada.
  const diario = {};
  for (let i = 1; i <= 8; i += 1) diario[L.somarDias("2026-12-08", -7 * i)] = 80;
  diario["2026-12-08"] = 5000;
  const media = L.mediaPorDiaDaSemana(diario, "2026-12-08");
  assert.deepEqual(media, [0, 0, 80, 0, 0, 0, 0]);

  const meta = L.progressoMeta({ faturamento: 6200, meta: 10000, mes: "2026-12", hoje: "2026-12-08" });
  assert.deepEqual(meta, { meta: 10000, faturamento: 6200, pct: 62, falta: 3800, projecao: 24025 });
  assert.equal(L.progressoMeta({ faturamento: 6200, meta: 0, mes: "2026-12", hoje: "2026-12-08" }), null);
  assert.equal(L.progressoMeta({ faturamento: 12000, meta: 10000, mes: "2026-11", hoje: "2026-12-08" }).falta, 0);
});

test("importar relatório: lê CSV de qualquer sistema, acha as colunas e soma por dia", () => {
  const csv = [
    "Relatório de vendas;;;",
    "Pedido;Data da venda;Forma de pagamento;Status;Valor total",
    '101;08/12/2026 19:30;Pix;Concluído;"R$ 1.234,56"',
    "102;08/12/2026 20:10;Crédito;Concluído;50,00",
    "103;09/12/2026 12:00;Pix;Cancelado;999,00",
    "104;09/12/2026 13:00;Dinheiro;Concluído;20,50",
    ";;;Total;1.305,06",
  ].join("\r\n");
  const linhas = I.lerCSV(csv);
  const colunas = I.detectarColunas(linhas);
  assert.deepEqual([colunas.cabecalho, colunas.data, colunas.valor, colunas.forma, colunas.status], [1, 1, 4, 2, 3]);
  const r = I.somarPorDia(linhas, colunas);
  assert.equal(r.lidas, 3);
  assert.equal(r.canceladas, 1);
  assert.equal(r.ignoradas, 1);
  assert.equal(r.total, 1305.06);
  assert.deepEqual([r.de, r.ate], ["2026-12-08", "2026-12-09"]);
  assert.deepEqual(r.dias["2026-12-08"], { valor: 1284.56, vendas: 2, formas: { Pix: 1234.56, "Crédito": 50 } });

  // Vírgula como separador, ponto decimal e data em formato ISO.
  const us = I.lerCSV('date,total\n2026-12-08,"1,234.50"\n2026-12-08,10.25\n');
  const r2 = I.somarPorDia(us, I.detectarColunas(us));
  assert.equal(r2.dias["2026-12-08"].valor, 1244.75);

  // Planilha do Excel: datas como número de série ou Date, valores como número.
  const excel = [["Dia", "Faturamento"], [46364, 300], [new Date(2026, 11, 9), 150.5], ["Total", 450.5]];
  const r3 = I.somarPorDia(excel, I.detectarColunas(excel));
  assert.deepEqual(Object.keys(r3.dias), ["2026-12-08", "2026-12-09"]);
  assert.equal(r3.total, 450.5);

  assert.equal(I.detectarColunas([["Produto", "Qtd"], ["Coxinha", 3]]), null);
  assert.equal(I.lerValor("abc"), null);
  assert.equal(I.lerValor("(10,00)"), -10);
  assert.equal(I.lerValor("1.500"), 1500);
  assert.equal(I.lerData("31/02/2026"), null);
  assert.equal(I.lerData("8/12/26"), "2026-12-08");
  // Importar o mesmo dia de novo cai no mesmo lançamento (não duplica).
  assert.equal(I.idDoDia("Bar Araújo", "2026-12-08"), "bar-araujo_2026-12-08");
});

test("empresas fora do painel não entram em nenhuma conta, e 'sem loja' não entra no total", () => {
  const d = {
    funcionarios: [func({ id: 9, nome: "Zé do Armazém", empresa: "Armazem do Bras" }), func({ id: 10, nome: "Ana", empresa: "Ventura", salario: 1000 })],
    presencas: {}, entregas: [],
    extras: [
      { tipo: "Despesa", beneficiario: "Gelo", valor: 90, data: "2026-11-03", empresa: "Contento" },
      { tipo: "Despesa", beneficiario: "Gás", valor: 60, data: "2026-11-03", empresa: "Outro negócio" },
      { tipo: "Despesa", beneficiario: "Solto", valor: 40, data: "2026-11-03" },
    ],
    boletos: [{ desc: "Luz escritório", valor: 500, vencimento: "2026-11-10", status: "PENDENTE", empresa: "Escritorio" }],
  };
  const c = L.custosPorLoja({ ...d, mes: "2026-11", hoje: "2026-12-08" });
  assert.deepEqual(Object.keys(c).sort(), ["Sem loja", "Ventura"]);
  const p = L.painel({ mes: "2026-11", hoje: "2026-12-08", dados: d });
  assert.deepEqual(p.lojas, ["Nuvens", "Bar Araújo", "Ventura"]);
  assert.equal(p.porLoja[L.SEM_LOJA].atual.despesas, 40);
  assert.equal(p.total.atual.despesas, 0);
  assert.equal(p.total.atual.pessoal, 1000);
  assert.equal(p.porLoja.Nuvens.atual.pessoalItens.length, 0);
  // Previsão de caixa "todas as lojas": só as três.
  const f = L.filtrarPorLoja(d, "");
  assert.deepEqual(f.funcionarios.map((x) => x.nome), ["Ana"]);
  assert.equal(f.extras.length, 0);
  assert.equal(f.boletos.length, 0);
});

test("vendas.csv da tarefa agendada: lê sem configurar colunas, um lançamento por loja e dia", () => {
  const csv = [
    "data;loja;fonte;total;dinheiro;pix;debito;credito;outros;pedidos;observacao",
    "2026-12-09;Bar Araújo;Saipos;1234.50;200.00;534.50;100;400;0;37;",
    "2026-12-09;Ventura;F-rest;980.10;0;500.10;180;300;;22;veio por e-mail",
    "2026-12-09;Bar Araujo;Saipos;1300.00;200;600;100;400;0;40;corrigido",
    "2026-12-10;Contento;Outro;50;;;;;;1;",
    "09/12/2026;Ventura;F-rest;10;;;;;;1;",
    "2026-12-10;Ventura;F-rest;;;;;;;;sem total",
    "",
  ].join("\n");
  const linhas = I.lerCSV(csv);
  assert.equal(I.ehFormatoPronto(linhas), true);
  assert.equal(I.ehFormatoPronto(I.lerCSV("Data;Total\n01/12/2026;10,00")), false);
  const r = I.lerFormatoPronto(linhas, ["Bar Araújo", "Ventura"]);
  assert.equal(r.itens.length, 2);
  const bar = r.itens[0];
  // A linha repetida do mesmo dia troca a anterior (não soma), e o nome da loja fica o do painel.
  assert.deepEqual([bar.loja, bar.data, bar.valor, bar.vendas, bar.fonte], ["Bar Araújo", "2026-12-09", 1300, 40, "Saipos"]);
  assert.deepEqual(bar.formas, { Dinheiro: 200, Pix: 600, "Débito": 100, "Crédito": 400 });
  assert.equal(r.itens[1].valor, 980.1);
  assert.equal(r.total, 2280.1);
  assert.deepEqual(r.ignoradas.map((x) => x.linha), [5, 6, 7]);
  assert.equal(I.idDoDia(bar.loja, bar.data), I.idDoDia("Bar Araujo", "2026-12-09"));
});
