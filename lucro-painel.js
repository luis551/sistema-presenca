// Tela "Lucro e Caixa" (só administrador): lucro do mês por loja, férias e 13º, previsão de caixa,
// faturamento (Nuvens pelo sistema; outras lojas importado ou lançado à mão) e metas.
// As contas ficam em lucro-mes.js e o leitor de planilhas em importar-vendas.js.
(function() {
    const L = window.LucroMes;
    const I = window.ImportarVendas;
    const SHEETJS = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    const TOTAL = '';

    const pad = (n) => String(n).padStart(2, '0');
    const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dataBr = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');
    const diaBr = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
    const nomeMes = (mes) => { const [y, m] = mes.split('-'); return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(m) - 1]}/${y}`; };
    const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    const diaSemana = (s) => SEMANA[new Date(`${s}T12:00:00`).getDay()];
    const lerNumero = (v) => { const n = I.lerValor(v); return n == null ? NaN : n; };

    const estado = {
        aba: 'lucro', mes: hojeLocal().slice(0, 7), loja: TOTAL,
        nuvens: null, erroNuvens: '', faturamento: [], config: {}, carregado: false, importacao: null,
    };

    const el = () => document.getElementById('lucroConteudo');
    const dadosRh = () => ({
        funcionarios: window.db.funcionarios || [], presencas: window.db.presencas || {},
        extras: window.db.extras || [], entregas: window.db.entregas || [], boletos: window.db.boletos || [],
    });
    const lojasParaLancar = () => L.LOJAS.filter((l) => l !== L.LOJA_NUVENS);

    // ---------- Dados ----------

    async function carregar() {
        const hoje = hojeLocal();
        const de = L.somarDias(`${L.mesAnterior(estado.mes)}-01` < L.somarDias(hoje, -63) ? `${L.mesAnterior(estado.mes)}-01` : L.somarDias(hoje, -63), 0);
        const ate = L.ultimoDia(estado.mes) > hoje ? L.ultimoDia(estado.mes) : hoje;
        const [nuvens, faturamento, config] = await Promise.allSettled([
            window.lucroNuvem.resultadoNuvens(estado.mes),
            window.lucroNuvem.listarFaturamento(de, ate),
            window.lucroNuvem.lerConfig(),
        ]);
        estado.nuvens = nuvens.status === 'fulfilled' ? nuvens.value : null;
        estado.erroNuvens = nuvens.status === 'rejected' ? (nuvens.reason?.message || 'A Nuvens não respondeu.') : '';
        if (faturamento.status === 'rejected' || config.status === 'rejected') throw (faturamento.reason || config.reason);
        estado.faturamento = faturamento.value;
        estado.config = config.value || {};
        estado.carregado = true;
    }

    // Faturamento de cada loja nos dois meses do painel: a Nuvens vem do sistema dela; as outras, do que foi lançado.
    function receitas() {
        const meses = [estado.mes, L.mesAnterior(estado.mes)];
        const r = Object.fromEntries(meses.map((m) => [m, {}]));
        if (estado.nuvens) {
            for (const n of [estado.nuvens.atual, estado.nuvens.anterior]) {
                if (!r[n.mes]) continue;
                r[n.mes][L.LOJA_NUVENS] = {
                    faturamento: n.faturamento_cents / 100, custoMercadoria: n.custo_mercadoria_cents / 100,
                    taxas: n.taxas_cents / 100, origem: 'sistema', vendas: n.vendas,
                };
            }
        }
        for (const f of estado.faturamento) {
            const m = String(f.data).slice(0, 7);
            if (!r[m] || f.loja === L.LOJA_NUVENS || !L.LOJAS.includes(f.loja)) continue;
            const atual = (r[m][f.loja] ??= { faturamento: 0, custoMercadoria: null, taxas: 0, origem: f.origem });
            atual.faturamento += Number(f.valor) || 0;
            if (atual.origem !== f.origem) atual.origem = 'misto';
        }
        return r;
    }

    // Vendido por dia de uma loja (ou de todas), para a média da previsão de caixa.
    function diarioDaLoja(loja) {
        const dias = {};
        const somar = (dia, valor) => { dias[dia] = (dias[dia] ?? 0) + valor; };
        if ((loja === TOTAL || loja === L.LOJA_NUVENS) && estado.nuvens) for (const d of estado.nuvens.diario || []) somar(d.dia, d.vendido_cents / 100);
        for (const f of estado.faturamento) {
            if (f.loja === L.LOJA_NUVENS || !L.LOJAS.includes(f.loja)) continue;
            if (loja === TOTAL || loja === f.loja) somar(f.data, Number(f.valor) || 0);
        }
        return dias;
    }

    // ---------- Desenho ----------

    const ORIGEM = {
        sistema: ['Sistema da Nuvens', 'lucro-tag-ok'], importado: ['Importado', 'lucro-tag-imp'],
        manual: ['Lançado à mão', 'lucro-tag-man'], misto: ['Sistema + lançado', 'lucro-tag-man'],
    };
    const tagOrigem = (o) => (ORIGEM[o] ? `<span class="lucro-tag ${ORIGEM[o][1]}">${ORIGEM[o][0]}</span>` : '');

    function seletorLoja(painel) {
        const nomes = painel ? painel.lojas : L.LOJAS;
        return `<select id="lucroLoja"><option value="">Todas as lojas (total)</option>${nomes.map((n) => `<option value="${esc(n)}" ${n === estado.loja ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
    }

    function desenhar() {
        const alvo = el();
        if (!alvo) return;
        const abas = [['lucro', 'Lucro do mês'], ['ferias', 'Férias e 13º'], ['caixa', 'Previsão de caixa'], ['vendas', 'Faturamento e metas']];
        const hoje = hojeLocal();
        const painel = L.painel({ mes: estado.mes, hoje, dados: dadosRh(), receitas: receitas() });
        if (estado.loja && !painel.lojas.includes(estado.loja)) estado.loja = TOTAL;
        alvo.innerHTML = `
            <div class="lucro-abas">${abas.map(([id, nome]) => `<button type="button" class="lucro-aba ${estado.aba === id ? 'ativa' : ''}" data-aba="${id}">${nome}</button>`).join('')}</div>
            ${estado.erroNuvens ? `<div class="lucro-aviso">As vendas da Nuvens não vieram: ${esc(estado.erroNuvens)} Os custos abaixo continuam certos.</div>` : ''}
            <div class="lucro-filtros">
                ${estado.aba === 'lucro' || estado.aba === 'vendas' ? `<label>Mês <input type="month" id="lucroMes" value="${estado.mes}"></label>` : ''}
                ${estado.aba !== 'vendas' ? `<label>Loja ${seletorLoja(painel)}</label>` : ''}
                <button type="button" class="action-btn" id="lucroAtualizar" data-cor="escuro">Atualizar</button>
            </div>
            <div id="lucroAba"></div>`;
        alvo.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => { estado.aba = b.dataset.aba; desenhar(); }));
        alvo.querySelector('#lucroMes')?.addEventListener('change', (e) => { if (e.target.value) { estado.mes = e.target.value; window.renderizarLucro(); } });
        alvo.querySelector('#lucroLoja')?.addEventListener('change', (e) => { estado.loja = e.target.value; desenhar(); });
        alvo.querySelector('#lucroAtualizar').addEventListener('click', () => window.renderizarLucro());
        const corpo = alvo.querySelector('#lucroAba');
        ({ lucro: abaLucro, ferias: abaFerias, caixa: abaCaixa, vendas: abaVendas })[estado.aba](corpo, painel, hoje);
    }

    // ----- Aba: Lucro do mês -----

    function barraMeta(loja, faturamento, hoje) {
        const meta = estado.config.metas?.[loja];
        const p = L.progressoMeta({ faturamento, meta, mes: estado.mes, hoje });
        if (!p) return '';
        const largura = Math.max(0, Math.min(100, p.pct));
        return `<div class="lucro-meta">
            <div class="lucro-meta-topo"><b>Meta de ${esc(loja)}: ${p.pct}% atingido</b><span>${moeda(p.faturamento)} de ${moeda(p.meta)}</span></div>
            <div class="lucro-barra"><div class="lucro-barra-cheia ${p.pct >= 100 ? 'ok' : ''}" style="width:${largura}%"></div></div>
            <div class="lucro-nota">${p.falta > 0 ? `Faltam ${moeda(p.falta)}.` : 'Meta batida.'} No ritmo de hoje, o mês fecha em ${moeda(p.projecao)}.</div>
        </div>`;
    }

    function abaLucro(corpo, painel, hoje) {
        const escolhido = estado.loja ? painel.porLoja[estado.loja] : painel.total;
        if (!escolhido) { corpo.innerHTML = '<p class="lucro-nota">Nada lançado para esta loja neste mês.</p>'; return; }
        const { atual: a, anterior: b } = escolhido;
        const linha = (rotulo, campo, opcoes = {}) => {
            const va = a[campo];
            const vb = b[campo];
            const dif = va - vb;
            const bom = opcoes.custo ? dif <= 0 : dif >= 0;
            const mostra = (v, r) => (opcoes.semDado?.(r) ? '<span class="lucro-nota">não informado</span>' : moeda(v));
            return `<tr class="${opcoes.classe || ''}"><td>${rotulo}${opcoes.extra || ''}</td><td class="num">${mostra(va, a)}</td><td class="num">${mostra(vb, b)}</td>
                <td class="num ${dif === 0 ? '' : bom ? 'lucro-bom' : 'lucro-ruim'}">${dif === 0 ? '—' : `${dif > 0 ? '+' : '−'} ${moeda(Math.abs(dif))}`}</td></tr>`;
        };
        const semFat = (r) => !r.temFaturamento;
        const categorias = Object.entries(a.despesasCategorias).map(([c, v]) => `${esc(c)} ${moeda(v)}`).join(' · ');
        const metas = estado.loja
            ? barraMeta(estado.loja, a.faturamento, hoje)
            : painel.lojas.map((l) => barraMeta(l, painel.porLoja[l].atual.faturamento, hoje)).join('');

        const folhaNuvensVazia = (!estado.loja || estado.loja === L.LOJA_NUVENS) && !dadosRh().funcionarios.some((f) => L.lojaDe(f.empresa) === L.LOJA_NUVENS);
        corpo.innerHTML = `
            ${metas}
            ${folhaNuvensVazia ? '<div class="lucro-aviso lucro-aviso-amarelo"><b>Folha da Nuvens vazia:</b> nenhum funcionário está marcado como "Nuvens" no cadastro. O lucro da Nuvens está sem o custo de funcionários até isso ser definido.</div>' : ''}
            <div class="card lucro-card">
            <table class="lucro-tabela">
                <thead><tr><th>${estado.loja ? esc(estado.loja) : 'Todas as lojas'}</th><th class="num">${nomeMes(painel.mes)}</th><th class="num">${nomeMes(painel.mesAnterior)}</th><th class="num">Diferença</th></tr></thead>
                <tbody>
                    ${linha('Faturamento', 'faturamento', { semDado: semFat, extra: ` ${tagOrigem(a.origem)}` })}
                    ${linha('(−) Custo da mercadoria', 'custoMercadoria', { custo: true, semDado: (r) => !r.temCusto })}
                    ${linha('(−) Taxas da maquininha', 'taxas', { custo: true, semDado: semFat })}
                    ${linha('= Lucro bruto', 'lucroBruto', { classe: 'lucro-sub', semDado: semFat })}
                    ${linha('(−) Funcionários (salários, diárias e passagens)', 'pessoal', { custo: true })}
                    ${linha('(−) Comissões', 'comissoes', { custo: true })}
                    ${linha('(−) Motoboy', 'motoboy', { custo: true })}
                    ${linha('(−) Despesas', 'despesas', { custo: true, extra: categorias ? `<div class="lucro-nota">${categorias}</div>` : '' })}
                    ${linha('(−) Contas e boletos', 'boletos', { custo: true, extra: a.boletos ? `<div class="lucro-nota">pagos ${moeda(a.boletosPagos)} · a pagar ${moeda(a.boletosPendentes)}</div>` : '' })}
                    ${linha('(−) Reserva de férias e 13º', 'reserva', { custo: true })}
                    ${linha('= Total de despesas', 'totalDespesas', { classe: 'lucro-sub', custo: true })}
                    ${linha(a.temFaturamento ? '= Lucro líquido' : '= Resultado (só custos, sem faturamento lançado)', 'lucroLiquido', { classe: `lucro-final ${a.lucroLiquido < 0 ? 'negativo' : ''}` })}
                </tbody>
            </table>
            ${a.temFaturamento && !a.temCusto ? '<p class="lucro-nota">O faturamento desta loja foi importado ou lançado à mão: o sistema não sabe o custo da mercadoria, então o lucro aqui é o faturamento menos as despesas.</p>' : ''}
            ${!estado.loja && a.temFaturamento ? '<p class="lucro-nota">No total, o custo da mercadoria é só o da Nuvens (as outras lojas não informam custo).</p>' : ''}
            ${estado.mes === hoje.slice(0, 7) ? '<p class="lucro-nota">Mês em andamento: salários fixos e reserva contam só até hoje.</p>' : ''}
            </div>
            ${estado.loja ? '' : resumoPorLoja(painel)}
            ${estado.loja ? '' : blocoSemLoja(painel)}
            ${a.pessoalItens.length ? `<details class="card lucro-card"><summary>Funcionários deste mês (${a.pessoalItens.length})</summary>
                <table class="lucro-tabela"><tbody>${a.pessoalItens.map((p) => `<tr><td>${esc(p.nome)}</td><td class="num">${moeda(p.valor)}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
        ligarSemLoja(corpo);
        corpo.querySelectorAll('[data-ir-loja]').forEach((tr) => tr.addEventListener('click', () => { estado.loja = tr.dataset.irLoja; desenhar(); }));
    }

    function resumoPorLoja(painel) {
        return `<div class="card lucro-card"><h3 style="margin-top:0;">Por loja em ${nomeMes(painel.mes)}</h3>
            <table class="lucro-tabela"><thead><tr><th>Loja</th><th class="num">Faturamento</th><th class="num">Despesas</th><th class="num">Lucro líquido</th></tr></thead>
            <tbody>${painel.lojas.map((nome) => {
                const r = painel.porLoja[nome].atual;
                return `<tr class="lucro-clicavel" data-ir-loja="${esc(nome)}"><td><b>${esc(nome)}</b> ${tagOrigem(r.origem)}</td>
                    <td class="num">${r.temFaturamento ? moeda(r.faturamento) : '<span class="lucro-nota">sem faturamento lançado</span>'}</td>
                    <td class="num">${moeda(r.totalDespesas + r.custoMercadoria + r.taxas)}</td>
                    <td class="num ${r.lucroLiquido < 0 ? 'lucro-ruim' : 'lucro-bom'}">${r.temFaturamento ? moeda(r.lucroLiquido) : `<span class="lucro-nota">só custos: ${moeda(r.lucroLiquido)}</span>`}</td></tr>`;
            }).join('')}</tbody></table>
            <p class="lucro-nota">Clique numa loja para ver os detalhes. O painel trabalha com três negócios; as outras empresas do RH ficam de fora daqui.</p></div>`;
    }

    // Despesas e contas sem loja: ficam fora do lucro de todas as lojas até serem classificadas aqui.
    function soltos() {
        const d = dadosRh();
        const sem = (v) => L.lojaDe(v) === L.SEM_LOJA;
        return {
            despesas: d.extras.filter((e) => e.tipo === 'Despesa' && sem(e.empresa)).sort((a, b) => String(b.data).localeCompare(String(a.data))),
            boletos: d.boletos.filter((b) => sem(b.empresa)).sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento))),
            funcionarios: d.funcionarios.filter((f) => (f.statusFuncionario || 'Ativo') === 'Ativo' && sem(f.empresa)),
        };
    }

    function blocoSemLoja(painel) {
        const s = soltos();
        if (!s.despesas.length && !s.boletos.length && !s.funcionarios.length) return '';
        const LIMITE = 60;
        const escolha = (tipo, id) => `<select data-classificar="${tipo}" data-id="${esc(id)}"><option value="">Escolher…</option>${L.LOJAS.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}<option value="${esc(L.OUTRO_NEGOCIO)}">Outro negócio (fora do painel)</option></select>`;
        const soma = (lista) => lista.reduce((t, x) => t + (Number(x.valor) || 0), 0);
        const mes = painel.porLoja[L.SEM_LOJA]?.atual;
        return `<div class="card lucro-card" id="lucroSemLoja"><h3 style="margin-top:0;">Sem loja: para classificar</h3>
            <p class="lucro-nota" style="margin-top:0;">Estes lançamentos não entram no lucro de nenhuma loja nem no total até o senhor escolher a loja.
                ${mes ? `Em ${nomeMes(painel.mes)}, ficaram de fora ${moeda(mes.despesas)} em despesas e ${moeda(mes.boletos)} em contas.` : ''}</p>
            ${s.despesas.length ? `<h4>Despesas sem loja (${s.despesas.length} · ${moeda(soma(s.despesas))})</h4>
                <table class="lucro-tabela"><tbody>${s.despesas.slice(0, LIMITE).map((e) => `<tr><td>${dataBr(e.data)}</td><td>${esc(e.beneficiario || 'Despesa')}${e.obs ? ` <span class="lucro-nota">${esc(e.obs)}</span>` : ''}</td><td class="num">${moeda(e.valor)}</td><td>${escolha('extras', e.id)}</td></tr>`).join('')}</tbody></table>
                ${s.despesas.length > LIMITE ? `<p class="lucro-nota">Mostrando as ${LIMITE} mais recentes.</p>` : ''}` : ''}
            ${s.boletos.length ? `<h4>Contas e boletos sem loja (${s.boletos.length} · ${moeda(soma(s.boletos))})</h4>
                <table class="lucro-tabela"><tbody>${s.boletos.slice(0, LIMITE).map((b) => `<tr><td>${dataBr(b.vencimento)}</td><td>${esc(b.desc)} <span class="lucro-nota">${b.status === 'PAGO' ? 'pago' : 'a pagar'}</span></td><td class="num">${moeda(b.valor)}</td><td>${escolha('boletos', b.id)}</td></tr>`).join('')}</tbody></table>
                ${s.boletos.length > LIMITE ? `<p class="lucro-nota">Mostrando os ${LIMITE} mais recentes.</p>` : ''}` : ''}
            ${s.funcionarios.length ? `<h4>Funcionários sem empresa (${s.funcionarios.length})</h4>
                <p class="lucro-nota" style="margin-top:0;">${s.funcionarios.map((f) => esc(f.nome)).join(', ')}. A empresa de cada um se escolhe no cadastro de Funcionários.</p>` : ''}
        </div>`;
    }

    function ligarSemLoja(corpo) {
        corpo.querySelectorAll('[data-classificar]').forEach((sel) => sel.addEventListener('change', async () => {
            if (!sel.value) return;
            const area = sel.dataset.classificar === 'extras' ? 'rh_extras' : 'rh_boletos';
            const lista = sel.dataset.classificar === 'extras' ? window.db.extras : window.db.boletos;
            const item = lista.find((x) => String(x.id) === sel.dataset.id);
            if (!item) return;
            sel.disabled = true;
            try {
                await window.salvarItemNuvem(area, String(item.id), { empresa: sel.value }, { merge: true });
                item.empresa = sel.value;
                desenhar();
            } catch (erro) {
                sel.disabled = false;
                sel.value = '';
                alert(`Não foi possível classificar: ${erro.message}`);
            }
        }));
    }

    // ----- Aba: Férias e 13º -----

    function abaFerias(corpo, painel, hoje) {
        const lista = dadosRh().funcionarios
            .map((f) => L.feriasEDecimo(f, hoje))
            .filter((r) => r.elegivel && (estado.loja ? r.loja === estado.loja : L.LOJAS.includes(r.loja)))
            .sort((x, y) => x.loja.localeCompare(y.loja, 'pt-BR') || x.nome.localeCompare(y.nome, 'pt-BR'));
        const total = lista.reduce((s, r) => s + r.guardarMes, 0);
        const semData = lista.filter((r) => r.semEntrada).length;
        const ferias = (r) => {
            if (!r.ferias) return '<span class="lucro-ruim">Sem data de entrada no cadastro</span>';
            const vencida = r.ferias.vencida
                ? `<div class="lucro-nota ${r.ferias.vencida.limite < L.somarDias(hoje, 90) ? 'lucro-ruim' : ''}">Período anterior: tirar até ${dataBr(r.ferias.vencida.limite)} (confira se já tirou)</div>` : '';
            return `Completa o período em ${dataBr(r.ferias.direitoEm)}<div class="lucro-nota">Depois disso, tirar até ${dataBr(r.ferias.limite)} · valor ${moeda(r.ferias.valor)}</div>${vencida}`;
        };
        corpo.innerHTML = `
            <div class="dash-grid">
                <div class="dash-card"><div class="dash-title">Guardar por mês${estado.loja ? ` (${esc(estado.loja)})` : ' (todas as lojas)'}</div><div class="dash-number dash-green">${moeda(total)}</div></div>
                <div class="dash-card"><div class="dash-title">Funcionários com salário fixo</div><div class="dash-number">${lista.length}</div></div>
            </div>
            <div class="card lucro-card">
            ${lista.length ? `<table class="lucro-tabela">
                <thead><tr><th>Funcionário</th><th class="num">Salário</th><th class="num">Guardar por mês</th><th>13º de ${lista[0].decimo.ano}</th><th>Férias (com 1/3)</th></tr></thead>
                <tbody>${lista.map((r) => `<tr>
                    <td><b>${esc(r.nome)}</b><div class="lucro-nota">${esc(r.loja)} · entrada ${r.entrada ? dataBr(r.entrada) : 'não informada'}</div></td>
                    <td class="num">${moeda(r.salario)}</td>
                    <td class="num"><b>${moeda(r.guardarMes)}</b><div class="lucro-nota">férias ${moeda(r.guardarFerias)} · 13º ${moeda(r.guardarDecimo)}</div></td>
                    <td>${moeda(r.decimo.valor)}${r.decimo.meses < 12 ? ` <span class="lucro-nota">(${r.decimo.meses}/12)</span>` : ''}
                        <div class="lucro-nota">${r.decimo.parcelas.map((p, i) => `${i + 1}ª até ${diaBr(p.vence)}: ${moeda(p.valor)}`).join(' · ')}</div></td>
                    <td>${ferias(r)}</td></tr>`).join('')}</tbody></table>` : '<p class="lucro-nota">Nenhum funcionário de salário fixo nesta loja.</p>'}
            <p class="lucro-nota">Conta: por mês, 1/12 do salário para o 13º e 1/12 do salário mais 1/3 para as férias. Diaristas e motoboys não entram.
                O valor "guardar por mês" também entra como despesa no Lucro do mês e na Previsão de caixa.
                ${semData ? `<b>${semData} funcionário(s) sem data de entrada:</b> preencha no cadastro para saber quando as férias vencem.` : ''}
                O RH não registra férias já tiradas nem encargos (INSS e FGTS), então esses dois pontos ficam de fora.
                Só entram funcionários das três lojas do painel; quem está sem empresa no cadastro não aparece aqui.</p>
            </div>`;
    }

    // ----- Aba: Previsão de caixa -----

    function abaCaixa(corpo, painel, hoje) {
        const chave = estado.loja || '__total';
        const saldoInicial = Number(estado.config.saldoInicial?.[chave]) || 0;
        const diario = diarioDaLoja(estado.loja);
        const temVendas = Object.keys(diario).some((d) => d < hoje && d >= L.somarDias(hoje, -56));
        const media = temVendas ? L.mediaPorDiaDaSemana(diario, hoje) : null;
        const p = L.previsaoCaixa({ ...L.filtrarPorLoja(dadosRh(), estado.loja), hoje, dias: 30, saldoInicial, vendasPorDiaDaSemana: media });
        const alerta = p.primeiroNegativo
            ? `<div class="lucro-aviso"><b>Atenção:</b> o caixa pode ficar negativo em ${dataBr(p.primeiroNegativo)} (${diaSemana(p.primeiroNegativo)}). O ponto mais baixo é ${moeda(p.menorSaldo.saldo)} em ${dataBr(p.menorSaldo.data)}.</div>`
            : `<div class="lucro-ok">Nos próximos 30 dias o caixa não fica negativo. O ponto mais baixo é ${moeda(p.menorSaldo.saldo)} em ${dataBr(p.menorSaldo.data)}.</div>`;
        const fim = L.somarDias(hoje, 30);
        const abertasSemLoja = soltos().boletos.filter((b) => b.status !== 'PAGO' && String(b.vencimento) <= fim);
        const avisoSemLoja = abertasSemLoja.length
            ? `<div class="lucro-aviso lucro-aviso-amarelo"><b>Fora desta previsão:</b> ${abertasSemLoja.length} conta(s) em aberto sem loja, somando ${moeda(abertasSemLoja.reduce((t, b) => t + (Number(b.valor) || 0), 0))}. Classifique na aba Lucro do mês para entrarem aqui.</div>` : '';
        corpo.innerHTML = `
            ${alerta}
            ${avisoSemLoja}
            <div class="card lucro-card">
                <div class="lucro-filtros">
                    <label>Dinheiro em caixa hoje${estado.loja ? ` (${esc(estado.loja)})` : ' (todas as lojas)'} <input id="caixaSaldo" inputmode="decimal" value="${saldoInicial ? saldoInicial.toFixed(2).replace('.', ',') : ''}" placeholder="0,00"></label>
                    <button type="button" class="action-btn" id="caixaSalvar">Salvar saldo</button>
                </div>
                <p class="lucro-nota">Este é o único número que o sistema não tem: digite quanto há em caixa e no banco hoje.
                    ${media ? `Entradas: média de vendas das últimas 8 semanas, por dia da semana (${media.map((v, i) => `${SEMANA[i]} ${moeda(v)}`).join(' · ')}).` : 'Sem vendas lançadas para esta loja: a previsão mostra só as saídas.'}</p>
            </div>
            <div class="dash-grid">
                <div class="dash-card"><div class="dash-title">Entradas previstas (30 dias)</div><div class="dash-number dash-green">${moeda(p.totalEntradas)}</div></div>
                <div class="dash-card"><div class="dash-title">Saídas previstas (30 dias)</div><div class="dash-number dash-red">${moeda(p.totalSaidas)}</div></div>
                <div class="dash-card"><div class="dash-title">Saldo em ${dataBr(p.dias[p.dias.length - 1].data)}</div><div class="dash-number ${p.saldoFinal < 0 ? 'dash-red' : ''}">${moeda(p.saldoFinal)}</div></div>
            </div>
            <div class="card lucro-card">
            <table class="lucro-tabela">
                <thead><tr><th>Dia</th><th class="num">Entradas</th><th>Saídas</th><th class="num">Total de saídas</th><th class="num">Saldo</th></tr></thead>
                <tbody>${p.dias.map((d) => `<tr class="${d.saldo < 0 ? 'lucro-linha-negativa' : ''}">
                    <td>${diaBr(d.data)} <span class="lucro-nota">${diaSemana(d.data)}</span></td>
                    <td class="num">${d.entradas ? moeda(d.entradas) : '—'}</td>
                    <td>${d.saidas.map((s) => `${esc(s.descricao)} <span class="lucro-nota">${moeda(s.valor)}</span>`).join('<br>') || '—'}</td>
                    <td class="num">${d.totalSaidas ? moeda(d.totalSaidas) : '—'}</td>
                    <td class="num ${d.saldo < 0 ? 'lucro-ruim' : ''}"><b>${moeda(d.saldo)}</b></td></tr>`).join('')}</tbody>
            </table>
            <p class="lucro-nota">Como a previsão é montada: contas e boletos em aberto no dia do vencimento (os vencidos caem hoje);
                salário mensal no dia ${L.DIA_PAGAMENTO_MENSAL}, quinzenal nos dias ${L.DIAS_PAGAMENTO_QUINZENAL.join(' e ')} e semanal toda segunda;
                diárias, passagens, comissões e motoboy pela média das últimas 4 semanas, às segundas; e a reserva de férias e 13º no último dia do mês.
                É uma estimativa: os dias de pagamento de cada funcionário não estão no cadastro.</p>
            </div>`;
        corpo.querySelector('#caixaSalvar').addEventListener('click', async () => {
            const valor = corpo.querySelector('#caixaSaldo').value.trim() === '' ? 0 : lerNumero(corpo.querySelector('#caixaSaldo').value);
            if (Number.isNaN(valor)) return alert('Digite um valor válido.');
            await salvarConfig({ saldoInicial: { [chave]: valor } });
        });
    }

    // ----- Aba: Faturamento e metas -----

    function abaVendas(corpo, painel) {
        const doMes = estado.faturamento.filter((f) => String(f.data).slice(0, 7) === estado.mes && f.loja !== L.LOJA_NUVENS)
            .sort((x, y) => x.loja.localeCompare(y.loja, 'pt-BR') || x.data.localeCompare(y.data));
        const opcoes = lojasParaLancar().map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
        const nuvens = painel.porLoja[L.LOJA_NUVENS]?.atual;
        corpo.innerHTML = `
            <div class="card lucro-card">
                <h3 style="margin-top:0;">Metas do mês por loja</h3>
                <div class="lucro-metas">${L.LOJAS.map((l) => `<label>${esc(l)}<input data-meta="${esc(l)}" inputmode="decimal" placeholder="Sem meta" value="${estado.config.metas?.[l] ? Number(estado.config.metas[l]).toFixed(2).replace('.', ',') : ''}"></label>`).join('')}</div>
                <button type="button" class="action-btn" id="metasSalvar">Salvar metas</button>
                <p class="lucro-nota">A meta vale para todos os meses até ser trocada. A da Nuvens também aparece no resumo do dia, ao fechar o caixa.</p>
            </div>
            <div class="card lucro-card">
                <h3 style="margin-top:0;">Nuvens</h3>
                <p>${nuvens?.temFaturamento ? `Faturamento de ${nomeMes(estado.mes)}: <b>${moeda(nuvens.faturamento)}</b> ${tagOrigem('sistema')}` : 'Sem dados da Nuvens agora.'}</p>
                <p class="lucro-nota">As vendas da Nuvens vêm direto do sistema da loja, já com o custo da mercadoria e as taxas. Não precisa lançar nada.</p>
            </div>
            <div class="card lucro-card">
                <h3 style="margin-top:0;">Importar relatório de vendas (outras lojas)</h3>
                <p class="lucro-nota">Baixe o relatório de vendas no sistema da loja (Saipos, F-rest ou outro), em CSV ou Excel, e envie aqui.
                    O painel soma por dia. Importar o mesmo período de novo troca os valores, não duplica.
                    O arquivo <b>vendas.csv</b> da pasta SextaFeira (Bar Araújo e Ventura) entra direto: não precisa escolher loja nem colunas.</p>
                <div class="lucro-filtros">
                    <label>Loja <select id="impLoja">${opcoes}</select></label>
                    <label>Arquivo <input type="file" id="impArquivo" accept=".csv,.txt,.xlsx,.xls"></label>
                </div>
                <div id="impPrevia"></div>
            </div>
            <div class="card lucro-card">
                <h3 style="margin-top:0;">Lançar faturamento à mão</h3>
                <div class="lucro-filtros">
                    <label>Loja <select id="manLoja">${opcoes}</select></label>
                    <label>Dia <input type="date" id="manData" value="${hojeLocal()}"></label>
                    <label>Valor vendido (R$) <input id="manValor" inputmode="decimal" placeholder="0,00"></label>
                    <button type="button" class="action-btn" id="manSalvar">Lançar</button>
                </div>
                <p class="lucro-nota">Para lançar o mês inteiro de uma vez, use o último dia do mês e o total vendido.</p>
            </div>
            <div class="card lucro-card">
                <h3 style="margin-top:0;">Lançamentos de ${nomeMes(estado.mes)}</h3>
                ${doMes.length ? `<table class="lucro-tabela"><thead><tr><th>Loja</th><th>Dia</th><th class="num">Valor</th><th>Origem</th><th></th></tr></thead>
                    <tbody>${doMes.map((f) => `<tr><td>${esc(f.loja)}</td><td>${dataBr(f.data)}</td><td class="num">${moeda(f.valor)}</td>
                        <td>${tagOrigem(f.origem)}${f.arquivo ? ` <span class="lucro-nota">${esc(f.arquivo)}</span>` : ''}</td>
                        <td><button type="button" class="btn-small" data-apagar="${esc(f._id)}">Apagar</button></td></tr>`).join('')}</tbody></table>`
                : '<p class="lucro-nota">Nenhum faturamento lançado ou importado neste mês.</p>'}
            </div>`;

        corpo.querySelector('#metasSalvar').addEventListener('click', async () => {
            const metas = {};
            for (const input of corpo.querySelectorAll('[data-meta]')) {
                const v = input.value.trim() === '' ? 0 : lerNumero(input.value);
                if (Number.isNaN(v) || v < 0) return alert(`Meta inválida em ${input.dataset.meta}.`);
                metas[input.dataset.meta] = v;
            }
            await salvarConfig({ metas });
        });
        corpo.querySelector('#manSalvar').addEventListener('click', async () => {
            const loja = corpo.querySelector('#manLoja').value;
            const data = corpo.querySelector('#manData').value;
            const valor = lerNumero(corpo.querySelector('#manValor').value);
            if (!loja || !data || Number.isNaN(valor) || valor < 0) return alert('Preencha a loja, o dia e o valor.');
            const id = I.idDoDia(loja, data);
            const existente = estado.faturamento.find((f) => f._id === id);
            if (existente && !confirm(`Já existe ${moeda(existente.valor)} em ${dataBr(data)} para ${loja}. Trocar por ${moeda(valor)}?`)) return;
            await gravar([{ _id: id, loja, data, valor, origem: 'manual' }], `Faturamento de ${loja} lançado.`);
        });
        corpo.querySelectorAll('[data-apagar]').forEach((b) => b.addEventListener('click', async () => {
            if (!confirm('Apagar este lançamento?')) return;
            try {
                await window.lucroNuvem.apagarFaturamento(b.dataset.apagar);
                await window.renderizarLucro();
            } catch (erro) { alert(`Não foi possível apagar: ${erro.message}`); }
        }));
        corpo.querySelector('#impArquivo').addEventListener('change', (e) => lerArquivo(e.target.files[0], corpo));
        if (estado.importacao) desenharPrevia(corpo);
    }

    async function salvarConfig(parcial) {
        try {
            await window.lucroNuvem.salvarConfig(parcial);
            await window.renderizarLucro();
        } catch (erro) { alert(`Não foi possível salvar: ${erro.message}`); }
    }

    async function gravar(lista, mensagem) {
        try {
            await window.lucroNuvem.salvarFaturamento(lista);
            estado.importacao = null;
            await window.renderizarLucro();
            alert(mensagem);
        } catch (erro) { alert(`Não foi possível gravar: ${erro.message}`); }
    }

    function carregarScript(src) {
        return new Promise((resolve, reject) => {
            if (window.XLSX) return resolve();
            const s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = () => reject(new Error('Não consegui carregar o leitor de Excel. Exporte em CSV ou tente de novo.'));
            document.head.appendChild(s);
        });
    }

    async function lerArquivo(arquivo, corpo) {
        if (!arquivo) return;
        try {
            let linhas;
            if (/\.xlsx?$/i.test(arquivo.name)) {
                await carregarScript(SHEETJS);
                const livro = window.XLSX.read(await arquivo.arrayBuffer(), { type: 'array', cellDates: true });
                linhas = window.XLSX.utils.sheet_to_json(livro.Sheets[livro.SheetNames[0]], { header: 1, raw: true, defval: '' });
            } else {
                const bytes = new Uint8Array(await arquivo.arrayBuffer());
                // Planilhas antigas vêm em Latin-1: se o UTF-8 tiver letras quebradas, lê de novo.
                let textoArquivo = new TextDecoder('utf-8').decode(bytes);
                if (textoArquivo.includes('�')) textoArquivo = new TextDecoder('windows-1252').decode(bytes);
                linhas = I.lerCSV(textoArquivo);
            }
            if (I.ehFormatoPronto(linhas)) {
                estado.importacao = { arquivo: arquivo.name, pronto: I.lerFormatoPronto(linhas, lojasParaLancar()) };
                desenharPrevia(corpo);
                return;
            }
            const loja = corpo.querySelector('#impLoja').value;
            let colunas = I.detectarColunas(linhas);
            // Colunas que esta loja usou da última vez (pelo nome do cabeçalho).
            const salvas = estado.config.importacao?.[loja];
            if (colunas && salvas) {
                for (const campo of ['data', 'valor', 'forma', 'status']) {
                    const idx = colunas.nomes.indexOf(salvas[campo]);
                    if (salvas[campo] && idx !== -1) colunas[campo] = idx;
                }
            }
            estado.importacao = { arquivo: arquivo.name, loja, linhas, colunas };
            desenharPrevia(corpo);
        } catch (erro) {
            alert(`Não consegui ler o arquivo: ${erro.message}`);
        }
    }

    // Arquivo pronto da tarefa agendada (vendas.csv): já traz a loja de cada linha, sem escolher colunas.
    function desenharPreviaPronta(alvo, imp) {
        const { itens, ignoradas, total } = imp.pronto;
        const jaTem = new Map(estado.faturamento.map((f) => [f._id, f]));
        const trocas = itens.filter((x) => { const antes = jaTem.get(I.idDoDia(x.loja, x.data)); return antes && Number(antes.valor) !== x.valor; }).length;
        alvo.innerHTML = `
            <p><b>${esc(imp.arquivo)}</b>: arquivo de vendas pronto, lojas reconhecidas pelo próprio arquivo. ${itens.length} dia(s) de loja, total <b>${moeda(total)}</b>.
                <span class="lucro-nota">${trocas ? `${trocas} dia(s) já lançado(s) terão o valor trocado. ` : ''}${ignoradas.length ? `${ignoradas.length} linha(s) ignorada(s): ${ignoradas.slice(0, 5).map((x) => `linha ${x.linha} (${esc(x.motivo)})`).join('; ')}${ignoradas.length > 5 ? '…' : ''}.` : ''}</span></p>
            ${itens.length ? `<table class="lucro-tabela"><thead><tr><th>Loja</th><th>Dia</th><th>Fonte</th><th class="num">Pedidos</th><th class="num">Valor</th><th>Formas de pagamento</th></tr></thead>
                <tbody>${itens.slice(-40).map((x) => `<tr><td>${esc(x.loja)}</td><td>${dataBr(x.data)}</td><td>${esc(x.fonte)}</td><td class="num">${x.vendas || '—'}</td><td class="num">${moeda(x.valor)}</td>
                    <td class="lucro-nota">${Object.entries(x.formas).map(([f, v]) => `${esc(f)} ${moeda(v)}`).join(' · ')}${x.observacao ? ` · ${esc(x.observacao)}` : ''}</td></tr>`).join('')}</tbody></table>
                ${itens.length > 40 ? `<p class="lucro-nota">Mostrando os 40 últimos de ${itens.length}.</p>` : ''}
                <button type="button" class="action-btn" id="impGravar" style="margin-top:12px;">Gravar ${itens.length} dia(s)</button>` : '<div class="lucro-aviso">Nenhuma linha válida de Bar Araújo ou Ventura neste arquivo.</div>'}`;
        alvo.querySelector('#impGravar')?.addEventListener('click', () => gravar(itens.map((x) => ({
            _id: I.idDoDia(x.loja, x.data), loja: x.loja, data: x.data, valor: x.valor, vendas: x.vendas, formas: x.formas,
            origem: 'importado', arquivo: imp.arquivo.slice(0, 120), fonte: x.fonte,
        })), `${itens.length} dia(s) de vendas gravados.`));
    }

    function desenharPrevia(corpo) {
        const imp = estado.importacao;
        const alvo = corpo.querySelector('#impPrevia');
        if (!imp || !alvo) return;
        if (imp.pronto) return desenharPreviaPronta(alvo, imp);
        if (!imp.colunas) {
            alvo.innerHTML = `<div class="lucro-aviso">Não achei uma coluna de data e uma de valor em "${esc(imp.arquivo)}". Confira se é o relatório de vendas (uma linha por venda ou por dia).</div>`;
            return;
        }
        const r = I.somarPorDia(imp.linhas, imp.colunas);
        const escolha = (campo, rotulo, opcional) => `<label>${rotulo} <select data-col="${campo}">${opcional ? '<option value="-1">(não tem)</option>' : ''}${imp.colunas.nomes.map((n, i) => `<option value="${i}" ${imp.colunas[campo] === i ? 'selected' : ''}>${esc(n || `Coluna ${i + 1}`)}</option>`).join('')}</select></label>`;
        const dias = Object.keys(r.dias).sort();
        alvo.innerHTML = `
            <div class="lucro-filtros">${escolha('data', 'Coluna da data')}${escolha('valor', 'Coluna do valor')}${escolha('forma', 'Forma de pagamento', true)}${escolha('status', 'Situação (cancelada)', true)}</div>
            <p><b>${esc(imp.arquivo)}</b> para <b>${esc(imp.loja)}</b>: ${r.lidas} venda(s) lida(s), ${dias.length} dia(s), de ${dataBr(r.de)} a ${dataBr(r.ate)}. Total: <b>${moeda(r.total)}</b>.
                <span class="lucro-nota">${r.canceladas ? `${r.canceladas} cancelada(s) fora da soma. ` : ''}${r.ignoradas ? `${r.ignoradas} linha(s) sem data ou valor ignorada(s).` : ''}</span></p>
            ${dias.length ? `<table class="lucro-tabela"><thead><tr><th>Dia</th><th class="num">Vendas</th><th class="num">Valor</th><th>Formas de pagamento</th></tr></thead>
                <tbody>${dias.slice(0, 40).map((d) => `<tr><td>${dataBr(d)}</td><td class="num">${r.dias[d].vendas}</td><td class="num">${moeda(r.dias[d].valor)}</td>
                    <td class="lucro-nota">${Object.entries(r.dias[d].formas).map(([f, v]) => `${esc(f)} ${moeda(v)}`).join(' · ')}</td></tr>`).join('')}</tbody></table>
                ${dias.length > 40 ? `<p class="lucro-nota">… e mais ${dias.length - 40} dia(s).</p>` : ''}
                <button type="button" class="action-btn" id="impGravar" style="margin-top:12px;">Gravar ${dias.length} dia(s) em ${esc(imp.loja)}</button>` : '<div class="lucro-aviso">Nenhuma venda encontrada com essas colunas. Troque as colunas acima.</div>'}`;
        alvo.querySelectorAll('[data-col]').forEach((s) => s.addEventListener('change', () => { imp.colunas[s.dataset.col] = Number(s.value); desenharPrevia(corpo); }));
        alvo.querySelector('#impGravar')?.addEventListener('click', async () => {
            const lista = dias.map((d) => ({
                _id: I.idDoDia(imp.loja, d), loja: imp.loja, data: d, valor: r.dias[d].valor, vendas: r.dias[d].vendas,
                formas: r.dias[d].formas, origem: 'importado', arquivo: imp.arquivo.slice(0, 120),
            }));
            const nome = (campo) => (imp.colunas[campo] >= 0 ? imp.colunas.nomes[imp.colunas[campo]] : '');
            try {
                await window.lucroNuvem.salvarConfig({ importacao: { [imp.loja]: { data: nome('data'), valor: nome('valor'), forma: nome('forma'), status: nome('status') } } });
            } catch (erro) { console.warn('Colunas da importação não foram guardadas:', erro); }
            await gravar(lista, `${lista.length} dia(s) de vendas gravados em ${imp.loja}.`);
        });
    }

    // ---------- Entrada ----------

    window.renderizarLucro = async function() {
        const alvo = el();
        if (!alvo) return;
        if (!window.currentUser || window.currentUser.isAdmin !== true) {
            alvo.innerHTML = '<p class="lucro-nota">Só administradores veem o Lucro e Caixa.</p>';
            return;
        }
        if (!estado.carregado) alvo.innerHTML = '<p class="lucro-nota">Carregando…</p>';
        try {
            await carregar();
            desenhar();
        } catch (erro) {
            console.error('Lucro e Caixa:', erro);
            alvo.innerHTML = `<div class="lucro-aviso">Não foi possível carregar o painel: ${esc(erro?.message || erro)}</div>
                <button type="button" class="action-btn" onclick="window.renderizarLucro()">Tentar de novo</button>`;
        }
    };
})();
