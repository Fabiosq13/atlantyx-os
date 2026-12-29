// lib/mapa-estrategico.js — v3.791: Estratégia › Mapa estratégico (regras puras, sem rede e sem banco).
// Pedido do fundador (29/12/2026): a estratégia da Atlantyx desenhada em uma folha só — blocos e setas que dizem o que cada parte
// entrega para a outra —, dinâmica (editável, com um clique abre a tela onde aquilo se preenche) e com uma IA de apoio embaixo.
// O desenho inicial parte dos três motores e do plano comercial em discussão; é ponto de partida: o fundador edita e salva.
// Nomes de clientes não entram aqui.

export const K_MAPA = 'estrategia:mapa';
export const LARG = 1200, ALT = 940, MAX_NOS = 40, MAX_LIG = 140;
export const TIPOS = {
  nucleo: { nome: 'Núcleo', cor: '#0E7490' }, motor: { nome: 'Motor de receita', cor: '#B45309' }, oferta: { nome: 'Oferta', cor: '#6D28D9' },
  produto: { nome: 'Produto', cor: '#C026D3' }, servico: { nome: 'Serviço', cor: '#4D7C0F' }, vertical: { nome: 'Mercado', cor: '#1D4ED8' }, canal: { nome: 'Canal', cor: '#047857' }, ativo: { nome: 'Ativo', cor: '#475569' }, meta: { nome: 'Meta', cor: '#BE123C' },
};

const N = (id, nome, tipo, x, y, tela, nota) => ({ id, nome, tipo, x, y, tela: tela || '', nota: nota || '' });
const L = (de, para, texto) => ({ de, para, texto });
export const MAPA_PADRAO = {
  versao: 1,
  nos: [
    N('nucleo', 'Inteligência operacional com governança', 'nucleo', 600, 372, 's1estudio', 'Maestro e fábrica de agentes: a proposta que puxa todas as outras.'),
    N('aut', 'Autoridade: encontros e conteúdo', 'canal', 215, 70, 's0atv', 'Encontros executivos, workshops e casos publicados.'),
    N('parc', 'Parceiros e alianças', 'canal', 600, 70, '', 'Plataformas, integradores e consultorias, com regra de remuneração.'),
    N('alvo', 'Contas-alvo', 'canal', 985, 70, 's2prospect', 'Lista fechada, com decisor, dor e caminho de acesso.'),
    N('os', 'Atlantyx OS (vitrine)', 'ativo', 600, 205, 's0assuntos', 'A própria operação da Atlantyx, mostrada ao vivo.'),
    N('aloc', 'Alocação de pessoas', 'motor', 120, 235, 's3custohora', 'Gera caixa; não recebe esforço de crescimento.'),
    N('proj', 'Projetos sob medida', 'motor', 120, 372, 's3projetos', 'Abre portas e deixa ativos reutilizáveis.'),
    N('cart', 'Carteira atual', 'canal', 120, 510, 's7clientes', 'Primeiro mercado: expansão, renovação e indicação.'),
    N('ene', 'Energia', 'vertical', 1080, 235, 's7mapa', 'Vertical âncora, com a prova mais profunda.'),
    N('fin', 'Financeiro', 'vertical', 1080, 372, 's7mapa', 'Vertical âncora, porta para bancos.'),
    N('con', 'Grupos de concessionárias', 'vertical', 1080, 510, 's7mapa', 'Vertical produtizada, para médias empresas.'),
    N('fab', 'Fábrica e operação (contrato mensal)', 'oferta', 600, 540, 's3agendarec', 'Equipe da fábrica de agentes e operação gerenciada.'),
    N('iac', 'IA Comercial (médias empresas)', 'oferta', 880, 620, 's7floresta', 'Um produto só, por assinatura.'),
    N('dig', 'Máquina digital: Mapa, IARA e marketing', 'canal', 1010, 725, 's2auto', 'Mapa de Oportunidades, pré-venda por IA e campanhas.'),
    N('meta', 'Recorrência e margem', 'meta', 350, 620, 's1placar', 'Metas do ano: receita recorrente e margem.'),
    N('caixa', 'Caixa', 'ativo', 150, 725, 's3graficos', 'Financia produto, pré-venda e contratações.'),
    N('time', 'Time e método de entrega', 'ativo', 440, 725, 's8rh', 'Pessoas, método B.P.M. e reuso.'),
    N('casos', 'Casos com número', 'ativo', 725, 725, 's7propostas', 'Resultados medidos, autorizados pelo cliente.'),
    // v3.792: a estratégia envolve vários produtos e serviços — faixa "o que vendemos". Os nomes são linhas; o fundador renomeia e acrescenta os dele.
    N('s_sob', 'Projetos sob medida para grandes empresas', 'servico', 120, 880, 's3projetos', 'Serviço: soluções desenhadas para um cliente grande.'),
    N('s_aloc', 'Alocação de especialistas', 'servico', 345, 880, 's3custohora', 'Serviço: pessoas da Atlantyx dentro do time do cliente.'),
    N('p_ia', 'Produtos baseados em IA', 'produto', 570, 880, 's1estudio', 'Produtos em que a IA é o motor: agentes, assistentes e a suíte comercial.'),
    N('p_sem', 'Produtos sem IA', 'produto', 795, 880, 's1estudio', 'Sistemas, painéis e integrações que se vendem sem depender de IA.'),
    N('p_os', 'OS para clientes (white label)', 'produto', 1020, 880, 's1estudio', 'O sistema operacional instalado em um cliente, com a marca dele.'),
  ],
  ligacoes: [
    L('aloc', 'caixa', 'gera caixa previsível'), L('caixa', 'nucleo', 'financia produto e pré-venda'), L('aloc', 'fab', 'equipes alocadas viram equipe de fábrica'), L('aloc', 'cart', 'mantém presença dentro do cliente'),
    L('proj', 'nucleo', 'cada projeto deixa um ativo reutilizável'), L('proj', 'casos', 'gera resultado medido'), L('proj', 'fab', 'termina com proposta de sustentação'),
    L('nucleo', 'fab', 'fundação pronta pede operação contínua'), L('nucleo', 'os', 'novos agentes entram na vitrine'), L('nucleo', 'ene', 'segundo cliente custa menos: reuso'), L('nucleo', 'fin', 'entrada pelo barramento de IA'),
    L('os', 'alvo', 'demonstração ao vivo na primeira reunião'), L('os', 'dig', 'automatiza prospecção e marketing'), L('os', 'aut', 'a casa é o primeiro caso'),
    L('casos', 'aut', 'vira conteúdo e palestra'), L('casos', 'alvo', 'prova para o decisor'), L('casos', 'parc', 'material para o parceiro vender'),
    L('aut', 'alvo', 'abre conversa com diretores'), L('parc', 'alvo', 'indica e abre contas'), L('ene', 'alvo', 'lista de contas da vertical'), L('fin', 'alvo', 'lista de contas da vertical'),
    L('alvo', 'nucleo', 'diagnóstico e prova de valor'), L('cart', 'nucleo', 'expansão para novas áreas'), L('cart', 'casos', 'autoriza o caso e indica'), L('fab', 'cart', 'convivência gera expansão'),
    L('dig', 'iac', 'leads qualificados'), L('iac', 'con', 'oferta produtizada para a vertical'), L('con', 'casos', 'prova em média empresa'),
    L('iac', 'meta', 'assinatura mensal'), L('fab', 'meta', 'contrato recorrente'), L('meta', 'caixa', 'previsibilidade e margem'),
    L('time', 'proj', 'entrega com método'), L('time', 'fab', 'opera e sustenta'), L('nucleo', 'time', 'reuso reduz esforço'),
    L('s_sob', 'proj', 'é o que o motor de projetos vende'), L('s_aloc', 'aloc', 'é o que o motor de alocação vende'), L('s_sob', 'p_sem', 'solução repetida vira produto'),
    L('nucleo', 'p_ia', 'agentes prontos viram produto'), L('p_ia', 'iac', 'compõe a oferta para médias empresas'), L('p_ia', 'meta', 'assinatura mensal'), L('p_sem', 'meta', 'licença e mensalidade'),
    L('os', 'p_os', 'a vitrine vira sistema instalado'), L('p_os', 'meta', 'implantação e mensalidade'), L('p_os', 'casos', 'cliente rodando a operação no sistema'), L('cart', 's_sob', 'pede novos projetos'), L('time', 's_aloc', 'pessoas e especialidades'),
  ],
};

const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const urlOk = v => /^https?:\/\/[^\s"'<>]{4,300}$/i.test(String(v || ''));
// v3.793: números por bloco — ticket médio, margem e lucro, cada um com REAL e META (digitados pelo fundador; o da empresa vem do Placar)
export const NUM_CAMPOS = [['ticket', 'Ticket médio', 'R$'], ['margem', 'Margem', '%'], ['lucro', 'Lucro', 'R$']];
export function numerosLimpos(o) { const out = {}; if (!o || typeof o !== 'object') return out;
  for (const [k, , un] of NUM_CAMPOS) for (const q of ['real', 'meta']) { const bruto = o[k + '_' + q]; if (bruto === '' || bruto == null) continue; const v = Number(String(bruto).replace(',', '.')); if (!Number.isFinite(v)) continue;
    out[k + '_' + q] = un === '%' ? Math.round(Math.min(100, Math.max(-100, v)) * 10) / 10 : Math.round(Math.min(1e12, Math.max(-1e12, v))); }
  return out; }
// farol do real contra a meta: verde = atingiu, amarelo = a partir de 80% da meta, vermelho = abaixo; null = falta um dos dois
export function farol(real, meta) { if (real == null || meta == null || !Number.isFinite(real) || !Number.isFinite(meta)) return null; if (meta <= 0) return real >= meta ? 'verde' : 'vermelho'; const r = real / meta; return r >= 1 ? 'verde' : r >= 0.8 ? 'amarelo' : 'vermelho'; }
const PIOR = { vermelho: 3, amarelo: 2, verde: 1 };
export function farolBloco(n) { const m = (n && n.num) || {}; let pior = null; for (const [k] of NUM_CAMPOS) { const f = farol(m[k + '_real'], m[k + '_meta']); if (f && (!pior || PIOR[f] > PIOR[pior])) pior = f; } return pior; }
// quadro "real × meta" dos blocos que têm algum número, com o total de lucro
export function quadroNumeros(mapa) {
  const linhas = (mapa.nos || []).filter(n => n.num && Object.keys(n.num).length).map(n => ({ id: n.id, nome: n.nome, tipo: n.tipo, ...n.num, farol: farolBloco(n), farois: Object.fromEntries(NUM_CAMPOS.map(([k]) => [k, farol(n.num[k + '_real'], n.num[k + '_meta'])])) }));
  const soma = c => { const v = linhas.map(l => l[c]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; }; const lr = soma('lucro_real'), lm = soma('lucro_meta');
  return { linhas, total: { lucro_real: lr, lucro_meta: lm, farol: farol(lr, lm) }, sem_numero: (mapa.nos || []).filter(n => ['produto', 'servico', 'oferta', 'motor'].includes(n.tipo) && !(n.num && Object.keys(n.num).length)).map(n => n.nome) };
}
// números da empresa a partir dos indicadores do Placar. Lucro = receita do ano × margem líquida (calculado), real e meta.
export function numerosEmpresa(indicadores) {
  const I = Array.isArray(indicadores) ? indicadores : [], g = id => I.find(i => i && i.id === id) || {}, v = x => (x == null || !Number.isFinite(Number(x)) ? null : Number(x));
  const tk = g('ticket_medio'), mg = g('margem_liquida'), rc = g('receita_ano'), luc = (r, m) => (r == null || m == null ? null : Math.round(r * m / 100));
  const linha = (real, meta) => ({ real, meta, farol: farol(real, meta) });
  return { ticket: linha(v(tk.real), v(tk.meta)), margem: linha(v(mg.real), v(mg.meta)), lucro: { ...linha(luc(v(rc.real), v(mg.real)), luc(v(rc.meta), v(mg.meta))), calculado: true }, receita: linha(v(rc.real), v(rc.meta)) };
}

const idOk = v => /^[a-z0-9_]{1,24}$/.test(String(v || ''));
const num = (v, min, max, pad) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : pad; };

// valida e limpa um mapa vindo da tela ou do banco. Ligação que aponta para bloco inexistente, repetida ou para si mesma é descartada.
export function mapaLimpo(m) {
  const src = m && typeof m === 'object' ? m : {}; const nos = [], ids = new Set();
  for (const n of (Array.isArray(src.nos) ? src.nos : []).slice(0, MAX_NOS * 2)) { if (!n || !idOk(n.id) || ids.has(n.id)) continue; const nome = txt(n.nome, 60); if (!nome) continue;
    ids.add(n.id); nos.push({ id: n.id, nome, tipo: TIPOS[n.tipo] ? n.tipo : 'ativo', x: num(n.x, 60, LARG - 60, LARG / 2), y: num(n.y, 40, ALT - 40, ALT / 2), tela: /^[a-zA-Z0-9_]{1,40}$/.test(String(n.tela || '')) ? String(n.tela) : '', nota: txt(n.nota, 240), ...(n.origem === 'ia' ? { origem: 'ia' } : {}), ...(Object.keys(numerosLimpos(n.num)).length ? { num: numerosLimpos(n.num) } : {}), ...(urlOk(n.fonte) ? { fonte: String(n.fonte).slice(0, 300) } : {}) }); if (nos.length >= MAX_NOS) break; }
  const ligacoes = [], vistas = new Set();
  for (const l of (Array.isArray(src.ligacoes) ? src.ligacoes : [])) { if (!l || !ids.has(l.de) || !ids.has(l.para) || l.de === l.para) continue; const k = l.de + '>' + l.para; if (vistas.has(k)) continue; const texto = txt(l.texto, 70); if (!texto) continue;
    vistas.add(k); ligacoes.push({ de: l.de, para: l.para, texto }); if (ligacoes.length >= MAX_LIG) break; }
  return { versao: 1, nos, ligacoes, ...(src.salvo_em ? { salvo_em: txt(src.salvo_em, 30) } : {}), ...(src.salvo_por ? { salvo_por: txt(src.salvo_por, 80) } : {}) };
}
export const mapaOuPadrao = m => { const l = mapaLimpo(m); return l.nos.length ? l : mapaLimpo(MAPA_PADRAO); };

// o que um bloco entrega e o que recebe
export function vizinhos(mapa, id) {
  const nome = Object.fromEntries((mapa.nos || []).map(n => [n.id, n.nome]));
  return { entrega: (mapa.ligacoes || []).filter(l => l.de === id).map(l => ({ id: l.para, nome: nome[l.para], texto: l.texto })), recebe: (mapa.ligacoes || []).filter(l => l.para === id).map(l => ({ id: l.de, nome: nome[l.de], texto: l.texto })) };
}

// leitura estrutural, sem IA: pontos soltos e desequilíbrios do desenho
export function lacunas(mapa) {
  const out = [], nos = mapa.nos || [], lig = mapa.ligacoes || []; const sai = {}, entra = {}; lig.forEach(l => { sai[l.de] = (sai[l.de] || 0) + 1; entra[l.para] = (entra[l.para] || 0) + 1; });
  for (const n of nos) { const s = sai[n.id] || 0, e = entra[n.id] || 0;
    if (!s && !e) out.push({ id: n.id, tipo: 'solto', texto: '“' + n.nome + '” está solto: não entrega nem recebe nada.' });
    else if (!s && n.tipo !== 'meta') out.push({ id: n.id, tipo: 'sem_saida', texto: '“' + n.nome + '” só recebe: o que ele devolve para o resto da empresa?' });
    else if (!e && n.tipo !== 'ativo' && n.tipo !== 'motor') out.push({ id: n.id, tipo: 'sem_entrada', texto: '“' + n.nome + '” não é alimentado por nada: de onde ele vem?' });
    if (!n.tela) out.push({ id: n.id, tipo: 'sem_tela', texto: '“' + n.nome + '” não tem tela ligada: escolha onde isso é preenchido.' }); }
  if (nos.length && !nos.some(n => n.tipo === 'meta')) out.push({ id: '', tipo: 'sem_meta', texto: 'O mapa não tem nenhuma meta: para onde tudo isso converge?' });
  return out;
}

// blocos do desenho inicial que não estão no mapa (por id) — para quem já salvou o mapa receber o que entrou depois
export const faltantes = mapa => { const ids = new Set((mapa.nos || []).map(n => n.id)); return MAPA_PADRAO.nos.filter(n => !ids.has(n.id)); };
// acrescenta ao mapa os blocos que faltam e as ligações do desenho inicial entre blocos presentes; não mexe no que já existe
export function mesclarPadrao(mapa) {
  const m = mapaLimpo(mapa), novos = faltantes(m); const nos = m.nos.concat(novos.map(n => ({ ...n }))), ids = new Set(nos.map(n => n.id)), ja = new Set(m.ligacoes.map(l => l.de + '>' + l.para)), entrou = new Set(novos.map(n => n.id));
  const lig = m.ligacoes.concat(MAPA_PADRAO.ligacoes.filter(l => (entrou.has(l.de) || entrou.has(l.para)) && ids.has(l.de) && ids.has(l.para) && !ja.has(l.de + '>' + l.para)));
  return mapaLimpo({ ...m, nos, ligacoes: lig });
}

// resumo em texto para a IA
export function resumoTexto(mapa) {
  const nos = mapa.nos || [], nome = Object.fromEntries(nos.map(n => [n.id, n.nome]));
  const nm = n => { const m = n.num || {}; const p = NUM_CAMPOS.filter(([k]) => m[k + '_real'] != null || m[k + '_meta'] != null).map(([k, r, un]) => r.toLowerCase() + ' real ' + (m[k + '_real'] ?? '—') + ' / meta ' + (m[k + '_meta'] ?? '—') + (un === '%' ? ' %' : ' R$')); return p.length ? ' · NÚMEROS: ' + p.join('; ') : ''; };
  return 'BLOCOS (id · tipo · nome · nota · números quando há):\n' + nos.map(n => '- ' + n.id + ' · ' + (TIPOS[n.tipo] || TIPOS.ativo).nome + ' · ' + n.nome + (n.nota ? ' · ' + n.nota : '') + nm(n)).join('\n')
    + '\n\nLIGAÇÕES (quem entrega → quem recebe: o que entrega):\n' + (mapa.ligacoes || []).map(l => '- ' + nome[l.de] + ' [' + l.de + '] → ' + nome[l.para] + ' [' + l.para + ']: ' + l.texto).join('\n');
}

// resposta da IA: { resposta, sugestoes }. Sugestão só vale se apontar para blocos que existem (ligar) ou trouxer nome (criar).
export function respostaIA(bruto, mapa) {
  const s = String(bruto == null ? '' : bruto).replace(/```json|```/g, '').trim(); let j = null;
  try { j = JSON.parse(s); } catch (_) { const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a >= 0 && b > a) { try { j = JSON.parse(s.substring(a, b + 1)); } catch (_) {} } }
  if (!j || typeof j !== 'object') { const m = s.match(/"resposta"\s*:\s*"((?:[^"\\]|\\.)*)/); const t = m ? m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"') : s.replace(/^\{\s*/, ''); return { resposta: t.trim().slice(0, 2400) || 'Não consegui montar a resposta. Tente perguntar de novo.', sugestoes: [] }; }
  const ids = new Set((mapa.nos || []).map(n => n.id)), ja = new Set((mapa.ligacoes || []).map(l => l.de + '>' + l.para)), sug = [];
  for (const x of (Array.isArray(j.sugestoes) ? j.sugestoes : []).slice(0, 6)) { if (!x) continue;
    if (x.acao === 'ligar' && ids.has(x.de) && ids.has(x.para) && x.de !== x.para && !ja.has(x.de + '>' + x.para) && txt(x.texto, 70)) { sug.push({ acao: 'ligar', de: x.de, para: x.para, texto: txt(x.texto, 70) }); ja.add(x.de + '>' + x.para); }
    else if (x.acao === 'criar' && txt(x.nome, 60)) sug.push({ acao: 'criar', nome: txt(x.nome, 60), tipo: TIPOS[x.tipo] ? x.tipo : 'ativo', nota: txt(x.nota, 240) });
    if (sug.length >= 3) break; }
  return { resposta: String(j.resposta == null ? '' : j.resposta).trim().slice(0, 2400) || 'Sem resposta.', sugestoes: sug };
}

// v3.792: ideias de produtos e projetos de alta margem trazidas pela IA com pesquisa na web. Só passa ideia com nome, que ainda não
// está no mapa, e a margem só fica quando veio acompanhada de fonte (endereço da página) — número sem fonte é descartado.
export function ideiasLimpas(bruto, mapa) {
  const s = String(bruto == null ? '' : bruto).replace(/```json|```/g, ''); let j = null; const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a >= 0 && b > a) { try { j = JSON.parse(s.substring(a, b + 1)); } catch (_) {} }
  const nrm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''), ja = new Set((mapa.nos || []).map(n => nrm(n.nome))), ids = new Set((mapa.nos || []).map(n => n.id));
  const padrao = ids.has('meta') ? 'meta' : ((mapa.nos || []).find(n => n.tipo === 'meta') || (mapa.nos || [])[0] || {}).id || '', out = [];
  for (const x of (Array.isArray(j && j.ideias) ? j.ideias : [])) { if (!x) continue; const nome = txt(x.nome, 60); if (!nome || ja.has(nrm(nome))) continue; ja.add(nrm(nome)); const fonte = urlOk(x.fonte) ? String(x.fonte).slice(0, 300) : '';
    out.push({ nome, tipo: x.tipo === 'servico' ? 'servico' : 'produto', porque: txt(x.porque, 240), margem: fonte ? txt(x.margem, 60) : '', fonte, liga_a: ids.has(x.liga_a) ? x.liga_a : padrao, texto: txt(x.texto, 70) || 'receita de alta margem' }); if (out.length >= 6) break; }
  return out;
}

// aplica uma sugestão no mapa (devolve mapa novo). Bloco novo entra em posição livre na faixa de baixo.
export function aplicarSugestao(mapa, sug) {
  const m = mapaLimpo(mapa);
  if (sug && sug.acao === 'ligar') return mapaLimpo({ ...m, ligacoes: m.ligacoes.concat({ de: sug.de, para: sug.para, texto: sug.texto }) });
  if (sug && sug.acao === 'ideia') { if (m.nos.length >= MAX_NOS) throw new Error('O mapa já tem o máximo de ' + MAX_NOS + ' blocos.');
    let k = 1; while (m.nos.some(n => n.id === 'ia' + k)) k++; const usados = m.nos.filter(n => n.y > 110 && n.y < 170).length, id = 'ia' + k;
    return mapaLimpo({ ...m, nos: m.nos.concat({ id, nome: sug.nome, tipo: sug.tipo, nota: (sug.porque || '') + (sug.margem ? ' Margem citada: ' + sug.margem + '.' : ''), origem: 'ia', fonte: sug.fonte || '', tela: 's1estudio', x: 130 + ((usados * 235) % (LARG - 260)), y: 138 }),
      ligacoes: m.ligacoes.concat(sug.liga_a && m.nos.some(n => n.id === sug.liga_a) ? [{ de: id, para: sug.liga_a, texto: sug.texto || 'receita de alta margem' }] : []) }); }
  if (sug && sug.acao === 'criar') { if (m.nos.length >= MAX_NOS) throw new Error('O mapa já tem o máximo de ' + MAX_NOS + ' blocos.');
    let k = 1; while (m.nos.some(n => n.id === 'novo' + k)) k++; const usados = m.nos.filter(n => n.y > 110 && n.y < 170).length;
    return mapaLimpo({ ...m, nos: m.nos.concat({ id: 'novo' + k, nome: sug.nome, tipo: sug.tipo, nota: sug.nota || '', x: 130 + ((usados * 235) % (LARG - 260)), y: 138 }) }); }
  return m;
}
