// Leitor de relatório de vendas exportado de outro sistema (Saipos, F-rest ou qualquer planilha).
// Recebe as linhas da planilha (CSV ou Excel), acha as colunas de data, valor e forma de pagamento e
// soma por dia. Cada loja pode guardar as próprias colunas, porque cada sistema exporta de um jeito.
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ImportarVendas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    const limpar = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const pad = (n) => String(n).padStart(2, '0');

    // CSV: aceita ; , ou tab, campos entre aspas e aspas dobradas.
    function lerCSV(textoBruto) {
        const texto = String(textoBruto ?? '').replace(/^﻿/, '');
        const primeira = texto.split(/\r?\n/).find((l) => l.trim()) ?? '';
        const conta = (sep) => primeira.split(sep).length - 1;
        const separador = [';', '\t', ','].sort((a, b) => conta(b) - conta(a))[0];
        const linhas = [];
        let linha = [];
        let campo = '';
        let aspas = false;
        for (let i = 0; i < texto.length; i += 1) {
            const c = texto[i];
            if (aspas) {
                if (c === '"' && texto[i + 1] === '"') { campo += '"'; i += 1; }
                else if (c === '"') aspas = false;
                else campo += c;
            } else if (c === '"') aspas = true;
            else if (c === separador) { linha.push(campo); campo = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && texto[i + 1] === '\n') i += 1;
                linha.push(campo); campo = '';
                if (linha.some((x) => x.trim() !== '')) linhas.push(linha);
                linha = [];
            } else campo += c;
        }
        linha.push(campo);
        if (linha.some((x) => x.trim() !== '')) linhas.push(linha);
        return linhas;
    }

    // "R$ 1.234,56", "1234.56", "1,234.56", 1234.56 -> 1234.56. Devolve null se não for número.
    function lerValor(v) {
        if (typeof v === 'number') return Number.isFinite(v) ? v : null;
        let s = String(v ?? '').replace(/[R$\s ]/g, '');
        if (!s || !/\d/.test(s) || /[^\d.,()+-]/.test(s)) return null;
        const negativo = /^\(.*\)$/.test(s) || s.startsWith('-');
        s = s.replace(/[()+-]/g, '');
        const virgula = s.lastIndexOf(',');
        const ponto = s.lastIndexOf('.');
        if (virgula > ponto) s = s.replace(/\./g, '').replace(',', '.');
        else if (ponto > virgula && virgula !== -1) s = s.replace(/,/g, '');
        else if (ponto !== -1 && virgula === -1 && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
        const n = Number(s);
        return Number.isFinite(n) ? (negativo ? -n : n) : null;
    }

    // "08/12/2026", "08/12/26 19:30", "2026-12-08T19:30", data do Excel (número de série ou Date) -> "2026-12-08".
    function lerData(v) {
        if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
        if (typeof v === 'number' && v > 20000 && v < 80000) {
            const d = new Date(Math.round((v - 25569) * 86400000));
            return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
        }
        const s = String(v ?? '').trim();
        let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
        if (m) return valida(Number(m[1]), Number(m[2]), Number(m[3]));
        m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?!\d)/.exec(s);
        if (m) return valida(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]));
        return null;
    }
    function valida(y, m, d) {
        const data = new Date(Date.UTC(y, m - 1, d));
        if (y < 2000 || y > 2100 || data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return null;
        return `${y}-${pad(m)}-${pad(d)}`;
    }

    const NOMES = {
        data: ['data da venda', 'data venda', 'data do pedido', 'data pedido', 'data de abertura', 'data abertura', 'data fechamento', 'data/hora', 'data hora', 'emissao', 'criado em', 'data', 'dia', 'date'],
        valor: ['valor total', 'total do pedido', 'total pedido', 'total da venda', 'total venda', 'total geral', 'valor liquido', 'valor final', 'valor pago', 'total', 'valor', 'faturamento', 'receita', 'vendas'],
        forma: ['forma de pagamento', 'formas de pagamento', 'forma pagamento', 'meio de pagamento', 'tipo de pagamento', 'pagamento', 'forma'],
        status: ['status', 'situacao', 'cancelado'],
    };

    // Acha a linha de cabeçalho (a primeira com uma coluna de data e uma de valor) e as colunas de cada coisa.
    function detectarColunas(linhas) {
        for (let i = 0; i < Math.min(linhas.length, 30); i += 1) {
            const nomes = linhas[i].map(limpar);
            const achar = (lista) => {
                for (const nome of lista) {
                    const exato = nomes.indexOf(nome);
                    if (exato !== -1) return exato;
                }
                for (const nome of lista) {
                    const parte = nomes.findIndex((n) => n.includes(nome));
                    if (parte !== -1) return parte;
                }
                return -1;
            };
            const data = achar(NOMES.data);
            const outras = nomes.map((n, idx) => (idx === data ? '' : n));
            let valor = -1;
            for (const nome of NOMES.valor) { valor = outras.indexOf(nome); if (valor !== -1) break; }
            if (valor === -1) for (const nome of NOMES.valor) { valor = outras.findIndex((n) => n.includes(nome)); if (valor !== -1) break; }
            if (data !== -1 && valor !== -1) {
                const forma = achar(NOMES.forma);
                const status = achar(NOMES.status);
                return { cabecalho: i, data, valor, forma: forma === data || forma === valor ? -1 : forma, status, nomes: linhas[i].map((x) => String(x ?? '').trim()) };
            }
        }
        return null;
    }

    const CANCELADA = /cancel|estorn|recusad|devolvid/;

    /**
     * Soma as vendas por dia.
     * colunas: { cabecalho, data, valor, forma, status } (índices; forma e status podem ser -1).
     * Devolve { dias: { 'AAAA-MM-DD': { valor, vendas, formas: { nome: valor } } }, lidas, ignoradas, canceladas, total, de, ate }.
     */
    function somarPorDia(linhas, colunas) {
        const dias = {};
        let lidas = 0;
        let ignoradas = 0;
        let canceladas = 0;
        for (let i = colunas.cabecalho + 1; i < linhas.length; i += 1) {
            const linha = linhas[i];
            const data = lerData(linha[colunas.data]);
            const valor = lerValor(linha[colunas.valor]);
            // Linhas de total, subtítulo ou em branco não têm data válida: ficam de fora.
            if (!data || valor == null) { ignoradas += 1; continue; }
            if (colunas.status >= 0 && CANCELADA.test(limpar(linha[colunas.status]))) { canceladas += 1; continue; }
            const dia = (dias[data] ??= { valor: 0, vendas: 0, formas: {} });
            dia.valor += valor;
            dia.vendas += 1;
            if (colunas.forma >= 0) {
                const forma = String(linha[colunas.forma] ?? '').trim() || 'Não informado';
                dia.formas[forma] = (dia.formas[forma] ?? 0) + valor;
            }
            lidas += 1;
        }
        const arred = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
        for (const d of Object.values(dias)) {
            d.valor = arred(d.valor);
            for (const f of Object.keys(d.formas)) d.formas[f] = arred(d.formas[f]);
        }
        const datas = Object.keys(dias).sort();
        return {
            dias, lidas, ignoradas, canceladas,
            total: arred(Object.values(dias).reduce((s, d) => s + d.valor, 0)),
            de: datas[0] ?? null, ate: datas[datas.length - 1] ?? null,
        };
    }

    // Identificador do lançamento: um por loja e dia. Importar o mesmo período de novo troca o valor, não soma.
    const idDoDia = (loja, data) => `${limpar(loja).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sem-loja'}_${data}`;

    // Formato pronto, gravado todo dia pela tarefa agendada (vendas.csv): não precisa escolher colunas.
    // data;loja;fonte;total;dinheiro;pix;debito;credito;outros;pedidos;observacao — data AAAA-MM-DD, valores com ponto decimal.
    const CABECALHO_PRONTO = ['data', 'loja', 'fonte', 'total', 'dinheiro', 'pix', 'debito', 'credito', 'outros', 'pedidos', 'observacao'];
    const FORMAS_PRONTO = { dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Débito', credito: 'Crédito', outros: 'Outros' };

    const arred = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

    function ehFormatoPronto(linhas) {
        const cab = (linhas?.[0] ?? []).map(limpar);
        return CABECALHO_PRONTO.every((nome, i) => cab[i] === nome);
    }

    // Devolve um lançamento por loja e dia (se o mesmo dia vier repetido, vale a última linha).
    // lojasAceitas: nomes das lojas do painel; o nome gravado é o do painel, mesmo que o arquivo venha sem acento.
    function lerFormatoPronto(linhas, lojasAceitas = []) {
        const nomeCerto = new Map(lojasAceitas.map((l) => [limpar(l), l]));
        const numero = (v) => { const t = String(v ?? '').trim(); const n = Number(t); return t !== '' && Number.isFinite(n) ? n : null; };
        const porChave = new Map();
        const ignoradas = [];
        linhas.slice(1).forEach((linha, i) => {
            if (!linha.some((c) => String(c ?? '').trim() !== '')) return;
            const campo = Object.fromEntries(CABECALHO_PRONTO.map((nome, j) => [nome, String(linha[j] ?? '').trim()]));
            const loja = nomeCerto.get(limpar(campo.loja));
            const total = numero(campo.total);
            const dataOk = /^\d{4}-\d{2}-\d{2}$/.test(campo.data) && valida(...campo.data.split('-').map(Number));
            const motivo = !dataOk ? 'data inválida' : !loja ? `loja "${campo.loja}" não é do painel` : total == null || total < 0 ? 'total inválido' : '';
            if (motivo) { ignoradas.push({ linha: i + 2, motivo }); return; }
            const formas = {};
            for (const [chave, rotulo] of Object.entries(FORMAS_PRONTO)) { const v = numero(campo[chave]); if (v) formas[rotulo] = arred(v); }
            const pedidos = numero(campo.pedidos);
            porChave.set(`${loja}|${campo.data}`, {
                loja, data: campo.data, valor: arred(total), vendas: pedidos == null ? 0 : Math.round(pedidos), formas,
                fonte: campo.fonte.slice(0, 60), observacao: campo.observacao.slice(0, 200),
            });
        });
        const itens = [...porChave.values()].sort((x, y) => x.loja.localeCompare(y.loja, 'pt-BR') || x.data.localeCompare(y.data));
        return { itens, ignoradas, total: arred(itens.reduce((s, x) => s + x.valor, 0)) };
    }

    return { lerCSV, lerValor, lerData, detectarColunas, somarPorDia, idDoDia, ehFormatoPronto, lerFormatoPronto };
});
