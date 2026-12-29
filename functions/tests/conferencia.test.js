const test = require('node:test'), assert = require('node:assert/strict');
const { criarTela, func, pag, comissao } = require('./tela-rh');
const JAN = '2027-01-05T10:00:00-03:00';
const nov = () => pag('2026-11-28', 2000);
const antigo = (data, valor, x = {}) => pag(data, valor, 'Vale', { status: 'PENDENTE', ...x });
const meses = (t, id = 1) => ['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31'].map((d) => t.liquido(id, d));

test('saldo de dezembro não entra sozinho em janeiro: aparece com a origem e espera a conferência', () => {
  const t = criarTela({ agora: JAN, funcionarios: [func()], extras: [comissao('2026-12-20', 400)], pagamentos: [nov(), pag('2026-12-28', 2000)] });
  assert.equal(t.liquido(1, '2027-01-28'), 2000);
  const html = t.abrir(1, '2027-01-28').replace(/\s/g, ' ');
  assert.match(html, /Dezembro fechou com[^.]*R\$ 400,00/); assert.match(html, /não está somado/i);
  t.ctx.abrirConferencia(); const lista = t.el('painelConferencia').innerHTML.replace(/\s/g, ' ');
  assert.match(lista, /Fulano/); assert.match(lista, /Ganhou em dezembro[^R]*R\$ 2\.400,00/); assert.match(lista, /Pago em dezembro[^R]*R\$ 2\.000,00/);
});
test('levar para janeiro soma o saldo; começar do zero não soma; refazer volta a esperar', async () => {
  const t = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: [nov(), pag('2026-12-28', 2300)] });
  await t.ctx.decidirSaldoAbertura(1, 'levar'); assert.equal(t.liquido(1, '2027-01-28'), 1700); assert.equal(t.liquido(1, '2027-02-28'), 3700);
  await t.ctx.decidirSaldoAbertura(1, 'refazer'); assert.equal(t.liquido(1, '2027-01-28'), 2000);
  await t.ctx.decidirSaldoAbertura(1, 'zero'); assert.equal(t.liquido(1, '2027-01-28'), 2000);
  assert.doesNotMatch(t.abrir(1, '2027-01-28'), /não está somado/i);
});
test('dezembro mexido depois da conferência avisa e não muda janeiro calado', async () => {
  const t = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: [nov(), pag('2026-12-28', 1800)] });
  await t.ctx.decidirSaldoAbertura(1, 'levar'); t.ctx.db.pagamentos.push(pag('2026-12-30', 200));
  assert.equal(t.liquido(1, '2027-01-28'), 2200); assert.match(t.abrir(1, '2027-01-28'), /mudou depois/i);
});
test('saldo só pode ser conferido depois que dezembro acaba, e só com permissão', async () => {
  const t = criarTela({ funcionarios: [func()] }); await t.ctx.decidirSaldoAbertura(1, 'levar'); assert.equal(t.gravados.length, 0);
  const s = criarTela({ agora: JAN, funcionarios: [func()] }); s.ctx.currentUser = { uid: 'x', perms: {} }; await s.ctx.decidirSaldoAbertura(1, 'levar'); assert.equal(s.gravados.length, 0);
});
test('editar o cadastro não perde o saldo conferido', async () => {
  const t = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: [nov(), pag('2026-12-28', 1500)] });
  await t.ctx.decidirSaldoAbertura(1, 'levar'); t.ctx.prepararEdicao(1); t.el('fPassagem').value = '0'; await t.ctx.processarFormularioFuncionario();
  assert.equal(t.liquido(1, '2027-01-28'), 2500);
});
test('vale de antes de dezembro não cai na cobrança de janeiro: vai para a lista de conferir', () => {
  const t = criarTela({ agora: JAN, funcionarios: [func(), func({ id: 2, nome: 'Saiu', statusFuncionario: 'Inativo / Demitido' })],
    pagamentos: [antigo('2026-10-10', 300), antigo('2026-02-05', 50, { idFunc: '2', nomeFunc: 'Saiu' }), antigo('2026-03-05', 20, { idFunc: '77', nomeFunc: 'Sem Cadastro' }), antigo('2026-12-10', 80)] });
  assert.equal(t.pendente(1, '2027-01-28'), 80, 'só o de dezembro'); assert.equal(t.pendente(1, '2026-10-28'), 300, 'outubro como hoje');
  assert.match(t.abrir(1, '2027-01-28', 'Vale').replace(/\s/g, ' '), /1 vale antigo[^<]*R\$ 300,00/);
  const g = t.ctx.valesAntigosPorPessoa(); assert.deepEqual(JSON.parse(JSON.stringify(g.map((x) => [x.nome, x.ativo, x.total]))), [['Fulano', true, 300], ['Saiu', false, 50], ['Sem Cadastro', false, 20]]);
});
test('marcar "já foi descontado" ou "não cobrar" não muda mês nenhum, e dá para desfazer', async () => {
  const a = antigo('2026-10-10', 300), b = antigo('2026-11-10', 90);
  const t = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: [a, b, nov()] }); const antes = meses(t);
  await t.ctx.resolverValesAntigos([a.id], 'JA_DESCONTADO'); await t.ctx.resolverValesAntigos([b.id], 'NAO_COBRAR');
  assert.deepEqual(meses(t), antes); assert.equal(t.ctx.valesAntigosPorPessoa().length, 0);
  await t.ctx.resolverValesAntigos([a.id], 'DESFAZER'); assert.deepEqual(meses(t), antes); assert.equal(t.ctx.valesAntigosPorPessoa()[0].total, 300);
});
test('descontar vales antigos: só na folha escolhida, e nunca de quem saiu', async () => {
  const a = antigo('2026-10-10', 300), b = antigo('2026-11-10', 90), c = antigo('2026-02-05', 50, { idFunc: '2' });
  const t = criarTela({ agora: JAN, funcionarios: [func(), func({ id: 2, statusFuncionario: 'Inativo / Demitido' })], pagamentos: [a, b, c, nov()] }); const antes = meses(t);
  t.ctx.abrirConferencia(); t.el('confDataFolha').value = '2026-11-20'; await t.ctx.resolverValesAntigos([a.id], 'DESCONTAR');
  assert.deepEqual(meses(t), antes, 'mês fechado não aceita desconto'); t.el('confDataFolha').value = '2027-01-20';
  await t.ctx.resolverValesAntigos([a.id, b.id, c.id], 'DESCONTAR');
  assert.deepEqual(meses(t), [antes[0], antes[1], antes[2], antes[3] - 390]); assert.equal(t.ctx.valesAntigosPorPessoa()[0].total, 50);
});
test('grupo só grava depois do sim, e uma falha no meio diz quantos foram', async () => {
  const v = [antigo('2026-10-10', 10), antigo('2026-10-11', 20)];
  const nao = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: v.map((x) => ({ ...x })), confirmar: () => false }); await nao.ctx.resolverValesAntigos(v.map((x) => x.id), 'JA_DESCONTADO');
  assert.equal(nao.ctx.valesAntigosPorPessoa()[0].total, 30); assert.match(nao.perguntas[0].replace(/\s/g, ' '), /2 vales.*R\$ 30,00/);
  const f = criarTela({ agora: JAN, funcionarios: [func()], pagamentos: v }); const salvar = f.ctx.salvarStatusValeNuvem; let n = 0;
  f.ctx.salvarStatusValeNuvem = async (...a) => { if (n++) throw new Error('rede'); return salvar(...a); };
  await f.ctx.resolverValesAntigos(v.map((x) => x.id), 'JA_DESCONTADO'); assert.match(f.avisos.at(-1), /1 de 2/);
});
