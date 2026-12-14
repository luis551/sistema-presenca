// Contas do painel "Lucro e Caixa": lucro do mês por loja, reserva de férias e 13º, previsão de caixa e meta.
// Só faz conta: não lê tela nem banco, para poder ser testado sozinho (functions/tests/lucro-mes.test.js).
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.LucroMes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    // Negócios do painel: Nuvens (vendas pelo PDV), Bar Araújo (Saipos) e Ventura (F-rest).
    const LOJA_NUVENS = 'Nuvens';
    const LOJAS = [LOJA_NUVENS, 'Bar Araújo', 'Ventura'];
    const SEM_LOJA = 'Sem loja';
    // Empresas do RH que ficam de fora deste painel (o resto do RH continua igual para elas).
    // "Outro negócio" é a marca para despesas e boletos que não são de nenhuma das três lojas.
    const OUTRO_NEGOCIO = 'Outro negócio';
    const FORA = 'Fora do painel';
    const EMPRESAS_FORA = ['Armazem do Bras', 'Bar de colegio', 'Escritorio', 'Contento', OUTRO_NEGOCIO];

    // Estimativas da previsão de caixa (o RH não guarda o dia de pagamento de cada um).
    const DIA_PAGAMENTO_MENSAL = 5;
    const DIAS_PAGAMENTO_QUINZENAL = [5, 20];
    // Férias com 1/3 e 13º: por mês, guarda-se 1/12 de cada um.
    const FATOR_FERIAS = (1 + 1 / 3) / 12;
    const FATOR_DECIMO = 1 / 12;

    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const arred = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
    const texto = (v) => String(v ?? '').trim();
    const limpar = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const FORA_LIMPO = new Set(EMPRESAS_FORA.map(limpar));
    const lojaDe = (v) => (!texto(v) ? SEM_LOJA : FORA_LIMPO.has(limpar(v)) ? FORA : texto(v));
    const ativo = (f) => (f.statusFuncionario || 'Ativo') === 'Ativo';
    const fixo = (f) => f.tipo !== 'Diaria';
    const pad = (n) => String(n).padStart(2, '0');

    const dataUTC = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
    const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const somarDias = (s, n) => { const d = dataUTC(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
    const diasNoMes = (mes) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
    const ultimoDia = (mes) => `${mes}-${pad(diasNoMes(mes))}`;
    const mesAnterior = (mes) => { const [y, m] = mes.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
    const noMes = (data, mes) => texto(data).slice(0, 7) === mes;
    // Soma anos a uma data (29/02 vira 28/02 nos anos comuns).
    function somarAnos(s, n) {
        const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
        const dia = Math.min(d, new Date(Date.UTC(y + n, m, 0)).getUTCDate());
        return `${y + n}-${pad(m)}-${pad(dia)}`;
    }

    function acharFuncionario(funcionarios, id, nome) {
        const idBusca = texto(id);
        const nomeBusca = limpar(nome);
        return funcionarios.find((f) => idBusca && texto(f.id) === idBusca)
            || funcionarios.find((f) => nomeBusca && limpar(f.nome) === nomeBusca)
            || null;
    }

    // Parte do mês que conta para o salário fixo: do 1º dia (ou da entrada) até o fim do mês (ou hoje).
    function fracaoDoMes(mes, hoje, entrada) {
        const inicio = entrada && entrada > `${mes}-01` ? entrada.slice(0, 10) : `${mes}-01`;
        const fim = hoje < ultimoDia(mes) ? hoje : ultimoDia(mes);
        if (fim < inicio) return 0;
        const dias = Math.round((dataUTC(fim) - dataUTC(inicio)) / 86400000) + 1;
        return dias / diasNoMes(mes);
    }

    const reservaMensal = (f) => (ativo(f) && fixo(f) ? num(f.salario) * (FATOR_FERIAS + FATOR_DECIMO) : 0);

    function custoVazio() {
        return {
            pessoal: 0, pessoalItens: [], comissoes: 0, motoboy: 0,
            despesas: 0, despesasCategorias: {}, boletos: 0, boletosPagos: 0, boletosPendentes: 0, reserva: 0,
        };
    }

    // Custos de um mês separados por loja. Quem não tem loja marcada cai em "Sem loja".
    function custosPorLoja({ mes, hoje, funcionarios = [], presencas = {}, extras = [], entregas = [], boletos = [] }) {
        const lojas = {};
        const da = (nome) => (lojas[nome] ??= custoVazio());
        const ganhos = new Map();
        const somarGanho = (f, valor) => { if (valor) ganhos.set(f, (ganhos.get(f) ?? 0) + valor); };

        for (const f of funcionarios) {
            const fracao = fracaoDoMes(mes, hoje, f.entrada);
            if (ativo(f) && fixo(f)) somarGanho(f, num(f.salario) * fracao);
            da(lojaDe(f.empresa)).reserva += reservaMensal(f) * fracao;
        }
        for (const dia of Object.keys(presencas)) {
            if (!noMes(dia, mes) || dia > hoje) continue;
            for (const r of presencas[dia] ?? []) {
                const f = funcionarios.find((x) => x.id == r.id);
                if (!f) continue;
                if (fixo(f)) {
                    if (r.status === 'Presente' || r.status === 'Atrasado') somarGanho(f, num(f.passagem));
                } else if (r.status === 'Presente') somarGanho(f, num(f.salario));
                else if (r.status === 'Atrasado') somarGanho(f, num(f.salario) / 2);
            }
        }
        for (const [f, valor] of ganhos) {
            const l = da(lojaDe(f.empresa));
            l.pessoal += valor;
            l.pessoalItens.push({ nome: f.nome, valor: arred(valor) });
        }
        for (const e of extras) {
            if (!noMes(e.data, mes)) continue;
            if (e.tipo === 'Comissao') {
                const f = acharFuncionario(funcionarios, e.idFunc, e.beneficiario);
                // A comissão é custo da loja onde a venda foi feita; as antigas, sem a marca, ficam na loja de origem.
                da(lojaDe(texto(e.lojaVenda) || f?.empresa)).comissoes += num(e.valor);
            } else if (e.tipo === 'Despesa') {
                const l = da(lojaDe(e.empresa));
                const categoria = texto(e.beneficiario) || 'Outros';
                l.despesas += num(e.valor);
                l.despesasCategorias[categoria] = (l.despesasCategorias[categoria] ?? 0) + num(e.valor);
            }
        }
        for (const m of entregas) {
            if (!noMes(m.data, mes)) continue;
            const f = acharFuncionario(funcionarios, m.idFunc, m.nomeFunc);
            da(lojaDe(f?.empresa)).motoboy += num(m.valorTotal);
        }
        for (const b of boletos) {
            if (!noMes(b.vencimento, mes)) continue;
            const l = da(lojaDe(b.empresa));
            l.boletos += num(b.valor);
            if (b.status === 'PAGO') l.boletosPagos += num(b.valor);
            else l.boletosPendentes += num(b.valor);
        }
        delete lojas[FORA];
        return lojas;
    }

    const CAMPOS_SOMA = ['pessoal', 'comissoes', 'motoboy', 'despesas', 'boletos', 'boletosPagos', 'boletosPendentes', 'reserva'];

    function somarCustos(lista) {
        const total = custoVazio();
        for (const c of lista) {
            for (const campo of CAMPOS_SOMA) total[campo] += c[campo];
            total.pessoalItens.push(...c.pessoalItens);
            for (const [cat, v] of Object.entries(c.despesasCategorias)) total.despesasCategorias[cat] = (total.despesasCategorias[cat] ?? 0) + v;
        }
        return total;
    }

    // receita: { faturamento, custoMercadoria, taxas, origem } em reais, ou null quando a loja não tem vendas lançadas.
    // custoMercadoria null = o sistema não sabe o custo (faturamento importado ou lançado à mão).
    function resultado(custos, receita) {
        const c = custos ?? custoVazio();
        const temFaturamento = Boolean(receita);
        const faturamento = num(receita?.faturamento);
        const temCusto = temFaturamento && receita.custoMercadoria != null;
        const custoMercadoria = temCusto ? num(receita.custoMercadoria) : 0;
        const taxas = num(receita?.taxas);
        const lucroBruto = faturamento - custoMercadoria - taxas;
        const totalDespesas = c.pessoal + c.comissoes + c.motoboy + c.despesas + c.boletos + c.reserva;
        return {
            temFaturamento, temCusto, origem: receita?.origem ?? null,
            faturamento: arred(faturamento), custoMercadoria: arred(custoMercadoria), taxas: arred(taxas),
            lucroBruto: arred(lucroBruto),
            pessoal: arred(c.pessoal), comissoes: arred(c.comissoes), motoboy: arred(c.motoboy),
            despesas: arred(c.despesas), boletos: arred(c.boletos), reserva: arred(c.reserva),
            boletosPagos: arred(c.boletosPagos), boletosPendentes: arred(c.boletosPendentes),
            totalDespesas: arred(totalDespesas),
            lucroLiquido: arred(lucroBruto - totalDespesas),
            despesasCategorias: Object.fromEntries(Object.entries(c.despesasCategorias).map(([k, v]) => [k, arred(v)]).sort((a, b) => b[1] - a[1])),
            pessoalItens: [...c.pessoalItens].sort((a, b) => b.valor - a.valor),
        };
    }

    function somarReceitas(lista) {
        const com = lista.filter(Boolean);
        if (!com.length) return null;
        const origens = [...new Set(com.map((r) => r.origem))];
        return {
            faturamento: com.reduce((s, r) => s + num(r.faturamento), 0),
            // Se alguma loja não tem custo conhecido, o total soma só o custo das que têm.
            custoMercadoria: com.some((r) => r.custoMercadoria != null) ? com.reduce((s, r) => s + num(r.custoMercadoria), 0) : null,
            taxas: com.reduce((s, r) => s + num(r.taxas), 0),
            origem: origens.length === 1 ? origens[0] : 'misto',
        };
    }

    // Painel do mês e do mês anterior, por loja e no total.
    // receitas: { [mes]: { [loja]: receita } }.
    function painel({ mes, hoje, dados, receitas = {} }) {
        const anterior = mesAnterior(mes);
        const custos = { [mes]: custosPorLoja({ ...dados, mes, hoje }), [anterior]: custosPorLoja({ ...dados, mes: anterior, hoje }) };
        const temAlgo = (nome) => [mes, anterior].some((m) => {
            const c = custos[m][nome];
            return receitas[m]?.[nome] || (c && CAMPOS_SOMA.some((campo) => c[campo]));
        });
        // As três lojas aparecem sempre. "Sem loja" fica à parte: não entra no lucro de nenhuma loja nem no total.
        const lojas = [...LOJAS];
        const semLoja = temAlgo(SEM_LOJA);
        const porLoja = {};
        for (const nome of semLoja ? [...lojas, SEM_LOJA] : lojas) {
            porLoja[nome] = {
                atual: resultado(custos[mes][nome], receitas[mes]?.[nome] ?? null),
                anterior: resultado(custos[anterior][nome], receitas[anterior]?.[nome] ?? null),
            };
        }
        const total = {};
        for (const [chave, m] of [['atual', mes], ['anterior', anterior]]) {
            total[chave] = resultado(somarCustos(lojas.map((n) => custos[m][n] ?? custoVazio())), somarReceitas(lojas.map((n) => receitas[m]?.[n] ?? null)));
        }
        return { mes, mesAnterior: anterior, lojas, semLoja, porLoja, total };
    }

    // ---------- Férias e 13º ----------

    // Quanto guardar por mês e quando vence, para um funcionário de salário fixo.
    function feriasEDecimo(f, hoje) {
        const salario = num(f.salario);
        const base = { id: f.id, nome: f.nome, loja: lojaDe(f.empresa), salario, entrada: f.entrada || null };
        if (!ativo(f)) return { ...base, elegivel: false, motivo: 'Inativo' };
        if (!fixo(f)) return { ...base, elegivel: false, motivo: 'Diarista / motoboy (sem salário fixo)' };

        const guardarFerias = salario * FATOR_FERIAS;
        const guardarDecimo = salario * FATOR_DECIMO;

        // 13º do ano: 1/12 por mês trabalhado (conta o mês com 15 dias ou mais). 1ª parcela até 30/11, 2ª até 20/12.
        let ano = Number(hoje.slice(0, 4));
        if (hoje > `${ano}-12-20`) ano += 1;
        let meses = 12;
        if (f.entrada && f.entrada.slice(0, 4) === String(ano)) {
            const [, m, d] = f.entrada.slice(0, 10).split('-').map(Number);
            const diasNoPrimeiroMes = diasNoMes(`${ano}-${pad(m)}`) - d + 1;
            meses = 12 - m + (diasNoPrimeiroMes >= 15 ? 1 : 0);
        } else if (f.entrada && f.entrada.slice(0, 4) > String(ano)) meses = 0;
        const decimoValor = salario * meses / 12;
        const decimo = {
            ano, meses, valor: arred(decimoValor),
            parcelas: [
                { vence: `${ano}-11-30`, valor: arred(decimoValor / 2) },
                { vence: `${ano}-12-20`, valor: arred(decimoValor - arred(decimoValor / 2)) },
            ],
        };

        // Férias: a cada 12 meses de casa ganha o direito; a empresa tem mais 12 meses para dar as férias.
        let ferias = null;
        if (f.entrada && f.entrada <= hoje) {
            let anos = Number(hoje.slice(0, 4)) - Number(f.entrada.slice(0, 4));
            if (somarAnos(f.entrada, anos) > hoje) anos -= 1;
            const inicioPeriodo = somarAnos(f.entrada, anos);
            const direitoEm = somarAnos(f.entrada, anos + 1);
            ferias = {
                valor: arred(salario * (1 + 1 / 3)),
                periodoDe: inicioPeriodo, direitoEm, limite: somarAnos(f.entrada, anos + 2),
                // Período já completo: o RH não registra férias tiradas, então é preciso conferir.
                vencida: anos >= 1 ? { direitoDesde: inicioPeriodo, limite: direitoEm } : null,
            };
        }
        return {
            ...base, elegivel: true,
            guardarFerias: arred(guardarFerias), guardarDecimo: arred(guardarDecimo), guardarMes: arred(guardarFerias + guardarDecimo),
            decimo, ferias, semEntrada: !f.entrada,
        };
    }

    // ---------- Previsão de caixa ----------

    // Média de vendas por dia da semana (0 = domingo), olhando as últimas `semanas` semanas antes de hoje.
    function mediaPorDiaDaSemana(diario, hoje, semanas = 8) {
        const somas = [0, 0, 0, 0, 0, 0, 0];
        for (let i = 1; i <= semanas * 7; i += 1) {
            const dia = somarDias(hoje, -i);
            somas[dataUTC(dia).getUTCDay()] += num(diario?.[dia]);
        }
        return somas.map((s) => arred(s / semanas));
    }

    // Média por dia do que é pago conforme o trabalho (diárias, passagens, comissões e motoboy) nos últimos 28 dias.
    function mediaVariavelPorDia({ hoje, funcionarios = [], presencas = {}, extras = [], entregas = [] }) {
        const de = somarDias(hoje, -28);
        const dentro = (d) => texto(d).slice(0, 10) >= de && texto(d).slice(0, 10) < hoje;
        let total = 0;
        for (const dia of Object.keys(presencas)) {
            if (!dentro(dia)) continue;
            for (const r of presencas[dia] ?? []) {
                const f = funcionarios.find((x) => x.id == r.id);
                if (!f) continue;
                if (fixo(f)) { if (r.status === 'Presente' || r.status === 'Atrasado') total += num(f.passagem); }
                else if (r.status === 'Presente') total += num(f.salario);
                else if (r.status === 'Atrasado') total += num(f.salario) / 2;
            }
        }
        for (const e of extras) if (e.tipo === 'Comissao' && dentro(e.data)) total += num(e.valor);
        for (const m of entregas) if (dentro(m.data)) total += num(m.valorTotal);
        return total / 28;
    }

    // Próximos `dias` dias: entradas pela média de vendas, saídas por boletos, folha e reserva de férias e 13º.
    // Os dados já chegam filtrados pela loja escolhida.
    function previsaoCaixa({ hoje, dias = 30, saldoInicial = 0, funcionarios = [], presencas = {}, extras = [], entregas = [], boletos = [], vendasPorDiaDaSemana = null }) {
        const fim = somarDias(hoje, dias - 1);
        const saidas = {};
        const sair = (dia, descricao, valor, tipo) => { if (valor > 0) (saidas[dia] ??= []).push({ descricao, valor: arred(valor), tipo }); };

        for (const b of boletos) {
            if (b.status === 'PAGO' || !b.vencimento) continue;
            if (b.vencimento < hoje) sair(hoje, `${b.desc} (vencido em ${b.vencimento.slice(8, 10)}/${b.vencimento.slice(5, 7)})`, num(b.valor), 'boleto');
            else if (b.vencimento <= fim) sair(b.vencimento, b.desc, num(b.valor), 'boleto');
        }

        const fixos = funcionarios.filter((f) => ativo(f) && fixo(f));
        const variavelSemana = mediaVariavelPorDia({ hoje, funcionarios, presencas, extras, entregas }) * 7;
        const reserva = fixos.reduce((s, f) => s + reservaMensal(f), 0);
        for (let i = 0; i < dias; i += 1) {
            const dia = somarDias(hoje, i);
            const d = dataUTC(dia);
            const doMes = d.getUTCDate();
            // Folha: só dias depois de hoje, para não contar de novo o que já foi pago hoje.
            if (i > 0) {
                for (const f of fixos) {
                    const salario = num(f.salario);
                    if (f.tipo === 'Mensal' && doMes === DIA_PAGAMENTO_MENSAL) sair(dia, `Salário de ${f.nome}`, salario, 'folha');
                    if (f.tipo === 'Quinzenal' && DIAS_PAGAMENTO_QUINZENAL.includes(doMes)) sair(dia, `Quinzena de ${f.nome}`, salario / 2, 'folha');
                    if (f.tipo === 'Semanal' && d.getUTCDay() === 1) sair(dia, `Semana de ${f.nome}`, salario / 4, 'folha');
                }
                if (d.getUTCDay() === 1) sair(dia, 'Diárias, passagens, comissões e motoboy (média)', variavelSemana, 'variavel');
            }
            if (dia === ultimoDia(dia.slice(0, 7))) sair(dia, 'Guardar para férias e 13º', reserva, 'reserva');
        }

        let saldo = num(saldoInicial);
        let menor = { data: hoje, saldo };
        let primeiroNegativo = null;
        const lista = [];
        for (let i = 0; i < dias; i += 1) {
            const dia = somarDias(hoje, i);
            const entradas = vendasPorDiaDaSemana ? num(vendasPorDiaDaSemana[dataUTC(dia).getUTCDay()]) : 0;
            const itens = saidas[dia] ?? [];
            const totalSaidas = itens.reduce((s, x) => s + x.valor, 0);
            saldo = arred(saldo + entradas - totalSaidas);
            if (saldo < menor.saldo || i === 0) menor = { data: dia, saldo };
            if (saldo < 0 && !primeiroNegativo) primeiroNegativo = dia;
            lista.push({ data: dia, entradas: arred(entradas), saidas: itens, totalSaidas: arred(totalSaidas), saldo });
        }
        return {
            dias: lista, saldoInicial: num(saldoInicial), saldoFinal: saldo, menorSaldo: menor, primeiroNegativo,
            totalEntradas: arred(lista.reduce((s, x) => s + x.entradas, 0)), totalSaidas: arred(lista.reduce((s, x) => s + x.totalSaidas, 0)),
        };
    }

    // Só o que é de uma loja (ou "Sem loja"), para a previsão de caixa por loja. Loja vazia = tudo.
    function filtrarPorLoja({ funcionarios = [], presencas = {}, extras = [], entregas = [], boletos = [] }, loja) {
        const vale = (nome) => (loja ? nome === loja : LOJAS.includes(nome));
        const daLoja = (f) => vale(lojaDe(f?.empresa));
        return {
            funcionarios: funcionarios.filter(daLoja),
            presencas,
            extras: extras.filter((e) => (e.tipo === 'Comissao' ? vale(lojaDe(texto(e.lojaVenda) || acharFuncionario(funcionarios, e.idFunc, e.beneficiario)?.empresa)) : vale(lojaDe(e.empresa)))),
            entregas: entregas.filter((m) => daLoja(acharFuncionario(funcionarios, m.idFunc, m.nomeFunc))),
            boletos: boletos.filter((b) => vale(lojaDe(b.empresa))),
        };
    }

    // ---------- Meta ----------

    // Progresso da meta do mês e o ritmo: quanto daria no fim do mês vendendo no mesmo passo.
    function progressoMeta({ faturamento, meta, mes, hoje }) {
        const m = num(meta);
        if (!(m > 0)) return null;
        const f = num(faturamento);
        const total = diasNoMes(mes);
        const passados = hoje >= ultimoDia(mes) ? total : hoje < `${mes}-01` ? 0 : Number(hoje.slice(8, 10));
        return {
            meta: m, faturamento: arred(f), pct: Math.round(f / m * 100), falta: arred(Math.max(0, m - f)),
            projecao: passados ? arred(f / passados * total) : 0,
        };
    }

    return {
        LOJAS, LOJA_NUVENS, SEM_LOJA, OUTRO_NEGOCIO, FORA, EMPRESAS_FORA, DIA_PAGAMENTO_MENSAL, DIAS_PAGAMENTO_QUINZENAL,
        lojaDe, mesAnterior, ultimoDia, somarDias, fracaoDoMes, reservaMensal,
        custosPorLoja, resultado, painel, filtrarPorLoja, feriasEDecimo, mediaPorDiaDaSemana, previsaoCaixa, progressoMeta,
    };
});
