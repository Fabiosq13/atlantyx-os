// lib/linha-editorial.js — v3.755 · LINHA EDITORIAL das campanhas do agente de marketing (funções puras)
// Uma linha editorial é uma diretriz do fundador que vale para uma PARTE das campanhas (ex.: 50%): tema, setores, o que pode ser afirmado.
// Antes o chat do agente dizia "mudei" mas só reescrevia o texto descritivo do agente — nada chegava ao ciclo nem aos posts programados.
// Agora a linha é dado do sistema (kv 'mkt:linha_editorial'): o ciclo diário usa nela a parte pedida e os posts futuros são refeitos.
export const K_LINHA = 'mkt:linha_editorial', MARCA = 'LINHA EDITORIAL';
// linha pedida pelo fundador em 14/12/2026 (vale enquanto ele não gravar outra ou desligar pelo chat)
export const LINHA_PADRAO = { id: 'barramento_ia_2026_12', ativa: true, pct: 50, nome: 'Barramento de IA e benefícios da IA nas empresas', criada_em: '2026-12-14',
  briefing: 'Marketing digital direto e objetivo sobre os benefícios da IA nas empresas. Explique em linguagem de diretoria o que é um BARRAMENTO DE IA: a camada que liga os sistemas que a empresa já tem (ERP, financeiro, CRM, atendimento, planilhas e bases antigas) a agentes de IA, com governança e segurança, para que a IA trabalhe com os dados e os processos reais da empresa — sem trocar os sistemas. Mostre as vantagens da integração pelo barramento: um ponto único de conexão em vez de várias integrações soltas, agentes que conversam entre áreas, controle de acesso e de custo, e ganho de escala a cada novo agente.',
  pode_afirmar: 'Pode afirmar, de forma geral, SEM números e SEM citar nome de cliente, que clientes da Atlantyx reduzem custo e aumentam o lucro ao implantar soluções de IA em processos e na tomada de decisão.',
  setores: ['Energia elétrica', 'Indústria farmacêutica', 'Setor financeiro'], publico: 'C-levels (CEO, CFO, COO, CIO)',
  subtemas: ['o que é um barramento de IA e por que a empresa precisa de um', 'as vantagens de integrar os sistemas da empresa por um barramento de IA', 'os benefícios que a IA gera nos processos da empresa', 'IA na tomada de decisão da diretoria', 'redução de custo e aumento de lucro com IA em processos e decisão'] };
const txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, n);
export function normalizarLinha(x) {
  if (!x || typeof x !== 'object') return null;
  const pct = Math.max(0, Math.min(100, Math.round(Number(x.pct)) || 0)), briefing = txt(x.briefing, 1400); if (!briefing) return null;
  const lista = (v, n, t) => (Array.isArray(v) ? v : String(v || '').split(/[;\n]|,(?!\s*\d)/)).map(s => txt(s, t)).filter(Boolean).slice(0, n);
  return { id: txt(x.id, 60) || 'linha_' + Date.now().toString(36), ativa: x.ativa !== false && pct > 0, pct, nome: txt(x.nome, 90) || 'Linha editorial', briefing, pode_afirmar: txt(x.pode_afirmar, 400),
    setores: lista(x.setores, 8, 60), publico: txt(x.publico, 120), subtemas: lista(x.subtemas, 10, 160), ...(x.arte === 'tela' ? { arte: 'tela' } : {}), criada_em: txt(x.criada_em, 30) || new Date().toISOString().slice(0, 10), por: txt(x.por, 60) };
}
// quais posições recebem a linha: espalha a porcentagem de forma regular (50% = um sim, um não)
export const usaLinha = (i, pct) => pct > 0 && Math.floor((i + 1) * pct / 100) > Math.floor(i * pct / 100);
// tema que vai para o redator: gira setor e subtema para os posts não saírem iguais
export function temaDaLinha(L, i = 0) {
  const s = (L.setores || []).length ? L.setores[i % L.setores.length] : '', st = (L.subtemas || []).length ? L.subtemas[i % L.subtemas.length] : '';
  return [`${MARCA} "${L.nome}" (diretriz do fundador — siga à risca, ela vale sobre o tema padrão).`, st ? 'ASSUNTO DESTE POST: ' + st + '.' : '', s ? 'SETOR E LEITOR DESTE POST: ' + s + (L.publico ? ' — ' + L.publico : '') + '.' : (L.publico ? 'LEITOR: ' + L.publico + '.' : ''),
    'DIRETRIZ: ' + L.briefing, L.pode_afirmar || '', 'Tom: objetivo, de marketing digital, benefício claro na primeira linha. Sem jargão técnico.'].filter(Boolean).join(' ').substring(0, 1900);
}
export const rotuloDaLinha = (L, i = 0) => txt(`${L.nome.split(' e ')[0]} · ${(L.subtemas || [])[i % Math.max(1, (L.subtemas || []).length)] || L.nome}`, 55);
export const jaNaLinha = r => String((r && r.tema) || '').startsWith(MARCA);
// dos posts futuros, quais converter para chegar na porcentagem pedida (conta os que já estão na linha)
export function escolherFuturos(rows, pct) {
  const todos = (rows || []).slice().sort((a, b) => `${a.data}T${a.hora}`.localeCompare(`${b.data}T${b.hora}`)), ja = todos.filter(jaNaLinha).length, alvo = Math.round(todos.length * pct / 100), faltam = Math.max(0, alvo - ja);
  const livres = todos.filter(r => !jaNaLinha(r)); if (!faltam || !livres.length) return { total: todos.length, ja, alvo, escolhidos: [] };
  const passo = livres.length / faltam, esc = []; for (let k = 0; k < faltam && k < livres.length; k++) { const r = livres[Math.min(livres.length - 1, Math.floor(k * passo + passo / 2))]; if (!esc.includes(r)) esc.push(r); }
  return { total: todos.length, ja, alvo, escolhidos: esc };
}
// bloco que a IA do chat emite quando o fundador manda mudar a linha: <linha_editorial pct="50" nome="…" setores="a; b">briefing</linha_editorial>
export function extrairLinha(resposta) {
  const s = String(resposta || ''), m = s.match(/<linha_editorial([^>]*)>([\s\S]*?)<\/linha_editorial>/i); if (!m) return { linha: null, limpo: s };
  const at = k => { const x = m[1].match(new RegExp(k + '\\s*=\\s*"([^"]*)"', 'i')); return x ? x[1] : ''; }, desligar = /^(0|nao|não|off|desligar)$/i.test(at('pct').trim()) || /desligar\s*=\s*"?(sim|true|1)/i.test(m[1]);
  const limpo = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).replace(/\n{3,}/g, '\n\n').trim();
  if (desligar) return { linha: { desligar: true, nome: txt(at('nome'), 90) }, limpo };
  return { linha: normalizarLinha({ pct: at('pct') || 50, nome: at('nome'), setores: at('setores'), publico: at('publico'), subtemas: at('subtemas'), pode_afirmar: at('pode_afirmar'), briefing: m[2] }), limpo };
}

// ── v3.760: VÁRIAS LINHAS AO MESMO TEMPO (ex.: 1/3 Atlantyx OS, 1/3 Barramento de IA, 1/3 Playbook) ────────────────────────
export const K_LINHAS = 'mkt:linhas_editoriais';
// linha pedida pelo fundador em 17/12/2026: falar diretamente do Atlantyx OS e dos seus benefícios, com a imagem de uma tela do sistema na arte
export const LINHA_OS = { id: 'atlantyx_os_2026_12', ativa: true, pct: 34, nome: 'Atlantyx OS', arte: 'tela', criada_em: '2026-12-17',
  briefing: 'Fale DIRETAMENTE do Atlantyx OS, o produto da Atlantyx: um sistema operacional de gestão com agentes de IA que reúne num só lugar o financeiro (caixa de hoje, fluxo de caixa futuro, contas a pagar e a receber), vendas e prospecção, marketing, projetos, pessoas e estratégia, ligado aos sistemas que a empresa já usa. Mostre os BENEFÍCIOS para a diretoria: a empresa inteira numa tela; decisão com os números do dia, em vez de planilhas atrasadas; agentes de IA que executam as rotinas (cobram, conciliam, prospectam, preparam relatórios) com aprovação de uma pessoa; e governança de custo, acesso e segurança da IA. A arte deste post mostra uma tela do próprio sistema com dados de demonstração: o texto pode convidar o leitor a ver o sistema funcionando.',
  pode_afirmar: 'Pode afirmar que a própria Atlantyx opera o seu dia a dia com o Atlantyx OS. SEM números de resultado e SEM citar nome de cliente.',
  setores: ['Energia e utilities', 'Setor financeiro', 'Indústria', 'Serviços de grande porte'], publico: 'donos, sócios e C-levels (CEO, CFO, COO, CIO)',
  subtemas: ['a empresa inteira numa tela: financeiro, vendas, projetos e pessoas', 'agentes de IA que executam as rotinas com aprovação humana', 'decisão da diretoria com os números do dia, sem planilha', 'fluxo de caixa futuro e contas sob controle com IA', 'governança de IA: custo, acesso e segurança num painel', 'prospecção e funil de vendas operados por IA'] };
export const LINHAS_PADRAO = [{ ...LINHA_PADRAO, pct: 33 }, LINHA_OS];
const chaveNome = n => txt(n, 90).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// lista de linhas válidas e ativas, sem nome repetido; a soma das porcentagens nunca passa de 100 (o que sobra é o Playbook)
export function normalizarLinhas(v) {
  const out = [], vistos = new Set(); let soma = 0;
  for (const x of Array.isArray(v) ? v : []) { const l = normalizarLinha(x); if (!l || !l.ativa || vistos.has(chaveNome(l.nome))) continue; const pct = Math.min(l.pct, 100 - soma); if (pct <= 0) continue; vistos.add(chaveNome(l.nome)); soma += pct; out.push({ ...l, pct }); }
  return out;
}
// de qual linha é este post? (pelo começo do tema gravado na fila) — null = campanha normal do Playbook
export function linhaDoTema(tema, linhas) { const t = String(tema || ''); if (!t.startsWith(MARCA)) return null; return (linhas || []).find(l => t.startsWith(`${MARCA} "${l.nome}"`)) || null; }
// qual linha fica com a posição i? Distribui de forma regular e proporcional (rodízio suave); null = campanha normal
export function linhaDoSlot(i, linhas) {
  const Ls = linhas || [], pesos = [...Ls.map(l => l.pct), Math.max(0, 100 - Ls.reduce((s, l) => s + l.pct, 0))], acc = pesos.map(() => 0); let esc = pesos.length - 1;
  for (let p = 0, n = ((Math.floor(i) % 100) + 100) % 100; p <= n; p++) { esc = 0; for (let k = 0; k < pesos.length; k++) { acc[k] += pesos[k]; if (acc[k] > acc[esc]) esc = k; } acc[esc] -= 100; }
  return esc < Ls.length ? Ls[esc] : null;
}
// posts futuros: quais refazer, e em qual linha, para chegar na divisão pedida. Tira primeiro o EXCESSO das linhas que passaram da cota
// e depois das campanhas normais; nunca tira de uma linha que está na cota. Post que volta a ser "normal" não é refeito (o ciclo novo corrige).
export function escolherFuturosMulti(rows, linhas) {
  const Ls = linhas || [], todos = (rows || []).slice().sort((a, b) => `${a.data}T${a.hora}`.localeCompare(`${b.data}T${b.hora}`)), total = todos.length;
  const de = todos.map(r => Ls.indexOf(linhaDoTema(r.tema, Ls))), alvo = Ls.map(l => Math.round(total * l.pct / 100)), ja = Ls.map((_, k) => de.filter(x => x === k).length);
  const alvoNormal = Math.max(0, total - alvo.reduce((s, v) => s + v, 0)), falta = alvo.map((a, k) => Math.max(0, a - ja[k]));
  const espalhar = (lista, n) => { if (n <= 0 || !lista.length) return []; if (n >= lista.length) return lista.slice(); const passo = lista.length / n, o = []; for (let k = 0; k < n; k++) { const x = lista[Math.min(lista.length - 1, Math.floor(k * passo + passo / 2))]; if (!o.includes(x)) o.push(x); } return o; };
  let doadores = []; Ls.forEach((_, k) => { doadores = doadores.concat(espalhar(todos.filter((_, j) => de[j] === k), ja[k] - alvo[k])); });
  const normais = todos.filter((_, j) => de[j] === -1), precisa = falta.reduce((s, v) => s + v, 0);
  doadores = doadores.concat(espalhar(normais, Math.min(Math.max(0, normais.length - alvoNormal), Math.max(0, precisa - doadores.length))));
  doadores = espalhar(doadores.sort((a, b) => `${a.data}T${a.hora}`.localeCompare(`${b.data}T${b.hora}`)), precisa);
  const resto = falta.slice(), acc = Ls.map(() => 0), escolhidos = [];
  for (const row of doadores) { let esc = -1; for (let k = 0; k < Ls.length; k++) { if (resto[k] <= 0) continue; acc[k] += falta[k]; if (esc < 0 || acc[k] > acc[esc]) esc = k; } if (esc < 0) break; acc[esc] -= precisa; resto[esc]--; escolhidos.push({ row, linha: Ls[esc] }); }
  return { total, linhas: Ls.map((l, k) => ({ nome: l.nome, pct: l.pct, ja: ja[k], alvo: alvo[k] })), normais: normais.length, alvo_normal: alvoNormal, escolhidos };
}
// grava/altera/desliga uma linha na lista (função pura: devolve a lista nova ou lança se a soma passar de 100)
export function aplicarMudanca(linhas, x) {
  const Ls = normalizarLinhas(linhas);
  if (x && x.desligar) { const k = chaveNome(x.nome); return { linhas: k ? Ls.filter(l => chaveNome(l.nome) !== k && !chaveNome(l.nome).includes(k)) : [], desligada: true }; }
  const nova = normalizarLinha(x); if (!nova) throw new Error('A linha editorial precisa de uma diretriz (o que as campanhas devem dizer)');
  const ant = Ls.find(l => chaveNome(l.nome) === chaveNome(nova.nome)), outras = Ls.filter(l => l !== ant), soma = outras.reduce((s, l) => s + l.pct, 0);
  if (nova.ativa && soma + nova.pct > 100) throw new Error(`As linhas somariam ${soma + nova.pct}% (já existem: ${outras.map(l => `"${l.nome}" ${l.pct}%`).join(', ')}). Reduza a porcentagem ou desligue uma linha antes.`);
  const final = { ...nova, ...(ant && ant.arte && !nova.arte ? { arte: ant.arte } : {}), id: ant ? ant.id : nova.id };
  return { linhas: nova.ativa ? [...outras, final] : outras, linha: final, desligada: !nova.ativa };
}
