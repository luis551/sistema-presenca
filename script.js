window.db = { funcionarios: [], presencas: {}, pagamentos: [], extras: [], users: [], entregas: [], audit: [], boletos: [] };
window.currentUser = null;
let editingId = null;
const DB_DEFAULTS = {
    funcionarios: [],
    presencas: {},
    pagamentos: [],
    extras: [],
    users: [],
    entregas: [],
    audit: [],
    boletos: []
};
const FIREBASE_AREAS = {
    funcionarios: 'rh_funcionarios',
    presencas: 'rh_presencas',
    users: 'rh_users',
    pagamentos: 'rh_pagamentos',
    extras: 'rh_extras',
    entregas: 'rh_entregas',
    audit: 'rh_audit',
    boletos: 'rh_boletos'
};
const operacoesEmAndamento = new Set();

function normalizarStatusVale(status) {
    return window.ValeStatus
        ? window.ValeStatus.normalizarStatus(status)
        : (status === 'PENDENTE' ? 'PENDENTE' : 'PAGO');
}

function pagamentoDescontaSaldo(pagamento) {
    return pagamento.tipo !== 'Vale' || normalizarStatusVale(pagamento.status) !== 'PENDENTE';
}

function iniciarOperacao(chave, botao = null, textoSalvando = 'Salvando...') {
    if (operacoesEmAndamento.has(chave)) return null;
    operacoesEmAndamento.add(chave);

    const textoOriginal = botao ? botao.innerText : '';
    if (botao) {
        botao.dataset.saving = 'true';
        botao.disabled = true;
        botao.innerText = textoSalvando;
    }
    return { chave, botao, textoOriginal };
}

function finalizarOperacao(operacao, colecao = null) {
    if (!operacao) return;
    operacoesEmAndamento.delete(operacao.chave);

    if (operacao.botao) {
        delete operacao.botao.dataset.saving;
        operacao.botao.innerText = operacao.textoOriginal;
        const estado = colecao && window.__rhFirebaseState;
        operacao.botao.disabled = estado
            ? estado.readyCollections[colecao] !== true
            : false;
    }
}

function clonarDados(valor) {
    if (valor === undefined || valor === null) return valor;
    return JSON.parse(JSON.stringify(valor));
}

function garantirArrayDb(chave) {
    if (!Array.isArray(window.db[chave])) window.db[chave] = [];
    return window.db[chave];
}

function garantirObjetoDb(chave) {
    if (!window.db[chave] || typeof window.db[chave] !== 'object' || Array.isArray(window.db[chave])) {
        window.db[chave] = {};
    }
    return window.db[chave];
}

function upsertDbItem(chave, item) {
    const lista = garantirArrayDb(chave);
    const index = lista.findIndex(entry => String(entry.id) === String(item.id));
    if (index === -1) lista.push(item);
    else lista[index] = item;
    return item;
}

function removerDbItem(chave, id) {
    window.db[chave] = garantirArrayDb(chave).filter(entry => String(entry.id) !== String(id));
}

function normalizarDbState(origem = {}) {
    const base = { ...DB_DEFAULTS };

    Object.keys(base).forEach(chave => {
        if (chave === 'presencas') {
            base[chave] = origem[chave] && typeof origem[chave] === 'object' && !Array.isArray(origem[chave])
                ? origem[chave]
                : {};
        } else {
            base[chave] = Array.isArray(origem[chave]) ? origem[chave] : [];
        }
    });

    return base;
}

async function salvarRegistro(area, id, dados, opcoes = {}) {
    if (typeof window.salvarItemNuvem !== 'function') {
        throw new Error(`Salvar indisponível para ${area}/${id}. Firebase ainda não inicializado.`);
    }
    return window.salvarItemNuvem(area, String(id), dados, opcoes);
}

async function deletarRegistro(area, id) {
    if (typeof window.deletarItemNuvem !== 'function') {
        throw new Error(`Exclusão indisponível para ${area}/${id}. Firebase ainda não inicializado.`);
    }
    return window.deletarItemNuvem(area, String(id));
}
// --- SISTEMA DE LOG (AUDITORIA) ---
function escaparHtml(valor) {
    return String(valor ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#039;');
}

function dataDoLog(log) {
    if (log && log.createdAt && typeof log.createdAt.toDate === 'function') return log.createdAt.toDate();
    if (log && log.createdAt) return new Date(log.createdAt);
    if (log && log.data) return new Date(log.data);
    return new Date(0);
}

function registrarLog(acao, detalhes) {
    if (!window.currentUser || !window.currentUser.uid) {
        console.error('Auditoria ignorada: não há UID autenticado.');
        return null;
    }

    const log = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: new Date().toISOString(),
        uid: window.currentUser.uid,
        acao: String(acao || '').slice(0, 80),
        detalhes: String(detalhes || '').slice(0, 1000)
    };
    upsertDbItem('audit', log);

    if (window.db.audit.length > 200) {
        window.db.audit = window.db.audit
            .sort((a, b) => dataDoLog(a) - dataDoLog(b))
            .slice(-200);
    }

    if (typeof window.registrarAuditoriaNuvem !== 'function') {
        console.error('Falha ao persistir auditoria: serviço autenticado indisponível.');
        return log;
    }

    window.registrarAuditoriaNuvem(log.acao, log.detalhes).catch(erro => {
        console.error('Falha ao persistir log de auditoria:', erro);
    });

    return log;
}
function renderizarAudit() {
    const tbody = document.getElementById('tbodyAudit');
    if (!tbody) return;

    tbody.innerHTML = '';
    if(!window.db.audit || window.db.audit.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding:20px; color:var(--text-faint);">Nenhum registro encontrado.</td></tr>';
        return;
    }
    const logs = [...window.db.audit].sort((a,b) => dataDoLog(b) - dataDoLog(a)).slice(0, 100);

    const linhas = logs.map(l => {
        const d = dataDoLog(l);
        const dataFmt = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR');
        return `<tr><td>${dataFmt}</td><td><code>${escaparHtml(l.uid || 'legado-sem-uid')}</code></td><td>${escaparHtml(l.acao)}</td><td>${escaparHtml(l.detalhes)}</td></tr>`;
    });
    tbody.innerHTML = linhas.join('');
}

// --- SISTEMA DE PERMISSÕES ---
function verificarPermissao(tipo) {
    if (window.currentUser && window.currentUser.isAdmin) return true;
    if (window.currentUser && window.currentUser.perms && window.currentUser.perms[tipo] === true) return true;
    return false;
}

function checkPerm(tipo) {
    if (!verificarPermissao(tipo)) {
        alert("⛔ ACESSO NEGADO: Você não tem permissão para realizar esta ação.");
        return false;
    }
    return true;
}

// --- DARK MODE ---
// O sistema usa só o modo escuro (classe dark-theme fixa no <body>).
// Os gráficos leem as cores do style.css para combinar com o resto da tela.
function corTema(nome) {
    return getComputedStyle(document.body).getPropertyValue(nome).trim();
}
if (window.Chart) Chart.defaults.font.family = 'Manrope, "Segoe UI", sans-serif';


// --- MOTOBOY LOGIC ---
window.atualizarInfoMoto = function() { window.calcularMotoPreview(); }

window.calcularMotoPreview = function() {
    if (!window.MotoPaymentRules) {
        throw new Error('As regras de pagamento dos motoboys não foram inicializadas.');
    }

    const turno = document.getElementById('selMotoTurno').value;
    const dataEntrega = document.getElementById('dataMoto').value || new Date().toISOString().split('T')[0];
    const ifood = parseInt(document.getElementById('qtdIfood').value) || 0;
    const app99 = parseInt(document.getElementById('qtd99').value) || 0;
    const zap = parseInt(document.getElementById('qtdZap').value) || 0;

    const calculo = window.MotoPaymentRules.calcularPagamento(
        turno,
        dataEntrega,
        ifood + app99 + zap
    );
    document.getElementById('previewMotoTotal').innerText = calculo.totalReceber.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
    return calculo;
}

window.lancarEntregaMoto = async function() {
    if(!checkPerm('moto')) return; 

    const idFunc = document.getElementById('selMotoId').value;
    const data = document.getElementById('dataMoto').value;
    const turno = document.getElementById('selMotoTurno').value;

    if(!idFunc || !data) {
        return alert("Selecione Motoboy e Data!");
    }

    const calc = window.calcularMotoPreview();
    const func = window.db.funcionarios.find(f => String(f.id) === String(idFunc));

    if(!func) {
        return alert("Motoboy não encontrado.");
    }
    if(!funcionarioEstaAtivo(func)) {
        return alert("Não é possível lançar diária para funcionário inativo.");
    }

    const botaoSalvar = document.getElementById('btnSalvarMoto');
    const operacao = iniciarOperacao('lancar-entrega-moto', botaoSalvar, '💾 Salvando...');
    if (!operacao) return;

    const novoRegistro = {
        id: Date.now(),
        idFunc: String(idFunc),
        nomeFunc: func.nome,
        data: data,
        turno: turno,
        ifood: parseInt(document.getElementById('qtdIfood').value) || 0,
        app99: parseInt(document.getElementById('qtd99').value) || 0,
        zap: parseInt(document.getElementById('qtdZap').value) || 0,
        totalEntregas: calc.totalEntregas,
        valorTotal: calc.totalReceber,
        valorDiariaAplicado: calc.regra.valorDiaria,
        valorPorEntregaAplicado: calc.regra.valorPorEntrega,
        regraPagamento: calc.regra.versao
    };

    if(!window.db.entregas) window.db.entregas = [];

    let salvo = false;
    try {
        await salvarRegistro(FIREBASE_AREAS.entregas, novoRegistro.id, novoRegistro);
        upsertDbItem('entregas', novoRegistro);
        registrarLog('Motoboy', `Lançou diária de ${fmtMoeda(calc.totalReceber)} para ${func.nome}`);

        document.getElementById('qtdIfood').value = '';
        document.getElementById('qtd99').value = '';
        document.getElementById('qtdZap').value = '';

        window.renderizarMotoboys();
        window.atualizarDashboard();
        salvo = true;
    } catch (erro) {
        console.error("Falha real ao salvar motoboy:", erro);
        alert("❌ ERRO: não foi possível salvar a diária do motoboy na nuvem. Nada foi confirmado.");
    } finally {
        finalizarOperacao(operacao, FIREBASE_AREAS.entregas);
    }

    if (salvo) alert("Fechamento do Motoboy salvo na nuvem com sucesso!");
}
window.renderizarMotoboys = function() {
    const grid = document.getElementById('gridMotoboys');
    const filtro = document.getElementById('filtroMotoHist');
    const painelResumo = document.getElementById('painelResumoMoto');
    if (!grid || !filtro || !painelResumo) return;

    const idFiltro = filtro.value; // Quem tá selecionado?

    grid.innerHTML = '';
    if(!window.db.entregas) window.db.entregas = [];

    const mapNomes = new Map();
    window.db.funcionarios.forEach(f => {
        if (f && f.id !== undefined) mapNomes.set(String(f.id), f.nome || 'Sem nome');
    });
    window.db.entregas.forEach(e => {
        if (e && e.idFunc !== undefined && !mapNomes.has(String(e.idFunc))) {
            mapNomes.set(String(e.idFunc), e.nomeFunc || 'Sem nome');
        }
    });

    const opcoes = ['<option value="">🏍️ Todos os Motoboys</option>'];
    mapNomes.forEach((nome, id) => {
        opcoes.push(`<option value="${id}" ${String(idFiltro) === String(id) ? 'selected' : ''}>${nome}</option>`);
    });
    filtro.innerHTML = opcoes.join('');

    // 2. Filtra a Lista (AGORA COM VISÃO VERDADEIRA)
    let lista = [...window.db.entregas];
    
    if (idFiltro) {
        // Descobre o nome do cara selecionado no filtro
        const op = filtro.querySelector(`option[value="${idFiltro}"]`);
        const nomeAlvo = op ? op.text.toLowerCase().trim() : "";
        
        // FILTRO DUPLO: Aceita se bater ID ou se bater NOME
        lista = lista.filter(e => {
            const idItem = String(e.idFunc || "");
            const nomeItem = String(e.nomeFunc || "").toLowerCase().trim();

            const bateuID = (idItem === String(idFiltro));
            // Verifica se o nome contém parte do nome alvo (ex: "Alex" acha "Alex da Silva")
            const bateuNome = (nomeAlvo !== "" && nomeItem.includes(nomeAlvo));

            return bateuID || bateuNome;
        });

        painelResumo.style.display = 'flex'; 
    } else {
        painelResumo.style.display = 'none'; 
    }

    // Ordena do mais recente para o antigo
    lista.sort((a,b) => new Date(b.data) - new Date(a.data));

    // 3. Calcula os Totais (Isso já estava certo, mas mantemos)
    const totalEntregas = lista.reduce((acc, curr) => acc + (parseInt(curr.totalEntregas) || 0), 0);
    const totalGrana = lista.reduce((acc, curr) => acc + (parseFloat(curr.valorTotal) || 0), 0);

    // Atualiza os números
    document.getElementById('sumEntregas').innerText = totalEntregas;
    document.getElementById('sumValorMoto').innerText = totalGrana.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});

    // 4. Renderiza os Cards
    if (lista.length === 0) {
        grid.innerHTML = '<p style="color:var(--text-faint); width:100%; text-align:center;">Nenhum registro encontrado para esse guerreiro.</p>'; 
        return; 
    }

    // Limita a 50 pra não travar
    const listaVisivel = lista.slice(0, 50);
    const cards = listaVisivel.map(item => {
        const badgeClass = item.turno === 'Noite' ? 'shift-noite' : 'shift-dia';
        const icone = item.turno === 'Noite' ? '🌙' : '☀️';

        return `
            <div class="moto-card">
                <div class="moto-info">
                    <h4>${item.nomeFunc} <span class="badge-shift ${badgeClass}">${icone} ${item.turno}</span></h4>
                    <small>📅 ${fmtData(item.data)}</small><br>
                    <small style="font-size:0.85rem">🔴 iFood: ${item.ifood} | 🟡 99: ${item.app99} | 🟢 Zap: ${item.zap}</small>
                </div>
                <div class="moto-values">
                    <div style="font-size:0.9rem; color:var(--text-sub);">Total: ${item.totalEntregas} entregas</div>
                    <div class="moto-total">${fmtMoeda(item.valorTotal)}</div>
                    <button class="btn-delete-pag" onclick="removerEntrega(${item.id})">🗑️</button>
                </div>
            </div>
        `;
    });
    grid.innerHTML = cards.join('');
}

window.removerEntrega = async function(id) {
    if(!checkPerm('moto')) return;

    if(confirm("Deseja apagar este lançamento?")) {
        const item = window.db.entregas.find(e => e.id === id);
        try {
            await deletarRegistro(FIREBASE_AREAS.entregas, id);
            if(item) registrarLog('Motoboy', `Removeu lançamento de ${item.nomeFunc}`);
            window.db.entregas = window.db.entregas.filter(e => e.id !== id);
            window.renderizarMotoboys();
            window.atualizarDashboard();
        } catch (erro) {
            console.error("Falha ao excluir diária de motoboy:", erro);
            alert("❌ ERRO: a diária não foi excluída da nuvem.");
        }
    }
}

// --- FOLHA DE PONTO ---
window.imprimirFolhaPonto = function(idFunc) {
    const func = window.db.funcionarios.find(f => f.id === idFunc);
    if(!func) return;

    const mesAno = prompt("Digite o Mês/Ano para a folha (ex: 01/2026):", new Date().toLocaleDateString('pt-BR', {month:'2-digit', year:'numeric'}));
    if(!mesAno) return;

    const [mes, ano] = mesAno.split('/');
    const diasNoMes = new Date(ano, mes, 0).getDate();
    const container = document.getElementById('tabela-ponto-container');
    
    let html = `<table class="tabela-ponto"><thead><tr><th>Dia</th><th>Semana</th><th>Status / Entrada - Saída</th><th>Assinatura</th></tr></thead><tbody>`;
    
    for(let i=1; i<=diasNoMes; i++) {
        const diaStr = i.toString().padStart(2, '0');
        const dataIso = `${ano}-${mes}-${diaStr}`;
        const dataObj = new Date(ano, mes-1, i);
        const diaSemana = dataObj.toLocaleDateString('pt-BR', {weekday: 'short'}).toUpperCase();
        
        let status = '';
        const listaDia = window.db.presencas[dataIso];
        if(listaDia) {
            const registro = listaDia.find(r => r.id === idFunc);
            if(registro) status = registro.status;
        }
        
        let statusShow = status ? `<b>${status.toUpperCase()}</b>` : '';
        if(diaSemana === 'DOM') statusShow = '<span style="color:var(--text-faint)">DOMINGO</span>';

        html += `<tr>
            <td width="50">${diaStr}/${mes}</td>
            <td width="50">${diaSemana}</td>
            <td>${statusShow}</td>
            <td></td>
        </tr>`;
    }
    html += `</tbody></table>`;

    document.getElementById('ponto-empresa').innerText = func.empresa;
    document.getElementById('ponto-nome').innerText = func.nome;
    document.getElementById('ponto-mes').innerText = mesAno;
    container.innerHTML = html;

    document.getElementById('area-ponto-print').style.display = 'flex';
}

// Vales lançados por outro sistema (ex.: Loja Nuvens) trazem o campo "origem".
function seloOrigem(pag) {
    if (!pag || !pag.origem) return '';
    return `<span class="selo-origem" title="Lançado automaticamente por ${escaparHtml(pag.origem)}">🛍️ ${escaparHtml(pag.origem)}</span>`;
}

// --- SISTEMA DE RECIBOS ---
window.gerarRecibo = function(idPagamento) {
    const pag = window.db.pagamentos.find(p => String(p.id) === String(idPagamento));
    if (!pag) return;
    const func = window.db.funcionarios.find(f => String(f.id) === String(pag.idFunc));
    
    document.getElementById('recibo-funcionario').innerText = pag.nomeFunc;
    document.getElementById('recibo-valor').innerText = pag.valor.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
    const tipoRecibo = pag.tipo === 'Vale' ? 'Adiantamento / Vale' : 'Pagamento de Salário';
    document.getElementById('recibo-tipo').innerText = pag.origem ? `${tipoRecibo} (compra na ${pag.origem})` : tipoRecibo;
    document.getElementById('recibo-desc').innerText = pag.desc || 'Sem observações';
    document.getElementById('recibo-data').innerText = new Date().toLocaleDateString('pt-BR');
    document.getElementById('recibo-empresa').innerText = func ? func.empresa : 'Empresa';
    
    document.getElementById('area-impressao').style.display = 'flex';
}

// --- SISTEMA DE LOGIN E PERMISSÕES ---
window.togglePermBoxes = function() {
    const isAdmin = document.getElementById('checkIsAdmin').checked;
    const area = document.getElementById('areaPermissoes');
    if(isAdmin) {
        area.style.display = 'none';
    } else {
        area.style.display = 'grid';
    }
}

window.abrirGestaoUsuarios = function() {
    if (!window.currentUser || window.currentUser.isAdmin !== true) {
        return alert('⛔ Apenas administradores autenticados podem gerenciar acessos.');
    }
    document.getElementById('modalUsers').style.display = 'flex';
    renderizarListaUsuarios();
    cancelarEdicaoUser();
}

window.renderizarListaUsuarios = function() {
    const lista = document.getElementById('listaUsuarios');
    lista.innerHTML = '';
    window.db.users.forEach((u, index) => {
        const badge = u.active === false
            ? '<span class="badge-mini badge-desativado">DESATIVADO</span>'
            : (u.isAdmin
                ? '<span class="badge-admin">ADMIN</span>'
                : '<span class="badge-mini badge-user">USER</span>');
        const btnEdit = `<button onclick="editarUsuario(${index})" class="btn-mini btn-mini-editar">✏️</button>`;
        const podeDesativar = u.active !== false && u.uid !== window.currentUser?.uid;
        const btnDisable = podeDesativar ? `<button onclick="removerUsuario(${index})" class="btn-mini btn-mini-desativar">⛔</button>` : '';

        lista.insertAdjacentHTML('beforeend', `<div class="user-list-item"><div><strong>${escaparHtml(u.user)}</strong> ${badge}<br><small>UID: ${escaparHtml(u.uid)}</small></div><div>${btnEdit}${btnDisable}</div></div>`);
    });
}

window.salvarUsuario = async function() {
    const user = document.getElementById('novoUser').value.toLowerCase().trim();
    const password = document.getElementById('novaSenha').value;
    const isAdmin = document.getElementById('checkIsAdmin').checked;
    const editIndex = document.getElementById('editUserIndex').value;

    if (!/^[a-z0-9._-]{3,40}$/.test(user)) return alert('Use de 3 a 40 caracteres: letras, números, ponto, hífen ou sublinhado.');
    if (editIndex === '' && password.length < 4) return alert('A senha precisa ter pelo menos 4 caracteres.');
    if (editIndex !== '' && password.length > 0 && password.length < 4) return alert('A nova senha precisa ter pelo menos 4 caracteres.');
    if(editIndex === "" && window.db.users.find(u => u.user === user)) return alert("Usuário já existe!");

    const perms = {
        func: document.getElementById('p_func').checked,
        pres: document.getElementById('p_pres').checked,
        fin: document.getElementById('p_fin').checked,
        moto: document.getElementById('p_moto').checked,
        boletos: document.getElementById('p_boletos').checked
    };

    if(editIndex !== "") {
        const userAntigo = window.db.users[editIndex];
        if (!userAntigo) return alert("Usuário não encontrado para edição.");

        const payload = {
            uid: userAntigo.uid,
            user,
            password,
            isAdmin,
            active: userAntigo.active !== false,
            perms
        };

        try {
            if (typeof window.atualizarUsuarioAuth !== 'function') throw new Error('Serviço administrativo indisponível.');
            const usuarioAtualizado = await window.atualizarUsuarioAuth(payload);
            window.db.users[editIndex] = usuarioAtualizado;
            alert("Usuário atualizado com sucesso!");
        } catch (erro) {
            console.error("Falha ao atualizar usuário:", erro);
            alert(`❌ ERRO: ${erro.message || 'o usuário não foi atualizado.'}`);
            return;
        }
    } else {
        const payload = {
            user,
            password,
            isAdmin,
            perms
        };

        try {
            if (typeof window.criarUsuarioAuth !== 'function') throw new Error('Serviço administrativo indisponível.');
            const novoUsuario = await window.criarUsuarioAuth(payload);
            upsertDbItem('users', novoUsuario);
            alert("Usuário criado!");
        } catch (erro) {
            console.error("Falha ao criar usuário:", erro);
            alert(`❌ ERRO: ${erro.message || 'o usuário não foi criado.'}`);
            return;
        }
    }

    cancelarEdicaoUser();
    renderizarListaUsuarios();
}

window.editarUsuario = function(index) {
    const u = window.db.users[index];
    document.getElementById('editUserIndex').value = index;
    document.getElementById('novoUser').value = u.user;
    document.getElementById('novaSenha').value = '';
    document.getElementById('checkIsAdmin').checked = u.isAdmin;
    
    if(u.perms) {
        document.getElementById('p_func').checked = u.perms.func;
        document.getElementById('p_pres').checked = u.perms.pres;
        document.getElementById('p_fin').checked = u.perms.fin;
        document.getElementById('p_moto').checked = u.perms.moto;
        document.getElementById('p_boletos').checked = u.perms.boletos; // <--- AQUI
    } else {
        document.querySelectorAll('.perm-box input').forEach(c => c.checked = false);
    }

    togglePermBoxes();

    document.getElementById('tituloFormUser').innerText = "✏️ Editando Usuário: " + u.user;
    document.getElementById('tituloFormUser').style.color = "var(--orange)";
    document.getElementById('btnSalvarUser').innerText = "💾 Salvar Alterações";
    document.getElementById('btnCancelarUser').style.display = "block";
}

window.cancelarEdicaoUser = function() {
    document.getElementById('editUserIndex').value = "";
    document.getElementById('novoUser').value = '';
    document.getElementById('novaSenha').value = '';
    document.getElementById('checkIsAdmin').checked = false;
    document.querySelectorAll('.perm-box input').forEach(c => c.checked = false);
    togglePermBoxes();

    document.getElementById('tituloFormUser').innerText = "Adicionar Novo Usuário";
    document.getElementById('tituloFormUser').style.color = "var(--text-main)";
    document.getElementById('btnSalvarUser').innerText = "+ Criar Usuário";
    document.getElementById('btnCancelarUser').style.display = "none";
}

window.removerUsuario = async function(index) {
    if(confirm("Tem certeza que deseja DESATIVAR este acesso? O histórico será preservado.")) {
        const u = window.db.users[index];
        if (!u) return;

        try {
            if (typeof window.desativarUsuarioAuth !== 'function') throw new Error('Serviço administrativo indisponível.');
            await window.desativarUsuarioAuth(u.uid);
            window.db.users[index] = { ...u, active: false };
        } catch (erro) {
            console.error("Falha ao excluir usuário:", erro);
            alert(`❌ ERRO: ${erro.message || 'o acesso não foi desativado.'}`);
            return;
        }

        renderizarListaUsuarios();

        if(document.getElementById('editUserIndex').value == index) {
            cancelarEdicaoUser();
        }
    }
}

window.mostrarErroLogin = function(mensagem = 'Usuário ou senha inválidos!') {
    const loginError = document.getElementById('loginError');
    if (!loginError) return;
    loginError.innerText = mensagem;
    loginError.style.display = 'block';
}

window.checkLogin = async function() {
    const inputUser = document.getElementById('loginUser').value.toLowerCase().trim();
    const inputPass = document.getElementById('loginPass').value;
    const botao = document.getElementById('btnLogin');
    if (!inputUser || !inputPass) return window.mostrarErroLogin('Preencha usuário e senha.');

    const textoOriginal = botao ? botao.innerText : '';
    if (botao) {
        botao.disabled = true;
        botao.innerText = 'Entrando...';
    }

    try {
        if (typeof window.entrarComFirebase !== 'function') throw new Error('Serviço de autenticação indisponível.');
        await window.entrarComFirebase(inputUser, inputPass);
        const loginError = document.getElementById('loginError');
        if (loginError) loginError.style.display = 'none';
    } catch (erro) {
        console.error('Falha no login autenticado:', erro);
        window.mostrarErroLogin('Usuário ou senha inválidos!');
    } finally {
        if (botao) {
            botao.disabled = false;
            botao.innerText = textoOriginal;
        }
    }
}

window.aplicarSessaoAutenticada = function(usuario) {
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('loginPass').value = '';

    const badge = document.getElementById('user-badge');
    const btnSeguranca = document.getElementById('btnSeguranca');
    const btnGestaoUsuarios = document.getElementById('btnGestaoUsuarios');
    const btnBoletos = document.getElementById('btnMenuBoletos');
    const btnSair = document.getElementById('btnSair');

    if (usuario.isAdmin === true) {
        badge.innerHTML = `👑 ${escaparHtml(usuario.user).toUpperCase()} (ADMIN)`;
        badge.style.color = 'var(--gold-text)';
        btnSeguranca.style.display = 'flex';
        btnGestaoUsuarios.style.display = 'flex';
        btnBoletos.style.display = 'flex';
        document.getElementById('btnLucro').style.display = 'flex';
        if (document.getElementById('btnJuntarCadastros')) document.getElementById('btnJuntarCadastros').style.display = 'inline-block';
    } else {
        badge.innerHTML = `👤 ${escaparHtml(usuario.user).toUpperCase()}`;
        badge.style.color = 'white';
        btnSeguranca.style.display = 'none';
        btnGestaoUsuarios.style.display = 'none';
        btnBoletos.style.display = usuario.perms && usuario.perms.boletos ? 'flex' : 'none';
        document.getElementById('btnLucro').style.display = 'none';
        if (document.getElementById('btnJuntarCadastros')) document.getElementById('btnJuntarCadastros').style.display = 'none';
    }
    btnSair.style.display = 'flex';

    if (typeof window.renderizarTudo === 'function') window.renderizarTudo();
}

window.aplicarSessaoDesconectada = function() {
    window.currentUser = null;
    window.db = normalizarDbState();
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('user-badge').innerText = 'Visitante';
    document.getElementById('btnSeguranca').style.display = 'none';
    document.getElementById('btnGestaoUsuarios').style.display = 'none';
    document.getElementById('btnLucro').style.display = 'none';
    if (document.getElementById('btnJuntarCadastros')) document.getElementById('btnJuntarCadastros').style.display = 'none';
    document.getElementById('btnSair').style.display = 'none';
    document.getElementById('modalUsers').style.display = 'none';
    if (typeof window.renderizarTudo === 'function') window.renderizarTudo();
}

window.sairDoSistema = async function() {
    if (typeof window.sairFirebase !== 'function') return;
    try {
        await window.sairFirebase();
    } catch (erro) {
        console.error('Falha ao encerrar a sessão:', erro);
        alert('Não foi possível encerrar a sessão. Tente novamente.');
    }
}

// --- GARANTIR QUE ABRE NA SEGUNDA-FEIRA ---
window.onload = () => {
    // Define as datas dos formulários para hoje
    const hojeIso = hojeLocalIso();
    if(document.getElementById('dataPresenca')) document.getElementById('dataPresenca').value = hojeIso;
    if(document.getElementById('dataPagamento')) document.getElementById('dataPagamento').value = hojeIso;
    if(document.getElementById('dataComissao')) document.getElementById('dataComissao').value = hojeIso;
    if(document.getElementById('dataDespesa')) document.getElementById('dataDespesa').value = hojeIso;
    if(document.getElementById('dataMoto')) document.getElementById('dataMoto').value = hojeIso;

    // --- AQUI ESTÁ A MÁGICA ---
    // Assim que a tela carrega, ele já define o filtro para a Segunda-feira atual.
    // Isso impede que apareçam contas da semana passada.
    window.definirInicioSemana();
    if(window.atualizarPreviewComissao) window.atualizarPreviewComissao();
};

const fmtMoeda = (v) => v.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
const fmtData = (d) => { if(!d) return '-'; return new Date(d).toLocaleDateString('pt-BR', {timeZone: 'UTC'}); };
const fmtDataSimples = (d) => { if(!d) return '--/--/--'; const [ano, mes, dia] = d.split('-'); return `${dia}/${mes}/${ano}`; };

const STATUS_FUNCIONARIO_ATIVO = 'Ativo';
const STATUS_FUNCIONARIO_INATIVO = 'Inativo / Demitido';

// Data de hoje no relógio de quem usa (toISOString é o horário de Londres e vira o dia às 21h).
function hojeLocalIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function obterStatusFuncionario(funcionario) {
    if (!funcionario || !funcionario.statusFuncionario) return STATUS_FUNCIONARIO_ATIVO;
    return funcionario.statusFuncionario;
}

function funcionarioEstaAtivo(funcionario) {
    return obterStatusFuncionario(funcionario) === STATUS_FUNCIONARIO_ATIVO;
}

function obterFuncionariosOrdenados(lista = window.db.funcionarios || []) {
    return [...lista].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
}

function obterFuncionariosAtivosOrdenados() {
    return obterFuncionariosOrdenados((window.db.funcionarios || []).filter(funcionarioEstaAtivo));
}

function obterTaxaComissaoSelecionada() {
    const select = document.getElementById('percentualComissao');
    const taxa = parseFloat(select ? select.value : '0.07');
    return Number.isNaN(taxa) ? 0.07 : taxa;
}

function formatarTaxaComissao(taxa) {
    return `${(taxa * 100).toFixed(0)}%`;
}

function obterTaxaComissaoRegistro(registro) {
    const obs = registro && registro.obs ? String(registro.obs) : '';
    const match = obs.match(/(\d+(?:[.,]\d+)?)%/);
    if (!match) return 0.07;
    const taxa = parseFloat(match[1].replace(',', '.')) / 100;
    return Number.isNaN(taxa) ? 0.07 : taxa;
}

function atualizarLabelFuncionarioPagamento(idSelecionado = '') {
    const label = document.getElementById('customSelectLabel');
    if (!label) return;

    const funcionario = (window.db.funcionarios || []).find(f => String(f.id) === String(idSelecionado) && funcionarioEstaAtivo(f));
    label.innerHTML = funcionario ? `✅ ${funcionario.nome}` : '🔍 Selecione um funcionário...';
}

function atualizarSelectMotoboyOperacional() {
    const select = document.getElementById('selMotoId');
    if (!select) return;

    const selecionadoAtual = select.value;
    const funcionariosAtivos = obterFuncionariosAtivosOrdenados();

    select.innerHTML = '<option value="">Selecione...</option>';
    funcionariosAtivos.forEach(f => {
        select.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`);
    });

    select.value = funcionariosAtivos.some(f => String(f.id) === String(selecionadoAtual))
        ? String(selecionadoAtual)
        : '';
}

window.renderizarTudo = function() {
    if (window.atualizarInterface) window.atualizarInterface();
    if (window.atualizarDashboard) window.atualizarDashboard();
    if (window.renderizarExtras && document.querySelector('.section.active')?.id === 'extras') window.renderizarExtras();
    if (window.renderizarBoletos && document.querySelector('.section.active')?.id === 'boletos') window.renderizarBoletos();
    if (window.renderizarMotoboys && document.querySelector('.section.active')?.id === 'motoboys') window.renderizarMotoboys();
    if (window.atualizarPainelPagamentos && document.querySelector('.section.active')?.id === 'pagamentos') window.atualizarPainelPagamentos();
    if (window.renderizarAudit && document.querySelector('.section.active')?.id === 'seguranca') window.renderizarAudit();
    if (window.atualizarPrevisao && document.querySelector('.section.active')?.id === 'previsao') window.atualizarPrevisao();
};

window.tentarLogin = window.checkLogin;


window.copiarTexto = function(texto) { const el = document.createElement('textarea'); el.value = texto; document.body.appendChild(el); el.select(); document.execCommand('copy'); document.body.removeChild(el); alert('Chave Pix copiada!'); }
window.toggleTipoPagamento = function() {
    const tipoPrincipal = document.getElementById('fTipoPrincipal').value;
    const divFrequencia = document.getElementById('divFrequencia');
    const divPassagem = document.getElementById('divPassagem');
    const lblSalario = document.getElementById('lblSalario');
    if(tipoPrincipal === 'Mensalista') { divFrequencia.style.display = 'flex'; divPassagem.style.display = 'flex'; lblSalario.innerText = "Salário Base Mensal (R$) *"; } else { divFrequencia.style.display = 'none'; divPassagem.style.display = 'none'; lblSalario.innerText = "Valor da Diária (R$) *"; }
}
window.processarFormularioFuncionario = async function() {
    if(!checkPerm('func')) return; 

    const nome = document.getElementById('fNome').value;
    const empresa = document.getElementById('fEmpresa').value;
    const tipoPrincipal = document.getElementById('fTipoPrincipal').value;
    let tipoFinal = (tipoPrincipal === 'Diaria') ? 'Diaria' : document.getElementById('fFrequencia').value;
    const cargo = document.getElementById('fCargo').value;
    const salario = parseFloat(document.getElementById('fSalario').value);
    const passagemInput = document.getElementById('fPassagem').value;
    const passagem = (tipoFinal !== 'Diaria' && passagemInput) ? parseFloat(passagemInput) : 0;
    const pix = document.getElementById('fPix').value;
    const cpf = document.getElementById('fCpf').value;
    const tel = document.getElementById('fTel').value;
    const nasc = document.getElementById('fNasc').value;
    const entrada = document.getElementById('fEntrada').value;
    const statusFuncionario = document.getElementById('fStatusFuncionario').value || STATUS_FUNCIONARIO_ATIVO;
    const end = document.getElementById('fEnd').value;
    // Outras lojas onde a pessoa também vende (o salário continua na empresa de origem).
    const lojasVenda = window.lerLojasVendaDoFormulario ? window.lerLojasVendaDoFormulario(empresa) : [];

    if (!nome || !cargo || !empresa || isNaN(salario)) return alert("Preencha os campos obrigatórios!");
    if (tipoFinal !== 'Diaria' && isNaN(passagem)) return alert("Preencha o valor da passagem!");

    if (editingId !== null) {
        if(!confirm(`Salvar alterações para ${nome}?`)) return;

        const index = window.db.funcionarios.findIndex(f => f.id === editingId);
        if (index !== -1) {
            const funcAtualizado = {
                id: editingId,
                nome,
                empresa,
                tipo: tipoFinal,
                cargo,
                salario,
                passagem,
                pix,
                cpf,
                tel,
                nasc,
                entrada,
                statusFuncionario,
                end,
                lojasVenda
            };
            // Marcas de cadastro juntado não se perdem ao editar.
            const anterior = window.db.funcionarios[index];
            // Salário novo vale deste mês em diante; os meses passados continuam com o antigo.
            const historico = window.SaldoMes.historicoAoEditar(anterior, funcAtualizado, hojeLocalIso());
            if (historico.length) funcAtualizado.historicoSalario = historico;
            ['juntadoEm', 'juntadoNome', 'juntadoData', 'saldoAbertura'].forEach(campo => { if (anterior[campo]) funcAtualizado[campo] = anterior[campo]; });

            try {
                await salvarRegistro(FIREBASE_AREAS.funcionarios, funcAtualizado.id, funcAtualizado);
                window.db.funcionarios[index] = funcAtualizado;
                registrarLog('Funcionario', `Editou funcionário ${nome}`);
                alert("Atualizado!");
                window.cancelarEdicao();
            } catch (erro) {
                console.error("Falha ao atualizar funcionário:", erro);
                alert("❌ ERRO: o funcionário não foi atualizado na nuvem.");
                return;
            }
        }
    } else {
        const novoFunc = {
            id: Date.now(),
            nome,
            empresa,
            tipo: tipoFinal,
            cargo,
            salario,
            passagem,
            pix,
            cpf,
            tel,
            nasc,
            entrada,
            statusFuncionario,
            end,
            lojasVenda
        };

        try {
            await salvarRegistro(FIREBASE_AREAS.funcionarios, novoFunc.id, novoFunc);
            window.db.funcionarios.push(novoFunc);
            registrarLog('Funcionario', `Cadastrou funcionário ${nome}`);
            alert("Cadastrado!");
        } catch (erro) {
            console.error("Falha ao cadastrar funcionário:", erro);
            alert("❌ ERRO: o funcionário não foi salvo na nuvem.");
            return;
        }
        document.querySelectorAll('#funcionarios input:not([type=checkbox])').forEach(input => input.value = '');
        document.getElementById('fStatusFuncionario').value = STATUS_FUNCIONARIO_ATIVO;
        if (window.preencherLojasVenda) window.preencherLojasVenda(null);
    }
}
window.prepararEdicao = function(id) {
    if(!checkPerm('func')) return; 

    const func = window.db.funcionarios.find(f => f.id === id);
    if (!func) return;
    document.getElementById('fNome').value = func.nome;
    document.getElementById('fEmpresa').value = func.empresa;
    if (func.tipo === 'Diaria') { document.getElementById('fTipoPrincipal').value = 'Diaria'; } else { document.getElementById('fTipoPrincipal').value = 'Mensalista'; document.getElementById('fFrequencia').value = func.tipo || 'Mensal'; }
    toggleTipoPagamento();
    document.getElementById('fCargo').value = func.cargo;
    document.getElementById('fSalario').value = func.salario;
    document.getElementById('fPassagem').value = func.passagem || '';
    document.getElementById('fPix').value = func.pix || '';
    document.getElementById('fCpf').value = func.cpf || '';
    document.getElementById('fTel').value = func.tel || '';
    document.getElementById('fNasc').value = func.nasc || '';
    document.getElementById('fEntrada').value = func.entrada || '';
    document.getElementById('fStatusFuncionario').value = obterStatusFuncionario(func);
    document.getElementById('fEnd').value = func.end || '';
    if (window.preencherLojasVenda) window.preencherLojasVenda(func);
    editingId = id;
    document.getElementById('tituloFormFunc').innerText = "✏️ Editando Funcionário";
    document.getElementById('tituloFormFunc').style.color = "var(--blue)";
    document.getElementById('btnSalvarFunc').innerText = "💾 Salvar Alterações";
    document.getElementById('btnCancelarEdit').style.display = "block";
    document.getElementById('formFuncionarioCard').scrollIntoView({ behavior: 'smooth' });
}
window.cancelarEdicao = function() {
    editingId = null;
    document.querySelectorAll('#funcionarios input:not([type=checkbox])').forEach(input => input.value = '');
    if (window.preencherLojasVenda) window.preencherLojasVenda(null);
    document.getElementById('fTipoPrincipal').value = 'Mensalista';
    document.getElementById('fStatusFuncionario').value = STATUS_FUNCIONARIO_ATIVO;
    toggleTipoPagamento();
    document.getElementById('tituloFormFunc').innerText = "Cadastrar Novo Funcionário";
    document.getElementById('tituloFormFunc').style.color = "var(--text-main)";
    document.getElementById('btnSalvarFunc').innerText = "+ Cadastrar Funcionário";
    document.getElementById('btnCancelarEdit').style.display = "none";
}
window.removerFuncionario = async function(id) {
    if(!checkPerm('func')) return;

    if(confirm("ATENÇÃO: Deseja realmente excluir este funcionário?")) {
        const f = window.db.funcionarios.find(f => f.id === id);
        try {
            await deletarRegistro(FIREBASE_AREAS.funcionarios, id);
            if(f) registrarLog('Funcionario', `Excluiu funcionário ${f.nome}`);
            window.db.funcionarios = window.db.funcionarios.filter(f => f.id !== id);

            if (editingId === id) window.cancelarEdicao();
        } catch (erro) {
            console.error("Falha ao excluir funcionário:", erro);
            alert("❌ ERRO: o funcionário não foi excluído da nuvem.");
            return;
        }
    }
}
window.alterarStatusFuncionario = async function(id, novoStatus) {
    if(!checkPerm('func')) return;

    const index = window.db.funcionarios.findIndex(f => String(f.id) === String(id));
    if (index === -1) return alert("Funcionário não encontrado!");

    const funcionario = window.db.funcionarios[index];
    const statusAtual = obterStatusFuncionario(funcionario);
    if (statusAtual === novoStatus) return;

    const acaoVerbo = novoStatus === STATUS_FUNCIONARIO_ATIVO ? 'reativar' : 'inativar';
    if (!confirm(`Deseja ${acaoVerbo} ${funcionario.nome}?`)) return;

    const funcionarioAtualizado = { ...funcionario, statusFuncionario: novoStatus };

    try {
        await salvarRegistro(FIREBASE_AREAS.funcionarios, funcionarioAtualizado.id, funcionarioAtualizado);
        window.db.funcionarios[index] = funcionarioAtualizado;
        registrarLog('Funcionario', `${novoStatus === STATUS_FUNCIONARIO_ATIVO ? 'Reativou' : 'Inativou'} funcionário ${funcionario.nome}`);

        if (editingId === funcionario.id) {
            document.getElementById('fStatusFuncionario').value = novoStatus;
        }

        window.renderizarTudo();
    } catch (erro) {
        console.error("Falha ao alterar status do funcionário:", erro);
        alert("❌ ERRO: o status do funcionário não foi salvo na nuvem.");
    }
}
// Função para mudar a cor do cartão dinamicamente
window.atualizarCorCard = function(selectElement) { 
    const card = selectElement.closest('.presenca-card'); 
    const valor = selectElement.value;
    
    // Remove todas as classes de cor antigas para não bugar
    card.classList.remove('card-Presente', 'card-Atrasado', 'card-Falta', 'card-Atestado', 'card-Folga', 'card-Pendente');
    
    // Adiciona a nova classe (se tiver valor, põe a cor; se não, põe cinza)
    if(valor) {
        card.classList.add(`card-${valor}`);
    } else {
        card.classList.add('card-Pendente');
    }
}

// Função Principal de Carregar a Lista
// --- FUNÇÃO CORRIGIDA E ÚNICA: CARREGAR LISTA ---
window.carregarListaPresenca = function() {
    const data = document.getElementById('dataPresenca').value;
    const filtroEmpresa = document.getElementById('filtroEmpresaPresenca').value;
    
    if(!data) return alert("Selecione uma data");
    
    const grid = document.getElementById('gridCards');
    grid.innerHTML = '';
    
    // 1. MOSTRA A ÁREA
    document.getElementById('areaPresenca').style.display = 'block';
    
    // 2. MOSTRA O BOTÃO NO TOPO (A linha mágica que faltava na segunda versão)
    const btnTopo = document.getElementById('btnSalvarTopo');
    if(btnTopo) btnTopo.style.display = 'block';
    
    const registroDia = window.db.presencas[data] || [];
    
    // Filtra e Ordena os funcionários
    const funcionariosFiltrados = window.db.funcionarios
        .filter(f => { if (!filtroEmpresa) return true; return f.empresa === filtroEmpresa; })
        .sort((a, b) => a.nome.localeCompare(b.nome)); 
    
    funcionariosFiltrados.forEach(f => {
        const saved = registroDia.find(r => String(r.id) === String(f.id));
        
        // --- LÓGICA DO STATUS ---
        const status = saved ? saved.status : ''; 
        const obs = saved ? saved.obs : '';
        
        // Define a classe da cor (se for vazio, fica cinza/pendente)
        const cardClass = status ? `card-${status}` : 'card-Pendente';

        let tagClass = 'tag-mensal'; let tagText = 'MENSAL';
        if(f.tipo === 'Quinzenal') { tagClass = 'tag-quinzenal'; tagText = 'QUINZENAL'; }
        else if(f.tipo === 'Semanal') { tagClass = 'tag-semanal'; tagText = 'SEMANAL'; }
        else if(f.tipo === 'Diaria') { tagClass = 'tag-diaria'; tagText = `DIÁRIA: ${fmtMoeda(f.salario)}`; }
        
        const tipoBadge = `<span class="tag-tipo ${tagClass}">${tagText}</span>`;
        const card = document.createElement('div');
        
        // Adiciona a classe visual correta
        card.className = `presenca-card ${cardClass}`;
        card.setAttribute('data-id', f.id);
        
        // Monta o HTML do Card com o Select
        card.innerHTML = `
            <div>
                <h4>${f.nome} ${tipoBadge}</h4>
                <span style="font-size:0.8rem; color:var(--accent); font-weight:bold;">🏢 ${f.empresa || '-'}</span>
            </div>
            <select class="status-presenca" onchange="atualizarCorCard(this)" style="margin-top:10px;">
                <option value="" disabled ${status === '' ? 'selected' : ''}>❓ Selecione a opção...</option>
                <option value="Presente" ${status === 'Presente' ? 'selected' : ''}>✅ Presente</option>
                <option value="Atrasado" ${status === 'Atrasado' ? 'selected' : ''}>⚠️ Atrasado</option>
                <option value="Falta" ${status === 'Falta' ? 'selected' : ''}>❌ Falta</option>
                <option value="Atestado" ${status === 'Atestado' ? 'selected' : ''}>🔵 Atestado</option>
                <option value="Folga" ${status === 'Folga' ? 'selected' : ''}>🟢 Folga</option>
            </select>
            <input type="text" class="obs-presenca" value="${obs}" placeholder="Observação (opcional)">
        `;
        grid.appendChild(card);
    });
}
window.lancarComissao = async function() {
    if(!checkPerm('fin')) return; 

    const idFunc = document.getElementById('selVendedorExtra').value;
    const data = document.getElementById('dataComissao').value;
    const valorVendas = parseFloat(document.getElementById('valorVendasInput').value);
    const taxa = obterTaxaComissaoSelecionada();
    // Quem vende em mais de uma loja: a loja da venda e, se for o caso, uma diária recebida na outra loja.
    const ehDiariaOutraLoja = document.getElementById('tipoLancComissao')?.value === 'Diaria'
        && document.getElementById('divTipoLancComissao')?.style.display !== 'none';
    
    if(!idFunc || !data || isNaN(valorVendas) || valorVendas <= 0) return alert(ehDiariaOutraLoja ? "Preencha o Vendedor, a Data e o Valor da diária!" : "Preencha o Vendedor, Data e Valor das Vendas!");

    const valorComissao = ehDiariaOutraLoja ? valorVendas : valorVendas * taxa;
    const taxaTexto = formatarTaxaComissao(taxa);

    const func = window.db.funcionarios.find(f => f.id == idFunc);
    if(!func) return alert("Funcionário não encontrado!");
    if(!funcionarioEstaAtivo(func)) return alert("Não é possível lançar comissão para funcionário inativo.");

    const novoExtra = { 
        id: Date.now(), 
        tipo: 'Comissao', 
        categoria: 'Vendas', 
        idFunc: String(idFunc), 
        beneficiario: func.nome, 
        valor: valorComissao, 
        data: data, 
        obs: `${taxaTexto} sobre ${fmtMoeda(valorVendas)}`
    };
    if (window.DuasLojas && window.DuasLojas.vendeEmMaisDeUma(func)) {
        const lojaVenda = document.getElementById('lojaVendaComissao')?.value || func.empresa;
        if (ehDiariaOutraLoja && lojaVenda === func.empresa) return alert("Diária em outra loja: escolha a loja onde ele trabalhou, diferente da loja de origem.");
        novoExtra.lojaVenda = lojaVenda;
        if (ehDiariaOutraLoja) {
            novoExtra.categoria = window.DuasLojas.CATEGORIA_DIARIA;
            novoExtra.obs = `Diária em ${lojaVenda}`;
        } else {
            novoExtra.obs += ` (vendas em ${lojaVenda})`;
        }
    }

    try {
        await salvarRegistro(FIREBASE_AREAS.extras, novoExtra.id, novoExtra);
        // A nuvem pode ter devolvido o lançamento antes: não repete na lista.
        if (!window.db.extras.some(x => String(x.id) === String(novoExtra.id))) window.db.extras.push(novoExtra);
        if (ehDiariaOutraLoja) {
            registrarLog('Financeiro', `Lançou diária de ${fmtMoeda(valorComissao)} em ${novoExtra.lojaVenda} para ${func.nome}`);
            alert(`Diária de ${fmtMoeda(valorComissao)} em ${novoExtra.lojaVenda} lançada!`);
        } else {
            registrarLog('Financeiro', `Lançou comissão de ${fmtMoeda(valorComissao)} (${taxaTexto}) para ${func.nome}${novoExtra.lojaVenda ? ` (vendas em ${novoExtra.lojaVenda})` : ''}`);
            alert(`Comissão de ${fmtMoeda(valorComissao)} (${taxaTexto}) lançada!`);
        }
    } catch (erro) {
        console.error("Falha ao salvar comissão:", erro);
        alert("❌ ERRO: a comissão não foi salva na nuvem.");
        return;
    }
    
    document.getElementById('valorVendasInput').value = '';
    window.atualizarPreviewComissao();
    
    window.renderizarExtras();
}
// --- PREVIEW DA COMISSÃO CONFIGURÁVEL ---
window.atualizarPreviewComissao = function() {
    const valorVendas = parseFloat(document.getElementById('valorVendasInput').value) || 0;
    const taxa = obterTaxaComissaoSelecionada();
    const comissao = valorVendas * taxa;
    const porcentagemTexto = formatarTaxaComissao(taxa);

    const texto = document.getElementById('previewComissaoTexto');
    const el = document.getElementById('previewComissaoValor');
    const diariaOutraLoja = document.getElementById('tipoLancComissao')?.value === 'Diaria' && document.getElementById('divTipoLancComissao')?.style.display !== 'none';
    if (diariaOutraLoja) {
        if(texto) texto.innerText = 'Diária (entra na folha):';
        el.innerText = valorVendas.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
        el.style.color = "";
        return;
    }
    if(texto) texto.innerText = `Comissão (${porcentagemTexto}):`;
    el.innerText = `${comissao.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'})} (${porcentagemTexto})`;
    el.style.color = "";
}
window.lancarDespesa = async function() {
    if(!checkPerm('fin')) return; 

    const tipo = document.getElementById('tipoDespesa').value;
    const data = document.getElementById('dataDespesa').value;
    const valorInput = document.getElementById('valorDespesa').value;
    const obs = document.getElementById('obsDespesa').value;

    if(!data || !valorInput) return alert("Preencha a Data e o Valor da despesa!");

    const valor = parseFloat(valorInput);

    const novoExtra = {
        id: Date.now(),
        tipo: 'Despesa',
        categoria: 'Saída',
        idFunc: 'LOJA',
        beneficiario: tipo,
        valor: valor,
        data: data,
        obs: obs,
        // Loja da despesa, para o Lucro do mês. Em branco fica "Sem loja".
        empresa: document.getElementById('empresaDespesa').value
    };

    try {
        await salvarRegistro(FIREBASE_AREAS.extras, novoExtra.id, novoExtra);
        window.db.extras.push(novoExtra);
        registrarLog('Financeiro', `Lançou despesa: ${tipo} - ${fmtMoeda(valor)}`);
        alert("Despesa Registrada com Sucesso!");
    } catch (erro) {
        console.error("Falha ao salvar despesa:", erro);
        alert("❌ ERRO: a despesa não foi salva na nuvem.");
        return;
    }

    document.getElementById('valorDespesa').value = '';
    document.getElementById('obsDespesa').value = '';

    window.renderizarExtras();
    window.atualizarDashboard();
}
window.removerExtra = async function(id) {
    if(!checkPerm('fin')) return;

    if(confirm("Deseja apagar este lançamento?")) {
        const item = window.db.extras.find(e => e.id === id);
        try {
            await deletarRegistro(FIREBASE_AREAS.extras, id);
            if(item) registrarLog('Financeiro', `Removeu ${item.tipo} de ${item.beneficiario}`);
            window.db.extras = window.db.extras.filter(e => e.id !== id);
            window.renderizarExtras();
            window.atualizarDashboard();
        } catch (erro) {
            console.error("Falha ao excluir extra:", erro);
            alert("❌ ERRO: o lançamento não foi excluído da nuvem.");
        }
    }
}
window.renderizarExtras = function() {
    const grid = document.getElementById('gridExtras');
    const filtroId = document.getElementById('filtroExtras').value;
    grid.innerHTML = '';
    
    let lista = [...window.db.extras];
    
    // Filtra primeiro
    if (filtroId) {
        const nomeFunc = window.db.funcionarios.find(f => f.id == filtroId)?.nome;
        lista = lista.filter(item => { 
            if (filtroId === 'DESPESAS') return item.tipo === 'Despesa'; 
            const matchId = String(item.idFunc) === String(filtroId); 
            const matchNome = item.beneficiario === nomeFunc && item.tipo === 'Comissao'; 
            return matchId || matchNome; 
        });
    }
    
    lista.sort((a,b) => new Date(b.data) - new Date(a.data));

    if (lista.length === 0) { grid.innerHTML = '<p style="color:var(--text-faint); width:100%; text-align:center;">Nenhum registro encontrado.</p>'; return; }

    // OTIMIZAÇÃO: Limita a visualização a 50 itens
    const listaVisivel = lista.slice(0, 50);

    listaVisivel.forEach(item => {
        const cor = item.tipo === 'Comissao' ? 'extra-comissao' : 'extra-despesa';
        const tituloCor = item.tipo === 'Comissao' ? 'txt-purple' : 'txt-orange';
        const html = `<div class="extra-card ${cor}"><div class="extra-info"><h4 class="${tituloCor}">${item.categoria === 'Diaria' ? 'Diária' : item.categoria} - ${item.beneficiario}${item.tipo === 'Comissao' && item.lojaVenda ? ` <span class="selo-origem">🏢 ${escaparHtml(item.lojaVenda)}</span>` : ''}</h4><span>📅 ${fmtData(item.data)} | ${item.obs}</span></div><div class="extra-val ${tituloCor}">${fmtMoeda(item.valor)}</div><button class="btn-delete-pag" onclick="removerExtra(${item.id})">🗑️</button></div>`;
        grid.insertAdjacentHTML('beforeend', html);
    });
}

window.definirInicioSemana = function() {
    const hoje = new Date();
    const diaSemana = hoje.getDay(); // 0 (Dom) a 6 (Sab)
    
    // Calcula quantos dias voltar para chegar à última segunda-feira
    // Se for Domingo (0), volta 6. Se for Segunda (1), volta 0.
    const diasParaVoltar = diaSemana === 0 ? 6 : (diaSemana - 1);
    
    const segunda = new Date(hoje);
    segunda.setDate(hoje.getDate() - diasParaVoltar);
    
    // Formata manualmente para YYYY-MM-DD para não ter erro de fuso
    const ano = segunda.getFullYear();
    const mes = String(segunda.getMonth() + 1).padStart(2, '0');
    const dia = String(segunda.getDate()).padStart(2, '0');
    
    const inputData = document.getElementById('dataInicioCiclo');
    if (inputData) {
        inputData.value = `${ano}-${mes}-${dia}`;
        window.atualizarPrevisao(); // Recalcula a tela
    }
}
window.calcularSaldoGlobal = function(f, dataRefStr) {
    // Se não passar data, usa Hoje
    if (!dataRefStr) dataRefStr = new Date().toISOString().split('T')[0];

    let totalGanhos = 0;
    let totalPagos = 0;

    // 1. Soma Histórico de Pagamentos (Apenas o que foi pago ATÉ a data selecionada)
    window.db.pagamentos.forEach(p => {
        if (p.idFunc == f.id && p.data <= dataRefStr && pagamentoDescontaSaldo(p)) {
            totalPagos += p.valor;
        }
    });

    // 2. Soma Histórico de Extras (Apenas ATÉ a data selecionada)
    window.db.extras.forEach(e => {
        if ((String(e.idFunc) === String(f.id) || e.beneficiario === f.nome) && e.data <= dataRefStr) {
            totalGanhos += e.valor;
        }
    });

    // --- CÁLCULO INTELIGENTE (BASEADO NA DATA ESCOLHIDA) ---
    // Define o "Mês Atual" baseado na data do formulário, não no dia de hoje
    const mesAtualStr = dataRefStr.slice(0, 7); // Ex: "2026-01"
    
    let semanasPassadasContadas = new Set();
    let mesesPassadosContados = new Set();

    Object.keys(window.db.presencas).forEach(diaStr => {
        // Só olha presenças até a data selecionada
        if (diaStr <= dataRefStr) {
            const registro = window.db.presencas[diaStr].find(r => r.id == f.id);
            
            if (registro && ['Presente', 'Atrasado'].includes(registro.status)) {
                const mesRegistro = diaStr.slice(0, 7);
                
                // A. PASSAGEM (Sempre soma)
                if (f.tipo !== 'Diaria') {
                    totalGanhos += (f.passagem || 0);
                }

                // B. DIARISTA (Soma o dia)
                if (f.tipo === 'Diaria') {
                    totalGanhos += f.salario;
                }

                // C. RASTREAR PASSADO (Se a presença for de um mês ANTERIOR ao selecionado)
                if (mesRegistro < mesAtualStr) {
                    if (f.tipo === 'Semanal') {
                        const diaDoMes = parseInt(diaStr.split('-')[2]);
                        const numSemana = Math.ceil(diaDoMes / 7); 
                        semanasPassadasContadas.add(`${mesRegistro}-W${numSemana}`);
                    } else {
                        mesesPassadosContados.add(mesRegistro);
                    }
                }
            }
        }
    });

    // 3. APLICAR SALÁRIOS
    if (f.tipo !== 'Diaria') {
        
        // A. Passado: Cobra semanas/meses fechados anteriores à data escolhida
        if (f.tipo === 'Semanal') {
            const qtdSemanas = semanasPassadasContadas.size;
            totalGanhos += qtdSemanas * (f.salario * 0.25);
        } else {
            mesesPassadosContados.forEach(() => {
                totalGanhos += f.salario;
            });
        }

        // B. Mês "Atual" (Da data selecionada): Usa a regra do calendário
        // Aqui ele vai ver se é dia 1, dia 8 ou dia 15 DA DATA QUE ESCOLHESTE
        totalGanhos += window.calcularTetoLiberado(f, dataRefStr);
    }

    return totalGanhos - totalPagos;
};
// 2. Atualiza a Tela (Mostra a Semana + Pendências Antigas)
// ============================================================
// === MÓDULO DE PAGAMENTOS (RESTAURADO - LÓGICA MENSAL) ===
// ============================================================

// 1. Regra de Liberação (Semanal/Quinzenal/Mensal)
// --- NOVA LÓGICA: ATUALIZAÇÃO ÀS SEGUNDAS-FEIRAS ---
window.calcularTetoLiberado = function(func, dataStr) {
    // Antes do mês de entrada não há salário; nos meses passados vale o salário da época.
    if (window.SaldoMes.antesDaEntrada(func, dataStr)) return 0;
    func = window.SaldoMes.vigente(func, dataStr);
    if (func.tipo === 'Mensal') return func.salario; 
    if (func.tipo === 'Diaria') return 0; 
    
    // QUINZENAL (Dia 1 e Dia 16)
    if (func.tipo === 'Quinzenal') { 
        const dia = parseInt(dataStr.split('-')[2]);
        if (dia <= 15) return func.salario / 2; 
        return func.salario; 
    }
    
    // --- CORREÇÃO SEMANAL (TRAVADO ATÉ SEGUNDA) ---
    if (func.tipo === 'Semanal') { 
        const dataAtual = new Date(dataStr + 'T12:00:00');
        const ano = dataAtual.getFullYear();
        const mes = dataAtual.getMonth(); 
        const diaAtual = dataAtual.getDate();

        // Encontrar todas as Segundas-feiras do mês
        let segundas = [];
        let d = new Date(ano, mes, 1);
        while (d.getDay() !== 1) { d.setDate(d.getDate() + 1); } // Acha a 1ª
        while (d.getMonth() === mes) {
            segundas.push(d.getDate());
            d.setDate(d.getDate() + 7);
        }

        // REGRA DE OURO:
        // 1. Antes da 1ª Segunda-feira = ZERO (0%)
        if (diaAtual < segundas[0]) return 0;

        // 2. Da 1ª Segunda até antes da 2ª = 25%
        if (diaAtual < segundas[1]) return func.salario * 0.25;

        // 3. Da 2ª Segunda até antes da 3ª = 50%
        if (diaAtual < segundas[2]) return func.salario * 0.50;

        // 4. Da 3ª Segunda até antes da 4ª (se houver) = 75%
        // Nota: Se não houver 4ª segunda (fevereiro as vezes), libera tudo no passo final
        if (segundas[3] && diaAtual < segundas[3]) return func.salario * 0.75;

        // 5. Da 4ª Segunda em diante = 100%
        return func.salario; 
    }
    return 0;
}   

// 2. Auxiliar de Comissões
window.getTotalComissoesMes = function(idFunc, dataRefStr) {
    const parts = dataRefStr.split('-'); 
    const anoRef = parseInt(parts[0]); 
    const mesRef = parseInt(parts[1]) - 1;
    const func = window.db.funcionarios.find(f => f.id == idFunc); 
    const nomeFunc = func ? func.nome : "";
    
    return window.db.extras.reduce((acc, e) => {
        if (e.tipo !== 'Comissao') return acc;
        const eParts = e.data.split('-'); 
        const eAno = parseInt(eParts[0]); 
        const eMes = parseInt(eParts[1]) - 1;
        if (eAno !== anoRef || eMes !== mesRef) return acc;
        
        const isIdMatch = String(e.idFunc) === String(idFunc); 
        const isNameMatch = e.beneficiario === nomeFunc;
        if (isIdMatch || isNameMatch) return acc + e.valor;
        return acc;
    }, 0);
}
// --- FUNÇÃO DETETIVE 2.0: SOMA BLINDADA (Expeto Edition) ---
window.getTotalMotoboyMes = function(idFunc, dataRefStr) {
    // 1. Verifica se tem loot (entregas)
    if (!window.db.entregas) return 0;

    // 2. Prepara as datas do turno atual
    const parts = dataRefStr.split('-'); 
    const anoRef = parseInt(parts[0]); 
    const mesRef = parseInt(parts[1]) - 1; // JS conta mês de 0 a 11
    
    // 3. Pega os dados do NPC (Funcionário)
    const funcObj = window.db.funcionarios.find(f => f.id == idFunc);
    
    // Função de limpeza (Remove acentos e espaços extras)
    const limparTexto = (texto) => {
        if (!texto) return "";
        return String(texto).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    };

    // Força o ID buscado ser String para não dar erro de tipo
    const idBusca = String(idFunc).trim();
    const nomeBusca = funcObj ? limparTexto(funcObj.nome) : "";

    console.log(`🕵️‍♂️ BUSCANDO LOOT DE: ${nomeBusca} (ID: ${idBusca}) no Mês ${mesRef+1}/${anoRef}`);

    // 4. Filtra e Soma (Onde a mágica acontece)
    return window.db.entregas.reduce((acc, entrega) => {
        if (!entrega.data) return acc;

        // Quebra a data da entrega
        const eParts = entrega.data.split('-'); 
        const eAno = parseInt(eParts[0]); 
        const eMes = parseInt(eParts[1]) - 1;

        // Limpa os dados da entrega (Blinda contra erro de tipo)
        const idEntrega = String(entrega.idFunc || "").trim();
        const nomeEntrega = limparTexto(entrega.nomeFunc);

        // --- CHECK DE PERCEPÇÃO (Comparações) ---
        // 1. Bate o Mês e Ano?
        const matchData = (eAno === anoRef && eMes === mesRef);

        // 2. É o mesmo cara? (Compara ID OU Nome parecido)
        const matchId = (idEntrega === idBusca);
        const matchNome = (nomeBusca !== "" && nomeEntrega.includes(nomeBusca)); // Usar includes é mais generoso

        if (matchData) {
            if (matchId || matchNome) {
                const valor = parseFloat(entrega.valorTotal) || 0;
                // console.log(`   ✅ SOMADO: R$ ${valor} | Entrega dia ${entrega.data}`);
                return acc + valor;
            } else {
                // console.log(`   ❌ IGNORADO: "${entrega.nomeFunc}" (Não é o alvo)`);
            }
        }
        
        return acc;
    }, 0);
}
// 3. Calcula Ganhos do Mês (Sem olhar passado)
window.calcularGanhosNoMes = function(idFunc, dataRefStr) {
    const cadastro = window.db.funcionarios.find(f => f.id == idFunc); 
    if (!cadastro) return 0;
    const func = window.SaldoMes.vigente(cadastro, dataRefStr);
    
    let totalGanhos = 0; 
    const [anoRef, mesRef] = dataRefStr.split('-'); 
    
    // Garante que o salário é um número
    const valorDiaria = parseFloat(func.salario) || 0;
    const valorPassagem = parseFloat(func.passagem) || 0;

    // 1. Salário Base (Se NÃO for Diarista, pega o fixo proporcional)
    if (func.tipo !== 'Diaria') totalGanhos = window.calcularTetoLiberado(func, dataRefStr);
    
    // 2. Presenças (Loop dia a dia)
    Object.keys(window.db.presencas).forEach(diaStr => {
        if(diaStr.startsWith(`${anoRef}-${mesRef}`)) { 
            const listaDia = window.db.presencas[diaStr]; 
            // Usa '==' para garantir que pega mesmo se um for string e outro numero
            const registro = listaDia.find(r => r.id == idFunc);
            
            if(registro) {
                if (func.tipo !== 'Diaria') { 
                    // MENSALISTA: Ganha Passagem se veio
                    if(registro.status === 'Presente' || registro.status === 'Atrasado') {
                        totalGanhos += valorPassagem; 
                    }
                } else { 
                    // DIARISTA: Ganha Diária
                    if(registro.status === 'Presente') {
                        totalGanhos += valorDiaria; // Diária Cheia
                    }
                    else if(registro.status === 'Atrasado') {
                        totalGanhos += (valorDiaria / 2); // Meia Diária
                    }
                }
            }
        }
    });
    
    // 3. Comissões e Entregas
    const totalComissoes = window.getTotalComissoesMes(idFunc, dataRefStr);
    const totalEntregas = window.getTotalMotoboyMes(idFunc, dataRefStr);

    return totalGanhos + totalComissoes + totalEntregas;
}
// --- COPIE DAQUI PARA BAIXO ---

// 4. Calcula Pagamentos Feitos no Mês (RESTAURADA)
window.getTotalPagoNoMes = function(idFunc, dataReferencia) {
    const dataRef = new Date(dataReferencia); 
    const mesRef = dataRef.getUTCMonth(); 
    const anoRef = dataRef.getUTCFullYear();
    
    return window.db.pagamentos.filter(p => {
        const d = new Date(window.SaldoMes.dataNaFolha(p));
        return p.idFunc == idFunc
            && d.getUTCMonth() == mesRef
            && d.getUTCFullYear() == anoRef
            && pagamentoDescontaSaldo(p);
    }).reduce((acc, p) => acc + p.valor, 0);
}
// --- CORREÇÃO DO SALDO ANTERIOR (OLHANDO O MÊS CHEIO) ---
// --- CORREÇÃO DO SALDO ANTERIOR SEPARADO (SALÁRIO E PASSAGEM) ---
// Saldo com que o mês começa. A conta e a virada para a regra nova ficam em saldo-mes.js.
window.getSaldoMesAnterior = function(idFunc, dataRefStr) {
    return window.SaldoMes.saldoInicial(
        dataRefStr.slice(0, 7),
        (mes) => resultadoDoMes(idFunc, mes),
        (mes) => saldoAnteriorContaAntiga(idFunc, `${mes}-01`),
        window.db.funcionarios.find(f => f.id == idFunc)?.saldoAbertura
    );
}

// Regra antiga: só o resultado do mês anterior (e nada em janeiro). Vale para os meses até a virada.
function saldoAnteriorContaAntiga(idFunc, dataRefStr) {
    const parts = dataRefStr.split('-');
    const ano = parseInt(parts[0]);
    const mes = parseInt(parts[1]); 

    if (mes === 1) return { salario: 0, passagem: 0 }; 
    return resultadoDoMes(idFunc, `${ano}-${String(mes - 1).padStart(2, '0')}`);
}

// Ganhos menos pagamentos de um mês inteiro, com salário e passagem separados.
function resultadoDoMes(idFunc, mesStr) {
    const refAnterior = window.SaldoMes.ultimoDia(mesStr);

    const cadastro = window.db.funcionarios.find(f => f.id == idFunc);
    if(!cadastro) return { salario: 0, passagem: 0, partes: { salario: { ganho: 0, pago: 0, vales: 0 }, passagem: { ganho: 0, pago: 0, vales: 0 } } };
    const func = window.SaldoMes.vigente(cadastro, refAnterior);

    // 1. Calcula Ganhos Separados
    let ganhoSalario = 0;
    let ganhoPassagem = 0;

    const valorDiaria = parseFloat(func.salario) || 0;
    const valorPassagem = parseFloat(func.passagem) || 0;

    if (func.tipo !== 'Diaria') ganhoSalario += window.calcularTetoLiberado(func, refAnterior);

    Object.keys(window.db.presencas).forEach(diaStr => {
        if(diaStr.startsWith(mesStr)) { 
            const reg = window.db.presencas[diaStr].find(r => r.id == idFunc);
            if(reg) {
                if (func.tipo !== 'Diaria') { 
                    if(['Presente', 'Atrasado'].includes(reg.status)) ganhoPassagem += valorPassagem; 
                } else { 
                    if(reg.status === 'Presente') ganhoSalario += valorDiaria;
                    else if(reg.status === 'Atrasado') ganhoSalario += (valorDiaria / 2);
                }
            }
        }
    });

    ganhoSalario += window.getTotalComissoesMes(idFunc, refAnterior);
    ganhoSalario += window.getTotalMotoboyMes(idFunc, refAnterior);

    // 2. Calcula Pagamentos Separados
    let pagoSalario = 0;
    let pagoPassagem = 0;
    let valesDescontados = 0;

    window.db.pagamentos.forEach(p => {
        if (p.idFunc == idFunc && window.SaldoMes.dataNaFolha(p).startsWith(mesStr)) {
            if (p.tipo === 'Passagem') pagoPassagem += p.valor;
            else if (p.tipo === 'Vale') { if (pagamentoDescontaSaldo(p)) valesDescontados += p.valor; }
            else pagoSalario += p.valor;
        }
    });

    // Retorna as duas carteiras separadas!
    return {
        salario: ganhoSalario - pagoSalario - valesDescontados,
        passagem: ganhoPassagem - pagoPassagem,
        partes: {
            salario: { ganho: ganhoSalario, pago: pagoSalario, vales: valesDescontados },
            passagem: { ganho: ganhoPassagem, pago: pagoPassagem, vales: 0 }
        }
    };
}


window.removerPagamento = async function(id) {
    if(!checkPerm('fin')) return; 

    const pag = window.db.pagamentos.find(p => String(p.id) === String(id));
    const pergunta = pag && pag.origem
        ? `Este vale foi lançado pela ${pag.origem} (venda registrada lá).\n\n`
          + `Excluir aqui NÃO cancela a venda na loja, e os dois sistemas vão ficar diferentes. `
          + `O certo é cancelar ou devolver a venda no sistema da loja.\n\nExcluir mesmo assim?`
        : "Cancelar este lançamento?";

    if(confirm(pergunta)) {
        try {
            await deletarRegistro(FIREBASE_AREAS.pagamentos, id);
            if(pag) registrarLog('Financeiro', `Excluiu ${pag.tipo} de ${fmtMoeda(pag.valor)} de ${pag.nomeFunc}${pag.origem ? ` (lançado pela ${pag.origem})` : ''}`);
            removerDbItem('pagamentos', id);
            window.atualizarPainelPagamentos(); 
            window.atualizarDashboard();
        } catch (erro) {
            console.error("Falha ao excluir pagamento:", erro);
            alert("❌ ERRO: o lançamento não foi excluído da nuvem.");
        }
    }
}
let chartPizza = null; let chartBarra = null;
window.renderizarGraficos = function(dados) {
    const ctxPizza = document.getElementById('graficoPizza').getContext('2d');
    const ctxBarra = document.getElementById('graficoBarra').getContext('2d');
    if(chartPizza) chartPizza.destroy(); if(chartBarra) chartBarra.destroy();
    chartPizza = new Chart(ctxPizza, {
        type: 'doughnut',
        data: { labels: ['Salários Pagos', 'Comissões', 'Motoboys', 'Despesas Loja'], datasets: [{ data: [dados.salarios, dados.comissoes, dados.moto, dados.despesas], backgroundColor: [corTema('--success'), corTema('--purple'), corTema('--moto'), corTema('--danger')], borderWidth: 0 }] },
        options: { responsive: true, plugins: { title: { display: true, text: 'Para onde foi o dinheiro?', color: corTema('--text-sub') }, legend: {labels: {color: corTema('--text-sub')}} } }
    });
    const nomes = Object.keys(dados.ranking).slice(0, 5);
    const valores = Object.values(dados.ranking).slice(0, 5);
    chartBarra = new Chart(ctxBarra, {
        type: 'bar',
        data: { labels: nomes, datasets: [{ label: 'Vendas Totais (R$)', data: valores, backgroundColor: corTema('--gold'), borderRadius: 5 }] },
        options: { responsive: true, plugins: { title: { display: true, text: 'Top Vendedores (XP)', color: corTema('--text-sub') }, legend: {display: false} }, scales: { y: { beginAtZero: true, ticks: {color: corTema('--text-sub')} }, x: {ticks: {color: corTema('--text-sub')}} } }
    });
}
window.atualizarDashboard = function() {
    const hoje = new Date(); const mesAtual = hoje.getUTCMonth(); const anoAtual = hoje.getUTCFullYear();
    let totalSalarios = 0, totalComissoes = 0, totalDespesas = 0, totalMoto = 0, rankingVendas = {}, rankingComissoes = {}, rankingLojas = {};
    window.db.pagamentos.forEach(p => { const d = new Date(p.data); if (d.getUTCMonth() === mesAtual && d.getUTCFullYear() === anoAtual) totalSalarios += p.valor; });
    window.db.extras.forEach(e => {
        const d = new Date(e.data);
        if (d.getUTCMonth() === mesAtual && d.getUTCFullYear() === anoAtual) {
            if (e.tipo === 'Despesa') totalDespesas += e.valor;
            else if (e.tipo === 'Comissao') {
                totalComissoes += e.valor;
                if (e.categoria === 'Diaria') return; // diária em outra loja: é ganho, não é venda
                const vendasReais = e.valor / obterTaxaComissaoRegistro(e);
                const funcVenda = window.db.funcionarios.find(f => String(f.id) === String(e.idFunc)) || window.db.funcionarios.find(f => f.nome === e.beneficiario);
                const lojaDaVenda = e.lojaVenda || (funcVenda && funcVenda.empresa) || '';
                if (lojaDaVenda) {
                    if (!rankingLojas[e.beneficiario]) rankingLojas[e.beneficiario] = {};
                    rankingLojas[e.beneficiario][lojaDaVenda] = (rankingLojas[e.beneficiario][lojaDaVenda] || 0) + vendasReais;
                }
                if (!rankingVendas[e.beneficiario]) rankingVendas[e.beneficiario] = 0;
                if (!rankingComissoes[e.beneficiario]) rankingComissoes[e.beneficiario] = 0;
                rankingVendas[e.beneficiario] += vendasReais;
                rankingComissoes[e.beneficiario] += e.valor;
            }
        }
    });
    if(!window.db.entregas) window.db.entregas = [];
    window.db.entregas.forEach(m => {
        const d = new Date(m.data);
        if (d.getUTCMonth() === mesAtual && d.getUTCFullYear() === anoAtual) {
            totalMoto += m.valorTotal;
        }
    });

    // Mesmo recorte usado nas somas acima: o mês inteiro e todas as lojas.
    const fimMes = new Date(Date.UTC(anoAtual, mesAtual + 1, 0)).getUTCDate();
    const mm = String(mesAtual + 1).padStart(2, '0');
    const elPeriodo = document.getElementById('dashPeriodo');
    if (elPeriodo) elPeriodo.innerHTML = `<span>Período:</span><b>01/${mm} a ${fimMes}/${mm}/${anoAtual}</b><span>·</span><b>Todas as lojas</b>`;
    document.getElementById('dashSalarios').innerText = fmtMoeda(totalSalarios);
    document.getElementById('dashComissoes').innerText = fmtMoeda(totalComissoes);
    document.getElementById('dashMotoboys').innerText = fmtMoeda(totalMoto);
    document.getElementById('dashDespesas').innerText = fmtMoeda(totalDespesas);
    const dadosGrafico = { salarios: totalSalarios, comissoes: totalComissoes, moto: totalMoto, despesas: totalDespesas, ranking: Object.fromEntries(Object.entries(rankingVendas).sort(([,a], [,b]) => b - a)) };
    window.renderizarGraficos(dadosGrafico);
    const sortedRank = Object.entries(rankingVendas).sort(([,a], [,b]) => b - a).slice(0, 5);
    const rankContainer = document.getElementById('rankingContainer'); rankContainer.innerHTML = '';
    if (sortedRank.length === 0) rankContainer.innerHTML = '<p style="color:var(--text-faint); text-align:center;">Nenhuma venda este mês.</p>';
    else sortedRank.forEach(([nome, vendas], index) => {
        const comissao = rankingComissoes[nome] || 0; const medalha = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `#${index+1}`; const rankClass = index === 0 ? 'rank-1' : index === 1 ? 'rank-2' : index === 2 ? 'rank-3' : '';
        rankContainer.insertAdjacentHTML('beforeend', `<div class="ranking-item"><span class="rank-pos ${rankClass}">${medalha}</span><span class="rank-name">${nome}${Object.keys(rankingLojas[nome] || {}).length > 1 ? `<br><small style="color:var(--text-sub); font-weight:normal;">${Object.entries(rankingLojas[nome]).map(([loja, v]) => `${escaparHtml(loja)} ${fmtMoeda(v)}`).join(' · ')}</small>` : ''}</span><div style="text-align:right;"><div class="rank-xp">Vendeu: ${fmtMoeda(vendas)}</div><small style="color:var(--text-sub);">Comissão: ${fmtMoeda(comissao)}</small></div></div>`);
    });
}
window.exportarExcel = function() {
    const idFunc = document.getElementById('selectFuncionarioPagamento').value;
    let dados = [...window.db.pagamentos];
    if (idFunc) dados = dados.filter(p => p.idFunc == idFunc);
    if(dados.length === 0) return alert("Nada para exportar.");
    let csvContent = "data:text/csv;charset=utf-8,Data;Funcionario;Tipo;Valor;Descricao\n";
    dados.forEach(row => { const dataFmt = new Date(row.data).toLocaleDateString('pt-BR'); const valorFmt = row.valor.toFixed(2).replace('.', ','); csvContent += `${dataFmt};${row.nomeFunc};${row.tipo};${valorFmt};${row.desc || ''}\n`; });
    const encodedUri = encodeURI(csvContent); const link = document.createElement("a"); link.setAttribute("href", encodedUri); link.setAttribute("download", "relatorio_pagamentos.csv"); document.body.appendChild(link); link.click(); document.body.removeChild(link);
}
// ============================================================
// === NOVA OTIMIZAÇÃO DE RENDERIZAÇÃO (Para evitar travar) ===
// ============================================================

// Variável para saber qual seção está visível
let secaoAtual = 'dashboard';

// Substitui a antiga window.showSection
window.showSection = function(id, btnElement) {
    secaoAtual = id; // Atualiza a seção atual
    
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.menu-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    
    if(btnElement) btnElement.classList.add('active');

    // Só atualiza os dados da seção que foi aberta
    atualizarSecaoEspecifica(id);
}

// Nova função auxiliar para atualizar apenas o necessário
window.atualizarSecaoEspecifica = function(id) {
    if(id === 'previsao') window.atualizarPrevisao();
    if(id === 'extras') window.renderizarExtras();
    if(id === 'dashboard') window.atualizarDashboard();
    if(id === 'seguranca') {
        if (window.carregarAuditoria) window.carregarAuditoria();
        renderizarAudit();
    }
    if(id === 'pagamentos') window.atualizarPainelPagamentos();
    
    // --- LINHA NOVA PARA OS BOLETOS ---
    if(id === 'boletos') window.renderizarBoletos();
    if(id === 'lucro' && window.renderizarLucro) window.renderizarLucro();

    if(id === 'motoboys') {
        window.renderizarMotoboys();
        atualizarSelectMotoboyOperacional();
    }
}

// Variável de controle (Fica fora da função para lembrar se clicou no botão)
let mostrarTodosFuncionarios = false;

window.alternarVisualizacao = function() {
    mostrarTodosFuncionarios = !mostrarTodosFuncionarios; // Inverte (Sim/Não)
    window.atualizarInterface(); // Atualiza a tela
}

// Substitui a antiga window.atualizarInterface
window.atualizarInterface = function() {
    // 1. Prepara a Tabela e os Selects
    const tbFunc = document.getElementById('tabelaFuncionarios').querySelector('tbody'); 
    tbFunc.innerHTML = '';
    
    const inputBusca = document.getElementById('buscaFuncionario');
    const termoBusca = inputBusca ? inputBusca.value.toLowerCase() : '';

    const selectPag = document.getElementById('selectFuncionarioPagamento'); 
    const selVendedor = document.getElementById('selVendedorExtra'); 
    const selFiltroExtras = document.getElementById('filtroExtras'); 
    const selPrevisao = document.getElementById('filtroPrevisao');
    const selMoto = document.getElementById('selMotoId');
    
    const selectionAtualPag = selectPag ? selectPag.value : ''; 
    const selectionAtualExtra = selVendedor ? selVendedor.value : '';
    const selectionAtualMoto = selMoto ? selMoto.value : '';

    if(selectPag) selectPag.innerHTML = '<option value="">Selecione...</option>'; 
    const listContainer = document.getElementById('customSelectOptionsList');
    if(listContainer) {
        listContainer.innerHTML = `
            <div class="custom-option-item" onclick="selecionarFuncionarioCustom('', '🔍 Selecione um funcionário...')">
                <div class="custom-opt-avatar" style="background:#e74c3c">❌</div>
                <div class="custom-opt-info"><span class="custom-opt-name">Limpar Seleção</span></div>
            </div>
        `;
    }
    if(selVendedor) selVendedor.innerHTML = '<option value="">Selecione...</option>'; 
    if(selFiltroExtras) selFiltroExtras.innerHTML = '<option value="">Todos (Geral)</option><option value="DESPESAS">🔸 Despesas / Eventos</option>'; 
    if(selPrevisao) selPrevisao.innerHTML = '<option value="">Todos da Equipe</option>';
    if(selMoto) selMoto.innerHTML = '<option value="">Selecione...</option>';

    // Pega todos os funcionários e ordena por nome
    const funcsOrdenados = obterFuncionariosOrdenados();
    const funcsAtivosOrdenados = funcsOrdenados.filter(funcionarioEstaAtivo);
    
    // --- PARTE 1: Preencher os Menus Operacionais (somente ativos) ---
    funcsAtivosOrdenados.forEach(f => {
        if(listContainer) {
            const inicial = f.nome.charAt(0);
            listContainer.insertAdjacentHTML('beforeend', `
                <div class="custom-option-item" data-nome="${f.nome.toLowerCase()}" onclick="selecionarFuncionarioCustom('${f.id}', '${f.nome}')">
                    <div class="custom-opt-avatar">${inicial}</div>
                    <div class="custom-opt-info">
                        <span class="custom-opt-name">${f.nome}</span>
                        <span class="custom-opt-role">
                            <span class="role-badge">💼 ${f.cargo || 'Sem Cargo'}</span>
                            <span class="empresa-badge">🏢 ${f.empresa || 'Sem Loja'}</span>
                        </span>
                    </div>
                </div>
            `);
        }
        if(selectPag) selectPag.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`); 
        if(selVendedor) selVendedor.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`); 
        if(selPrevisao) selPrevisao.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`);
        if(selMoto) selMoto.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`);
    });

    // Filtros de histórico continuam exibindo todos os cadastros
    funcsOrdenados.forEach(f => {
        if(selFiltroExtras) selFiltroExtras.insertAdjacentHTML('beforeend', `<option value="${f.id}">${f.nome}</option>`);
    });

    // --- PARTE 2: Lógica Inteligente de Exibição ---
    let listaParaTabela = [];
    let mensagemRodape = '';

    if (termoBusca !== "") {
        // SE ESTIVER PESQUISANDO: Filtra pelo nome e mostra tudo que achar
        listaParaTabela = funcsOrdenados.filter(f => f.nome.toLowerCase().includes(termoBusca));
        if (listaParaTabela.length === 0) mensagemRodape = `<span style="color:red">Ninguém encontrado com "${termoBusca}"</span>`;
    } 
    else {
        // SE NÃO ESTIVER PESQUISANDO:
        if (mostrarTodosFuncionarios) {
            // Se o botão "Ver Todos" foi clicado, mostra TODO MUNDO
            listaParaTabela = funcsOrdenados;
            mensagemRodape = `<button onclick="window.alternarVisualizacao()" style="cursor:pointer; background:none; border:none; color:var(--orange); font-weight:bold; padding:10px; width:100%;">⬆️ Ocultar Lista (Voltar ao modo rápido)</button>`;
        } else {
            // Modo Padrão: Mostra apenas os 5 primeiros
            listaParaTabela = funcsOrdenados.slice(0, 5);
            const totalOcultos = funcsOrdenados.length - 5;
            if (totalOcultos > 0) {
                mensagemRodape = `<button onclick="window.alternarVisualizacao()" style="cursor:pointer; background:var(--secondary); border:none; color:white; border-radius:4px; padding:10px 20px; font-size:0.9rem; margin-top:5px;">⬇️ Ver Lista Completa (+${totalOcultos} funcionários)</button><br><small style="color:var(--text-sub);">(Pode demorar um pouquinho para carregar)</small>`;
            }
        }
    }

    // --- PARTE 3: Desenhar a Tabela ---
    listaParaTabela.forEach(f => {
        let tagClass = 'tag-mensal'; let tagText = 'MENSAL';
        if(f.tipo === 'Quinzenal') { tagClass = 'tag-quinzenal'; tagText = 'QUINZENAL'; } else if(f.tipo === 'Semanal') { tagClass = 'tag-semanal'; tagText = 'SEMANAL'; } else if(f.tipo === 'Diaria') { tagClass = 'tag-diaria'; tagText = 'DIÁRIA'; }
        const statusFuncionario = obterStatusFuncionario(f);
        const funcionarioAtivo = funcionarioEstaAtivo(f);
        
        let infoPagamento = ''; 
        if(f.tipo === 'Diaria') infoPagamento = `<span style="font-weight:bold; color:var(--warning)">${fmtMoeda(f.salario)}/dia</span>`; 
        else infoPagamento = `<span style="font-weight:bold; color:var(--success)">${fmtMoeda(f.salario)}</span><br><span style="font-size:0.8em">+ Passagem: ${fmtMoeda(f.passagem || 0)}</span>`;
        
        const cpfDisplay = f.cpf ? `<br><span class="info-sub">CPF: ${f.cpf}</span>` : ''; 
        const contatoDisplay = f.tel ? `📞 ${f.tel}` : '<span style="color:var(--text-faint)">Sem tel</span>'; 
        const pixDisplay = f.pix ? `<br><div class="info-pix">Pix: ${f.pix}</div> <button class="btn-copy" onclick="copiarTexto('${f.pix}')">Copiar</button>` : '';
        const enderecoDisplay = f.end ? `<div class="info-sub">🏠 ${f.end}</div>` : ''; 
        const nascDisplay = f.nasc ? `<div class="info-sub">🎂 ${fmtDataSimples(f.nasc)}</div>` : ''; 
        const entradaDisplay = f.entrada ? `<div class="info-sub">Entrada: ${fmtDataSimples(f.entrada)}</div>` : '';
        const statusBadge = `<span class="tag-tipo ${funcionarioAtivo ? 'tag-status-ativo' : 'tag-status-inativo'}">${statusFuncionario}</span>`;
        
        const btnPonto = `<button class="btn-copy" style="background:var(--secondary); color:white; border:none;" onclick="imprimirFolhaPonto(${f.id})" title="Imprimir Ponto">⏰</button>`;
        const btnStatus = funcionarioAtivo
            ? `<button class="btn-status-toggle btn-status-disable" onclick="alterarStatusFuncionario(${f.id}, '${STATUS_FUNCIONARIO_INATIVO}')" title="Inativar">⏸️</button>`
            : `<button class="btn-status-toggle btn-status-enable" onclick="alterarStatusFuncionario(${f.id}, '${STATUS_FUNCIONARIO_ATIVO}')" title="Reativar">↩️</button>`;

        tbFunc.insertAdjacentHTML('beforeend', `<tr class="${funcionarioAtivo ? '' : 'funcionario-inativo-row'}"><td><strong>${f.nome}</strong>${statusBadge}${cpfDisplay}</td><td>${f.cargo}<span class="info-empresa">🏢 ${f.empresa || '-'}</span>${entradaDisplay}</td><td>${contatoDisplay}${pixDisplay}${enderecoDisplay}${nascDisplay}</td><td><span class="tag-tipo ${tagClass}">${tagText}</span><br>${infoPagamento}</td><td><div class="table-actions"><button class="btn-edit" onclick="prepararEdicao(${f.id})" title="Editar">✏️</button>${btnStatus}<button class="btn-del" onclick="removerFuncionario(${f.id})" title="Excluir">🗑️</button>${btnPonto}</div></td></tr>`);
    });

    // Adiciona o Botão ou Mensagem no final da tabela
    if (mensagemRodape) {
        tbFunc.insertAdjacentHTML('beforeend', `<tr><td colspan="5" style="text-align:center; padding:15px;">${mensagemRodape}</td></tr>`);
    }

    if(selectPag) {
        selectPag.value = funcsAtivosOrdenados.some(f => String(f.id) === String(selectionAtualPag)) ? selectionAtualPag : '';
        atualizarLabelFuncionarioPagamento(selectPag.value);
    }
    if(selVendedor) selVendedor.value = funcsAtivosOrdenados.some(f => String(f.id) === String(selectionAtualExtra)) ? selectionAtualExtra : '';
    if(selMoto) selMoto.value = funcsAtivosOrdenados.some(f => String(f.id) === String(selectionAtualMoto)) ? selectionAtualMoto : '';

    if(typeof atualizarSecaoEspecifica === 'function') atualizarSecaoEspecifica(secaoAtual);
}
// ============================================================
// === MÓDULO DE BOLETOS E CONTAS A PAGAR (NOVO) ===
// ============================================================

window.lancarBoleto = async function() {
    if(!checkPerm('boletos')) return;

    const desc = document.getElementById('bolDesc').value;
    const valor = parseFloat(document.getElementById('bolValor').value);
    const data = document.getElementById('bolData').value;
    const codigo = document.getElementById('bolCodigo').value;

    if(!desc || !valor || !data) return alert("Preencha Descrição, Valor e Vencimento!");

    const novoBoleto = {
        id: Date.now(),
        desc: desc,
        valor: valor,
        vencimento: data,
        codigo: codigo,
        // Loja da conta, para o Lucro do mês. Em branco fica "Sem loja".
        empresa: document.getElementById('bolEmpresa').value,
        status: 'PENDENTE',
        dataPagamento: null
    };

    if(!window.db.boletos) window.db.boletos = [];

    try {
        await salvarRegistro(FIREBASE_AREAS.boletos, novoBoleto.id, novoBoleto);
        window.db.boletos.push(novoBoleto);
        registrarLog('Boletos', `Cadastrou conta: ${desc} (${fmtMoeda(valor)})`);
        alert("Conta Registrada!");
    } catch (erro) {
        console.error("Falha ao salvar boleto:", erro);
        alert("❌ ERRO: a conta não foi salva na nuvem.");
        return;
    }

    document.getElementById('bolDesc').value = '';
    document.getElementById('bolValor').value = '';
    document.getElementById('bolCodigo').value = '';

    window.renderizarBoletos();
}
window.renderizarBoletos = function() {
    const grid = document.getElementById('gridBoletos');
    const filtro = document.getElementById('filtroBoletos').value;
    grid.innerHTML = '';

    if(!window.db.boletos) window.db.boletos = [];

    let totalVencido = 0;
    let totalAberto = 0;
    let totalPago = 0;
    
    // Data de hoje (zerada para comparação correta)
    const hoje = new Date();
    hoje.setHours(0,0,0,0);

    // Ordena por data
    const listaOrdenada = [...window.db.boletos].sort((a,b) => new Date(a.vencimento) - new Date(b.vencimento));

    listaOrdenada.forEach(b => {
        const dataVenc = new Date(b.vencimento + 'T12:00:00'); // Fuso horário corrigido
        const diffTempo = dataVenc - hoje;
        const diasRestantes = Math.ceil(diffTempo / (1000 * 60 * 60 * 24)); 

        // Somas
        if(b.status === 'PAGO') {
            totalPago += b.valor;
        } else {
            totalAberto += b.valor;
            if(diasRestantes < 0) totalVencido += b.valor;
        }

        // Filtros Visuais
        if(filtro === 'PENDENTE' && b.status === 'PAGO') return;
        if(filtro === 'PAGO' && b.status !== 'PAGO') return;

        // Cores e Etiquetas
        let classeBorda = '';
        let badgeData = '';
        let textoData = '';

        if (b.status === 'PAGO') {
            classeBorda = 'b-pago'; badgeData = 'badge-green'; textoData = '✅ PAGO';
        } else {
            if (diasRestantes < 0) {
                classeBorda = 'b-vencido'; badgeData = 'badge-red'; textoData = `🚨 Venceu há ${Math.abs(diasRestantes)} dias`;
            } else if (diasRestantes === 0) {
                classeBorda = 'b-vencido'; badgeData = 'badge-red'; textoData = `⚠️ VENCE HOJE!`;
            } else if (diasRestantes <= 3) {
                classeBorda = 'b-atencao'; badgeData = 'badge-yellow'; textoData = `⏳ Vence em ${diasRestantes} dias`;
            } else {
                classeBorda = 'b-dia'; badgeData = 'badge-blue'; textoData = `📅 Vence em ${diasRestantes} dias`;
            }
        }

        const btnAcao = b.status === 'PENDENTE' 
            ? `<button class="btn-pagar pendente" onclick="toggleStatusBoleto(${b.id})">💸 Confirmar Pagamento</button>`
            : `<button class="btn-pagar desfazer" onclick="toggleStatusBoleto(${b.id})">↩️ Desfazer (Tornar Pendente)</button>`;

        // Formata a data bonitinha (ex: 29/01/2026)
        const dataFormatada = fmtDataSimples(b.vencimento);

        const html = `
            <div class="boleto-card ${classeBorda}">
                <div>
                    <div class="bol-header">
                        <span style="font-weight:bold; color:var(--text-sub); font-size:0.8rem;">#${b.id.toString().slice(-4)}</span>
                        
                        <div style="text-align:right; display:flex; flex-direction:column; align-items:flex-end;">
                            <span class="bol-data ${badgeData}">${textoData}</span>
                            <span style="font-size:0.7rem; color:var(--text-faint); margin-top:3px; font-weight:bold;">Dia: ${dataFormatada}</span>
                        </div>

                    </div>
                    <div style="font-weight:bold; font-size:1.1rem; margin-bottom:5px;">${b.desc}</div>
                    ${b.codigo ? `<div style="font-size:0.75rem; color:var(--text-faint); overflow:hidden; text-overflow:ellipsis; margin-bottom:5px;">📠 ${b.codigo}</div>` : ''}
                </div>
                <div>
                    <div class="bol-valor">${fmtMoeda(b.valor)}</div>
                    ${btnAcao}
                    <button onclick="removerBoleto(${b.id})" class="btn-link-perigo">Excluir</button>
                </div>
            </div>`;
        grid.insertAdjacentHTML('beforeend', html);
    });

    // Atualiza os números no topo
    document.getElementById('bolTotalVencido').innerText = fmtMoeda(totalVencido);
    document.getElementById('bolTotalAberto').innerText = fmtMoeda(totalAberto);
    document.getElementById('bolTotalPago').innerText = fmtMoeda(totalPago);
}
window.toggleStatusBoleto = async function(id) {
    if(!checkPerm('boletos')) return;

    const b = window.db.boletos.find(x => x.id === id);

    if(b) {
        const acao = b.status === 'PENDENTE'
            ? `Pagou conta: ${b.desc}`
            : `Reabriu conta: ${b.desc}`;
        const atualizado = {
            ...b
        };

        if(atualizado.status === 'PENDENTE') {
            atualizado.status = 'PAGO';
            atualizado.dataPagamento = new Date().toISOString();
        } else {
            atualizado.status = 'PENDENTE';
            atualizado.dataPagamento = null;
        }

        try {
            await salvarRegistro(FIREBASE_AREAS.boletos, atualizado.id, atualizado);
            Object.assign(b, atualizado);
            registrarLog('Boletos', acao);
            window.renderizarBoletos();
        } catch (erro) {
            console.error("Falha ao atualizar boleto:", erro);
            alert("❌ ERRO: a alteração do boleto não foi confirmada na nuvem.");
        }
    }
}
window.removerBoleto = async function(id) {
    if(!checkPerm('boletos')) return;

    if(confirm("Tem certeza que deseja apagar essa conta?")) {
        const item = window.db.boletos.find(x => x.id === id);
        try {
            await deletarRegistro(FIREBASE_AREAS.boletos, id);
            if(item) registrarLog('Boletos', `Removeu conta: ${item.desc}`);
            window.db.boletos = window.db.boletos.filter(x => x.id !== id);
            window.renderizarBoletos();
        } catch (erro) {
            console.error("Falha ao excluir boleto:", erro);
            alert("❌ ERRO: a conta não foi excluída da nuvem.");
        }
    }
}
// --- PREVISÃO FINAL 8.0 (SINCRONIZADA COM PAGAMENTO) ---
window.atualizarPrevisao = function() {
    const listUrgent = document.getElementById('listUrgent');
    const listWeekly = document.getElementById('listWeekly');
    
    // 1. PEGAR OS DADOS
    const inputData = document.getElementById('dataPrevisaoBase');
    const filtroLoja = document.getElementById('filtroEmpresaPrevisao');
    const filtroPeriodo = document.getElementById('filtroPeriodoPrevisao'); 
    
    if (!inputData.value) inputData.value = new Date().toISOString().split('T')[0];
    const dataRefStr = inputData.value;
    
    const periodoSelecionado = filtroPeriodo ? filtroPeriodo.value : 'MES';
    const lojaSelecionada = filtroLoja.value.trim().toLowerCase();

    listUrgent.innerHTML = ''; 
    listWeekly.innerHTML = '';
    
    let totalUrgent = 0;
    let totalWeekly = 0;

    // 2. CONFIGURAR DATAS E DETECTAR "SEMANA DE PAGAMENTO"
    let rangeSalario = null;
    let rangePassagem = null;
    
    let ehSemanaPagtoQuinzenal = false;
    let ehSemanaPagtoMensal = false;

    if (periodoSelecionado !== 'MES') {
        const dataBase = new Date(dataRefStr + 'T12:00:00');
        const diaSemana = dataBase.getDay(); 
        const diffSegunda = dataBase.getDate() - (diaSemana === 0 ? 6 : diaSemana - 1);
        
        const start = new Date(dataBase); start.setDate(diffSegunda);
        const end = new Date(start); end.setDate(start.getDate() + 6);

        if (periodoSelecionado === 'SEMANA_PASSADA') {
            start.setDate(start.getDate() - 7); end.setDate(end.getDate() - 7);
        }
        
        const fmt = (d) => d.toISOString().split('T')[0];
        rangeSalario = { start: fmt(start), end: fmt(end) };
        
        const startPass = new Date(start); startPass.setDate(start.getDate() - 7);
        const endPass = new Date(end); endPass.setDate(end.getDate() - 7);
        rangePassagem = { start: fmt(startPass), end: fmt(endPass) };

        // --- DETECTOR DE DATA DE PAGAMENTO (Igual ao Pagamento) ---
        let checkDate = new Date(start);
        while (checkDate <= end) {
            const diaDoMes = checkDate.getDate();
            // Quinzenal: Semana do dia 5 ou dia 20
            if ([1,2,3,4,5,6,7,15,16,17,18,19,20,21,22].includes(diaDoMes)) ehSemanaPagtoQuinzenal = true;
            // Mensal: Semana do dia 5 ou 10
            if ([1,2,3,4,5,6,7,8,9,10].includes(diaDoMes)) ehSemanaPagtoMensal = true;
            checkDate.setDate(checkDate.getDate() + 1);
        }
    } else {
        // Se for Mês, considera tudo pago
        ehSemanaPagtoQuinzenal = true;
        ehSemanaPagtoMensal = true;
    }

    // --- 3. PROCESSAR FUNCIONÁRIOS ---
    window.db.funcionarios.forEach(f => {
        if (f.juntadoEm) return; // cadastro duplicado já juntado em outro
        // FILTRO DE LOJA
        const empresaFunc = (f.empresa || '').trim().toLowerCase();
        if (lojaSelecionada !== "" && empresaFunc !== lojaSelecionada) return;

        let totalGanhos = 0;
        let totalPago = 0;
        let dividaAnt = 0;

        // --- CÁLCULOS ---
        if (periodoSelecionado === 'MES') {
            totalGanhos = window.calcularGanhosNoMes(f.id, dataRefStr);
            totalPago = window.getTotalPagoNoMes(f.id, dataRefStr);
            if(window.getDividaMesAnterior) dividaAnt = window.getDividaMesAnterior(f.id, dataRefStr);
        } 
        else if (rangeSalario) {
            const valorDiaria = parseFloat(f.salario) || 0;
            const valorPassagem = parseFloat(f.passagem) || 0;

            // A. SALÁRIO BASE (LÓGICA DO PAGAMENTO APLICADA)
            if (f.tipo === 'Quinzenal') {
                // Se é semana de pagamento, soma 50%. Se não, soma ZERO.
                if (ehSemanaPagtoQuinzenal) {
                    totalGanhos += (valorDiaria / 2); 
                }
            } 
            else if (f.tipo === 'Mensal') {
                // Se é semana de pagamento, soma 100%. Se não, ZERO.
                if (ehSemanaPagtoMensal) {
                    totalGanhos += valorDiaria;
                }
            } 
            else if (f.tipo === 'Semanal') {
                // Semanal recebe sempre proporcional
                totalGanhos += (valorDiaria / 30) * 7; 
            }
            // Diarista calcula via presença abaixo

            // B. PRESENÇAS / PASSAGEM (Isso corre sempre)
            Object.keys(window.db.presencas).forEach(dia => {
                const registro = window.db.presencas[dia].find(r => r.id == f.id);
                if (!registro) return;

                if (f.tipo === 'Diaria') {
                    if (dia >= rangeSalario.start && dia <= rangeSalario.end) {
                        if (registro.status === 'Presente') totalGanhos += valorDiaria;
                        if (registro.status === 'Atrasado') totalGanhos += (valorDiaria / 2);
                    }
                } else {
                    // Mensalista/Quinzenal: Recebe Passagem da SEMANA ANTERIOR
                    if (dia >= rangePassagem.start && dia <= rangePassagem.end) {
                        if(['Presente', 'Atrasado'].includes(registro.status)) totalGanhos += valorPassagem;
                    }
                }
            });

            // C. EXTRAS E ENTREGAS
            window.db.extras.forEach(e => {
                if (e.data >= rangeSalario.start && e.data <= rangeSalario.end) {
                    if ((String(e.idFunc) === String(f.id) || e.beneficiario === f.nome) && e.tipo === 'Comissao') totalGanhos += e.valor;
                }
            });
            if (window.db.entregas) {
                window.db.entregas.forEach(e => {
                    if (e.data >= rangeSalario.start && e.data <= rangeSalario.end && String(e.idFunc) === String(f.id)) totalGanhos += e.valorTotal;
                });
            }

            // D. DESCONTA O QUE JÁ FOI PAGO
            totalPago = window.getPagamentosRange(f.id, rangeSalario.start, rangeSalario.end);
        }
        
        // SALDO FINAL
        const saldo = (totalGanhos + dividaAnt) - totalPago;

        // SE TIVER SALDO POSITIVO, MOSTRA
        if (saldo > 0.1) {
            const htmlCard = `
                <div class="k-card ${f.tipo === 'Diaria' ? 'urgent' : 'normal'}">
                    <div class="k-info">
                        <h4>${f.nome}</h4>
                        <p>${f.empresa || 'Sem Loja'} • <small>${f.tipo}</small></p>
                        ${dividaAnt < 0 ? `<small style="color:red">(Dívida Ant: ${fmtMoeda(dividaAnt)})</small>` : ''}
                    </div>
                    <div class="k-actions">
                        <span class="k-value">${fmtMoeda(saldo)}</span>
                        <button class="btn-pay-card" onclick="irParaPagamento(${f.id})">PAGAR ➜</button>
                    </div>
                </div>
            `;
            
            if (f.tipo === 'Diaria') {
                totalUrgent += saldo;
                listUrgent.insertAdjacentHTML('beforeend', htmlCard);
            } else {
                totalWeekly += saldo;
                listWeekly.insertAdjacentHTML('beforeend', htmlCard);
            }
        }
    });

    // --- 4. BOLETOS (FILTRO DE LOJA APLICADO) ---
    if(window.db.boletos && verificarPermissao('boletos') && lojaSelecionada === "") { 
        const hojeStr = new Date().toISOString().split('T')[0];
        window.db.boletos.forEach(b => {
            if(b.status !== 'PAGO') {
                let mostrar = false;
                const dt = b.vencimento;
                if(periodoSelecionado === 'MES') mostrar = true; 
                else if(rangeSalario && dt >= rangeSalario.start && dt <= rangeSalario.end) mostrar = true; 
                if(dt < hojeStr) mostrar = true; 

                if (mostrar) {
                    const isVencido = dt < hojeStr;
                    const isHoje = dt === hojeStr;
                    let statusClass = isVencido || isHoje ? 'urgent' : 'normal';
                    let textoStatus = isVencido ? '🚨 VENCIDO' : (isHoje ? '⚠️ VENCE HOJE' : `Vence: ${fmtDataSimples(dt)}`);
                    let corTexto = isVencido ? 'red' : (isHoje ? 'orange' : '#d35400');

                    const htmlBoleto = `
                        <div class="k-card ${statusClass}">
                            <div class="k-info">
                                <h4>🧾 ${b.desc}</h4>
                                <p>${textoStatus}</p>
                            </div>
                            <div class="k-actions">
                                <span class="k-value" style="color:${corTexto}">${fmtMoeda(b.valor)}</span>
                                <button class="btn-pay-card" style="background:var(--orange)" onclick="window.showSection('boletos', null)">VER</button>
                            </div>
                        </div>
                    `;
                    if (isVencido || isHoje) { totalUrgent += b.valor; listUrgent.insertAdjacentHTML('beforeend', htmlBoleto); } 
                    else { totalWeekly += b.valor; listWeekly.insertAdjacentHTML('beforeend', htmlBoleto); }
                }
            }
        });
    }

    document.getElementById('sumUrgent').innerText = fmtMoeda(totalUrgent);
    document.getElementById('sumWeekly').innerText = fmtMoeda(totalWeekly);
    document.getElementById('totalGeralPrev').innerText = "Total Previsto: " + fmtMoeda(totalUrgent + totalWeekly);
    
    const vazio = '<div style="text-align:center;color:var(--text-faint);padding:20px;font-style:italic">Nada pendente nesta lista</div>';
    if(listUrgent.innerHTML === '') listUrgent.innerHTML = vazio;
    if(listWeekly.innerHTML === '') listWeekly.innerHTML = vazio;
}
// --- FUNÇÃO DE EXTRATO DETALHADO (CORRIGIDA PARA DIARISTA) ---
window.mostrarDetalhesCalculo = function(idFunc, dataStr) {
    const func = window.db.funcionarios.find(f => f.id == idFunc);
    if(!func) return;

    // 1. Refaz os cálculos
    const [anoRef, mesRef] = dataStr.split('-');
    
    // A. Salário Base (Zero para diarista)
    const salarioBase = window.calcularTetoLiberado(func, dataStr);

    // B. Presença / Passagem / Diárias
    let totalPresencaValor = 0; // Nome genérico para (Passagem OU Diária)
    let diasPresenca = 0;
    
    const valorDiaria = parseFloat(func.salario) || 0;
    const valorPassagem = parseFloat(func.passagem) || 0;

    Object.keys(window.db.presencas).forEach(diaStr => {
        if(diaStr.startsWith(`${anoRef}-${mesRef}`)) { 
            const registro = window.db.presencas[diaStr].find(r => r.id == idFunc);
            
            if(registro) {
                // LÓGICA MENSALISTA
                if (func.tipo !== 'Diaria') {
                    if(['Presente', 'Atrasado'].includes(registro.status)) {
                        totalPresencaValor += valorPassagem; 
                        diasPresenca++;
                    }
                } 
                // LÓGICA DIARISTA (AQUI ESTAVA O ERRO ANTES)
                else {
                    if(registro.status === 'Presente') {
                        totalPresencaValor += valorDiaria;
                        diasPresenca++;
                    }
                    else if(registro.status === 'Atrasado') {
                        totalPresencaValor += (valorDiaria / 2);
                        diasPresenca++; // Conta como dia trabalhado, mas recebe metade
                    }
                }
            }
        }
    });

    // C. Extras e Motoboy
    const totalComissoes = window.getTotalComissoesMes(idFunc, dataStr); 
    const totalEntregas = window.getTotalMotoboyMes(idFunc, dataStr); 

    // D. O que já foi pago
    const totalPago = window.getTotalPagoNoMes(idFunc, dataStr);

    // E. Totais
    const totalGanho = salarioBase + totalPresencaValor + totalComissoes + totalEntregas;
    const saldoDisponivel = totalGanho - totalPago;
    const corSaldo = saldoDisponivel >= 0 ? '#27ae60' : '#c0392b';

    // 2. Monta o HTML do Modal
    const el = document.getElementById('corpoDetalhes');
    
    let html = `<div style="text-align:center; font-weight:bold; color:var(--text-sub); margin-bottom:15px; font-size:1.1rem; border-bottom:1px solid var(--border-color); padding-bottom:10px;">
        ${func.nome}<br><small style="font-weight:normal; font-size:0.8rem">Referência: ${mesRef}/${anoRef}</small>
    </div>`;

    if(totalEntregas > 0) html += `<div class="detalhes-linha"><span>🏍️ Entregas (Motoboy)</span><span class="detalhes-destaque" style="color:var(--moto);">+ ${fmtMoeda(totalEntregas)}</span></div>`;
    
    if(totalComissoes > 0) html += `<div class="detalhes-linha"><span>⭐ Comissões</span><span class="detalhes-destaque" style="color:var(--purple);">+ ${fmtMoeda(totalComissoes)}</span></div>`;
    
    // LINHA INTELIGENTE: Muda o texto dependendo se é Diarista ou Mensalista
    if(totalPresencaValor > 0) {
        const textoLabel = func.tipo === 'Diaria' ? '☀️ Diárias Realizadas' : '🚌 Vale Transporte';
        html += `<div class="detalhes-linha"><span>${textoLabel} (${diasPresenca} dias)</span><span class="detalhes-destaque">+ ${fmtMoeda(totalPresencaValor)}</span></div>`;
    }

    if(salarioBase > 0) html += `<div class="detalhes-linha"><span>📅 Salário Base Fixo</span><span class="detalhes-destaque">+ ${fmtMoeda(salarioBase)}</span></div>`;

    // Linha de Soma Total Ganho
    html += `<div class="detalhes-linha" style="background:var(--bg-soft); font-weight:bold; margin-top:5px;"><span>∑ Total Ganho</span><span>${fmtMoeda(totalGanho)}</span></div>`;

    // Linha do que já foi pago
    if(totalPago > 0) {
        html += `<div class="detalhes-linha" style="color:var(--danger);"><span>💸 Já Recebeu (Vales/Salário)</span><strong>- ${fmtMoeda(totalPago)}</strong></div>`;
    }

    // Saldo Final Grande
    html += `
        <div class="detalhes-total" style="display: flex; justify-content: space-between; padding: 15px 0 0 0; margin-top: 10px; border-top: 2px solid var(--text-main); font-weight: 800; font-size: 1.3rem; color:${corSaldo}">
            <span>DISPONÍVEL</span>
            <span>${fmtMoeda(saldoDisponivel)}</span>
        </div>
        <p style="font-size:0.75rem; color:var(--text-faint); text-align:center; margin-top:10px;">
            * Para Diaristas: Presente = 100% | Atrasado = 50% da diária.
        </p>
    `;

    el.innerHTML = html;
    document.getElementById('modalDetalhes').style.display = 'flex';
}

window.salvarPresencaDia = async function() {
    if(!checkPerm('pres')) return;

    const data = document.getElementById('dataPresenca').value;
    if(!data) return alert("Selecione uma data!");

    const cards = document.querySelectorAll('.presenca-card');
    if(cards.length === 0) return alert("Nenhum funcionário listado para salvar.");

    if (typeof window.salvarPresencaNuvem !== 'function') {
        return alert("A conexão da presença ainda não foi inicializada. Aguarde e tente novamente.");
    }

    let contador = 0;
    const alteracoesVisiveis = [];

    cards.forEach(card => {
        const idTexto = card.getAttribute('data-id');
        if (idTexto !== null && idTexto !== '') {
            const select = card.querySelector('.status-presenca');
            const status = select ? select.value : '';
            const inputObs = card.querySelector('.obs-presenca');
            const obs = inputObs ? inputObs.value : '';

            const funcionario = window.db.funcionarios.find(f => String(f.id) === String(idTexto));
            alteracoesVisiveis.push({
                id: funcionario ? funcionario.id : idTexto,
                status: status,
                obs: obs
            });

            if(status) contador++;
        }
    });

    const btnSalvar = document.getElementById('btnSalvarTopo');
    const operacao = iniciarOperacao(`salvar-presenca:${data}`, btnSalvar, '💾 Salvando...');
    if (!operacao) return;

    let listaFinal = null;
    try {
        listaFinal = await window.salvarPresencaNuvem(data, alteracoesVisiveis);
        window.db.presencas[data] = listaFinal;
        registrarLog('Presenca', `Salvou chamada de ${fmtData(data)} (${contador} registros)`);
    } catch (erro) {
        console.error("Falha ao salvar presença:", erro);
        alert("❌ ERRO: a presença não foi confirmada na nuvem.");
    } finally {
        finalizarOperacao(operacao, FIREBASE_AREAS.presencas);
    }

    if (!listaFinal) return;

    if(btnSalvar) {
        const textoOriginal = operacao.textoOriginal;
        btnSalvar.innerText = "✅ Salvo!";
        btnSalvar.style.backgroundColor = "#27ae60";

        setTimeout(() => {
            if (btnSalvar.dataset.saving !== 'true') {
                btnSalvar.innerText = textoOriginal;
                btnSalvar.style.backgroundColor = "";
            }
        }, 2000);
    } else {
        alert("✅ Lista Salva com Sucesso!");
    }

    window.carregarListaPresenca();
}

// ============================================================
// === NOVA LÓGICA DE FILTRO SEMANAL (COLE NO FINAL DO ARQUIVO) ===
// ============================================================

// 1. Descobre a Segunda e o Domingo da semana baseada na data escolhida
window.getRangeDatas = function(tipo, dataBaseStr) {
    // Se for MÊS, retorna nulo pra usar a lógica antiga
    if (tipo === 'MES') return null;

    const dataBase = new Date(dataBaseStr + 'T12:00:00'); 
    const diaSemana = dataBase.getDay(); // 0=Dom, 1=Seg...
    
    // Volta até a Segunda-Feira
    const diffSegunda = dataBase.getDate() - (diaSemana === 0 ? 6 : diaSemana - 1);
    
    const start = new Date(dataBase);
    start.setDate(diffSegunda); // Segunda-feira

    const end = new Date(start);
    end.setDate(start.getDate() + 6); // Domingo

    // Se escolheu "Semana Passada", volta 7 dias
    if (tipo === 'SEMANA_PASSADA') {
        start.setDate(start.getDate() - 7);
        end.setDate(end.getDate() - 7);
    }
    
    const fmt = (d) => d.toISOString().split('T')[0];
    return { start: fmt(start), end: fmt(end) };
}

// 2. Soma Ganhos (Diárias + Comissões) SÓ dentro das datas
window.calcularGanhosRange = function(idFunc, startStr, endStr) {
    const func = window.db.funcionarios.find(f => f.id == idFunc);
    if (!func) return 0;

    let ganhos = 0;
    const valorDiaria = parseFloat(func.salario) || 0;
    const valorPassagem = parseFloat(func.passagem) || 0;

    // A. Varre dias de presença
    Object.keys(window.db.presencas).forEach(dia => {
        if (dia >= startStr && dia <= endStr) {
            const registro = window.db.presencas[dia].find(r => r.id == idFunc);
            if (registro) {
                if (func.tipo === 'Diaria') {
                    if (registro.status === 'Presente') ganhos += valorDiaria;
                    if (registro.status === 'Atrasado') ganhos += (valorDiaria / 2);
                } else {
                    // Mensalista na visão semanal: conta só passagem/presença
                    if (['Presente', 'Atrasado'].includes(registro.status)) {
                        ganhos += valorPassagem;
                    }
                }
            }
        }
    });

    // B. Comissões / Extras
    window.db.extras.forEach(e => {
        if (e.data >= startStr && e.data <= endStr) {
            if (String(e.idFunc) === String(idFunc) && e.tipo === 'Comissao') {
                ganhos += e.valor;
            }
        }
    });

    // C. Motoboy
    if (window.db.entregas) {
        window.db.entregas.forEach(e => {
            if (e.data >= startStr && e.data <= endStr && String(e.idFunc) === String(idFunc)) {
                ganhos += e.valorTotal;
            }
        });
    }

    return ganhos;
}

// 3. Soma Pagamentos (Vales) SÓ dentro das datas
window.getPagamentosRange = function(idFunc, startStr, endStr) {
    return window.db.pagamentos.reduce((acc, p) => {
        if (String(p.idFunc) === String(idFunc)
            && window.SaldoMes.dataNaFolha(p) >= startStr
            && window.SaldoMes.dataNaFolha(p) <= endStr
            && pagamentoDescontaSaldo(p)) {
            return acc + p.valor;
        }
        return acc;
    }, 0);
}


// --- FUNÇÃO DE TELETRANSPORTE (DO CARD PARA O PAGAMENTO) ---
window.irParaPagamento = function(idFunc) {
    // 1. Acha o botão do menu de pagamentos pra deixar ele "aceso" na barra lateral
    const btnMenu = document.querySelector("button[onclick*='pagamentos']");
    
    // 2. Muda a tela visualmente para a seção de Pagamentos
    window.showSection('pagamentos', btnMenu);

    // 3. Seleciona o funcionário no Dropdown lá da tela de pagamentos
    const select = document.getElementById('selectFuncionarioPagamento');
    
    if(select) {
        // Define o valor do select
        select.value = idFunc;
        
        // 4. Força o sistema a carregar os dados desse funcionário (Totais, Vales, etc)
        // Isso faz aparecer o card verde/vermelho com os cálculos
        if(window.atualizarPainelPagamentos) {
            window.atualizarPainelPagamentos();
        }
        
        // 5. Rola a tela pra cima pra facilitar a visão
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
        console.error("Erro: Não achei o campo de seleção de funcionário.");
    }
}

// --- FUNÇÃO CÉREBRO: O CÁLCULO MESTRE DO SISTEMA (CORRIGIDO) ---
window.calcularSaldoExato = function(f, dataRefStr, tipoPeriodo) {
    let totalGanhos = 0;
    let totalPago = 0;
    let dividaAnt = 0;

    // --- MODO 1: MÊS COMPLETO (Acumulado) ---
    if (tipoPeriodo === 'MES') {
        totalGanhos = window.calcularGanhosNoMes(f.id, dataRefStr);
        totalPago = window.getTotalPagoNoMes(f.id, dataRefStr);
        
        // CORREÇÃO AQUI: Agora chama a função certa "getSaldoMesAnterior"
        if(window.getSaldoMesAnterior) {
            dividaAnt = window.getSaldoMesAnterior(f.id, dataRefStr);
        }
    } 
    
    // --- MODO 2: SEMANAL ---
    else {
        const dataBase = new Date(dataRefStr + 'T12:00:00');
        const diaSemana = dataBase.getDay(); 
        const diffSegunda = dataBase.getDate() - (diaSemana === 0 ? 6 : diaSemana - 1);
        
        // Define a SEMANA DO SALÁRIO (Segunda a Domingo)
        const start = new Date(dataBase); start.setDate(diffSegunda);
        const end = new Date(start); end.setDate(start.getDate() + 6);

        if (tipoPeriodo === 'SEMANA_PASSADA') {
            start.setDate(start.getDate() - 7); end.setDate(end.getDate() - 7);
        }
        
        const fmt = (d) => d.toISOString().split('T')[0];
        const rangeSalario = { start: fmt(start), end: fmt(end) };
        
        // Define a SEMANA DA PASSAGEM (Anterior)
        const startPass = new Date(start); startPass.setDate(start.getDate() - 7);
        const endPass = new Date(end); endPass.setDate(end.getDate() - 7);
        const rangePassagem = { start: fmt(startPass), end: fmt(endPass) };

        const valorDiaria = parseFloat(f.salario) || 0;
        const valorPassagem = parseFloat(f.passagem) || 0;

        // A. SALÁRIO PROPORCIONAL
        if (f.tipo !== 'Diaria') {
            totalGanhos += (valorDiaria / 30) * 7; 
        }

        // B. PRESENÇAS / PASSAGEM
        Object.keys(window.db.presencas).forEach(dia => {
            const registro = window.db.presencas[dia].find(r => r.id == f.id);
            if (!registro) return;

            if (f.tipo === 'Diaria') {
                if (dia >= rangeSalario.start && dia <= rangeSalario.end) {
                    if (registro.status === 'Presente') totalGanhos += valorDiaria;
                    if (registro.status === 'Atrasado') totalGanhos += (valorDiaria / 2);
                }
            } else {
                if (dia >= rangePassagem.start && dia <= rangePassagem.end) {
                    if(['Presente', 'Atrasado'].includes(registro.status)) {
                        totalGanhos += valorPassagem;
                    }
                }
            }
        });

        // C. EXTRAS E ENTREGAS
        window.db.extras.forEach(e => {
            if (e.data >= rangeSalario.start && e.data <= rangeSalario.end) {
                if ((String(e.idFunc) === String(f.id) || e.beneficiario === f.nome) && e.tipo === 'Comissao') {
                    totalGanhos += e.valor;
                }
            }
        });
        if (window.db.entregas) {
            window.db.entregas.forEach(e => {
                if (e.data >= rangeSalario.start && e.data <= rangeSalario.end && String(e.idFunc) === String(f.id)) {
                    totalGanhos += e.valorTotal;
                }
            });
        }

        totalPago = window.getPagamentosRange(f.id, rangeSalario.start, rangeSalario.end);
    }

    return (totalGanhos + dividaAnt) - totalPago;
}
// ============================================================
// === MÓDULO BI (VISÃO DE ÁGUIA 2.0) ===
// ============================================================

let chartExpandido = null;
let contextoAtualBI = '';

window.abrirGraficoBI = function(tipo) {
    contextoAtualBI = tipo;
    const modal = document.getElementById('modalGraficozao');
    const titulo = document.getElementById('tituloGraficoExpandido');
    const selectTipo = document.getElementById('biTipoGrafico');
    
    // Datas Padrão
    if(!document.getElementById('biDataInicio').value) {
        const hoje = new Date();
        document.getElementById('biDataInicio').value = new Date(hoje.getFullYear(), hoje.getMonth(), 1).toISOString().split('T')[0];
        document.getElementById('biDataFim').value = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).toISOString().split('T')[0];
    }

    // Recupera preferência
    const pref = localStorage.getItem(`pref_grafico_${tipo}`);
    selectTipo.value = pref || ((tipo === 'financeiro') ? 'doughnut' : 'bar');

    titulo.innerText = (tipo === 'financeiro') ? "💰 Análise Financeira" : "🏆 Performance de Vendas";
    modal.style.display = 'flex';
    
    setTimeout(() => window.filtrarGraficoExpandido(), 100);
}

window.filtrarGraficoExpandido = function() {
    const inicio = document.getElementById('biDataInicio').value;
    const fim = document.getElementById('biDataFim').value;
    const tipo = document.getElementById('biTipoGrafico').value;
    const resumo = document.getElementById('biResumo');

    if (!inicio || !fim) return;
    localStorage.setItem(`pref_grafico_${contextoAtualBI}`, tipo);

    let labels = [], valores = [], cores = [], total = 0;

    if (contextoAtualBI === 'financeiro') {
        let sal = 0, com = 0, moto = 0, loja = 0;
        window.db.pagamentos.forEach(p => { if (p.data >= inicio && p.data <= fim) sal += p.valor; });
        window.db.extras.forEach(e => {
            if (e.data >= inicio && e.data <= fim) {
                if (e.tipo === 'Despesa') loja += e.valor; else com += e.valor;
            }
        });
        if(window.db.entregas) window.db.entregas.forEach(e => { if (e.data >= inicio && e.data <= fim) moto += e.valorTotal; });

        labels = ['Salários', 'Comissões', 'Motoboys', 'Despesas'];
        valores = [sal, com, moto, loja];
        cores = [corTema('--success'), corTema('--purple'), corTema('--moto'), corTema('--danger')];
        total = sal + com + moto + loja;
        resumo.innerHTML = `Gasto Total: <span style="color:var(--danger)">${total.toLocaleString('pt-BR', {style:'currency', currency:'BRL'})}</span>`;
    
    } else { // Vendas
        let ranking = {};
        window.db.extras.forEach(e => {
            if (e.data >= inicio && e.data <= fim && e.tipo === 'Comissao' && e.categoria !== 'Diaria') {
                let taxa = obterTaxaComissaoRegistro(e);
                let val = e.valor / taxa;
                if(!ranking[e.beneficiario]) ranking[e.beneficiario] = 0;
                ranking[e.beneficiario] += val;
                total += val;
            }
        });
        const sorted = Object.entries(ranking).sort(([,a],[,b]) => b-a);
        labels = sorted.map(i=>i[0]); valores = sorted.map(i=>i[1]);
        cores = valores.map(()=>corTema('--gold'));
        resumo.innerHTML = `Vendido: <span style="color:var(--warning)">${total.toLocaleString('pt-BR', {style:'currency', currency:'BRL'})}</span>`;
    }

    const ctx = document.getElementById('canvasGraficozao').getContext('2d');
    if (chartExpandido) chartExpandido.destroy();

    const options = { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } };
    if (tipo === 'bar' || tipo === 'line') options.scales = { y: { beginAtZero: true } };

    chartExpandido = new Chart(ctx, { type: tipo, data: { labels, datasets: [{ label: 'R$', data: valores, backgroundColor: cores }] }, options });
}


// --- FUNÇÃO DO CLIQUE NO DROPDOWN BONITO (AGORA 100% BLINDADA) ---
window.selecionarFuncionarioCustom = function(id, nome) {
    document.getElementById('customSelectLabel').innerHTML = id ? `✅ ${nome}` : `🔍 Selecione um funcionário...`;
    document.getElementById('customSelectDropdown').classList.remove('show');
    const busca = document.getElementById('customSelectSearch');
    if(busca) busca.value = ''; 
    window.filtrarCustomSelect(); 

    const selectOriginal = document.getElementById('selectFuncionarioPagamento');
    if(selectOriginal) {
        // 🚨 A MÁGICA SALVADORA: Se o <option> não existir no select escondido, a gente cria ele na marra!
        let optionExists = Array.from(selectOriginal.options).some(opt => opt.value === String(id));
        if (!optionExists) {
            selectOriginal.insertAdjacentHTML('beforeend', `<option value="${id}">${nome}</option>`);
        }
        
        selectOriginal.value = id; // Agora a seleção funciona 100%
        if(window.atualizarPainelPagamentos) window.atualizarPainelPagamentos(); 
    }
}

// --- VARIÁVEL GLOBAL PRA SABER QUAL ABA TÁ ABERTA ---
let modoPagamentoAtual = 'Salario'; 

window.mudarModoPagamento = function(modo) {
    modoPagamentoAtual = modo;
    document.querySelectorAll('.pay-tab').forEach(t => t.classList.remove('active'));
    document.getElementById('tab' + modo).classList.add('active');
    
    const tipoSelect = document.getElementById('tipoLancamento');
    if(tipoSelect) tipoSelect.value = modo === 'Salario' ? 'Pagamento' : modo;

    const divSubTipo = document.getElementById('divSubTipoSalario');
    if(divSubTipo) divSubTipo.style.display = (modo === 'Salario') ? 'flex' : 'none';
    const divParcelas = document.getElementById('divParcelasVale');
    if(divParcelas) divParcelas.style.display = (modo === 'Vale') ? 'flex' : 'none';
    if (window.atualizarResumoParcelasVale) window.atualizarResumoParcelasVale();
    
    if (window.atualizarPainelPagamentos) window.atualizarPainelPagamentos(); 
}

// --- ATUALIZA A TELA DE PAGAMENTOS (CÓDIGO ORIGINAL + CORREÇÃO ABSOLUTA) ---
window.atualizarPainelPagamentos = function() {
    const selectNativo = document.getElementById('selectFuncionarioPagamento');
    const dataInput = document.getElementById('dataPagamento')?.value; 
    const filtroPeriodo = document.getElementById('filtroPeriodoPagamento'); 
    
    const divAviso = document.getElementById('avisoSaldo');
    const divResumo = document.getElementById('resumoFinanceiro');
    const gridPag = document.getElementById('gridPagamentos');
    const divLista = document.getElementById('customSelectOptionsList');
    const funcionariosAtivos = obterFuncionariosAtivosOrdenados();
    const selecaoAtual = selectNativo ? selectNativo.value : '';

    // 1. MÁGICA DA BUSCA BONITA: Força a atualização do SELECT escondido sempre!
    if (divLista) {
        let htmlLista = `
            <div class="custom-option-item" onclick="selecionarFuncionarioCustom('', '🔍 Selecione um funcionário...')">
                <div class="custom-opt-avatar" style="background:#e74c3c">❌</div>
                <div class="custom-opt-info"><span class="custom-opt-name">Limpar Seleção</span></div>
            </div>
        `;
        let htmlNativo = '<option value="">Selecione...</option>';
        
        funcionariosAtivos.forEach(f => {
            const inicial = f.nome ? f.nome.charAt(0).toUpperCase() : '👤';
            const nomeLower = (f.nome || '').toLowerCase();
            
            htmlLista += `
                <div class="custom-option-item" data-nome="${nomeLower}" onclick="window.selecionarFuncionarioCustom('${f.id}', '${f.nome}')">
                    <div class="custom-opt-avatar">${inicial}</div>
                    <div class="custom-opt-info">
                        <span class="custom-opt-name">${f.nome}</span>
                        <span class="custom-opt-role">
                            <span class="role-badge">${f.cargo || 'S/ Cargo'}</span>
                            <span class="empresa-badge">${f.empresa || 'S/ Empresa'}</span>
                        </span>
                    </div>
                </div>
            `;
            htmlNativo += `<option value="${f.id}">${f.nome}</option>`;
        });

        divLista.innerHTML = htmlLista;
        if (selectNativo) {
            selectNativo.innerHTML = htmlNativo;
            selectNativo.value = funcionariosAtivos.some(f => String(f.id) === String(selecaoAtual)) ? String(selecaoAtual) : '';
        }
    }

    const idFunc = selectNativo ? selectNativo.value : '';
    atualizarLabelFuncionarioPagamento(idFunc);

    // 2. SE NINGUÉM ESTIVER SELECIONADO, ESCONDE TUDO
    if(!idFunc) { 
        if(divAviso) divAviso.style.display = 'none'; 
        if(gridPag) gridPag.innerHTML = '<p style="text-align:center; width:100%; color:var(--text-faint); margin-top: 20px;">🔍 Selecione um guerreiro acima para ver o histórico e o saldo.</p>';
        return; 
    }

    // 3. SEU CÓDIGO ORIGINAL COMEÇA AQUI EMBAIXO
    const dataRefStr = dataInput ? dataInput : new Date().toISOString().split('T')[0];
    const tipoPeriodo = filtroPeriodo ? filtroPeriodo.value : 'MES';
    const cadastro = window.db.funcionarios.find(f => String(f.id) === String(idFunc));
    if(!cadastro) return;
    const func = window.SaldoMes.vigente(cadastro, dataRefStr);
    
    let range = null;
    if(tipoPeriodo !== 'MES' && window.getRangeDatas) range = window.getRangeDatas(tipoPeriodo, dataRefStr);

    let totalComissoes = 0;
    let totalEntregas = 0;

    if(tipoPeriodo === 'MES') {
        if(window.getTotalComissoesMes) totalComissoes = window.getTotalComissoesMes(idFunc, dataRefStr);
        if(window.getTotalMotoboyMes) totalEntregas = window.getTotalMotoboyMes(idFunc, dataRefStr);
    } else if (range) {
        (window.db.extras || []).forEach(e => {
            if(e.data >= range.start && e.data <= range.end && (String(e.idFunc) === String(idFunc) || e.beneficiario === func.nome) && e.tipo === 'Comissao') {
                totalComissoes += e.valor;
            }
        });
        if (window.db.entregas) {
            window.db.entregas.forEach(e => {
                if(e.data >= range.start && e.data <= range.end && String(e.idFunc) === String(idFunc)) {
                    totalEntregas += e.valorTotal;
                }
            });
        }
    }

    const valorPassagem = parseFloat(func.passagem) || 0;
    const valorDiaria = parseFloat(func.salario) || 0;
    const [anoRef, mesRef] = dataRefStr.split('-');

    let valorTotalPassagem = 0;
    let valorTotalDiarias = 0;
    let diasContados = 0;
    let diasPassagemList = []; 

    Object.keys(window.db.presencas || {}).forEach(diaStr => {
        let deveContar = false;
        if(tipoPeriodo === 'MES') { if(diaStr.startsWith(`${anoRef}-${mesRef}`)) deveContar = true; }
        else if (range) { if(diaStr >= range.start && diaStr <= range.end) deveContar = true; }

        if(deveContar) {
            const reg = window.db.presencas[diaStr].find(r => String(r.id) === String(idFunc));
            if(reg) {
                if(func.tipo !== 'Diaria' && ['Presente', 'Atrasado'].includes(reg.status)) {
                    valorTotalPassagem += valorPassagem;
                    diasContados++;
                    const partesDia = diaStr.split('-');
                    diasPassagemList.push(`${partesDia[2]}/${partesDia[1]}`);
                } else if(func.tipo === 'Diaria') {
                    if(reg.status === 'Presente') { valorTotalDiarias += valorDiaria; diasContados++; }
                    else if (reg.status === 'Atrasado') { valorTotalDiarias += (valorDiaria / 2); diasContados++; }
                }
            }
        }
    });

    let salarioBase = 0;
    let saldoAnteriorSalario = 0;
    let saldoAnteriorPassagem = 0;

    if(tipoPeriodo === 'MES' && window.getSaldoMesAnterior) {
        const saldos = window.getSaldoMesAnterior(idFunc, dataRefStr);
        if (typeof saldos === 'object') {
            saldoAnteriorSalario = saldos.salario || 0;
            saldoAnteriorPassagem = saldos.passagem || 0;
        }
    }

    if(func.tipo !== 'Diaria') {
        if(tipoPeriodo === 'MES' && window.calcularTetoLiberado) {
            salarioBase = window.calcularTetoLiberado(func, dataRefStr) || 0;
        } else if (range) {
            salarioBase = (valorDiaria / 30) * 7;
        } else {
            salarioBase = valorDiaria;
        }
    }

    const ganhosPassagemTotal = valorTotalPassagem + saldoAnteriorPassagem;
    const ganhosSalarioTotal = salarioBase + valorTotalDiarias + totalComissoes + totalEntregas + saldoAnteriorSalario;

    let pagoSalario = 0;
    let pagoPassagem = 0;
    let totalValesAbertos = 0;
    let totalValesDescontados = 0;
    let pagamentosDesteCara = []; 

    (window.db.pagamentos || []).forEach(p => {
        if(String(p.idFunc) !== String(idFunc)) return;
        const entra = lancamentoNoPeriodo(p, tipoPeriodo, dataRefStr, range);

        if(entra) {
            pagamentosDesteCara.push(p);
            if(p.tipo === 'Passagem') pagoPassagem += p.valor;
            else if(p.tipo === 'Vale') {
                if(normalizarStatusVale(p.status) === 'PENDENTE') totalValesAbertos += p.valor;
                else totalValesDescontados += p.valor;
            }
            else pagoSalario += p.valor;
        }
    });

    const saldoLiquidoPassagem = ganhosPassagemTotal - pagoPassagem;
    const saldoLiquidoSalario = ganhosSalarioTotal - pagoSalario - totalValesDescontados; 

    // Saldo de dezembro a conferir, origem do saldo anterior e vales antigos (conferencia.js).
    const avisosConferencia = (aba) => (tipoPeriodo === 'MES' && aba !== 'vale' && window.htmlOrigemSaldo ? window.htmlOrigemSaldo(idFunc, dataRefStr, aba) : '')
        + (aba !== 'passagem' && window.htmlAvisoValesAntigos ? window.htmlAvisoValesAntigos(idFunc) : '');

    if(divAviso) {
        divAviso.style.display = 'block';
        let htmlDetalhes = `<div style="margin-top:10px; padding-top:8px; border-top:1px solid var(--border-color); font-size:0.85rem;">`;

        if(modoPagamentoAtual === 'Salario') {
            const cor = saldoLiquidoSalario >= 0 ? 'var(--tint-green)' : 'var(--tint-red)';
            const textoCor = 'var(--text-main)';
            const corBorda = saldoLiquidoSalario >= 0 ? 'var(--success)' : 'var(--danger)';
            divAviso.style.backgroundColor = cor;
            divAviso.style.color = textoCor;
            divAviso.style.border = `1px solid ${corBorda}`;

            if(saldoAnteriorSalario !== 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; font-weight:bold;"><span>${saldoAnteriorSalario > 0 ? '💚 Crédito Anterior' : '🔻 Dívida Anterior'}:</span> <span>${fmtMoeda(saldoAnteriorSalario)}</span></div>`;            
            if(salarioBase > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between;"><span>📅 Salário Base:</span> <span>${fmtMoeda(salarioBase)}</span></div>`;
            if(valorTotalDiarias > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between;"><span>☀️ Diárias (${diasContados}):</span> <span>${fmtMoeda(valorTotalDiarias)}</span></div>`;
            if(totalComissoes > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--purple);"><span>⭐ Comissões:</span> <span>${fmtMoeda(totalComissoes)}</span></div>`;
            if(totalEntregas > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--moto);"><span>🏍️ Entregas:</span> <span>${fmtMoeda(totalEntregas)}</span></div>`;
            
            if(totalValesAbertos > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--orange); font-weight:bold; margin-top:5px; border-top:1px dashed var(--border-color); padding-top:5px;"><span>⚠️ Vales Pendentes (NÃO descontado ainda):</span> <span>${fmtMoeda(totalValesAbertos)}</span></div>`;
            if(totalValesDescontados > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--danger); font-weight:bold; margin-top:5px; border-top:1px dashed var(--border-color); padding-top:5px;"><span>🎫 Vales Já Descontados:</span> <span>- ${fmtMoeda(totalValesDescontados)}</span></div>`;
            if(pagoSalario > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--danger); margin-top:5px; border-top:1px dashed var(--border-color); padding-top:5px;"><span>💸 Já Recebido:</span> <span>- ${fmtMoeda(pagoSalario)}</span></div>`;
            
            htmlDetalhes += `</div>`;
            // Extrato: cada valor com a loja de onde vem, e o total a receber no fim.
            if (window.htmlExtratoFuncionario) {
                const dentroDoPeriodo = (d) => (tipoPeriodo === 'MES' ? String(d).startsWith(dataRefStr.slice(0, 7)) : !!range && d >= range.start && d <= range.end);
                const htmlExtrato = window.htmlExtratoFuncionario({
                    func, dentro: dentroDoPeriodo, totalComissoes, salarioBase, diarias: valorTotalDiarias, diasDiarias: diasContados,
                    entregas: totalEntregas, saldoAnterior: saldoAnteriorSalario, valesDescontados: totalValesDescontados,
                    jaPago: pagoSalario, valesPendentes: totalValesAbertos, liquido: saldoLiquidoSalario,
                    periodo: tipoPeriodo === 'MES' ? `${dataRefStr.slice(5, 7)}/${dataRefStr.slice(0, 4)}` : (range ? `${fmtData(range.start)} a ${fmtData(range.end)}` : ''),
                });
                if (htmlExtrato) htmlDetalhes = htmlExtrato;
            }

            divAviso.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                    <span style="font-size:1.4rem;">💰 Líquido Salário: <strong>${fmtMoeda(saldoLiquidoSalario)}</strong></span>
                    ${func.pix ? `<div style="font-size:0.9rem; background:rgba(255,255,255,0.4); padding:4px 8px; border-radius:4px; border:1px solid rgba(0,0,0,0.1);"><strong>🔑 Pix:</strong> ${func.pix} <button class="btn-copy" onclick="window.copiarTexto('${func.pix}')">📋</button></div>` : ``}
                </div>
                ${avisosConferencia('salario')}
                ${htmlDetalhes}
                <div style="font-size:0.8rem; margin-top:5px; text-align:center; opacity:0.8;">(Passagem e Vales na outra aba)</div>
            `;
            const inputVal = document.getElementById('valorPagamento');
            if(inputVal && document.activeElement !== inputVal) inputVal.value = saldoLiquidoSalario > 0 ? saldoLiquidoSalario.toFixed(2) : '';

        } else if(modoPagamentoAtual === 'Vale') {
            const cor = 'var(--tint-orange)';
            const textoCor = 'var(--text-main)';
            divAviso.style.backgroundColor = cor;
            divAviso.style.color = textoCor;
            divAviso.style.border = `1px solid var(--warning)`;

            htmlDetalhes += `<div style="display:flex; justify-content:space-between;"><span>💰 Saldo Total do Mês (Bruto):</span> <span>${fmtMoeda(ganhosSalarioTotal)}</span></div>`;
            if(pagoSalario > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--danger);"><span>💸 Salário Já Pago:</span> <span>- ${fmtMoeda(pagoSalario)}</span></div>`;
            
            htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--orange); font-weight:bold; margin-top:5px; border-top:1px dashed #e67e22; padding-top:5px;"><span>⚠️ Vales Pendentes:</span> <span>${fmtMoeda(totalValesAbertos)}</span></div>`;
            if(totalValesDescontados > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--danger); font-weight:bold; margin-top:5px; border-top:1px dashed #e67e22; padding-top:5px;"><span>🎫 Vales Já Descontados:</span> <span>- ${fmtMoeda(totalValesDescontados)}</span></div>`;

            htmlDetalhes += `</div>`;

            divAviso.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                    <span style="font-size:1.4rem;">🎫 Total Pendente p/ Descontar: <strong>${fmtMoeda(totalValesAbertos)}</strong></span>
                </div>
                ${avisosConferencia('vale')}
                ${htmlDetalhes}
                <div style="font-size:0.8rem; margin-top:5px; text-align:center; opacity:0.8; font-weight:bold; color:var(--orange);">(O vale listado NÃO desconta do salário até você clicar em "Descontar do Salário" lá embaixo)</div>
            `;
            const inputVal = document.getElementById('valorPagamento');
            if(inputVal && document.activeElement !== inputVal) inputVal.value = ''; 
        
        } else {
            const cor = saldoLiquidoPassagem >= 0 ? 'var(--tint-purple)' : 'var(--tint-red)';
            const textoCor = 'var(--text-main)';
            const corBorda = saldoLiquidoPassagem >= 0 ? 'var(--purple)' : 'var(--danger)';
            divAviso.style.backgroundColor = cor;
            divAviso.style.color = textoCor;
            divAviso.style.border = `1px solid ${corBorda}`;

            if(saldoAnteriorPassagem !== 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; font-weight:bold;"><span>${saldoAnteriorPassagem > 0 ? '💚 Crédito Anterior' : '🔻 Dívida Anterior'}:</span> <span>${fmtMoeda(saldoAnteriorPassagem)}</span></div>`;

            if(valorTotalPassagem > 0) {
                htmlDetalhes += `<div style="display:flex; justify-content:space-between;"><span>🚌 Passagem Acumulada (${diasContados}d):</span> <span>${fmtMoeda(valorTotalPassagem)}</span></div>`;
                if (diasPassagemList.length > 0) htmlDetalhes += `<div style="font-size:0.75rem; color:var(--purple); opacity:0.8; margin-top:2px; margin-bottom:5px; font-style:italic;">Dias computados: ${diasPassagemList.join(', ')}</div>`;
            }
            if(pagoPassagem > 0) htmlDetalhes += `<div style="display:flex; justify-content:space-between; color:var(--danger);"><span>💸 Já Pago:</span> <span>- ${fmtMoeda(pagoPassagem)}</span></div>`;
            htmlDetalhes += `</div>`;

            divAviso.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                    <span style="font-size:1.4rem;">🚌 Líquido Passagem: <strong>${fmtMoeda(saldoLiquidoPassagem)}</strong></span>
                </div>
                ${avisosConferencia('passagem')}
                ${htmlDetalhes}
            `;
            const inputVal = document.getElementById('valorPagamento');
            if(inputVal && document.activeElement !== inputVal) inputVal.value = saldoLiquidoPassagem > 0 ? saldoLiquidoPassagem.toFixed(2) : '';
        }
    }

    if(divResumo) {
        divResumo.style.display = 'flex';
        const sSalario = document.getElementById('resumoSalario'); if(sSalario) sSalario.innerText = fmtMoeda(pagoSalario);
        const sPassagem = document.getElementById('resumoPassagem'); if(sPassagem) sPassagem.innerText = fmtMoeda(pagoPassagem);
        const sVale = document.getElementById('resumoVale'); if(sVale) sVale.innerText = fmtMoeda(totalValesDescontados); 
    }

    // 4. RENDERIZA OS PAGAMENTOS ANTIGOS DESSE FUNCIONÁRIO LÁ EMBAIXO
    if (window.filtrarGridPagamentos) {
        window.filtrarGridPagamentos(idFunc, tipoPeriodo, dataRefStr, range);
    } else {
        if (gridPag) {
            gridPag.innerHTML = '';
            if(pagamentosDesteCara.length === 0) {
                 gridPag.innerHTML = '<p style="text-align:center; width:100%; color:var(--text-faint); margin-top: 20px;">Nenhum pagamento registrado neste período.</p>';
            } else {
                pagamentosDesteCara.sort((a,b) => new Date(b.data) - new Date(a.data));
                pagamentosDesteCara.forEach(pag => {
                    let icone = '💰'; let corBorda = 'var(--success)'; let corValor = 'var(--success)';
                    if(pag.tipo === 'Vale') { icone = '🎫'; corBorda = 'var(--warning)'; corValor = 'var(--warning)'; }
                    if(pag.tipo === 'Passagem') { icone = '🚌'; corBorda = 'var(--purple)'; corValor = 'var(--purple)'; }
                    const d = pag.data ? pag.data.split('-').reverse().join('/') : '--/--/----';
                    gridPag.insertAdjacentHTML('beforeend', `
                        <div class="pagamento-card" style="border-top-color: ${corBorda}; margin-bottom: 10px;">
                            <div class="pag-header">
                                <span class="pag-date">📅 ${d}</span>
                                <div style="display:flex; gap:5px;">
                                    <button class="btn-print-pag" onclick="window.gerarRecibo(${pag.id})" title="Imprimir Recibo">🖨️</button>
                                    <button class="btn-delete-pag" onclick="window.removerPagamento(${pag.id})" title="Apagar Lançamento">🗑️</button>
                                </div>
                            </div>
                            <div class="pag-nome">${icone} ${pag.tipo} ${seloOrigem(pag)} ${seloParcela(pag)}</div>
                            <div class="pag-footer">
                                <span class="pag-valor" style="color: ${corValor};">${fmtMoeda(pag.valor)}</span>
                            </div>
                        </div>`);
                });
            }
        }
    }
}
// O lançamento entra no período aberto? Vale descontado conta no dia do desconto,
// e vale pendente de antes continua aparecendo até ser descontado.
function lancamentoNoPeriodo(p, tipoPeriodo, dataRefStr, range) {
    const mes = dataRefStr.slice(0, 7);
    if (window.SaldoMes.valeAtrasado(p, range ? range.start : `${mes}-01`)) return true;
    const dia = window.SaldoMes.dataNaFolha(p);
    return range ? (dia >= range.start && dia <= range.end) : (tipoPeriodo === 'MES' && dia.startsWith(mes));
}

// 3. Atualiza a Lista de Pagamentos (Visual - Agora separando pelas Abas!)
window.filtrarGridPagamentos = function(idFunc, tipoPeriodo, dataRefStr, range) {
    const gridPag = document.getElementById('gridPagamentos');
    if(!gridPag) return;
    gridPag.innerHTML = '';

    let lista = window.db.pagamentos.filter(p => {
        if(String(p.idFunc) !== String(idFunc)) return false;
        if(!lancamentoNoPeriodo(p, tipoPeriodo, dataRefStr, range)) return false;

        // 🔮 MAGIA DO FILTRO DAS ABAS: Só mostra os cards da aba que está aberta
        if (modoPagamentoAtual === 'Salario' && p.tipo !== 'Pagamento') return false;
        if (modoPagamentoAtual === 'Vale' && p.tipo !== 'Vale') return false;
        if (modoPagamentoAtual === 'Passagem' && p.tipo !== 'Passagem') return false;

        return true;
    });

    lista.sort((a,b) => new Date(b.data) - new Date(a.data));
    window.renderizarCardsPagamento(lista);
}

// 4. Lançar (Agora sabe qual aba está aberta)
// 4. Lançar (Agora sabe qual aba está aberta automaticamente)
window.lancarPagamento = async function() {
    if(!checkPerm('fin')) return; 

    const idFunc = document.getElementById('selectFuncionarioPagamento').value;
    const valor = parseFloat(document.getElementById('valorPagamento').value);
    const data = document.getElementById('dataPagamento').value;
    const desc = document.getElementById('descPagamento').value;
    
    let tipo = '';
    let statusVale = null;

    if(modoPagamentoAtual === 'Passagem') tipo = 'Passagem';
    else if(modoPagamentoAtual === 'Vale') {
        tipo = 'Vale';
        statusVale = 'PENDENTE';
    } else {
        tipo = 'Pagamento';
    }

    if(!idFunc || !Number.isFinite(valor) || valor <= 0 || !data) return alert("Preencha os campos obrigatórios com um valor maior que zero!");

    const func = window.db.funcionarios.find(f => f.id == idFunc);
    if(!func) return alert("Funcionário não encontrado!");
    if(!funcionarioEstaAtivo(func)) return alert("Não é possível registrar novos lançamentos para funcionário inativo.");

    // Vale: 1x, 2x ou 3x. Em mais de uma vez, cada parcela vira um vale pendente no mês dela.
    const parcelasVale = tipo === 'Vale' ? (parseInt(document.getElementById('parcelasVale')?.value, 10) || 1) : 1;
    if (parcelasVale > 1 && Math.round(valor * 100) < parcelasVale) return alert('Valor pequeno demais para parcelar.');

    const novoPag = {
        id: Date.now(),
        idFunc: String(idFunc),
        nomeFunc: func.nome,
        tipo: tipo,
        valor: valor,
        data: data,
        desc: desc || '',
        status: statusVale || 'PAGO'
    };

    const botaoRegistrar = document.getElementById('btnRegistrarPagamento');
    const operacao = iniciarOperacao('lancar-pagamento', botaoRegistrar, '💾 Salvando...');
    if (!operacao) return;

    let salvo = false;
    try {
        await salvarRegistro(FIREBASE_AREAS.pagamentos, novoPag.id, novoPag);
        upsertDbItem('pagamentos', novoPag);
        registrarLog('Financeiro', `Lançou ${tipo} de ${fmtMoeda(valor)} para ${func.nome}${parcelasVale > 1 ? ` em ${parcelasVale}x` : ''}`);
        salvo = true;
        if (parcelasVale > 1) {
            try {
                const parcelas = await window.parcelarValeNuvem(novoPag.id, parcelasVale);
                parcelas.forEach(item => upsertDbItem('pagamentos', item));
            } catch (erroParcelas) {
                console.error('Vale salvo, mas não parcelado:', erroParcelas);
                alert(`⚠️ O vale foi salvo inteiro (1x), mas não consegui dividir em ${parcelasVale}x. Use o botão "Parcelas" no cartão do vale.`);
            }
        }
    } catch (erro) {
        console.error("Falha ao salvar pagamento:", erro);
        alert("❌ ERRO: a operação não foi salva na nuvem.");
    } finally {
        finalizarOperacao(operacao, FIREBASE_AREAS.pagamentos);
    }

    if (!salvo) return;

    document.getElementById('valorPagamento').value = '';
    document.getElementById('descPagamento').value = '';
    const seletorParcelas = document.getElementById('parcelasVale');
    if (seletorParcelas) seletorParcelas.value = '1';
    window.atualizarResumoParcelasVale();

    window.atualizarPainelPagamentos();
    window.atualizarDashboard();
    alert("Operação registrada e confirmada na nuvem!");
}

// Avisa quando o vale é de um mês e está sendo cobrado (ou foi descontado) em outro.
function avisoMesDoVale(p) {
    if (p.tipo !== 'Vale') return '';
    const mesAberto = (document.getElementById('dataPagamento')?.value || hojeLocalIso()).slice(0, 7);
    if (window.SaldoMes.valeAtrasado(p, `${mesAberto}-01`)) return '<div class="pag-desc" style="color:var(--danger); font-weight:bold;">⚠️ Vale atrasado: é de um mês anterior e ainda não foi descontado</div>';
    const dia = window.SaldoMes.dataNaFolha(p);
    if (!dia) return '';
    return dia.slice(0, 7) !== p.data.slice(0, 7) ? `<div class="pag-desc">Descontado na folha de ${dia.slice(5, 7)}/${dia.slice(0, 4)}</div>` : '';
}

window.renderizarCardsPagamento = function(lista) {
    const grid = document.getElementById('gridPagamentos');
    if (lista.length === 0) { grid.innerHTML = '<p style="color:var(--text-faint); width:100%; text-align:center;">Nenhum registro.</p>'; return; }
    
    lista.forEach(p => {
        let cardClass = '', valorClass = '', icone = '';
        let botoesExtras = ''; // O Botão de Descontar do Vale

        if(p.tipo === 'Vale') {
            if (normalizarStatusVale(p.status) === 'PENDENTE') {
                cardClass = 'pagamento-card pag-vale'; 
                valorClass = 'pag-valor valor-vale'; 
                icone = '⏳ VALE (AGUARDANDO DESCONTO)';
                botoesExtras = `<button style="background:var(--success); color:white; border:none; padding:8px 10px; border-radius:4px; cursor:pointer; font-weight:bold; width:100%; margin-bottom:10px;" onclick="toggleStatusValePagamento(${p.id})">💸 Descontar do Salário Agora</button>`;
                botoesExtras += botoesParcelamento(p);
                // Descontar por aqui mudaria um mês que já fechou: vale antigo é resolvido na conferência.
                if (window.SaldoMes.valeAntigo(p)) botoesExtras = '<button type="button" class="btn-small" style="width:100%; margin-bottom:10px;" onclick="abrirConferencia(\'vales\')">📋 Vale antigo: conferir</button>';
            } else {
                cardClass = 'pagamento-card'; 
                cardClass += ' pag-salario'; 
                valorClass = 'pag-valor'; 
                icone = '✅ VALE (JÁ DESCONTADO)';
                botoesExtras = `<button style="background:#bdc3c7; color:white; border:none; padding:8px 10px; border-radius:4px; cursor:pointer; font-weight:bold; width:100%; margin-bottom:10px;" onclick="toggleStatusValePagamento(${p.id})">↩️ Desfazer Desconto</button>`;
            }
        } else if (p.tipo === 'Passagem') {
            cardClass = 'pagamento-card pag-passagem'; valorClass = 'pag-valor valor-passagem'; icone = '🚌 PASSAGEM';
        } else {
            cardClass = 'pagamento-card pag-salario'; valorClass = 'pag-valor valor-salario'; icone = '💰 SALÁRIO';
        }

        const card = document.createElement('div'); card.className = cardClass;
        
        // Deixa o card cinza/transparente se o vale já foi descontado
        if(p.tipo === 'Vale' && normalizarStatusVale(p.status) !== 'PENDENTE') {
            card.style.opacity = '0.7';
            card.style.borderTopColor = '#7f8c8d';
        }

        card.innerHTML = `
            <div class="pag-header"><span class="pag-date">📅 ${fmtData(p.data)}</span><div class="pag-nome">${p.nomeFunc}</div></div>
            <div class="pag-desc" style="font-weight:bold; font-size:0.8em; color:var(--text-sub);">${icone} ${seloOrigem(p)} ${seloParcela(p)}</div>
            <div class="pag-desc">"${p.desc || 'Sem descrição'}"</div>
            ${avisoMesDoVale(p)}
            ${botoesExtras}
            <div class="pag-footer">
                <div class="${valorClass}">${fmtMoeda(p.valor)}</div>
                <div>
                    <button class="btn-print-pag" onclick="gerarRecibo(${p.id})">🖨️</button>
                    <button class="btn-delete-pag" onclick="removerPagamento(${p.id})">🗑️</button>
                </div>
            </div>`;
        grid.appendChild(card);
    });
}
// ============================================================
// === SISTEMA DE BACKUP LOCAL (SEGURANÇA TOTAL) ===
// ============================================================

async function sincronizarBackupNaNuvem(estadoAnterior, estadoNovo) {
    const colecoesArray = [
        { chave: 'funcionarios', area: FIREBASE_AREAS.funcionarios },
        { chave: 'pagamentos', area: FIREBASE_AREAS.pagamentos },
        { chave: 'extras', area: FIREBASE_AREAS.extras },
        { chave: 'entregas', area: FIREBASE_AREAS.entregas },
        { chave: 'boletos', area: FIREBASE_AREAS.boletos }
    ];

    for (const { chave, area } of colecoesArray) {
        const antes = Array.isArray(estadoAnterior[chave]) ? estadoAnterior[chave] : [];
        const depois = Array.isArray(estadoNovo[chave]) ? estadoNovo[chave] : [];
        const idsNovos = new Set(depois.filter(item => item && item.id !== undefined).map(item => String(item.id)));

        for (const item of antes) {
            if (item && item.id !== undefined && !idsNovos.has(String(item.id))) {
                await deletarRegistro(area, item.id);
            }
        }

        for (const item of depois) {
            if (!item || item.id === undefined) continue;
            if (chave === 'pagamentos') {
                if (typeof window.restaurarPagamentoNuvem !== 'function') {
                    throw new Error('Restauração segura de pagamentos ainda não foi inicializada.');
                }
                await window.restaurarPagamentoNuvem(item.id, item);
            } else {
                await salvarRegistro(area, item.id, item);
            }
        }
    }

    const presencasAntes = estadoAnterior.presencas || {};
    const presencasDepois = estadoNovo.presencas || {};
    const datasNovas = new Set(Object.keys(presencasDepois));

    for (const data of Object.keys(presencasAntes)) {
        if (!datasNovas.has(data)) {
            await deletarRegistro(FIREBASE_AREAS.presencas, data);
        }
    }

    for (const [data, registros] of Object.entries(presencasDepois)) {
        await salvarRegistro(FIREBASE_AREAS.presencas, data, { data, registros });
    }
}

// 1. FUNÇÃO PARA BAIXAR O ARQUIVO (EXPORTAR)
window.baixarBackupLocal = function() {
    // Verifica se tem algo pra salvar
    if(!window.db || !window.db.funcionarios) {
        if(!confirm("O sistema parece estar vazio. Deseja baixar um arquivo vazio mesmo assim?")) return;
    }

    // Cria o nome do arquivo com data e hora (Ex: BACKUP_RH_2026-02-11_19h30.json)
    const agora = new Date();
    const dataStr = agora.toISOString().split('T')[0];
    const horaStr = agora.getHours() + "h" + agora.getMinutes();
    const nomeArquivo = `BACKUP_RH_${dataStr}_${horaStr}.json`;

    // Perfis de acesso e auditoria não pertencem ao backup restaurável de dados.
    const estado = normalizarDbState(window.db);
    const { users: _users, audit: _audit, ...dadosNegocio } = estado;
    const dadosTexto = JSON.stringify({
        formatoBackup: 2,
        geradoEm: new Date().toISOString(),
        ...dadosNegocio
    }, null, 2);

    // Cria um link invisível para baixar
    const blob = new Blob([dadosTexto], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    alert(`✅ Backup baixado: ${nomeArquivo}\nGuarde este arquivo em um local seguro (ex: Pen Drive ou Google Drive)!`);
}

// 2. FUNÇÃO PARA LER O ARQUIVO E RESTAURAR (IMPORTAR)
window.restaurarBackupLocal = function() {
    if(!window.currentUser || window.currentUser.isAdmin !== true) return alert("Apenas Administradores podem restaurar backups.");

    if(!confirm("⚠️ PERIGO: Isso vai SUBSTITUIR todos os dados atuais da tela pelos dados do arquivo que você selecionar.\n\nDeseja continuar?")) return;

    // Cria um input de arquivo invisível
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = e => {
        const arquivo = e.target.files[0];
        if (!arquivo) return;

        const leitor = new FileReader();
        
        leitor.onload = async evento => {
            try {
                // Tenta ler o arquivo
                const dadosRestaurados = normalizarDbState(JSON.parse(evento.target.result));

                // Verificação de segurança: É um arquivo do nosso sistema?
                if(!Array.isArray(dadosRestaurados.funcionarios)) {
                    return alert("❌ Erro: Este arquivo não parece ser um backup válido do Sistema RH.");
                }

                const estadoAnterior = clonarDados(normalizarDbState(window.db));

                // Um backup antigo nunca pode recriar senhas, perfis ou logs de auditoria.
                dadosRestaurados.users = clonarDados(estadoAnterior.users);
                dadosRestaurados.audit = clonarDados(estadoAnterior.audit);

                // CARREGA OS DADOS NA TELA
                window.db = dadosRestaurados;

                // Atualiza toda a interface visual
                if(window.renderizarTudo) window.renderizarTudo();

                // Pergunta se quer salvar na nuvem agora
                if(confirm("✅ Dados carregados na tela com sucesso!\n\nDeseja SALVAR esses dados na nuvem (Firebase) agora para garantir?")) {
                    await sincronizarBackupNaNuvem(estadoAnterior, dadosRestaurados);
                    alert("✅ Backup restaurado e sincronizado na nuvem por coleção.");
                } else {
                    alert("Ok! Os dados estão na tela, mas AINDA NÃO foram salvos na nuvem.");
                }

            } catch (erro) {
                alert("❌ Erro ao ler o arquivo: " + erro.message);
                console.error(erro);
            }
        };

        leitor.readAsText(arquivo);
    };

    input.click(); // Abre a janela do Windows/Mac para escolher o arquivo
}
// ============================================================
// === CONTROLE DO MENU CUSTOMIZADO DE FUNCIONÁRIOS ===
// ============================================================
window.toggleCustomSelect = function() {
    document.getElementById('customSelectDropdown').classList.toggle('show');
    document.getElementById('customSelectSearch').focus();
}

window.filtrarCustomSelect = function() {
    const termo = document.getElementById('customSelectSearch').value.toLowerCase();
    const items = document.querySelectorAll('.custom-option-item');
    items.forEach(item => {
        const nomeAttr = item.getAttribute('data-nome');
        if(!nomeAttr) return; 
        if(nomeAttr.includes(termo)) {
            item.style.display = 'flex';
        } else {
            item.style.display = 'none';
        }
    });
}


// Magia de furtividade: Fecha a lista se clicar fora dela
document.addEventListener('click', function(e) {
    const trigger = document.getElementById('customSelectTrigger');
    const dropdown = document.getElementById('customSelectDropdown');
    if(trigger && dropdown) {
        if(!trigger.contains(e.target) && !dropdown.contains(e.target)) {
            dropdown.classList.remove('show');
        }
    }
});
// ============================================================
// === SISTEMA DE STATUS DO VALE (PENDENTE / DESCONTADO) ===
// ============================================================
// ============================================================
// === PARCELAMENTO DO VALE (1X, 2X OU 3X) ===
// ============================================================
// Cada parcela é um vale pendente próprio, no mês dele; "Descontar do Salário" vale para cada uma.
function seloParcela(p) {
    const rotulo = window.ValeParcelas ? window.ValeParcelas.rotuloParcela(p) : '';
    return rotulo ? `<span class="selo-origem" title="Vale parcelado: ${fmtMoeda(p.valorTotal)} no total">🧩 ${rotulo}</span>` : '';
}

function botoesParcelamento(p) {
    if (!window.ValeParcelas || p.tipo !== 'Vale' || normalizarStatusVale(p.status) !== 'PENDENTE') return '';
    const estilo = 'background:var(--bg-soft); color:var(--text-main); border:1px solid var(--border-color); padding:6px 10px; border-radius:4px; cursor:pointer; font-weight:bold; width:100%; margin-bottom:10px;';
    // Num vale já parcelado, o botão fica só na parcela 1 e enquanto nenhuma parcela foi descontada.
    if (p.grupoParcelas) {
        if (String(p.id) !== String(p.grupoParcelas)) return '';
        const grupo = window.ValeParcelas.parcelasDoGrupo(window.db.pagamentos, p.grupoParcelas);
        if (grupo.some(x => normalizarStatusVale(x.status) !== 'PENDENTE')) return '';
    }
    const atual = p.grupoParcelas ? p.parcelas : 1;
    return `<button style="${estilo}" onclick="parcelarValePagamento(${p.id})">🧩 Parcelas: ${atual}x (escolher 1x, 2x ou 3x)</button>`;
}

// Mostra, no formulário de vale, quanto sai em cada mês conforme o número de parcelas.
window.atualizarResumoParcelasVale = function() {
    const alvo = document.getElementById('resumoParcelasVale');
    if (!alvo || !window.ValeParcelas) return;
    const n = parseInt(document.getElementById('parcelasVale')?.value, 10) || 1;
    const valor = parseFloat(document.getElementById('valorPagamento')?.value);
    const data = document.getElementById('dataPagamento')?.value;
    if (n < 2 || !Number.isFinite(valor) || valor <= 0 || !data) { alvo.textContent = ''; return; }
    alvo.textContent = window.ValeParcelas.planoParcelas(valor, data, n).map(x => `${x.parcela}/${n}: ${fmtMoeda(x.valor)} em ${fmtData(x.data)}`).join(' · ');
}

// Janela com as três opções (1x, 2x, 3x) e o que sai do salário em cada mês.
function escolherParcelasVale(p, opcoes) {
    return new Promise(resolve => {
        const fundo = document.createElement('div');
        fundo.id = 'modalParcelasVale';
        fundo.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; justify-content:center; align-items:center;';
        const fechar = (n) => { fundo.remove(); resolve(n); };
        const cartoes = opcoes.opcoes.map(o => {
            const linhas = o.plano.map(x => `<div style="font-size:0.85em; color:var(--text-sub);">${o.n === 1 ? 'De uma vez' : `${x.parcela}/${o.n}`}: <b>${fmtMoeda(x.valor)}</b> em ${fmtData(x.data)}</div>`).join('');
            const marca = o.n === opcoes.atual ? ' <span class="selo-origem">atual</span>' : '';
            return `<button type="button" data-parcelas="${o.n}" ${o.bloqueio ? 'disabled' : ''} style="text-align:left; width:100%; margin-bottom:10px; padding:12px; border-radius:8px; cursor:pointer; background:var(--bg-soft); color:var(--text-main); border:${o.n === opcoes.atual ? '2px solid var(--accent)' : '1px solid var(--border-color)'};">
                <div style="font-weight:bold; font-size:1.1em;">${o.n}x${marca}</div>${o.bloqueio ? `<div style="font-size:0.85em;">${o.bloqueio}</div>` : linhas}</button>`;
        }).join('');
        fundo.innerHTML = `<div class="modal-content">
            <h3 style="margin-top:0;">🧩 Vale de ${escaparHtml(p.nomeFunc)}: ${fmtMoeda(opcoes.total)}</h3>
            <p style="color:var(--text-sub); margin-top:0;">Em quantas vezes descontar do salário?</p>
            ${cartoes}
            <button type="button" data-parcelas="" style="width:100%; padding:8px; border-radius:6px; cursor:pointer; background:none; color:var(--text-sub); border:1px solid var(--border-color);">Cancelar</button>
        </div>`;
        fundo.addEventListener('click', e => {
            if (e.target === fundo) return fechar(null);
            const botao = e.target.closest('[data-parcelas]');
            if (botao && !botao.disabled) fechar(botao.dataset.parcelas ? Number(botao.dataset.parcelas) : null);
        });
        document.body.appendChild(fundo);
    });
}

window.parcelarValePagamento = async function(id) {
    if(!checkPerm('fin')) return;
    const p = window.db.pagamentos.find(x => String(x.id) === String(id));
    if (!p) return;
    if (typeof window.parcelarValeNuvem !== 'function') return alert('A conexão com a nuvem ainda não foi inicializada. Aguarde e tente novamente.');

    const normalizados = window.db.pagamentos.map(x => (x.tipo === 'Vale' ? { ...x, status: normalizarStatusVale(x.status) } : x));
    const opcoes = window.ValeParcelas.opcoesDeParcelas(normalizados.find(x => String(x.id) === String(id)), normalizados);
    if (opcoes.bloqueio) return alert(opcoes.bloqueio);
    const n = await escolherParcelasVale(p, opcoes);
    if (!n || n === opcoes.atual) return;

    const operacao = iniciarOperacao(`parcelar-vale:${String(id)}`);
    if (!operacao) return;
    let juntou = false;
    try {
        // Trocar o número de parcelas: primeiro volta a ser um vale só, depois divide de novo.
        if (opcoes.atual > 1) {
            const { juntado, apagados } = await window.juntarParcelasNuvem(p.grupoParcelas);
            apagados.forEach(idParcela => removerDbItem('pagamentos', idParcela));
            upsertDbItem('pagamentos', juntado);
            juntou = true;
        }
        if (n > 1) {
            const parcelas = await window.parcelarValeNuvem(opcoes.idOriginal, n);
            parcelas.forEach(item => upsertDbItem('pagamentos', item));
        }
        registrarLog('Financeiro', `Vale ${opcoes.idOriginal} de ${p.nomeFunc} (${fmtMoeda(opcoes.total)}): de ${opcoes.atual}x para ${n}x`);
        alert(n === 1 ? 'Vale em 1x: desconto de uma vez só.' : `Vale em ${n}x. As parcelas aparecem no mês de cada uma.`);
    } catch (erro) {
        console.error('Falha ao mudar as parcelas do vale:', erro);
        alert(`❌ ERRO: as parcelas não foram alteradas${juntou ? ' por completo (o vale ficou em 1x)' : ''}. ${erro && erro.message ? erro.message : ''}`);
    } finally {
        window.atualizarPainelPagamentos();
        window.atualizarDashboard();
        finalizarOperacao(operacao, FIREBASE_AREAS.pagamentos);
    }
}

window.juntarParcelasPagamento = async function(grupo) {
    if(!checkPerm('fin')) return;
    if (typeof window.juntarParcelasNuvem !== 'function') return alert('A conexão com a nuvem ainda não foi inicializada. Aguarde e tente novamente.');
    const parcelas = window.ValeParcelas.parcelasDoGrupo(window.db.pagamentos, grupo);
    if (!confirm(`Juntar as ${parcelas.length} parcelas de novo num vale só?`)) return;

    const operacao = iniciarOperacao(`juntar-vale:${String(grupo)}`);
    if (!operacao) return;
    try {
        const { juntado, apagados } = await window.juntarParcelasNuvem(grupo);
        apagados.forEach(idParcela => removerDbItem('pagamentos', idParcela));
        upsertDbItem('pagamentos', juntado);
        registrarLog('Financeiro', `Juntou as parcelas do vale ${String(grupo)} de ${juntado.nomeFunc} (${fmtMoeda(juntado.valor)})`);
        window.atualizarPainelPagamentos();
        window.atualizarDashboard();
    } catch (erro) {
        console.error('Falha ao juntar parcelas:', erro);
        alert(`❌ ERRO: as parcelas não foram juntadas. ${erro && erro.message ? erro.message : ''}`);
    } finally {
        finalizarOperacao(operacao, FIREBASE_AREAS.pagamentos);
    }
}

window.toggleStatusValePagamento = async function(id) {
    if(!checkPerm('fin')) return;

    const p = window.db.pagamentos.find(p => String(p.id) === String(id));
    if(!p) return;

    if(p.tipo !== 'Vale') return;
    if (typeof window.salvarStatusValeNuvem !== 'function') {
        return alert('A conexão segura do vale ainda não foi inicializada. Aguarde e tente novamente.');
    }

    const statusAtual = normalizarStatusVale(p.status);
    const novoStatus = statusAtual === 'PENDENTE' ? 'PAGO' : 'PENDENTE';
    const acao = statusAtual === 'PENDENTE'
        ? `Vale ${String(id)}: PENDENTE → PAGO; ${fmtMoeda(p.valor)} para ${p.nomeFunc}`
        : `Vale ${String(id)}: PAGO → PENDENTE; ${fmtMoeda(p.valor)} para ${p.nomeFunc}`;

    const operacao = iniciarOperacao(`toggle-vale:${String(id)}`);
    if (!operacao) return;

    try {
        // O desconto entra na folha da data aberta na tela, mesmo que o vale seja de um mês anterior.
        const descontadoEm = novoStatus === 'PAGO' ? (document.getElementById('dataPagamento')?.value || hojeLocalIso()) : null;
        const confirmado = await window.salvarStatusValeNuvem(p.id, novoStatus, descontadoEm);
        upsertDbItem('pagamentos', confirmado);
        registrarLog('Financeiro', acao);
        window.atualizarPainelPagamentos();
        window.atualizarDashboard();
    } catch (erro) {
        console.error("Falha ao atualizar status do vale:", erro);
        alert("❌ ERRO: o status do vale não foi confirmado na nuvem.");
    } finally {
        finalizarOperacao(operacao, FIREBASE_AREAS.pagamentos);
    }
}
