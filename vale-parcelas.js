// Parcelamento de vale (1x, 2x ou 3x). Regras puras, sem Firebase: o index.html grava e os testes conferem.
// Cada parcela é um lançamento "Vale" normal em rh_pagamentos, com status próprio, e o botão
// "Descontar do Salário" continua valendo para cada uma. A parcela 1 fica com o id do vale original
// (a Loja Nuvens guarda esse id); as outras ganham ids novos. Todas levam:
//   parcela (1..N), parcelas (N), grupoParcelas (id do vale original, texto) e valorTotal (reais).
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ValeParcelas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    const MAX_PARCELAS = 3;
    const CAMPOS_PARCELA = ['parcela', 'parcelas', 'grupoParcelas', 'valorTotal'];

    const paraCentavos = (reais) => Math.round(Number(reais) * 100);
    const paraReais = (centavos) => Math.round(centavos) / 100;

    // Divide em partes iguais; os centavos que sobram vão para as primeiras parcelas.
    function dividirCentavos(total, n) {
        const base = Math.floor(total / n);
        const sobra = total - base * n;
        return Array.from({ length: n }, (_, i) => base + (i < sobra ? 1 : 0));
    }

    // Mesma data nos meses seguintes; dia 31 vira o último dia do mês quando ele não existe.
    function somarMeses(dataIso, meses) {
        const [a, m, d] = String(dataIso).split('-').map(Number);
        const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
        const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
        alvo.setUTCDate(Math.min(d, ultimo));
        return alvo.toISOString().slice(0, 10);
    }

    // Como o vale fica em n vezes (1 = desconto único): valor e mês de cada parcela, em reais.
    function planoParcelas(valor, data, n) {
        return dividirCentavos(paraCentavos(valor), n).map((centavos, i) => ({ parcela: i + 1, parcelas: n, valor: paraReais(centavos), data: somarMeses(data, i) }));
    }

    // O que dá para escolher para um vale (ou para o grupo de parcelas dele): 1x, 2x e 3x.
    // Devolve { atual, total, data, opcoes: [{ n, plano, bloqueio }] } ou { bloqueio } quando não dá para mexer.
    function opcoesDeParcelas(vale, pagamentos) {
        if (!vale || vale.tipo !== 'Vale') return { bloqueio: 'Só vale pode ser parcelado.' };
        const grupo = vale.grupoParcelas ? parcelasDoGrupo(pagamentos, vale.grupoParcelas) : [vale];
        if (grupo.some(p => p.status !== 'PENDENTE')) return { bloqueio: 'Uma parcela deste vale já foi descontada do salário. Não dá para mudar o número de parcelas.' };
        const primeira = vale.grupoParcelas ? grupo.find(p => String(p.id) === String(vale.grupoParcelas)) : vale;
        if (!primeira) return { bloqueio: 'A parcela 1 não existe mais. Ajuste as parcelas uma a uma.' };
        const total = grupo.reduce((s, p) => s + paraCentavos(p.valor), 0);
        const opcoes = [];
        for (let n = 1; n <= MAX_PARCELAS; n++) {
            opcoes.push({ n, plano: planoParcelas(paraReais(total), primeira.data, n), bloqueio: total < n ? 'Valor pequeno demais.' : null });
        }
        return { atual: grupo.length, total: paraReais(total), data: primeira.data, idOriginal: String(primeira.id), opcoes };
    }

    function semMarcaParcela(desc) {
        return String(desc || '').replace(/\s*\(parcela \d+\/\d+\)$/, '');
    }

    // Por que não dá para parcelar (texto para o alerta) ou null se pode.
    function motivoNaoParcelar(vale, n) {
        if (!vale || vale.tipo !== 'Vale') return 'Só vale pode ser parcelado.';
        if (vale.status !== 'PENDENTE') return 'Este vale já foi descontado do salário.';
        if (vale.grupoParcelas) return 'Este vale já está parcelado. Use "Juntar parcelas" antes de parcelar de novo.';
        if (!Number.isInteger(n) || n < 2 || n > MAX_PARCELAS) return `Escolha de 2 a ${MAX_PARCELAS} parcelas.`;
        if (paraCentavos(vale.valor) < n) return 'Valor pequeno demais para parcelar.';
        return null;
    }

    /**
     * Monta o parcelamento de um vale pendente.
     * Devolve { patchOriginal, novas } — o patch transforma o vale original na parcela 1
     * e "novas" são os lançamentos das parcelas 2..N (com os ids recebidos).
     */
    function montarParcelas(vale, n, novosIds) {
        const motivo = motivoNaoParcelar(vale, n);
        if (motivo) throw new Error(motivo);
        if (!Array.isArray(novosIds) || novosIds.length !== n - 1) throw new Error('Ids das parcelas faltando.');

        const total = paraCentavos(vale.valor);
        const partes = dividirCentavos(total, n);
        const grupo = String(vale.id);
        const desc = semMarcaParcela(vale.desc);
        const comum = { parcelas: n, grupoParcelas: grupo, valorTotal: paraReais(total) };

        const patchOriginal = { ...comum, parcela: 1, valor: paraReais(partes[0]), desc: `${desc} (parcela 1/${n})` };
        const novas = partes.slice(1).map((centavos, i) => {
            const k = i + 2;
            const nova = {
                id: novosIds[i], idFunc: String(vale.idFunc), nomeFunc: vale.nomeFunc, tipo: 'Vale',
                valor: paraReais(centavos), data: somarMeses(vale.data, k - 1), desc: `${desc} (parcela ${k}/${n})`,
                status: 'PENDENTE', ...comum, parcela: k,
            };
            if (vale.origem) nova.origem = vale.origem;
            return nova;
        });
        return { patchOriginal, novas };
    }

    // Todas as parcelas do mesmo grupo, em ordem.
    function parcelasDoGrupo(pagamentos, grupo) {
        return (pagamentos || [])
            .filter(p => p && p.tipo === 'Vale' && p.grupoParcelas && String(p.grupoParcelas) === String(grupo))
            .sort((a, b) => (a.parcela || 0) - (b.parcela || 0));
    }

    /**
     * Desfaz o parcelamento: só quando nenhuma parcela foi descontada.
     * Devolve { idOriginal, patchOriginal, apagar } — patchOriginal volta o valor somado
     * (o que sobrou de todas as parcelas) e "apagar" são os ids das outras parcelas.
     */
    function montarJuncao(parcelas) {
        if (!parcelas.length) throw new Error('Parcelas não encontradas.');
        if (parcelas.some(p => p.status !== 'PENDENTE')) {
            throw new Error('Uma das parcelas já foi descontada do salário. Não dá para juntar.');
        }
        const grupo = String(parcelas[0].grupoParcelas);
        // A loja procura o vale pelo id original; sem ele, juntar faria a loja perder o vale de vista.
        const original = parcelas.find(p => String(p.id) === grupo);
        if (!original) throw new Error('A parcela 1 não existe mais (foi apagada ou devolvida). Ajuste as parcelas uma a uma.');
        const total = parcelas.reduce((s, p) => s + paraCentavos(p.valor), 0);
        return {
            idOriginal: String(original.id),
            patchOriginal: { valor: paraReais(total), desc: semMarcaParcela(original.desc) },
            removerCampos: CAMPOS_PARCELA,
            apagar: parcelas.filter(p => p !== original).map(p => String(p.id)),
        };
    }

    function rotuloParcela(p) {
        return p && p.grupoParcelas && p.parcela && p.parcelas ? `Parcela ${p.parcela}/${p.parcelas}` : '';
    }

    // Gravação no Firestore. "fb" traz as funções do SDK (doc, collection, query, where,
    // runTransaction, getDocsFromServer, deleteField), para a tela e os testes usarem o mesmo código.
    async function parcelarNoFirestore(fb, db, idDocumento, quantidade, agora = Date.now()) {
        const id = String(idDocumento);
        const referencia = fb.doc(db, 'rh_pagamentos', id);
        const novosIds = Array.from({ length: quantidade - 1 }, (_, i) => agora + i + 1);
        return fb.runTransaction(db, async transaction => {
            const snapshot = await transaction.get(referencia);
            if (!snapshot.exists()) throw new Error('Vale não encontrado no servidor.');
            const novasRefs = novosIds.map(n => fb.doc(db, 'rh_pagamentos', String(n)));
            for (const ref of novasRefs) {
                if ((await transaction.get(ref)).exists()) throw new Error('Tente de novo em instantes.');
            }
            const atual = { ...snapshot.data(), id: snapshot.data().id ?? Number(id) };
            const { patchOriginal, novas } = montarParcelas(atual, quantidade, novosIds);
            transaction.update(referencia, patchOriginal);
            novas.forEach((nova, i) => transaction.set(novasRefs[i], nova));
            return [{ ...atual, ...patchOriginal }, ...novas];
        });
    }

    async function juntarNoFirestore(fb, db, grupo) {
        const consulta = fb.query(fb.collection(db, 'rh_pagamentos'), fb.where('grupoParcelas', '==', String(grupo)));
        const ids = (await fb.getDocsFromServer(consulta)).docs.map(d => d.id);
        return fb.runTransaction(db, async transaction => {
            // Relê cada parcela dentro da transação: se alguém descontou no meio, para.
            const atuais = [];
            for (const idParcela of ids) {
                const snap = await transaction.get(fb.doc(db, 'rh_pagamentos', idParcela));
                if (snap.exists()) atuais.push({ ...snap.data(), id: snap.data().id ?? snap.id });
            }
            const juncao = montarJuncao(parcelasDoGrupo(atuais, grupo));
            const patch = { ...juncao.patchOriginal };
            juncao.removerCampos.forEach(campo => { patch[campo] = fb.deleteField(); });
            transaction.update(fb.doc(db, 'rh_pagamentos', juncao.idOriginal), patch);
            juncao.apagar.forEach(idParcela => transaction.delete(fb.doc(db, 'rh_pagamentos', idParcela)));
            const juntado = { ...atuais.find(p => String(p.id) === juncao.idOriginal), ...juncao.patchOriginal };
            juncao.removerCampos.forEach(campo => delete juntado[campo]);
            return { juntado, apagados: juncao.apagar };
        });
    }

    return Object.freeze({
        parcelarNoFirestore, juntarNoFirestore,
        MAX_PARCELAS, dividirCentavos, somarMeses, planoParcelas, opcoesDeParcelas, motivoNaoParcelar, montarParcelas,
        parcelasDoGrupo, montarJuncao, rotuloParcela,
    });
});
