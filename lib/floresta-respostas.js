// v3.671: RESPOSTAS aos e-mails de abordagem — lê a caixa de vendas (contato@), reconhece a resposta do lead pelo remetente,
// marca o item/card, anota no HubSpot e ENCAMINHA ao vendedor (que responde direto ao lead). Devolução e resposta automática são separadas.
const RX_DEVOL = /mailer-daemon|postmaster|mail delivery|delivery status|undeliver|n[aã]o entregue|returned mail|falha na entrega|delivery failure/i;
const RX_AUTO = /resposta autom[aá]tica|automatic reply|auto.?reply|out of (the )?office|fora do escrit[oó]rio|aus[eê]ncia|f[eé]rias|autoreply/i;
const mail = s => String(s || '').trim().toLowerCase();

// msgs: [{ id, de, assunto, data, texto }] · enviados: itens da fila enviados pelo sistema · processados: { id: 1 }
export function casarRespostas(msgs = [], enviados = [], processados = {}) {
  const porMail = new Map(); for (const it of enviados) { const e = mail(it.enviado_para); if (!e) continue; const at = porMail.get(e); if (!at || Date.parse(it.enviado_em) > Date.parse(at.enviado_em)) porMail.set(e, it); }
  const out = [];
  for (const m of msgs) { if (!m || !m.id || processados[m.id]) continue; const de = mail(m.de), quando = Date.parse(m.data) || Date.now();
    if (RX_DEVOL.test(de) || RX_DEVOL.test(m.assunto || '')) { // devolução: o remetente é o servidor; o endereço do lead aparece no texto
      const alvo = [...porMail.keys()].find(e => String(m.texto || '').toLowerCase().includes(e) || String(m.assunto || '').toLowerCase().includes(e)); if (!alvo) continue;
      const it = porMail.get(alvo); if (quando < Date.parse(it.enviado_em) - 60000) continue; out.push({ msg: m, item: it, tipo: 'devolvido' }); continue; }
    const it = porMail.get(de); if (!it || quando < Date.parse(it.enviado_em) - 60000) continue;
    out.push({ msg: m, item: it, tipo: RX_AUTO.test(m.assunto || '') || RX_AUTO.test(String(m.texto || '').slice(0, 300)) ? 'automatica' : 'respondeu' }); }
  return out;
}
// tira a citação do e-mail original para guardar só o que o lead escreveu
export function trechoResposta(texto, max = 1500) {
  const L = String(texto || '').replace(/\r/g, '').split('\n'), fim = L.findIndex(l => /^\s*>/.test(l) || /^(Em|On) .{5,90}(escreveu|wrote):\s*$/i.test(l.trim()) || /^-{2,}\s*(Mensagem original|Original Message)/i.test(l.trim()) || /^(De|From):\s.+@/i.test(l.trim()));
  return (fim > 0 ? L.slice(0, fim) : L).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
export async function lerCaixa({ user, pass, host, port = 993, dias = 14, max = 150, relaxado = false }) {
  const { ImapFlow } = await import('imapflow'); const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false, ...(relaxado ? { tls: { rejectUnauthorized: false } } : {}) }), msgs = [];
  await client.connect();
  try { let pastas = ['INBOX']; try { const l = await client.list(); const junk = l.find(x => x.specialUse === '\\Junk') || l.find(x => /^(INBOX\.)?(spam|junk|lixo)/i.test(x.path)); if (junk) pastas.push(junk.path); } catch (_) {}
    for (const pasta of pastas) { const lock = await client.getMailboxLock(pasta);
      try { const uids = ((await client.search({ since: new Date(Date.now() - dias * 864e5) }, { uid: true })) || []).slice(-max).reverse();
        for (const uid of uids) { let m; try { m = await client.fetchOne(uid, { envelope: true, bodyStructure: true }, { uid: true }); } catch (_) { continue; } const de = m?.envelope?.from?.[0];
          msgs.push({ id: m?.envelope?.messageId || (pasta + ':uid:' + uid), uid, pasta, de: de ? String(de.address || '') : '', de_nome: de ? String(de.name || '') : '', assunto: String(m?.envelope?.subject || '').slice(0, 300), data: m?.envelope?.date ? new Date(m.envelope.date).toISOString() : null, _bs: m?.bodyStructure }); } }
      finally { lock.release(); } }
    return { msgs, baixar: async m => { let parte = null; (function ach(n) { if (!n || parte) return; if (/^text\/plain$/i.test(n.type || '')) parte = n; (n.childNodes || []).forEach(ach); })(m._bs); let html = false; if (!parte) { (function ach(n) { if (!n || parte) return; if (/^text\/html$/i.test(n.type || '')) parte = n; (n.childNodes || []).forEach(ach); })(m._bs); html = true; }
        const lock = await client.getMailboxLock(m.pasta); try { const dl = await client.download(m.uid, parte?.part || '1', { uid: true }); const ch = []; for await (const c of dl.content) ch.push(c); let t = Buffer.concat(ch).toString('utf8').slice(0, 20000); if (html || /<[a-z][\s\S]*>/i.test(t)) t = t.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' '); return t; } catch (_) { return ''; } finally { lock.release(); } },
      fechar: async () => { try { await client.logout(); } catch (_) {} } };
  } catch (e) { try { await client.logout(); } catch (_) {} throw e; }
}
