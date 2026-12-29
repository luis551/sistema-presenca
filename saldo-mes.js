// Saldo que passa de um mês para o outro, salário que muda com o tempo e mês em que um vale é descontado.
// Regras puras, sem Firebase nem tela: script.js usa e os testes conferem.
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.SaldoMes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    // Até este mês a tela continua com a conta antiga, para não mudar mês já pago.
    // O mês seguinte começa com o saldo de dezembro que foi conferido (zero enquanto ninguém confere),
    // e daí em diante o saldo sempre segue.
    const ULTIMO_MES_CONTA_ANTIGA = '2026-12';
    const PRIMEIRO_MES_NOVO = '2027-01';
    const pad = (n) => String(n).padStart(2, '0');
    const mesDe = (data) => String(data || '').slice(0, 7);

    function mesAnterior(mes) {
        const [a, m] = mes.split('-').map(Number);
        return m === 1 ? `${a - 1}-12` : `${a}-${pad(m - 1)}`;
    }
    function ultimoDia(mes) {
        const [a, m] = mes.split('-').map(Number);
        return `${mes}-${pad(new Date(Date.UTC(a, m, 0)).getUTCDate())}`;
    }

    /**
     * Saldo com que o mês começa: { salario, passagem }.
     * resultadoDoMes(mes) = ganhos menos pagos só daquele mês; contaAntiga(mes) = saldo inicial pela regra antiga;
     * abertura = saldo de dezembro conferido (saldoAbertura do cadastro), se já houver.
     */
    function saldoInicial(mes, resultadoDoMes, contaAntiga, abertura) {
        if (mes <= ULTIMO_MES_CONTA_ANTIGA) return contaAntiga(mes);
        const saldo = { salario: Number(abertura?.salario) || 0, passagem: Number(abertura?.passagem) || 0 };
        const meses = [];
        for (let m = mesAnterior(mes); m >= PRIMEIRO_MES_NOVO; m = mesAnterior(m)) meses.push(m);
        for (const m of meses.reverse()) {
            const r = resultadoDoMes(m);
            saldo.salario += r.salario;
            saldo.passagem += r.passagem;
        }
        const centavos = (v) => Math.round(v * 100) / 100 || 0;
        return { salario: centavos(saldo.salario), passagem: centavos(saldo.passagem) };
    }

    // ---------- Salário que muda com o tempo ----------

    const CAMPOS_SALARIO = ['salario', 'passagem', 'tipo'];

    // historicoSalario: [{ ate: 'AAAA-MM', salario, passagem, tipo }], os valores que valiam até aquele mês.
    // Ao mudar o salário, o valor novo vale do mês atual em diante. Mudar duas vezes no mesmo mês guarda só o antigo.
    function historicoAoEditar(anterior, novo, hoje) {
        const historico = Array.isArray(anterior.historicoSalario) ? anterior.historicoSalario : [];
        const igual = (campo) => (campo === 'tipo' ? anterior.tipo === novo.tipo : (Number(anterior[campo]) || 0) === (Number(novo[campo]) || 0));
        if (CAMPOS_SALARIO.every(igual)) return historico;
        const ate = mesAnterior(mesDe(hoje));
        if (historico.some((h) => h.ate === ate)) return historico;
        return [...historico, { ate, salario: Number(anterior.salario) || 0, passagem: Number(anterior.passagem) || 0, tipo: anterior.tipo || 'Mensal' }];
    }

    // O funcionário com o salário, a passagem e o tipo que valiam na data.
    function vigente(func, data) {
        const historico = Array.isArray(func?.historicoSalario) ? func.historicoSalario : [];
        const valia = [...historico].sort((a, b) => a.ate.localeCompare(b.ate)).find((h) => mesDe(data) <= h.ate);
        return valia ? { ...func, salario: valia.salario, passagem: valia.passagem, tipo: valia.tipo } : func;
    }

    const antesDaEntrada = (func, data) => !!func?.entrada && mesDe(data) < mesDe(func.entrada);

    // ---------- Vales ----------

    const pendente = (p) => p?.tipo === 'Vale' && p.status === 'PENDENTE';

    // Dia em que o lançamento conta na folha. Vale descontado conta no dia escolhido ao descontar;
    // os descontados antes desta regra não têm "descontadoEm" e ficam na data do vale, como sempre.
    // Vale antigo já conferido que não entra em folha nenhuma ("já foi descontado" ou "não cobrar") devolve vazio.
    const FORA_DA_FOLHA = 'FORA:';
    const foraDaFolha = (p) => p?.tipo === 'Vale' && !pendente(p) && String(p.descontadoEm || '').startsWith(FORA_DA_FOLHA);
    const dataNaFolha = (p) => (foraDaFolha(p) ? '' : (p.tipo === 'Vale' && !pendente(p) && p.descontadoEm ? p.descontadoEm : p.data));

    // Vale pendente de antes de dezembro de 2026: não cai na cobrança do mês, espera na lista de conferir.
    const valeAntigo = (p) => pendente(p) && mesDe(p.data) < ULTIMO_MES_CONTA_ANTIGA;

    // Vale que ficou para trás: ainda pendente e de antes do período aberto na tela.
    const valeAtrasado = (p, inicioDoPeriodo) => pendente(p) && !valeAntigo(p) && String(p.data) < inicioDoPeriodo;

    return Object.freeze({
        ULTIMO_MES_CONTA_ANTIGA, PRIMEIRO_MES_NOVO, FORA_DA_FOLHA, mesDe, mesAnterior, ultimoDia, saldoInicial,
        historicoAoEditar, vigente, antesDaEntrada, dataNaFolha, valeAtrasado, valeAntigo, foraDaFolha,
    });
});
