// lib/campanha-alvo.js — v3.736 · LIGA A CAMPANHA À PROSPECÇÃO (funções puras)
// Campanha (vertical + ângulo do Playbook) → público da busca no Apollo → lead plantado na Floresta COM a etiqueta da campanha →
// abordagem no discurso da campanha → funil da campanha até a reunião e a venda.
// A etiqueta fica no kv 'vendas:floresta:campanha' (contato do HubSpot → campanha). Sem tabela nova.
export const K_CAMP_TAG = 'vendas:floresta:campanha';
// termo de setor que a busca do Apollo entende, por vertical do Playbook (o primeiro é o usado; os demais viram palavras-chave)
export const SETOR_APOLLO = {
  energia: ['utilities', 'energy', 'oil & energy'], financeiro: ['banking', 'insurance', 'financial services'], industria: ['manufacturing', 'industrial'],
  infraestrutura: ['construction', 'transportation', 'logistics'], varejo: ['retail', 'consumer goods'], servicos: ['professional services', 'hospital & health care', 'education'] };
// v3.743: PROSPECÇÃO POR TEMA — a campanha pode definir o próprio público (cargos, setor, palavras-chave), o tema da conversa e uma COR para marcar os leads no funil
export const CORES_CAMPANHA = [['#E85D04', 'Laranja'], ['#7C3AED', 'Roxo'], ['#DB2777', 'Rosa'], ['#2563EB', 'Azul'], ['#16A34A', 'Verde'], ['#CA8A04', 'Mostarda'], ['#DC2626', 'Vermelho'], ['#0D9488', 'Petróleo']];
export function limparProspeccao(p) {
  if (!p || typeof p !== 'object') return null;
  const lista = v => (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map(s => txt(s, 60)).filter(Boolean).slice(0, 14);
  const cargos = lista(p.cargos), cor = CORES_CAMPANHA.some(c => c[0] === p.cor) ? p.cor : null, tema = txt(p.tema, 240), setor = txt(p.setor, 60), palavras = txt(p.palavras, 160), local = txt(p.local, 60);
  return cargos.length || tema || cor || setor || palavras ? { cargos, setor, palavras, local, tema, cor } : null;
}
const CARGOS_PADRAO = ['CEO', 'CFO', 'CIO', 'CTO', 'Diretor de TI', 'Diretor Financeiro'];
const txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, n);
const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// vertical da campanha: a escolhida no cadastro; senão, a que aparece no público do plano ("Energia e utilities: CEO, CFO…")
export function verticalDaCampanha(camp, pb) {
  const V = (pb && pb.verticais) || []; if (!camp) return null;
  if (camp.vertical_id) { const v = V.find(x => x.id === camp.vertical_id); if (v) return v; }
  const pub = nrm([camp.plano?.publico, typeof camp.plano?.briefing === 'string' ? camp.plano.briefing : '', camp.nome, camp.objetivo].filter(Boolean).join(' · '));
  return V.find(v => pub.includes(nrm(v.nome))) || V.find(v => nrm(v.nome).split(/\s+e\s+|\s+de\s+|\s+/).filter(p => p.length > 5).some(p => pub.includes(p))) || null;
}
export function anguloDaCampanha(camp, vertical, ANGULOS = []) {
  if (!camp || !camp.angulo_id) return null; const lib = ANGULOS.find(a => a.id === camp.angulo_id) || null, doPb = vertical ? (vertical.angulos || []).find(a => a.angulo_id === camp.angulo_id) : null;
  return lib || doPb ? { id: camp.angulo_id, nome: lib?.nome || doPb?.nome || camp.angulo_id, principio: lib?.principio || doPb?.hipotese || '', gancho: doPb?.gancho || '', mensagem: doPb?.mensagem || '' } : null;
}
// o que a tela da Floresta precisa para abrir a busca do Apollo já no público da campanha
export function alvoDaCampanha(camp, pb, ANGULOS = []) {
  if (!camp) return null; const v = verticalDaCampanha(camp, pb), a = anguloDaCampanha(camp, v, ANGULOS), setores = v ? (SETOR_APOLLO[v.id] || []) : [];
  const dor = txt(camp.plano?.dor || (v ? (v.dores || []).slice(0, 2).join('; ') : ''), 300), P = limparProspeccao(camp.prospeccao), tematica = !!(P && (P.cargos.length || P.tema));
  return { campanha_id: camp.id, campanha: txt(camp.nome, 90), utm: camp.utm || null, inicio: camp.inicio || null, fim: camp.fim || null,
    vertical_id: v?.id || null, vertical: v?.nome || null, porte: v?.porte || null, angulo_id: a?.id || null, angulo: a?.nome || null,
    cargos: (P && P.cargos.length ? P.cargos : v && (v.decisores || []).length ? v.decisores : CARGOS_PADRAO).slice(0, 14), setor: (P && P.setor) || setores[0] || '', palavras: (P && P.palavras) || setores.slice(1).join(', '), local: (P && P.local) || '', dor, mensagem: txt(camp.plano?.mensagem || a?.mensagem || '', 300),
    tema: (P && P.tema) || '', oferta: tematica ? txt(camp.plano?.oferta, 200) : '', cor: (P && P.cor) || null, tematica,
    completo: tematica || !!(v && a), falta: tematica ? [] : [!v ? 'vertical do Playbook' : '', !a ? 'ângulo do Playbook' : ''].filter(Boolean) };
}
// etiqueta gravada em cada contato plantado a partir da campanha
export function tagDe(alvo, quando = new Date().toISOString()) {
  if (!alvo || !alvo.campanha_id) return null;
  return { campanha_id: String(alvo.campanha_id), campanha: txt(alvo.campanha, 90), utm: alvo.utm || null, vertical_id: alvo.vertical_id || null, vertical: alvo.vertical || null, angulo_id: alvo.angulo_id || null, angulo: alvo.angulo || null, dor: txt(alvo.dor, 300), mensagem: txt(alvo.mensagem, 300), ...(alvo.tema ? { tema: txt(alvo.tema, 240) } : {}), ...(alvo.oferta ? { oferta: txt(alvo.oferta, 200) } : {}), ...(alvo.cor ? { cor: alvo.cor } : {}), em: quando };
}
// texto para os prompts de abordagem (e-mail, WhatsApp, LinkedIn): o lead veio DESTA campanha — fale no mesmo discurso
export function briefingDaTag(tag) {
  if (!tag || !tag.campanha) return '';
  if (tag.tema) return ['PROSPECÇÃO POR TEMA — este lead foi escolhido para a campanha "' + tag.campanha + '". A abordagem inteira é sobre ESTE tema, falando com a área dele: ' + tag.tema + '.',
    tag.dor ? 'Dor que o tema resolve: ' + tag.dor + '.' : '', tag.oferta ? 'O que a Atlantyx propõe (é o convite da mensagem, no lugar de qualquer outra oferta): ' + tag.oferta + '.' : '', tag.mensagem ? 'Mensagem-base: ' + tag.mensagem + '.' : '',
    'Não diga ao lead que ele está numa "campanha" ou numa lista. Não cite cliente, número ou resultado, nem número de resolução ou artigo de norma: fale da exigência regulatória de forma geral.'].filter(Boolean).join('\n');
  return ['CAMPANHA DE ORIGEM DESTE LEAD: "' + tag.campanha + '"' + (tag.vertical ? ' · vertical ' + tag.vertical : '') + '. A abordagem deve seguir o MESMO discurso que a campanha está publicando nas redes.',
    tag.angulo ? 'Ângulo da campanha: ' + tag.angulo + '.' : '', tag.dor ? 'Dor central da campanha: ' + tag.dor + '.' : '', tag.mensagem ? 'Mensagem-base: ' + tag.mensagem + '.' : '',
    'Não diga ao lead que ele "veio de uma campanha" nem cite anúncio: só use o tema. Continue sem citar cliente, número ou resultado.'].filter(Boolean).join('\n');
}
// funil de cada campanha na prospecção ativa: quantos leads plantados estão em cada altura do funil da Floresta
const DEPOIS = { abordado: ['abordado', 'remarketing', 'engajado', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente'], engajado: ['engajado', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente'],
  qualificado: ['qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente'], reuniao: ['reuniao', 'proposta', 'negociacao', 'cliente'], proposta: ['proposta', 'negociacao', 'cliente'], cliente: ['cliente'] };
const RANK = Object.fromEntries(['perdido', 'congelado', 'frio', 'frio_qualificado', 'iara', 'abordagem_email', 'ligacao', 'remarketing', 'abordado', 'engajado', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente'].map((e, i) => [e, i]));
export function funilPorCampanha(cards, tags) {
  const out = {}, T = tags || {}, vistos = new Set();
  const novo = t => ({ campanha_id: t.campanha_id, campanha: t.campanha, vertical: t.vertical || null, angulo: t.angulo || null, plantados: 0, na_fila: 0, em_abordagem: 0, abordados: 0, engajados: 0, qualificados: 0, reunioes: 0, propostas: 0, clientes: 0, perdidos: 0, fora_da_floresta: 0 });
  // um contato pode ter o card de contato e um ou mais negócios: vale a etapa mais avançada
  const melhor = {}; for (const c of cards || []) { const id = String(c.contato_id || (c.tipo === 'contato' ? c.hs_id : '') || ''); if (!id || !T[id]) continue; if (!(id in melhor) || (RANK[c.etapa] ?? 0) > (RANK[melhor[id]] ?? 0)) melhor[id] = c.etapa; }
  for (const [id, e] of Object.entries(melhor)) { const t = T[id]; vistos.add(id);
    const f = out[t.campanha_id] = out[t.campanha_id] || novo(t); f.plantados++;
    if (['frio', 'frio_qualificado'].includes(e)) f.na_fila++; if (['iara', 'abordagem_email', 'ligacao'].includes(e)) f.em_abordagem++; if (['perdido', 'congelado'].includes(e)) f.perdidos++;
    if (DEPOIS.abordado.includes(e)) f.abordados++; if (DEPOIS.engajado.includes(e)) f.engajados++; if (DEPOIS.qualificado.includes(e)) f.qualificados++; if (DEPOIS.reuniao.includes(e)) f.reunioes++; if (DEPOIS.proposta.includes(e)) f.propostas++; if (DEPOIS.cliente.includes(e)) f.clientes++; }
  for (const [id, t] of Object.entries(T)) { if (vistos.has(String(id)) || !t || !t.campanha_id) continue; const f = out[t.campanha_id] = out[t.campanha_id] || novo(t); f.plantados++; f.fora_da_floresta++; }
  return out;
}
