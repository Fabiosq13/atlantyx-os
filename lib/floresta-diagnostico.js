// lib/floresta-diagnostico.js — v3.765 · RAIO-X DAS ABORDAGENS DO DIA (regra pura, sem banco)
// Pedido do fundador (18/12/2026): "não está rodando o funil na abordagem via WhatsApp nem via telefone; preciso ter todo dia
// abordagens nos dois funis, ligadas às metas do funil de vendas". Este arquivo responde, com os dados do próprio sistema:
// qual é a META do dia em cada funil e canal, quanto já foi FEITO, quantos leads estão PRONTOS e, lead a lead, o que SEGURA os demais.
// A meta do dia é o limite diário configurado na Floresta (grade por funil e canal; sem grade, o limite geral).
import { decidirContato } from './floresta-cadencia.js';
import { pendenciasDuras, prontoParaWhats, temTelefone, ESTEIRA } from './floresta-esteira.js';

export const FUNIS_ROTULO = { padrao: 'Funil padrão (Ademir)', wx: 'Funil WX (Patricia)' };
export const MOTIVO = {
  espera: `ainda não completou ${ESTEIRA.fq_horas_whats} h no Frio qualificado`, manual: 'posição definida à mão pelo fundador', pendencia: 'pendência que impede o WhatsApp',
  sem_nivel: 'sem nível calculado', sem_telefone: 'sem telefone válido', max_toques: 'já recebeu todos os toques permitidos', ja_tocou_hoje: 'já foi tocado hoje',
  excluido: 'retirado da fila ou pediu para não receber', pausa_geral: 'pausa geral ligada', toque1_pede_reuniao: '1º toque não pode pedir reunião',
  vendedor: 'ligação é do vendedor (caminho A), não da IARA de voz', max_ligacoes: 'já teve todas as ligações permitidas', };

// v3.765: sem grade por funil, o limite é um só. Para os DOIS funis terem abordagem todo dia, cada funil que tem lead pronto fica com uma
// parte reservada (30% do limite, no mínimo 1). Devolve a mesma lista, reordenada: primeiro os reservados de cada funil, depois a ordem original.
export function ordenarComReserva(fila = [], funilDe, cap = 0, pct = 0.3) {
  if (!funilDe || !(cap > 1) || fila.length <= 1) return fila.slice();
  const r = Math.max(1, Math.floor(cap * pct)), pegos = new Set(), n = {};
  for (const c of fila) { const f = funilDe(c); if ((n[f] || 0) < r) { n[f] = (n[f] || 0) + 1; pegos.add(c); } }
  if (Object.keys(n).length < 2) return fila.slice();
  return [...fila.filter(c => pegos.has(c)), ...fila.filter(c => !pegos.has(c))];
}

const tel = (c, norm) => (norm ? norm(c.telefone) : String(c.telefone || '').replace(/\D/g, ''));
// por que este card do Frio qualificado não sai hoje para o WhatsApp? null = está pronto
export function travaWhats(c, { excl = {}, optout = new Set(), pausa_ate = null, agora = new Date(), normTel = null } = {}) {
  if (c.manual) return 'manual';
  if (pendenciasDuras(c).length) return 'pendencia';
  const t = tel(c, normTel), d = decidirContato({ nivel: c.nivel, telefone: t, toques: c.toques || [], excluido: !!excl[c.id] || optout.has(t), pausa_ate, agora, ignorarJanela: true });
  if (!d.pode) return d.motivo;
  return prontoParaWhats({ ...c, pendencias_fq: [] }, agora.getTime()) ? null : 'espera';
}
// por que este card da Abordagem telefônica não recebe ligação da IARA de voz hoje? null = está pronto
export function travaVoz(c, { normTel = null, incluirVendedor = false } = {}) {
  const L = c.ligacao || {};
  if (L.caminho !== 'B' && !incluirVendedor) return 'vendedor';
  if ((L.tentativas || 0) >= (L.max || 3)) return 'max_ligacoes';
  if (!tel(c, normTel)) return 'sem_telefone';
  if (c.excluido) return 'excluido';
  return null;
}
const agrupar = lista => { const m = {}; for (const { motivo, nome } of lista) { const g = (m[motivo] = m[motivo] || { motivo, rotulo: MOTIVO[motivo] || motivo, n: 0, exemplos: [] }); g.n++; if (g.exemplos.length < 3 && nome) g.exemplos.push(String(nome).slice(0, 60)); } return Object.values(m).sort((a, b) => b.n - a.n); };

// cards: cards da Floresta · cfg: configuração · limites: resultado de limitesHoje (grade ligada) ou null
// feito: { whatsapp: { total, padrao, wx }, voz: { total, padrao, wx } } · voz: { ok, faltando[], dentro_do_horario }
export function diagnosticar({ cards = [], cfg = {}, limites = null, feito = {}, voz = {}, excl = {}, optout = new Set(), funilDe = () => 'padrao', agora = new Date(), normTel = null, dia = null, enriquecimento = null } = {}) {
  const grade = !!(limites && limites.ativo !== false && limites.funis), fw = feito.whatsapp || {}, fv = feito.voz || {};
  const metaGeral = { whatsapp: Math.max(0, Number(cfg.liberacao_limite_dia?.whatsapp) || 0), voz: Math.max(0, Number(cfg.voz_auto_dia) || 0) };
  const funis = {}, total = { whatsapp: { meta: 0, feitas: fw.total || 0, prontos: 0 }, voz: { meta: 0, feitas: fv.total || 0, prontos: 0 } };
  for (const f of Object.keys(FUNIS_ROTULO)) {
    const cs = cards.filter(c => funilDe(c) === f), fq = cs.filter(c => c.etapa === 'frio_qualificado'), lg = cs.filter(c => c.etapa === 'ligacao');
    const tw = fq.map(c => ({ nome: c.nome, motivo: travaWhats(c, { excl, optout, pausa_ate: excl.pausa_ate || null, agora, normTel }) })), tv = lg.map(c => ({ nome: c.nome, motivo: travaVoz(c, { normTel, incluirVendedor: !!cfg.voz_inclui_vendedor }) }));
    const frio = cs.filter(c => c.etapa === 'frio' && c.tipo === 'contato');
    funis[f] = { nome: FUNIS_ROTULO[f],
      whatsapp: { meta: grade ? limites.funis[f].whatsapp.efetivo : null, feitas: fw[f] || 0, na_fila: fq.length, prontos: tw.filter(x => !x.motivo).length, travas: agrupar(tw.filter(x => x.motivo)), ajuste: grade ? (limites.funis[f].whatsapp.motivos || []) : [] },
      voz: { meta: grade ? limites.funis[f].voz.efetivo : null, feitas: fv[f] || 0, na_etapa: lg.length, prontos: tv.filter(x => !x.motivo).length, travas: agrupar(tv.filter(x => x.motivo)), ajuste: grade ? (limites.funis[f].voz.motivos || []) : [] },
      base: { frio_com_telefone: frio.filter(temTelefone).length, frio_sem_telefone: frio.filter(c => !temTelefone(c)).length, em_conversa_iara: cs.filter(c => c.etapa === 'iara').length,
        email_sem_telefone: cs.filter(c => c.etapa === 'abordagem_email' && !temTelefone(c)).length, email_com_telefone: cs.filter(c => c.etapa === 'abordagem_email' && temTelefone(c)).length } };
    for (const k of ['whatsapp', 'voz']) { total[k].prontos += funis[f][k].prontos; if (grade) total[k].meta += funis[f][k].meta || 0; }
  }
  if (!grade) { total.whatsapp.meta = metaGeral.whatsapp; total.voz.meta = metaGeral.voz; }
  if (cfg.voz_sem_limite && metaGeral.voz > 0) { total.voz.meta = total.voz.feitas + total.voz.prontos; total.voz.sem_limite = true; for (const f of Object.keys(funis)) funis[f].voz.meta = funis[f].voz.feitas + funis[f].voz.prontos; }   // v3.767: sem limite diário, a meta é ligar para todos os prontos
  // causas, da mais grave para a menos grave
  const causas = [], dow = agora.getUTCDay ? new Date(agora.getTime() - 3 * 3600000).getUTCDay() : 1;
  if (dow === 0 || dow === 6) causas.push('Hoje é fim de semana: a liberação automática do WhatsApp só roda em dia útil.');
  if (excl.pausa_ate && String(excl.pausa_ate) >= String(dia || '')) causas.push('A pausa geral está ligada até ' + excl.pausa_ate + ': ninguém é abordado.');
  if (!cfg.fq_ativo) causas.push('A Automação da Floresta está DESLIGADA: nenhum lead frio sobe sozinho para o Frio qualificado, então a fila do WhatsApp não é reabastecida. Ligue o interruptor "Automação" no topo da Floresta.');
  if (total.whatsapp.meta <= 0) causas.push('A meta diária de WhatsApp está em zero (⚙ Configuração → limites de abordagem).');
  else if (total.whatsapp.prontos === 0) {
    const semTel = Object.values(funis).reduce((t, x) => t + x.base.email_sem_telefone + x.base.frio_sem_telefone, 0), fila = Object.values(funis).reduce((t, x) => t + x.whatsapp.na_fila, 0);
    causas.push(fila === 0 ? `Não há nenhum lead no Frio qualificado para liberar ao WhatsApp. ${semTel} lead(s) estão sem telefone (no Contato frio ou na Abordagem por e-mail): sem telefone não existe abordagem por WhatsApp nem por ligação.`
      : `Há ${fila} lead(s) no Frio qualificado, mas nenhum pode sair hoje. Motivo mais comum: ${(Object.values(funis).flatMap(x => x.whatsapp.travas).sort((a, b) => b.n - a.n)[0] || {}).rotulo || 'sem motivo registrado'}.`); }
  if (total.voz.meta <= 0) causas.push('A meta diária de ligações da IARA de voz está em zero (⚙ Configuração).');
  else { if (voz.ok === false) causas.push('A IARA de voz não está configurada: faltam variáveis na Vercel (' + (voz.faltando || []).join(', ') + '). Sem elas nenhuma ligação automática sai.');
    if (total.voz.prontos === 0) { const et = Object.values(funis).reduce((t, x) => t + x.voz.na_etapa, 0); causas.push(et === 0 ? 'Não há nenhum lead na Abordagem telefônica. Um lead só entra nela 3 dias úteis depois de ser abordado pela IARA no WhatsApp sem avançar — sem WhatsApp, a ligação também para.' : `Há ${et} lead(s) na Abordagem telefônica, mas nenhum para a IARA de voz. Motivo mais comum: ${(Object.values(funis).flatMap(x => x.voz.travas).sort((a, b) => b.n - a.n)[0] || {}).rotulo || 'sem motivo registrado'}.`); } }
  for (const f of Object.keys(funis)) if (funis[f].whatsapp.prontos + funis[f].voz.prontos + funis[f].whatsapp.feitas + funis[f].voz.feitas === 0) causas.push(`${funis[f].nome}: nenhum lead pronto e nenhuma abordagem hoje.`);
  return { dia, gerado_em: agora.toISOString(), automacao: !!cfg.fq_ativo, grade_por_funil: grade, total, funis, voz: { ok: voz.ok !== false, faltando: voz.faltando || [] }, enriquecimento, causas };
}

// texto curto para o registro de movimentações e para a IA central (ATLAS)
export function resumoTexto(D) {
  if (!D || !D.total) return '';
  const L = [`RAIO-X DAS ABORDAGENS (${D.dia || ''}, calculado às ${String(D.gerado_em || '').slice(11, 16)} UTC) — WhatsApp: ${D.total.whatsapp.feitas} de ${D.total.whatsapp.meta} da meta do dia, ${D.total.whatsapp.prontos} lead(s) prontos · Ligações da IARA de voz: ${D.total.voz.feitas} de ${D.total.voz.meta}, ${D.total.voz.prontos} pronto(s).`];
  for (const [, x] of Object.entries(D.funis || {})) { const tr = k => (x[k].travas || []).slice(0, 3).map(t => `${t.n} ${t.rotulo}`).join('; ');
    L.push(`- ${x.nome}: WhatsApp ${x.whatsapp.feitas} feita(s)${x.whatsapp.meta != null ? ' de ' + x.whatsapp.meta : ''}, ${x.whatsapp.prontos} pronto(s) de ${x.whatsapp.na_fila} na fila${tr('whatsapp') ? ' (seguram: ' + tr('whatsapp') + ')' : ''} · voz ${x.voz.feitas} feita(s)${x.voz.meta != null ? ' de ' + x.voz.meta : ''}, ${x.voz.prontos} pronto(s) de ${x.voz.na_etapa}${tr('voz') ? ' (seguram: ' + tr('voz') + ')' : ''} · base: ${x.base.frio_com_telefone} frio(s) com telefone, ${x.base.frio_sem_telefone} sem; ${x.base.email_sem_telefone} na Abordagem por e-mail sem telefone.`); }
  if ((D.causas || []).length) L.push('POR QUE NÃO ABORDOU MAIS: ' + D.causas.join(' | '));
  if (D.enriquecimento) L.push(`Busca automática de telefone (Apollo) hoje: ${D.enriquecimento.pedidos || 0} pedido(s)${D.enriquecimento.erro ? ' — erro: ' + D.enriquecimento.erro : ''}.`);
  return L.join('\n');
}
