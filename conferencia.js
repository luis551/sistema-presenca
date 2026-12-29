// Conferência da virada para 2027: o saldo de dezembro e os vales pendentes antigos só entram na conta
// depois que alguém confere. Nada aqui grava sem clique e confirmação.
(function() {
    const S = window.SaldoMes;
    const ABERTURA = S.PRIMEIRO_MES_NOVO;
    const DEZEMBRO = S.ULTIMO_MES_CONTA_ANTIGA;
    const CARTEIRAS = [['salario', '💰 Salário'], ['passagem', '🚌 Passagem']];
    let aberto = false;
    let vista = 'saldos';
    let filtroAte = '';

    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const cent = (v) => Math.round(v * 100) / 100 || 0;
    const acharFunc = (id) => (window.db.funcionarios || []).find((f) => String(f.id) === String(id));
    const situacao = (v) => (v > 0 ? 'a receber' : 'recebido a mais');
    const linha = (rotulo, valor) => `<div class="conf-linha"><span>${rotulo}</span> <span>${fmtMoeda(valor)}</span></div>`;

    // ---------- Saldo de dezembro ----------

    // Como dezembro fechou e de onde veio cada parte.
    function fechamentoDezembro(idFunc) {
        const sobra = saldoAnteriorContaAntiga(idFunc, `${DEZEMBRO}-01`);
        const mes = resultadoDoMes(idFunc, DEZEMBRO);
        return {
            salario: cent(sobra.salario + mes.salario),
            passagem: cent(sobra.passagem + mes.passagem),
            sobra, partes: mes.partes
        };
    }

    // pendente = ninguém conferiu; mudou = dezembro foi mexido depois da conferência.
    function estadoAbertura(func, fechamento) {
        const a = func.saldoAbertura;
        if (!a) return fechamento.salario || fechamento.passagem ? 'pendente' : 'zerado';
        return a.dezembro.salario !== fechamento.salario || a.dezembro.passagem !== fechamento.passagem ? 'mudou' : 'conferido';
    }

    function origemDezembro(f, carteira) {
        const p = f.partes[carteira];
        return linha('Sobra de novembro', f.sobra[carteira] || 0)
            + linha('Ganhou em dezembro', p.ganho)
            + linha('Pago em dezembro', p.pago)
            + (p.vales ? linha('Vales descontados', p.vales) : '');
    }

    // Texto que explica, na tela Pagamentos, de onde vem o saldo do mês anterior.
    window.htmlOrigemSaldo = function(idFunc, dataRefStr, carteira) {
        const func = acharFunc(idFunc);
        const mes = S.mesDe(dataRefStr);
        if (!func || !mes) return '';
        const nomeMes = (m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
        const doMes = (m) => {
            const p = resultadoDoMes(idFunc, m).partes[carteira];
            return `<div>${nomeMes(m)}: ganhou ${fmtMoeda(p.ganho)}, pago ${fmtMoeda(p.pago)}${p.vales ? `, vales ${fmtMoeda(p.vales)}` : ''}</div>`;
        };
        let aviso = '';
        const linhas = [];
        if (mes >= ABERTURA) {
            const f = fechamentoDezembro(idFunc);
            const estado = estadoAbertura(func, f);
            const botao = '<button type="button" class="btn-small" onclick="abrirConferencia(\'saldos\')">Conferir</button>';
            if (estado === 'pendente' && f[carteira]) {
                aviso = `<div class="conf-aviso">⚠️ Dezembro fechou com ${fmtMoeda(Math.abs(f[carteira]))} ${situacao(f[carteira])}. Falta conferir: ainda não está somado aqui. ${botao}</div>`;
            } else if (estado === 'mudou') {
                aviso = `<div class="conf-aviso">⚠️ Dezembro mudou depois da conferência: agora fecha com ${fmtMoeda(f[carteira])}. Continua valendo ${fmtMoeda(func.saldoAbertura[carteira])}. ${botao}</div>`;
            }
            if (func.saldoAbertura) linhas.push(`<div>Saldo de dezembro conferido em ${fmtDataSimples(func.saldoAbertura.em)}: ${fmtMoeda(func.saldoAbertura[carteira])}</div>`);
            const meses = [];
            for (let m = S.mesAnterior(mes); m >= ABERTURA; m = S.mesAnterior(m)) meses.unshift(m);
            meses.forEach((m) => linhas.push(doMes(m)));
        } else if (!mes.endsWith('-01')) {
            linhas.push(doMes(S.mesAnterior(mes)));
        }
        const saldo = window.getSaldoMesAnterior(idFunc, dataRefStr)[carteira];
        return aviso + (saldo && linhas.length ? `<details class="conf-origem"><summary>De onde vem o saldo anterior</summary>${linhas.join('')}</details>` : '');
    };

    window.decidirSaldoAbertura = async function(idFunc, decisao) {
        if (!checkPerm('func')) return;
        if (hojeLocalIso() < `${ABERTURA}-01`) return alert('Dezembro ainda não acabou. O saldo pode ser conferido a partir de 01/01/2027.');
        const func = acharFunc(idFunc);
        if (!func) return;
        const f = fechamentoDezembro(idFunc);
        const { saldoAbertura, ...semAbertura } = func;
        let novo = semAbertura;
        let pergunta = `Voltar o saldo de dezembro de ${func.nome} para "a conferir"? Ele deixa de contar em janeiro.`;
        if (decisao !== 'refazer') {
            const levar = decisao === 'levar';
            novo = { ...semAbertura, saldoAbertura: {
                salario: levar ? f.salario : 0, passagem: levar ? f.passagem : 0,
                dezembro: { salario: f.salario, passagem: f.passagem }, em: hojeLocalIso()
            } };
            pergunta = levar
                ? `${func.nome} começa janeiro com:\nSalário: ${fmtMoeda(f.salario)}\nPassagem: ${fmtMoeda(f.passagem)}\n\nConfirma?`
                : `${func.nome} começa janeiro do zero, sem levar:\nSalário: ${fmtMoeda(f.salario)}\nPassagem: ${fmtMoeda(f.passagem)}\n\nConfirma?`;
        }
        if (!confirm(pergunta)) return;
        const operacao = iniciarOperacao(`saldo-abertura:${idFunc}`);
        if (!operacao) return;
        try {
            await salvarRegistro(FIREBASE_AREAS.funcionarios, func.id, novo);
            upsertDbItem('funcionarios', novo);
            registrarLog('Financeiro', `Saldo de dezembro de ${func.nome}: ${decisao} (salário ${fmtMoeda(f.salario)}, passagem ${fmtMoeda(f.passagem)})`);
        } catch (erro) {
            console.error('Falha ao conferir saldo:', erro);
            alert('❌ ERRO: a conferência não foi salva na nuvem.');
        } finally {
            finalizarOperacao(operacao);
        }
        window.atualizarPainelPagamentos();
    };

    function htmlSaldos() {
        const podeDecidir = hojeLocalIso() >= `${ABERTURA}-01`;
        const pessoas = (window.db.funcionarios || []).filter((f) => funcionarioEstaAtivo(f) && !f.juntadoEm)
            .map((func) => { const f = fechamentoDezembro(func.id); return { func, f, estado: estadoAbertura(func, f) }; })
            .filter((x) => x.estado !== 'zerado')
            .sort((a, b) => (a.estado === 'conferido') - (b.estado === 'conferido') || a.func.nome.localeCompare(b.func.nome));
        const aviso = podeDecidir ? '' : '<p class="conf-aviso">Dezembro ainda não acabou: estes valores podem mudar. Dá para conferir a partir de 01/01/2027.</p>';
        if (!pessoas.length) return `${aviso}<p>Ninguém fechou dezembro com saldo.</p>`;
        return `<p>Como cada pessoa fechou dezembro. Nada disso entra em janeiro sem a sua escolha.</p>${aviso}` + pessoas.map(({ func, f, estado }) => {
            const entregas = (window.db.entregas || []).filter((e) => String(e.idFunc) === String(func.id)).map((e) => e.data).sort();
            const id = esc(func.id);
            const botoes = estado === 'conferido'
                ? `<button type="button" class="btn-small" onclick="decidirSaldoAbertura('${id}','refazer')">Refazer</button>`
                : `<button type="button" class="btn-small" onclick="decidirSaldoAbertura('${id}','levar')">Levar para janeiro</button>
                   <button type="button" class="btn-small" onclick="decidirSaldoAbertura('${id}','zero')">Começar do zero</button>`;
            const a = func.saldoAbertura;
            return `<div class="conf-item"><h4>${esc(func.nome)} <small>${esc(func.empresa)}</small></h4>
                ${CARTEIRAS.filter(([c]) => f[c] || a?.[c]).map(([c, rotulo]) => `<div class="conf-linha"><strong>${rotulo}</strong> <strong>${fmtMoeda(Math.abs(f[c]))} ${f[c] ? situacao(f[c]) : ''}</strong></div>
                    <details class="conf-origem"><summary>De onde vem</summary>${origemDezembro(f, c)}</details>`).join('')}
                ${entregas.length ? `<div class="conf-nota">Última entrega lançada: ${fmtDataSimples(entregas.at(-1))}. Se faltam entregas, lance antes de conferir.</div>` : ''}
                ${a ? `<div class="conf-nota">${estado === 'mudou' ? '⚠️ Dezembro mudou depois da conferência. ' : '✅ '}Janeiro começa com ${fmtMoeda(a.salario)} de salário e ${fmtMoeda(a.passagem)} de passagem.</div>` : ''}
                ${podeDecidir ? `<div class="conf-botoes">${botoes}</div>` : ''}</div>`;
        }).join('');
    }

    // ---------- Vales antigos ----------

    function agrupar(vales) {
        const grupos = new Map();
        vales.forEach((p) => {
            const func = acharFunc(p.idFunc);
            const chave = String(p.idFunc);
            if (!grupos.has(chave)) grupos.set(chave, { id: chave, nome: func?.nome || p.nomeFunc || 'Sem nome', ativo: !!func && funcionarioEstaAtivo(func), semCadastro: !func, total: 0, vales: [] });
            const g = grupos.get(chave);
            g.vales.push(p);
            g.total = cent(g.total + p.valor);
        });
        grupos.forEach((g) => g.vales.sort((a, b) => a.data.localeCompare(b.data)));
        return [...grupos.values()].sort((a, b) => b.ativo - a.ativo || a.nome.localeCompare(b.nome));
    }
    window.valesAntigosPorPessoa = (idFunc = null) => agrupar((window.db.pagamentos || []).filter((p) => S.valeAntigo(p)
        && (idFunc === null || String(p.idFunc) === String(idFunc))));

    window.htmlAvisoValesAntigos = function(idFunc) {
        const g = window.valesAntigosPorPessoa(idFunc)[0];
        if (!g) return '';
        const n = g.vales.length;
        return `<div class="conf-aviso">📋 ${n} vale${n > 1 ? 's' : ''} antigo${n > 1 ? 's' : ''} para conferir: ${fmtMoeda(g.total)}. Não entra${n > 1 ? 'm' : ''} nesta conta. <button type="button" class="btn-small" onclick="abrirConferencia('vales')">Conferir</button></div>`;
    };

    const DESTINOS = {
        DESCONTAR: (dia) => `descontar na folha de ${fmtDataSimples(dia)}`,
        JA_DESCONTADO: () => 'marcar como já descontado antes (nenhum mês muda)',
        NAO_COBRAR: () => 'não cobrar (nenhum mês muda)',
        DESFAZER: () => 'voltar para a lista de conferir'
    };

    window.resolverValesAntigos = async function(ids, destino) {
        if (!checkPerm('fin') || !DESTINOS[destino]) return;
        const procurados = new Set(ids.map(String));
        const vales = (window.db.pagamentos || []).filter((p) => procurados.has(String(p.id)) && (destino === 'DESFAZER'
            ? S.foraDaFolha(p)
            : S.valeAntigo(p) && (destino !== 'DESCONTAR' || funcionarioEstaAtivo(acharFunc(p.idFunc) || { statusFuncionario: 'Inativo' }))));
        if (!vales.length) return;
        const dia = document.getElementById('confDataFolha')?.value || hojeLocalIso();
        if (destino === 'DESCONTAR' && S.mesDe(dia) < S.mesDe(hojeLocalIso())) return alert('Escolha um dia deste mês em diante. Mês que já fechou não muda.');
        const total = fmtMoeda(cent(vales.reduce((s, p) => s + p.valor, 0)));
        const nomes = [...new Set(vales.map((p) => p.nomeFunc))];
        const quem = nomes.length > 3 ? `${nomes.length} pessoas` : nomes.join(', ');
        const quantos = `${vales.length} ${vales.length > 1 ? 'vales' : 'vale'}`;
        if (!confirm(`${quantos}, ${total} (${quem}).\n\nVou ${DESTINOS[destino](dia)}. Confirma?`)) return;

        const operacao = iniciarOperacao('resolver-vales-antigos');
        if (!operacao) return;
        let feitos = 0;
        try {
            for (const p of vales) {
                const marca = destino === 'DESFAZER' ? null : (destino === 'DESCONTAR' ? dia : S.FORA_DA_FOLHA + destino);
                upsertDbItem('pagamentos', await window.salvarStatusValeNuvem(p.id, marca ? 'PAGO' : 'PENDENTE', marca));
                feitos += 1;
            }
        } catch (erro) {
            console.error('Falha ao resolver vale antigo:', erro);
            alert(`❌ Parou no meio: ${feitos} de ${vales.length} vales foram gravados. Os outros continuam na lista.`);
        } finally {
            if (feitos) registrarLog('Financeiro', `Vales antigos: ${DESTINOS[destino](dia)}. ${feitos} de ${vales.length}, ${total} (${quem})`);
            finalizarOperacao(operacao, FIREBASE_AREAS.pagamentos);
        }
        window.atualizarPainelPagamentos();
    };

    // Os botões passam o grupo pelo nome; a lista é refeita na hora do clique.
    const visiveis = (g) => g.vales.filter((p) => !filtroAte || p.data <= filtroAte).map((p) => p.id);
    window.resolverGrupoAntigo = function(grupo, destino) {
        const grupos = window.valesAntigosPorPessoa().filter((g) => (grupo === 'ATIVOS' ? g.ativo : grupo === 'SAIRAM' ? !g.ativo : g.id === grupo));
        return window.resolverValesAntigos(grupos.flatMap(visiveis), destino);
    };
    window.filtrarValesAntigos = (data) => { filtroAte = data; desenhar(); };

    function botoesVale(acao, ativo) {
        return `<div class="conf-botoes">${ativo ? `<button type="button" class="btn-small" onclick="${acao('DESCONTAR')}">Descontar</button>` : ''}
            <button type="button" class="btn-small" onclick="${acao('JA_DESCONTADO')}">Já foi descontado</button>
            <button type="button" class="btn-small" onclick="${acao('NAO_COBRAR')}">Não cobrar</button></div>`;
    }
    const linhaVale = (p, botoes) => `<div class="conf-vale"><div class="conf-linha"><span>${fmtDataSimples(p.data)} ${esc(p.desc)}</span> <span>${fmtMoeda(p.valor)}</span></div>${botoes}</div>`;

    function htmlVales() {
        const grupos = window.valesAntigosPorPessoa().map((g) => {
            const vales = g.vales.filter((p) => !filtroAte || p.data <= filtroAte);
            return { ...g, vales, total: cent(vales.reduce((s, p) => s + p.valor, 0)) };
        }).filter((g) => g.vales.length);
        const parte = (titulo, chave, lista) => {
            if (!lista.length) return '';
            const n = lista.reduce((s, g) => s + g.vales.length, 0);
            // Descontar é sempre pessoa por pessoa; em grupo só o que não muda mês nenhum.
            return `<h3>${titulo}: ${n} vale${n > 1 ? 's' : ''}, ${fmtMoeda(cent(lista.reduce((s, g) => s + g.total, 0)))}</h3>
                <p class="conf-nota">Todos os desta parte de uma vez:</p>${botoesVale((d) => `resolverGrupoAntigo('${chave}','${d}')`, false)}
                ${lista.map((g) => `<details class="conf-item"><summary><strong>${esc(g.nome)}</strong> ${g.semCadastro ? '<small>sem cadastro</small>' : ''} · ${g.vales.length} · ${fmtMoeda(g.total)}</summary>
                    ${g.vales.length > 1 ? `<p class="conf-nota">Todos os desta pessoa:</p>${botoesVale((d) => `resolverGrupoAntigo('${esc(g.id)}','${d}')`, g.ativo)}` : ''}
                    ${g.vales.map((p) => linhaVale(p, botoesVale((d) => `resolverValesAntigos(['${esc(p.id)}'],'${d}')`, g.ativo))).join('')}</details>`).join('')}`;
        };
        const resolvidos = (window.db.pagamentos || []).filter(S.foraDaFolha);
        return `<p>Vales de antes de dezembro que continuam pendentes. Nenhum é descontado sem a sua escolha.</p>
            <div class="form-grid">
                <div class="form-group"><label for="confAte">Mostrar vales até</label><input type="date" id="confAte" value="${esc(filtroAte)}" onchange="filtrarValesAntigos(this.value)"></div>
                <div class="form-group"><label for="confDataFolha">Descontar na folha do dia</label><input type="date" id="confDataFolha" value="${esc(document.getElementById('confDataFolha')?.value || hojeLocalIso())}"></div>
            </div>
            ${grupos.length ? '' : '<p>Nenhum vale antigo para conferir.</p>'}
            ${parte('Quem trabalha hoje', 'ATIVOS', grupos.filter((g) => g.ativo))}
            ${parte('Quem saiu ou está sem cadastro', 'SAIRAM', grupos.filter((g) => !g.ativo))}
            ${resolvidos.length ? `<details class="conf-item"><summary>Já conferidos: ${resolvidos.length}</summary>${resolvidos.map((p) => linhaVale(
                { ...p, desc: `${p.nomeFunc} · ${p.descontadoEm === `${S.FORA_DA_FOLHA}NAO_COBRAR` ? 'não cobrar' : 'já descontado'}` },
                `<div class="conf-botoes"><button type="button" class="btn-small" onclick="resolverValesAntigos(['${esc(p.id)}'],'DESFAZER')">Desfazer</button></div>`)).join('')}</details>` : ''}`;
    }

    // ---------- Painel ----------

    function desenhar() {
        const botao = document.getElementById('btnConferencia');
        const painel = document.getElementById('painelConferencia');
        if (!botao || !painel) return;
        const n = window.valesAntigosPorPessoa().reduce((s, g) => s + g.vales.length, 0);
        botao.innerText = `📋 Conferir saldos de dezembro e vales antigos${n ? ` (${n})` : ''}`;
        painel.style.display = aberto ? 'block' : 'none';
        if (!aberto) return;
        const abertos = new Set([...painel.querySelectorAll('details[open] > summary strong')].map((e) => e.textContent));
        const aba = (id, texto) => `<button type="button" class="pay-tab ${vista === id ? 'active' : ''}" onclick="abrirConferencia('${id}')">${texto}</button>`;
        painel.innerHTML = `<div class="pay-tabs">${aba('saldos', 'Saldos de dezembro')}${aba('vales', 'Vales antigos')}</div>${vista === 'saldos' ? htmlSaldos() : htmlVales()}`;
        painel.querySelectorAll('details').forEach((d) => { if (abertos.has(d.querySelector('summary strong')?.textContent)) d.open = true; });
    }
    window.abrirConferencia = function(qual = 'saldos') {
        aberto = true;
        vista = qual;
        desenhar();
        document.getElementById('painelConferencia')?.scrollIntoView({ block: 'nearest' });
    };
    window.alternarConferencia = function() { aberto = !aberto; desenhar(); };

    const atualizarPainel = window.atualizarPainelPagamentos;
    window.atualizarPainelPagamentos = function(...args) {
        const r = atualizarPainel.apply(this, args);
        desenhar();
        return r;
    };
})();
