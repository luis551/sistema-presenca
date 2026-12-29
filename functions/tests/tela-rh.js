// Carrega o script.js real num ambiente isolado, sem navegador e sem nuvem. Só para testes, com dados inventados.
process.env.TZ = 'America/Sao_Paulo';
const fs = require('fs'), vm = require('vm'), path = require('path');
const RAIZ = process.env.RH_RAIZ || path.join(__dirname, '..', '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const ARQUIVOS = ['moto-payment-rules.js', 'vale-status.js', 'vale-parcelas.js', 'saldo-mes.js', 'duas-lojas.js', 'lucro-mes.js', 'importar-vendas.js', 'script.js', 'conferencia.js'];

function criarTela({ agora = '2026-12-29T12:00:00-03:00', confirmar = () => true, ...db } = {}) {
  const els = {}, gravados = [], apagados = [], avisos = [], perguntas = [];
  const novo = () => ({ value: '', innerHTML: '', innerText: '', textContent: '', style: {}, dataset: {}, options: [], filhos: [], atributos: {}, disabled: false, checked: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    insertAdjacentHTML(_, h) { this.innerHTML += h; }, appendChild(c) { this.filhos.push(c); }, querySelector() { return novo(); }, querySelectorAll() { return []; },
    addEventListener() {}, setAttribute(k, v) { this.atributos[k] = v; }, getAttribute(k) { return this.atributos[k]; }, scrollIntoView() {}, focus() {}, getContext() { return {}; }, click() {}, remove() {} });
  const document = { getElementById: (id) => (els[id] ??= novo()), createElement: () => novo(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: novo() };
  const ctx = { document, console: { log() {}, error() {}, warn() {} }, setTimeout, clearTimeout, prompt: () => null, scrollTo() {},
    alert: (m) => avisos.push(m), confirm: (m) => { perguntas.push(m); return confirmar(m); }, getComputedStyle: () => ({ getPropertyValue: () => '' }) };
  ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(`{const R=Date;const T=new R('${agora}').getTime();let n=0;globalThis.Date=class extends R{constructor(...a){a.length?super(...a):super(T)}static now(){return T+(n++)}};}`, ctx);
  for (const f of ARQUIVOS) if (fs.existsSync(path.join(RAIZ, f))) vm.runInContext(ler(f), ctx, { filename: f });
  Object.assign(ctx.db, { funcionarios: [], presencas: {}, pagamentos: [], extras: [], entregas: [], boletos: [] }, db);
  ctx.currentUser = { uid: 'teste', isAdmin: true };
  ctx.registrarAuditoriaNuvem = async () => {}; ctx.renderizarGraficos = () => {}; ctx.restaurarPagamentoNuvem = async () => {};
  ctx.salvarItemNuvem = async (area, id, dados) => { await new Promise((r) => setTimeout(r, 5)); gravados.push({ area, id, dados }); };
  ctx.deletarItemNuvem = async (area, id) => { apagados.push(`${area}/${id}`); };
  ctx.salvarStatusValeNuvem = async (id, status, descontadoEm) => {
    const p = ctx.db.pagamentos.find((x) => String(x.id) === String(id));
    return { ...p, status, ...(descontadoEm && status === 'PAGO' ? { descontadoEm } : {}) };
  };
  const el = (id) => document.getElementById(id);
  const numero = (t) => Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.'));
  const abrir = (id, data, modo = 'Salario', periodo = 'MES') => {
    el('selectFuncionarioPagamento').value = String(id); el('dataPagamento').value = data; el('filtroPeriodoPagamento').value = periodo;
    el('avisoSaldo').innerHTML = ''; el('gridPagamentos').filhos = [];
    ctx.mudarModoPagamento(modo);
    return el('avisoSaldo').innerHTML;
  };
  const achar = (html, re) => { const m = re.exec(html); return m ? numero(m[1]) : null; };
  return { ctx, el, gravados, apagados, avisos, perguntas, document, abrir,
    liquido: (id, data, periodo) => achar(abrir(id, data, 'Salario', periodo), /Líquido Salário: <strong>([^<]+)/),
    passagem: (id, data) => achar(abrir(id, data, 'Passagem'), /Líquido Passagem: <strong>([^<]+)/),
    pendente: (id, data) => achar(abrir(id, data, 'Vale'), /Total Pendente p\/ Descontar: <strong>([^<]+)/) };
}
let seq = 100;
const func = (x = {}) => ({ id: 1, nome: 'Fulano', empresa: 'Ventura', cargo: 'Vendedor', tipo: 'Mensal', salario: 2000, passagem: 0, statusFuncionario: 'Ativo', ...x });
const pag = (data, valor, tipo = 'Pagamento', x = {}) => ({ id: seq++, idFunc: '1', nomeFunc: 'Fulano', tipo, valor, data, status: 'PAGO', ...x });
const comissao = (data, valor, x = {}) => ({ id: seq++, tipo: 'Comissao', categoria: 'Vendas', idFunc: '1', beneficiario: 'Fulano', valor, data, obs: '7% sobre', ...x });
module.exports = { criarTela, func, pag, comissao, ler };
