// Funcionário que vende em mais de uma loja: um cadastro só por pessoa.
// O salário e o vínculo ficam na loja de origem (campo "empresa"); "lojasVenda" diz onde mais a pessoa vende.
// Cada comissão guarda a loja da venda em "lojaVenda" (as antigas, sem o campo, contam na loja de origem).
// Diária recebida em outra loja é um lançamento de comissão com categoria "Diaria": entra na folha como ganho,
// mas não conta como venda no ranking.
// Regras puras, sem Firebase: a tela grava e os testes conferem.
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.DuasLojas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    const CATEGORIA_DIARIA = 'Diaria';
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const arred = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
    const texto = (v) => String(v ?? '').trim();
    const limpar = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const mesmoId = (a, b) => String(a) === String(b);

    const ehComissao = (e) => !!e && e.tipo === 'Comissao';
    const ehDiariaOutraLoja = (e) => ehComissao(e) && e.categoria === CATEGORIA_DIARIA;
    const ehVenda = (e) => ehComissao(e) && !ehDiariaOutraLoja(e);
    // O lançamento é desta pessoa? (pelo id; os antigos, sem id, pelo nome)
    const ehDoFuncionario = (e, func) => !!func && (mesmoId(e.idFunc, func.id) || (!texto(e.idFunc) && e.beneficiario === func.nome));

    // Lojas onde a pessoa vende: a de origem primeiro, depois as outras, sem repetir.
    function lojasDeVenda(func) {
        const lista = [texto(func?.empresa), ...(Array.isArray(func?.lojasVenda) ? func.lojasVenda.map(texto) : [])].filter(Boolean);
        return lista.filter((l, i) => lista.findIndex((x) => limpar(x) === limpar(l)) === i);
    }
    const vendeEmMaisDeUma = (func) => lojasDeVenda(func).length > 1;
    const lojaDoLancamento = (e, func) => texto(e?.lojaVenda) || texto(func?.empresa);

    // Vendas, comissão e diárias de uma pessoa por loja, num período. "taxaDe" devolve a taxa da comissão (ex.: 0,07).
    function resumoPorLoja({ extras = [], func, dentro = () => true, taxaDe = () => 0 }) {
        const porLoja = new Map(lojasDeVenda(func).map((l) => [l, { loja: l, vendas: 0, comissao: 0, diarias: 0, qtdDiarias: 0 }]));
        for (const e of extras) {
            if (!ehComissao(e) || !ehDoFuncionario(e, func) || !dentro(e.data)) continue;
            const loja = lojaDoLancamento(e, func) || 'Sem loja';
            if (!porLoja.has(loja)) porLoja.set(loja, { loja, vendas: 0, comissao: 0, diarias: 0, qtdDiarias: 0 });
            const item = porLoja.get(loja);
            if (ehDiariaOutraLoja(e)) { item.diarias += num(e.valor); item.qtdDiarias += 1; }
            else {
                item.comissao += num(e.valor);
                const taxa = num(taxaDe(e));
                if (taxa > 0) item.vendas += num(e.valor) / taxa;
            }
        }
        return [...porLoja.values()].map((x) => ({ ...x, vendas: arred(x.vendas), comissao: arred(x.comissao), diarias: arred(x.diarias) }));
    }

    /**
     * Extrato do período: cada linha diz de qual loja vem o valor, e o total fica no fim.
     * Recebe os números que a tela de Pagamentos já calcula (para o total bater com a folha).
     */
    function montarExtrato({ func, porLoja = [], salarioBase = 0, diarias = 0, diasDiarias = 0, entregas = 0, saldoAnterior = 0, valesDescontados = 0, jaPago = 0, valesPendentes = 0 }) {
        const origem = texto(func?.empresa) || 'Sem loja';
        const linhas = [];
        const mais = (rotulo, loja, valor, detalhe = '') => { if (valor) linhas.push({ rotulo, loja, valor: arred(valor), detalhe, sinal: 1 }); };
        const menos = (rotulo, loja, valor, detalhe = '') => { if (valor) linhas.push({ rotulo, loja, valor: arred(valor), detalhe, sinal: -1 }); };
        const moeda = (v) => arred(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

        if (saldoAnterior > 0) mais('Crédito do mês anterior', origem, saldoAnterior);
        mais('Salário', origem, salarioBase);
        mais('Diárias', origem, diarias, diasDiarias ? `${diasDiarias} dia(s)` : '');
        for (const l of porLoja) {
            mais(`Comissão das vendas: ${l.loja}`, l.loja, l.comissao, l.vendas ? `sobre ${moeda(l.vendas)} vendidos` : '');
            mais(`Diárias: ${l.loja}`, l.loja, l.diarias, l.qtdDiarias ? `${l.qtdDiarias} dia(s)` : '');
        }
        mais('Entregas', origem, entregas);
        const ganhos = arred(linhas.reduce((s, x) => s + x.valor, 0));

        if (saldoAnterior < 0) menos('Dívida do mês anterior', origem, -saldoAnterior);
        menos('Desconto: vales', origem, valesDescontados);
        menos('Já pago no período', origem, jaPago);
        const descontos = arred(linhas.filter((x) => x.sinal < 0).reduce((s, x) => s + x.valor, 0));
        return {
            linhas, ganhos, descontos, total: arred(ganhos - descontos),
            valesPendentes: arred(valesPendentes),
            vendas: arred(porLoja.reduce((s, l) => s + l.vendas, 0)),
        };
    }

    // ---------- Juntar cadastros duplicados ----------

    const PALAVRAS_LOJA = new Set(['bar', 'araujo', 'ventura', 'nuvens', 'armazem', 'bras', 'colegio', 'escritorio', 'contento', 'loja', 'do', 'da', 'de']);

    // Nome sem o nome da loja no fim: "Albert Araújo" e "Albert (Ventura)" viram "albert".
    function nomeBase(nome) {
        // O que vem entre parênteses é anotação ("(VENDEDOR)", "(COZINHA)"), não faz parte do nome.
        const partes = limpar(nome).replace(/\([^)]*\)?/g, ' ').replace(/[()\-–_/.,]+/g, ' ').split(/\s+/).filter(Boolean);
        while (partes.length > 1 && PALAVRAS_LOJA.has(partes[partes.length - 1])) partes.pop();
        return partes.join(' ');
    }
    // Como o nome fica depois de juntar: o do principal, sem a loja no fim.
    function nomeSugerido(nome) {
        const partes = texto(nome).replace(/\([^)]*\)?/g, ' ').replace(/[()]+/g, ' ').split(/\s+/).filter(Boolean);
        while (partes.length > 1 && PALAVRAS_LOJA.has(limpar(partes[partes.length - 1]).replace(/[^a-z]/g, ''))) partes.pop();
        return partes.join(' ');
    }

    const temSalarioFixo = (f) => f.tipo !== 'Diaria' && num(f.salario) > 0;

    // Pares que parecem ser a mesma pessoa (mesmo nome depois de tirar a loja). Só sugestão: quem decide é o administrador.
    function sugerirPares(funcionarios = []) {
        const grupos = new Map();
        for (const f of funcionarios) {
            if (!f || f.juntadoEm) continue;
            const chave = nomeBase(f.nome);
            if (!chave) continue;
            if (!grupos.has(chave)) grupos.set(chave, []);
            grupos.get(chave).push(f);
        }
        const pares = [];
        for (const grupo of grupos.values()) {
            if (grupo.length < 2) continue;
            // Principal sugerido: quem tem salário fixo; depois, quem está ativo; depois, o cadastro mais antigo.
            const ordem = [...grupo].sort((a, b) => (temSalarioFixo(b) - temSalarioFixo(a))
                || (((b.statusFuncionario || 'Ativo') === 'Ativo') - ((a.statusFuncionario || 'Ativo') === 'Ativo'))
                || (num(a.id) - num(b.id)));
            for (const outro of ordem.slice(1)) pares.push({ principal: ordem[0], secundario: outro });
        }
        return pares;
    }

    function lancamentosDe(func, { presencas = {}, pagamentos = [], extras = [], entregas = [] }) {
        return {
            presencas: Object.keys(presencas).filter((dia) => (presencas[dia] || []).some((r) => mesmoId(r.id, func.id)))
                .sort().map((dia) => ({ dia, status: presencas[dia].find((r) => mesmoId(r.id, func.id)).status })),
            pagamentos: pagamentos.filter((p) => mesmoId(p.idFunc, func.id)),
            comissoes: extras.filter((e) => ehComissao(e) && ehDoFuncionario(e, func)),
            entregas: entregas.filter((m) => mesmoId(m.idFunc, func.id)),
        };
    }

    /**
     * Plano para juntar o cadastro "secundario" no "principal". Não grava nada: devolve o que seria gravado.
     * levarDiarias: true = as diárias do secundário viram ganhos do principal (ele recebe diária na outra loja);
     *               false = não levar (ele recebe só comissão lá); null = ainda não escolhido.
     * Devolve { bloqueio } ou { contagem, diasEmComum, diarias, precisaEscolherDiarias, nomeFinal, lojasVenda, gravar, criar, copia }.
     * As presenças do secundário não são mexidas: ficam no cadastro dele, que passa a inativo.
     */
    function planoJuncao({ principal, secundario, nomeFinal, levarDiarias = null, dados = {}, agora = Date.now(), hoje = '' }) {
        if (!principal || !secundario) return { bloqueio: 'Escolha os dois cadastros.' };
        if (mesmoId(principal.id, secundario.id)) return { bloqueio: 'É o mesmo cadastro.' };
        if (principal.juntadoEm) return { bloqueio: `${principal.nome} já foi juntado em outro cadastro.` };
        if (secundario.juntadoEm) return { bloqueio: `${secundario.nome} já foi juntado em outro cadastro.` };
        if (temSalarioFixo(principal) && temSalarioFixo(secundario)) {
            return { bloqueio: 'Os dois cadastros têm salário fixo. Acerte primeiro qual salário vale (edite um deles em Funcionários) e junte depois.' };
        }
        const nome = texto(nomeFinal) || nomeSugerido(principal.nome) || principal.nome;
        const doPrincipal = lancamentosDe(principal, dados);
        const doSecundario = lancamentosDe(secundario, dados);
        const lojaSecundario = texto(secundario.empresa);

        const diasPrincipal = new Set(doPrincipal.presencas.map((p) => p.dia));
        const diasEmComum = doSecundario.presencas.filter((p) => diasPrincipal.has(p.dia)).map((p) => p.dia);

        // Diárias que o cadastro secundário ganhou (só quando ele é por diária com valor).
        const valorDiaria = secundario.tipo === 'Diaria' ? num(secundario.salario) : 0;
        const itensDiaria = valorDiaria > 0
            ? doSecundario.presencas.map((p) => ({ dia: p.dia, valor: p.status === 'Presente' ? valorDiaria : p.status === 'Atrasado' ? valorDiaria / 2 : 0 })).filter((x) => x.valor > 0)
            : [];
        const diarias = { qtd: itensDiaria.length, valor: arred(itensDiaria.reduce((s, x) => s + x.valor, 0)), valorDiaria };
        const precisaEscolherDiarias = diarias.qtd > 0 && levarDiarias === null;

        const gravar = [];
        const mudouNome = nome !== principal.nome;
        for (const p of doSecundario.pagamentos) gravar.push({ colecao: 'rh_pagamentos', id: String(p.id), dados: { idFunc: String(principal.id), nomeFunc: nome } });
        for (const e of doSecundario.comissoes) {
            gravar.push({ colecao: 'rh_extras', id: String(e.id), dados: { idFunc: String(principal.id), beneficiario: nome, lojaVenda: texto(e.lojaVenda) || lojaSecundario } });
        }
        for (const m of doSecundario.entregas) gravar.push({ colecao: 'rh_entregas', id: String(m.id), dados: { idFunc: String(principal.id), nomeFunc: nome } });
        if (mudouNome) {
            for (const p of doPrincipal.pagamentos) gravar.push({ colecao: 'rh_pagamentos', id: String(p.id), dados: { nomeFunc: nome } });
            for (const e of doPrincipal.comissoes) gravar.push({ colecao: 'rh_extras', id: String(e.id), dados: { idFunc: String(principal.id), beneficiario: nome } });
            for (const m of doPrincipal.entregas) gravar.push({ colecao: 'rh_entregas', id: String(m.id), dados: { nomeFunc: nome } });
        }
        const criar = levarDiarias === true ? itensDiaria.map((x, i) => ({
            colecao: 'rh_extras', id: String(agora + i),
            dados: {
                id: agora + i, tipo: 'Comissao', categoria: CATEGORIA_DIARIA, idFunc: String(principal.id), beneficiario: nome,
                valor: arred(x.valor), data: x.dia, lojaVenda: lojaSecundario,
                obs: `Diária em ${lojaSecundario || 'outra loja'} (do cadastro "${secundario.nome}")`, origemJuncao: String(secundario.id),
            },
        })) : [];

        const lojasVenda = lojasDeVenda({ empresa: principal.empresa, lojasVenda: [...(principal.lojasVenda || []), lojaSecundario, ...(secundario.lojasVenda || [])] }).slice(1);
        // Os cadastros vão por último: se algo falhar antes, os dois continuam como estavam.
        const cadastros = [
            { colecao: 'rh_funcionarios', id: String(principal.id), dados: { nome, lojasVenda } },
            { colecao: 'rh_funcionarios', id: String(secundario.id), dados: { statusFuncionario: 'Inativo', juntadoEm: String(principal.id), juntadoNome: nome, juntadoData: hoje } },
        ];
        return {
            bloqueio: null, nomeFinal: nome, lojasVenda, diasEmComum, diarias, precisaEscolherDiarias,
            contagem: {
                principal: { presencas: doPrincipal.presencas.length, pagamentos: doPrincipal.pagamentos.length, comissoes: doPrincipal.comissoes.length, entregas: doPrincipal.entregas.length },
                secundario: { presencas: doSecundario.presencas.length, pagamentos: doSecundario.pagamentos.length, comissoes: doSecundario.comissoes.length, entregas: doSecundario.entregas.length },
            },
            gravar: [...gravar, ...cadastros], criar,
            copia: { feitaEm: hoje, principal, secundario, lancamentosDoPrincipal: doPrincipal, lancamentosDoSecundario: doSecundario },
        };
    }

    return Object.freeze({
        CATEGORIA_DIARIA, ehDiariaOutraLoja, ehVenda, ehDoFuncionario, lojasDeVenda, vendeEmMaisDeUma, lojaDoLancamento,
        resumoPorLoja, montarExtrato, nomeBase, nomeSugerido, sugerirPares, lancamentosDe, planoJuncao,
    });
});
