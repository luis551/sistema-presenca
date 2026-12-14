// Tela do funcionário que vende em mais de uma loja: campo "Também vende em" no cadastro, "Loja da venda"
// na comissão, extrato com a loja em cada linha e a janela "Juntar cadastros". As contas ficam em duas-lojas.js.
(function() {
    const D = window.DuasLojas;
    const $ = (id) => document.getElementById(id);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dataBr = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
    const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const selo = (loja) => `<span class="selo-loja">🏢 ${esc(loja)}</span>`;
    const empresasDoRh = () => [...($('fEmpresa')?.options || [])].map((o) => o.value).filter(Boolean);

    // ---------- Cadastro: "Também vende em" ----------

    function desenharLojasVenda(marcadas = []) {
        const alvo = $('fLojasVenda');
        if (!alvo) return;
        const origem = $('fEmpresa').value;
        const escolhidas = new Set(marcadas);
        alvo.innerHTML = empresasDoRh().filter((l) => l !== origem)
            .map((l) => `<label class="marca-loja"><input type="checkbox" value="${esc(l)}" ${escolhidas.has(l) ? 'checked' : ''}> ${esc(l)}</label>`).join('');
    }
    window.lerLojasVendaDoFormulario = function(empresa) {
        return [...document.querySelectorAll('#fLojasVenda input:checked')].map((c) => c.value).filter((l) => l && l !== empresa);
    };
    window.preencherLojasVenda = function(func) {
        desenharLojasVenda(func && Array.isArray(func.lojasVenda) ? func.lojasVenda : []);
    };
    window.atualizarLojasVendaFormulario = function() {
        desenharLojasVenda(window.lerLojasVendaDoFormulario($('fEmpresa').value));
    };

    // ---------- Comissão: "Loja da venda" ----------

    window.atualizarLojaVendaComissao = function() {
        const func = (window.db?.funcionarios || []).find((f) => String(f.id) === String($('selVendedorExtra')?.value));
        const variasLojas = !!func && D.vendeEmMaisDeUma(func);
        const divLoja = $('divLojaVendaComissao');
        const divTipo = $('divTipoLancComissao');
        if (!divLoja || !divTipo) return;
        divLoja.style.display = variasLojas ? 'block' : 'none';
        divTipo.style.display = variasLojas ? 'block' : 'none';
        if (variasLojas) {
            const seletor = $('lojaVendaComissao');
            const atual = seletor.value;
            const lojas = D.lojasDeVenda(func);
            seletor.innerHTML = lojas.map((l, i) => `<option value="${esc(l)}">${esc(l)}${i === 0 ? ' (loja de origem)' : ''}</option>`).join('');
            if (lojas.includes(atual)) seletor.value = atual;
        } else {
            $('tipoLancComissao').value = 'Vendas';
        }
        const diaria = variasLojas && $('tipoLancComissao').value === 'Diaria';
        if ($('lblValorVendas')) $('lblValorVendas').innerText = diaria ? 'Valor da diária (R$)' : 'Valor Total das Vendas (R$)';
        if ($('divPercentualComissao')) $('divPercentualComissao').style.display = diaria ? 'none' : 'block';
        if (window.atualizarPreviewComissao) window.atualizarPreviewComissao();
    };

    // ---------- Extrato do funcionário ----------

    let ultimoExtrato = null;

    // Recebe os números que a tela de Pagamentos já calculou, para o total bater com a folha.
    window.htmlExtratoFuncionario = function(dados) {
        const { func, dentro, totalComissoes = 0, liquido, periodo = '' } = dados;
        const taxaDe = typeof obterTaxaComissaoRegistro === 'function' ? obterTaxaComissaoRegistro : () => 0;
        const porLoja = D.resumoPorLoja({ extras: window.db.extras || [], func, dentro, taxaDe });
        // Se a folha contou alguma comissão que o resumo por loja não achou, ela entra na loja de origem.
        const somado = porLoja.reduce((s, l) => s + l.comissao + l.diarias, 0);
        const resto = Math.round((totalComissoes - somado) * 100) / 100;
        if (Math.abs(resto) >= 0.01 && porLoja.length) porLoja[0].comissao = Math.round((porLoja[0].comissao + resto) * 100) / 100;
        const extrato = D.montarExtrato({ ...dados, porLoja });
        const total = Number.isFinite(liquido) ? liquido : extrato.total;
        const outras = D.lojasDeVenda(func).slice(1);
        ultimoExtrato = { func, periodo, extrato, total, outras };

        const linha = (x) => `<tr><td>${esc(x.rotulo)}${x.detalhe ? `<div class="extrato-detalhe">${esc(x.detalhe)}</div>` : ''}</td><td>${selo(x.loja)}</td>
            <td class="extrato-valor ${x.sinal < 0 ? 'extrato-menos' : ''}">${x.sinal < 0 ? '− ' : ''}${moeda(x.valor)}</td></tr>`;
        const positivas = extrato.linhas.filter((x) => x.sinal > 0);
        const negativas = extrato.linhas.filter((x) => x.sinal < 0);
        return `<div class="extrato-func">
            <div class="extrato-topo"><span><b>Extrato${periodo ? ` de ${esc(periodo)}` : ''}</b> ${selo(`origem: ${func.empresa || 'sem loja'}`)}${outras.length ? ` <span class="selo-loja selo-loja-outra">também vende em: ${esc(outras.join(', '))}</span>` : ''}</span>
                <button type="button" class="btn-small" onclick="imprimirExtratoFuncionario()">🖨️ Imprimir extrato</button></div>
            <table class="extrato-tabela">
                <thead><tr><th>O que é</th><th>Loja</th><th class="extrato-valor">Valor</th></tr></thead>
                <tbody>
                    ${positivas.map(linha).join('') || '<tr><td colspan="3" class="extrato-detalhe">Nenhum ganho neste período.</td></tr>'}
                    <tr class="extrato-sub"><td>Total de ganhos${extrato.vendas ? `<div class="extrato-detalhe">vendeu ${moeda(extrato.vendas)} no período</div>` : ''}</td><td></td><td class="extrato-valor">${moeda(extrato.ganhos)}</td></tr>
                    ${negativas.map(linha).join('')}
                    <tr class="extrato-total"><td>Total a receber</td><td></td><td class="extrato-valor">${moeda(total)}</td></tr>
                </tbody>
            </table>
            ${extrato.valesPendentes > 0 ? `<div class="extrato-pendente">⚠️ Vales pendentes, ainda não descontados: <b>${moeda(extrato.valesPendentes)}</b> (não entram no total acima)</div>` : ''}
        </div>`;
    };

    window.imprimirExtratoFuncionario = function() {
        if (!ultimoExtrato) return;
        const { func, periodo, extrato, total, outras } = ultimoExtrato;
        const linha = (x) => `<tr><td>${esc(x.rotulo)}${x.detalhe ? `<br><small>${esc(x.detalhe)}</small>` : ''}</td><td>${esc(x.loja)}</td><td class="v">${x.sinal < 0 ? '− ' : ''}${moeda(x.valor)}</td></tr>`;
        const janela = window.open('', '_blank', 'width=720,height=900');
        if (!janela) return alert('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.');
        janela.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Extrato de ${esc(func.nome)}</title>
            <style>body{font-family:Arial,sans-serif;padding:30px;color:#111}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}
            th,td{border-bottom:1px solid #ccc;padding:8px;text-align:left;vertical-align:top}.v{text-align:right;white-space:nowrap}small{color:#555}
            .sub td{font-weight:bold;background:#f2f2f2}.tot td{font-weight:bold;font-size:1.15em;border-top:2px solid #111}.ass{margin-top:60px;text-align:center}</style></head><body>
            <h2>Extrato de ${esc(func.nome)}</h2>
            <div>Período: ${esc(periodo)} · Loja de origem: ${esc(func.empresa || 'sem loja')}${outras.length ? ` · Também vende em: ${esc(outras.join(', '))}` : ''}</div>
            <table><thead><tr><th>O que é</th><th>Loja</th><th class="v">Valor</th></tr></thead><tbody>
            ${extrato.linhas.filter((x) => x.sinal > 0).map(linha).join('')}
            <tr class="sub"><td>Total de ganhos</td><td></td><td class="v">${moeda(extrato.ganhos)}</td></tr>
            ${extrato.linhas.filter((x) => x.sinal < 0).map(linha).join('')}
            <tr class="tot"><td>Total a receber</td><td></td><td class="v">${moeda(total)}</td></tr></tbody></table>
            ${extrato.valesPendentes > 0 ? `<p>Vales pendentes, ainda não descontados: ${moeda(extrato.valesPendentes)}.</p>` : ''}
            <div class="ass">_______________________________________<br>${esc(func.nome)}</div>
            <p style="text-align:right;color:#555">Emitido em ${new Date().toLocaleDateString('pt-BR')}</p></body></html>`);
        janela.document.close();
        janela.focus();
        janela.print();
    };

    // ---------- Juntar cadastros ----------

    const estado = { pares: [], indice: 0, principalId: null, levarDiarias: null, nome: '' };
    const dadosRh = () => ({ presencas: window.db.presencas || {}, pagamentos: window.db.pagamentos || [], extras: window.db.extras || [], entregas: window.db.entregas || [] });
    const acharFunc = (id) => window.db.funcionarios.find((f) => String(f.id) === String(id));

    window.abrirJuntarCadastros = function() {
        if (!window.currentUser || window.currentUser.isAdmin !== true) return alert('Só administradores podem juntar cadastros.');
        estado.pares = D.sugerirPares(window.db.funcionarios || []).map((p) => ({ a: String(p.principal.id), b: String(p.secundario.id) }));
        estado.indice = 0;
        escolherPar();
        let fundo = $('modalJuntarCadastros');
        if (!fundo) {
            fundo = document.createElement('div');
            fundo.id = 'modalJuntarCadastros';
            fundo.className = 'juntar-fundo';
            fundo.addEventListener('click', (e) => { if (e.target === fundo) fundo.remove(); });
            document.body.appendChild(fundo);
        }
        desenharJuntar();
    };

    function escolherPar() {
        const par = estado.pares[estado.indice];
        estado.principalId = par ? par.a : null;
        estado.levarDiarias = null;
        estado.nome = par ? D.nomeSugerido(acharFunc(par.a)?.nome || '') : '';
    }

    function cartaoFunc(f, contagem, principal) {
        const tipo = f.tipo === 'Diaria' ? `Diária de ${moeda(f.salario)}` : `${esc(f.tipo || 'Mensal')} · salário ${moeda(f.salario)}`;
        return `<div class="juntar-lado ${principal ? 'principal' : ''}" data-principal="${esc(f.id)}">
            <h4>${esc(f.nome)} ${selo(f.empresa || 'sem loja')}</h4>
            <div class="extrato-detalhe">${tipo}${f.entrada ? ` · entrada ${dataBr(f.entrada)}` : ''}${(f.statusFuncionario || 'Ativo') !== 'Ativo' ? ' · inativo' : ''}</div>
            <ul><li>${contagem.presencas} presença(s)</li><li>${contagem.pagamentos} pagamento(s) e vale(s)</li><li>${contagem.comissoes} comissão(ões)</li>${contagem.entregas ? `<li>${contagem.entregas} entrega(s)</li>` : ''}</ul>
            <span class="selo-loja ${principal ? 'selo-principal' : ''}">${principal ? 'PRINCIPAL: fica' : 'passa o histórico e fica inativo'}</span>
        </div>`;
    }

    function planoAtual() {
        const par = estado.pares[estado.indice];
        if (!par) return null;
        const principal = acharFunc(estado.principalId);
        const secundario = acharFunc(estado.principalId === par.a ? par.b : par.a);
        return { principal, secundario, plano: D.planoJuncao({ principal, secundario, nomeFinal: estado.nome, levarDiarias: estado.levarDiarias, dados: dadosRh(), agora: Date.now(), hoje: hojeIso() }) };
    }

    function desenharJuntar() {
        const fundo = $('modalJuntarCadastros');
        if (!fundo) return;
        const atual = planoAtual();
        if (!atual) {
            fundo.innerHTML = `<div class="juntar-caixa"><h3 style="margin-top:0;">🔗 Juntar cadastros</h3>
                <p>${estado.pares.length ? 'Todos os pares sugeridos já foram vistos.' : 'Não encontrei cadastros que pareçam ser a mesma pessoa.'}</p>
                <p class="extrato-detalhe">O RH procura nomes iguais depois de tirar o nome da loja, como "Albert Araújo" e "Albert Ventura".</p>
                <button type="button" class="action-btn" data-fechar>Fechar</button></div>`;
            fundo.querySelector('[data-fechar]').addEventListener('click', () => fundo.remove());
            return;
        }
        const { principal, secundario, plano } = atual;
        const bloqueado = !!plano.bloqueio;
        const c = plano.contagem || { principal: D.lancamentosDe(principal, dadosRh()), secundario: D.lancamentosDe(secundario, dadosRh()) };
        const conta = (x) => (Array.isArray(x.presencas) ? { presencas: x.presencas.length, pagamentos: x.pagamentos.length, comissoes: x.comissoes.length, entregas: x.entregas.length } : x);
        const lojaSec = secundario.empresa || 'outra loja';
        const diarias = plano.diarias || { qtd: 0, valor: 0 };

        fundo.innerHTML = `<div class="juntar-caixa">
            <div class="juntar-topo"><h3 style="margin:0;">🔗 Juntar cadastros</h3><button type="button" class="btn-small" data-fechar>Fechar</button></div>
            <p class="extrato-detalhe" style="margin-top:4px;">Par ${estado.indice + 1} de ${estado.pares.length}: nomes parecidos. Confira se é a mesma pessoa. Clique num dos dois para trocar o principal.</p>
            <div class="juntar-par">${cartaoFunc(principal, conta(c.principal), true)}<div class="juntar-seta">←</div>${cartaoFunc(secundario, conta(c.secundario), false)}</div>
            ${bloqueado ? `<div class="juntar-aviso"><b>Não dá para juntar este par agora:</b> ${esc(plano.bloqueio)}</div>` : `
            <label class="juntar-campo">Nome do cadastro depois de juntar <input id="juntarNome" value="${esc(plano.nomeFinal)}"></label>
            <table class="extrato-tabela">
                <thead><tr><th colspan="2">O que acontece ao juntar</th></tr></thead>
                <tbody>
                    <tr><td>Loja de origem (salário e folha)</td><td>continua <b>${esc(principal.empresa || 'sem loja')}</b></td></tr>
                    <tr><td>"Também vende em"</td><td>${plano.lojasVenda.length ? plano.lojasVenda.map(selo).join(' ') : 'nenhuma outra loja'}</td></tr>
                    <tr><td>${conta(c.secundario).comissoes} comissão(ões) de "${esc(secundario.nome)}"</td><td>passam para o principal, marcadas como vendas em ${esc(lojaSec)}</td></tr>
                    <tr><td>${conta(c.secundario).pagamentos} pagamento(s) e vale(s)${conta(c.secundario).entregas ? ` e ${conta(c.secundario).entregas} entrega(s)` : ''}</td><td>passam para o principal</td></tr>
                    <tr><td>${conta(c.secundario).presencas} presença(s) de "${esc(secundario.nome)}"</td><td>ficam guardadas no cadastro antigo, sem mexer</td></tr>
                    <tr><td>Cadastro "${esc(secundario.nome)}"</td><td>fica inativo, com a anotação "juntado" (não é apagado)</td></tr>
                </tbody>
            </table>
            ${diarias.qtd ? `<div class="juntar-aviso juntar-amarelo"><b>Diárias em ${esc(lojaSec)}:</b> o cadastro "${esc(secundario.nome)}" é por diária de ${moeda(diarias.valorDiaria)} e tem ${diarias.qtd} dia(s) trabalhado(s), somando ${moeda(diarias.valor)}. Escolha o que vale:
                <label class="juntar-opcao"><input type="radio" name="juntarDiarias" value="sim" ${estado.levarDiarias === true ? 'checked' : ''}> Ele recebe diária em ${esc(lojaSec)}: levar as ${diarias.qtd} diária(s) (${moeda(diarias.valor)}) como ganhos do cadastro principal.</label>
                <label class="juntar-opcao"><input type="radio" name="juntarDiarias" value="nao" ${estado.levarDiarias === false ? 'checked' : ''}> Ele recebe só comissão em ${esc(lojaSec)}: não levar as diárias (${moeda(diarias.valor)} deixam de contar a favor dele).</label>
                <div class="extrato-detalhe">Os pagamentos já feitos nesse cadastro passam para o principal nos dois casos.</div></div>` : ''}
            ${plano.diasEmComum.length ? `<div class="juntar-aviso"><b>Atenção:</b> em ${plano.diasEmComum.length} dia(s) os dois cadastros têm presença no mesmo dia (${plano.diasEmComum.slice(0, 6).map(dataBr).join(', ')}${plano.diasEmComum.length > 6 ? '…' : ''}). Confira se esses dias não foram pagos duas vezes.</div>` : ''}
            <div class="juntar-ok">Antes de juntar, o RH baixa uma cópia de segurança com os dois cadastros e todos os lançamentos.</div>`}
            <div class="juntar-botoes">
                ${bloqueado ? '' : `<button type="button" class="action-btn" id="juntarConfirmar" ${plano.precisaEscolherDiarias ? 'disabled' : ''}>Juntar este par</button>`}
                <button type="button" class="action-btn" id="juntarPular" style="background:var(--bg-soft); color:var(--text-main); border:1px solid var(--border-color);">${bloqueado ? 'Próximo par' : 'Não são a mesma pessoa / pular'}</button>
            </div>
            ${plano.precisaEscolherDiarias ? '<p class="extrato-detalhe">Escolha acima o que fazer com as diárias para liberar o botão.</p>' : ''}
        </div>`;

        fundo.querySelectorAll('[data-fechar]').forEach((b) => b.addEventListener('click', () => fundo.remove()));
        fundo.querySelectorAll('[data-principal]').forEach((cartao) => cartao.addEventListener('click', () => {
            if (String(cartao.dataset.principal) === String(estado.principalId)) return;
            estado.principalId = String(cartao.dataset.principal);
            estado.levarDiarias = null;
            estado.nome = D.nomeSugerido(acharFunc(estado.principalId)?.nome || '');
            desenharJuntar();
        }));
        fundo.querySelector('#juntarNome')?.addEventListener('change', (e) => { estado.nome = e.target.value.trim(); desenharJuntar(); });
        fundo.querySelectorAll('[name="juntarDiarias"]').forEach((r) => r.addEventListener('change', () => { estado.levarDiarias = r.value === 'sim'; desenharJuntar(); }));
        fundo.querySelector('#juntarPular').addEventListener('click', () => { estado.indice += 1; escolherPar(); desenharJuntar(); });
        fundo.querySelector('#juntarConfirmar')?.addEventListener('click', () => confirmarJuncao());
    }

    function baixarCopia(copia, nome) {
        const blob = new Blob([JSON.stringify(copia, null, 2)], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = nome;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }

    async function confirmarJuncao() {
        const atual = planoAtual();
        if (!atual || atual.plano.bloqueio || atual.plano.precisaEscolherDiarias) return;
        const { principal, secundario, plano } = atual;
        if (typeof window.gravarLoteNuvem !== 'function') return alert('A conexão com a nuvem ainda não foi inicializada. Aguarde e tente novamente.');
        if (!confirm(`Juntar "${secundario.nome}" em "${principal.nome}"?\n\nO cadastro fica com o nome "${plano.nomeFinal}", na loja ${principal.empresa}.\n"${secundario.nome}" fica inativo, não é apagado.\n\nUma cópia de segurança será baixada agora.`)) return;

        const botao = $('juntarConfirmar');
        botao.disabled = true;
        botao.innerText = '💾 Juntando...';
        try {
            baixarCopia(plano.copia, `copia-juncao-${String(secundario.id)}-em-${String(principal.id)}-${hojeIso()}.json`);
            await window.gravarLoteNuvem([...plano.criar.map((x) => ({ ...x, novo: true })), ...plano.gravar]);
            // Reflete na tela o que foi gravado.
            const listas = { rh_pagamentos: window.db.pagamentos, rh_extras: window.db.extras, rh_entregas: window.db.entregas, rh_funcionarios: window.db.funcionarios };
            for (const g of plano.gravar) {
                const item = (listas[g.colecao] || []).find((x) => String(x.id) === g.id);
                if (item) Object.assign(item, g.dados);
            }
            for (const n of plano.criar) { if (!window.db.extras.some((x) => String(x.id) === n.id)) window.db.extras.push(n.dados); }
            if (typeof registrarLog === 'function') registrarLog('Funcionario', `Juntou o cadastro ${secundario.nome} (${String(secundario.id)}) em ${plano.nomeFinal} (${String(principal.id)})`);
            alert(`Pronto: "${secundario.nome}" foi juntado em "${plano.nomeFinal}".`);
            estado.pares.splice(estado.indice, 1);
            escolherPar();
            desenharJuntar();
            if (window.renderizarTudo) window.renderizarTudo();
            else if (window.atualizarInterface) window.atualizarInterface();
        } catch (erro) {
            console.error('Falha ao juntar cadastros:', erro);
            alert(`❌ ERRO: os cadastros não foram juntados. ${erro && erro.message ? erro.message : ''}`);
            desenharJuntar();
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('fEmpresa')?.addEventListener('change', window.atualizarLojasVendaFormulario);
        $('selVendedorExtra')?.addEventListener('change', window.atualizarLojaVendaComissao);
        desenharLojasVenda([]);
    });
    if (document.readyState !== 'loading') {
        $('fEmpresa')?.addEventListener('change', window.atualizarLojasVendaFormulario);
        $('selVendedorExtra')?.addEventListener('change', window.atualizarLojaVendaComissao);
        desenharLojasVenda([]);
    }
})();
