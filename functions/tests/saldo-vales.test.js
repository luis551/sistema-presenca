const test = require('node:test'), assert = require('node:assert/strict');
const { criarTela, func, pag, comissao } = require('./tela-rh');
const conferir = async (t) => { t.ctx.hojeLocalIso = () => '2027-01-02'; await t.ctx.decidirSaldoAbertura(1, 'levar'); }; // leva o saldo de dezembro
const nov = () => pag('2026-11-28', 2000); // novembro quitado

test('janeiro traz a comissão não paga de dezembro', async () => {
  const t = criarTela({ funcionarios: [func()], extras: [comissao('2026-12-20', 400)], pagamentos: [nov(), pag('2026-12-28', 2000)] });
  await conferir(t); assert.equal(t.liquido(1, '2027-01-28'), 2400);
});
test('janeiro traz a dívida de dezembro', async () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [nov(), pag('2026-12-10', 300, 'Vale'), pag('2026-12-28', 2000)] });
  await conferir(t); assert.equal(t.liquido(1, '2027-01-28'), 1700);
});
test('janeiro começa com o que a tela de dezembro mostra no fim', async () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [pag('2026-11-28', 1500), pag('2026-12-28', 1800)] });
  await conferir(t); assert.equal(t.liquido(1, '2027-01-28'), t.liquido(1, '2026-12-31') + 2000);
});
test('dívida já descontada não vira crédito, e crédito já pago não vira dívida', async () => {
  for (const [dez, jan] of [[2500, 1500], [1500, 2500]]) {
    const t = criarTela({ funcionarios: [func()], pagamentos: [nov(), pag('2026-12-28', dez), pag('2027-01-28', jan)] });
    await conferir(t); assert.equal(t.liquido(1, '2027-01-28'), 0);
    assert.equal(t.liquido(1, '2027-02-28'), 2000);
    assert.equal(t.liquido(1, '2027-03-28'), 4000);
  }
});
test('passagem também passa de dezembro para janeiro', async () => {
  const t = criarTela({ funcionarios: [func({ passagem: 10 })], presencas: { '2026-12-10': [{ id: 1, status: 'Presente' }] }, pagamentos: [nov()] });
  await conferir(t); assert.equal(t.passagem(1, '2027-01-28'), 10);
});
test('outubro, novembro e dezembro continuam como estão hoje', () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [pag('2026-09-28', 2500), pag('2026-10-28', 1500), pag('2026-11-28', 1900)] });
  assert.deepEqual(['2026-10-28', '2026-11-28', '2026-12-28'].map((d) => t.liquido(1, d)), [0, 600, 2100]);
});
test('vale pendente de dezembro continua aparecendo em janeiro', () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [pag('2026-12-10', 300, 'Vale', { status: 'PENDENTE' }), nov(), pag('2026-12-28', 2000)] });
  assert.equal(t.pendente(1, '2027-01-29'), 300);
  assert.equal(t.el('gridPagamentos').filhos.length, 1);
  assert.match(t.el('gridPagamentos').filhos[0].innerHTML, /atrasado/i);
  assert.equal(t.pendente(1, '2026-11-29'), 0, 'não aparece antes de existir');
  assert.equal(t.liquido(1, '2027-01-29'), 2000, 'pendente ainda não desconta');
});
test('vale antigo descontado agora sai do salário do mês aberto na tela, uma vez só', async () => {
  const vale = pag('2026-10-10', 300, 'Vale', { status: 'PENDENTE' });
  const t = criarTela({ funcionarios: [func()], pagamentos: [vale, pag('2026-10-28', 2000), nov()] });
  t.abrir(1, '2026-12-29', 'Vale');
  await t.ctx.toggleStatusValePagamento(vale.id);
  assert.equal(t.liquido(1, '2026-12-29'), 1700);
  assert.equal(t.pendente(1, '2026-12-29'), 0);
  assert.equal(t.liquido(1, '2026-10-31'), 2000, 'outubro não muda'); // setembro não pago (2000) + outubro (2000) - pago (2000)
  t.ctx.db.pagamentos.push(pag('2026-12-29', 1700));
  assert.equal(t.liquido(1, '2027-01-28'), 2000);
  await t.ctx.toggleStatusValePagamento(vale.id);
  assert.equal(t.ctx.valesAntigosPorPessoa()[0].total, 300, 'desfazer volta para a lista de conferir');
});
test('vale já descontado antes do conserto fica no mês em que sempre esteve', () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [pag('2026-11-10', 300, 'Vale'), pag('2026-11-28', 1700)] });
  assert.equal(t.liquido(1, '2026-12-29'), 2000);
});
test('sem salário nos meses antes da entrada', async () => {
  const t = criarTela({ funcionarios: [func({ entrada: '2026-12-15' })] });
  assert.equal(t.liquido(1, '2026-12-29'), 2000);
  await conferir(t); assert.equal(t.liquido(1, '2027-01-28'), 4000);
});
test('aumento vale do mês atual em diante e não mexe no passado', async () => {
  const t = criarTela({ funcionarios: [func()], pagamentos: [nov()] });
  t.ctx.prepararEdicao(1); t.el('fSalario').value = '2300'; t.el('fPassagem').value = '0';
  await t.ctx.processarFormularioFuncionario();
  assert.equal(t.gravados[0].dados.salario, 2300);
  assert.equal(t.liquido(1, '2026-12-29'), 2300);
  t.ctx.prepararEdicao(1); t.el('fSalario').value = '2400'; t.el('fPassagem').value = '0';
  await t.ctx.processarFormularioFuncionario();
  assert.equal(t.liquido(1, '2026-12-29'), 2400);
  assert.equal(t.ctx.db.funcionarios[0].historicoSalario.length, 1);
});
test('às 21h30 do dia 31 a data que aparece ainda é 31', () => {
  const t = criarTela({ agora: '2026-12-31T21:30:00-03:00' });
  t.ctx.atualizarPrevisao = () => {}; t.ctx.onload();
  assert.equal(t.el('dataPagamento').value, '2026-12-31');
  assert.equal(t.el('dataMoto').value, '2026-12-31');
});
test('restaurar backup antigo não tira o mês em que o vale foi descontado', () => {
  const V = criarTela().ctx.ValeStatus;
  const r = V.protegerRestauracao({ tipo: 'Vale', status: 'PAGO', descontadoEm: '2026-12-29' }, { tipo: 'Vale', status: 'PENDENTE' });
  assert.deepEqual([r.status, r.descontadoEm], ['PAGO', '2026-12-29']);
});
