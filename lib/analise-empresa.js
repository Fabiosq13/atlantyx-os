// lib/analise-empresa.js — v3.706: análise de pré-vendas de uma empresa. Com o site lido, a 1ª rodada usa SÓ o conteúdo do site;
// a pesquisa na web entra como reserva. O motivo de qualquer falha fica em c.falha e a fonte usada em c.fonte.
export async function analisar(c, { key, system, alvo, dominio }) {
  // v3.705: lê o site informado (página inicial + institucional) e entrega o texto à IA — as oportunidades saem do que a empresa publica
  let siteTxt = ''; if (c.site) { try { const { lerSite } = await import('./ler-site.js'); const S = await lerSite(c.site, { prazoMs: 9000 });
      if (S.ok) siteTxt = `\n\nCONTEÚDO LIDO DO SITE (${S.url}):\nTítulo: ${S.titulo || '—'}\nDescrição: ${S.descricao || '—'}\nTexto da página:\n${S.texto}`.slice(0, 7500); else c.site_falha = S.erro; } catch (e) { c.site_falha = String(e.message || e).slice(0, 120); } }
  c.site_lido = !!siteTxt;
  const tentar = async (comBusca, prazo) => {
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: AbortSignal.timeout(prazo), /* v3.237: sem prazo a função passava dos 60 s · v3.702: o Mapa da página de captura pede mais tempo (a pesquisa na web podia estourar os 25 s e o lead recebia a análise padrão) */
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 2200 /* v3.704: 1400 cortava o JSON no meio em empresas com muita informação */, system,
        ...(comBusca ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] } : {}),
        messages: [{ role: 'user', content: `${comBusca ? '' : 'Nesta rodada NÃO há pesquisa na web: trabalhe só com o conteúdo do site abaixo e com o que é seguro afirmar sobre o setor. '}Empresa-alvo: ${alvo}${c.site ? ' — site oficial informado pela própria pessoa: ' + c.site + ' (comece a pesquisa por ele)' : dominio ? ' (site provável: ' + dominio + ')' : ''}. Contato: ${c.nome || 'não informado'}${c.cargo ? ', ' + c.cargo : ''}.${c.contexto ? ' Contexto do contato: ' + c.contexto + '.' : ''}${siteTxt}` }] }) });
    const d = await r.json();
    // v3.704: o motivo da falha fica em c.falha (quem chamou registra) — antes a análise sumia sem dizer por quê
    if (!r.ok) { console.warn('[analise] API:', d?.error?.message); c.falha = 'a IA recusou o pedido: ' + String(d?.error?.message || r.status).slice(0, 140); return null; }
    const { textoDosBlocos, jsonDaIA } = await import('./json-ia.js');
    const a = jsonDaIA(textoDosBlocos(d.content));
    if (!a) { c.falha = d.stop_reason === 'max_tokens' ? 'a resposta da IA foi cortada antes do fim' : 'a IA não devolveu a análise no formato esperado'; return null; }
    if (!(a.dores?.length || a.oportunidades?.length)) { c.falha = 'a pesquisa não encontrou dores nem oportunidades para esta empresa'; return null; }
    return a;
  } catch (e) { console.warn('[analise]', e.message); c.falha = /timeout|aborted/i.test(String(e.name + ' ' + e.message)) ? 'a pesquisa na web passou do tempo limite' : 'erro na pesquisa: ' + String(e.message).slice(0, 140); return null; }
  };
  // v3.706: com o site lido, a 1ª rodada é SÓ com o conteúdo do site (rápida e sem depender da pesquisa na web, que era o ponto que falhava);
  // a pesquisa na web entra só se o site não foi lido ou se a 1ª rodada não trouxe oportunidades
  const prazo = Math.max(10000, Math.min(90000, Number(c.prazo_ms) || 25000));
  if (siteTxt) { const a = await tentar(false, Math.min(prazo, 40000)); if (a?.oportunidades?.length) { c.falha = null; c.fonte = 'site'; return a; }
    if (!c.prazo_ms) return a; const f1 = c.falha; const b = await tentar(true, prazo); if (b) { c.falha = null; c.fonte = 'site + web'; return b; } c.falha = [f1 && 'só com o site: ' + f1, c.falha && 'com pesquisa na web: ' + c.falha].filter(Boolean).join(' · ') || c.falha; return a; }
  c.fonte = 'web'; return tentar(true, prazo);
}
