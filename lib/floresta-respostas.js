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
// ═══ v3.696 · BUSCA NA CAIXA — varre TODAS as pastas da caixa (HostGator/IMAP) atrás de um texto. Só leitura: as pastas são
// abertas em modo leitura, nada é marcado como lido, movido ou apagado. O texto é procurado no assunto, remetente, destinatários
// e corpo (busca feita pelo próprio servidor de e-mail). Frase exata primeiro; sem resultado e com várias palavras, exige todas.
export const termosBusca = t => { const s = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 200), p = [...new Set(s.split(' ').filter(w => w.length >= 3))].sort((a, b) => b.length - a.length).slice(0, 4); return { frase: s, palavras: p.length > 1 ? p : [] }; };
const _end = L => (L || []).map(x => (x.name ? x.name + ' ' : '') + '<' + (x.address || '') + '>').join(', ').slice(0, 300);
const _rotPasta = (b) => b.specialUse === '\\Sent' || /sent|enviad/i.test(b.path) ? 'Enviados' : b.specialUse === '\\Junk' || /spam|junk/i.test(b.path) ? 'Spam' : b.specialUse === '\\Trash' || /trash|lixeira|deleted/i.test(b.path) ? 'Lixeira' : b.specialUse === '\\Drafts' || /draft|rascunh/i.test(b.path) ? 'Rascunhos' : /^inbox$/i.test(b.path) ? 'Entrada' : b.path.replace(/^INBOX[./]/i, '');
async function _conectar({ user, pass, host, port = 993, relaxado = false }) { const { ImapFlow } = await import('imapflow'); const c = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false, socketTimeout: 45000, ...(relaxado ? { tls: { rejectUnauthorized: false } } : {}) }); await c.connect(); return c; }
export async function buscarNaCaixa({ user, pass, host, port = 993, relaxado = false, texto, dias = 365, max = 80, prazoMs = 42000 }) {
  const { frase, palavras } = termosBusca(texto); if (frase.length < 3) throw Object.assign(new Error('Digite pelo menos 3 letras para buscar'), { status: 400 });
  const t0 = Date.now(), desde = dias > 0 ? new Date(Date.now() - dias * 864e5) : null, client = await _conectar({ user, pass, host, port, relaxado }), achados = [], pastas = [], avisos = []; let modo = 'frase', parcial = false;
  try {
    const L = (await client.list()).filter(b => !(b.flags && b.flags.has && b.flags.has('\\Noselect')));
    const ordem = b => (/^inbox$/i.test(b.path) ? 0 : _rotPasta(b) === 'Enviados' ? 1 : ['Lixeira', 'Spam', 'Rascunhos'].includes(_rotPasta(b)) ? 3 : 2); L.sort((a, b) => ordem(a) - ordem(b));
    const varrer = async (crit) => { for (const b of L) { if (Date.now() - t0 > prazoMs) { parcial = true; break; }
        let lock; try { lock = await client.getMailboxLock(b.path, { readOnly: true }); } catch (e) { avisos.push(_rotPasta(b) + ': não abriu'); continue; }
        try { const uids = await crit(); const pega = (uids || []).slice(-max); if (!pastas.some(x => x.pasta === b.path)) pastas.push({ pasta: b.path, nome: _rotPasta(b), achados: (uids || []).length }); else pastas.find(x => x.pasta === b.path).achados = (uids || []).length;
          if (pega.length) for await (const m of client.fetch(pega.join(","), { envelope: true, size: true, flags: true }, { uid: true })) { const e = m.envelope || {};
            achados.push({ pasta: b.path, pasta_nome: _rotPasta(b), uid: m.uid, data: e.date ? new Date(e.date).toISOString() : null, de: _end(e.from), para: _end([...(e.to || []), ...(e.cc || [])]), assunto: String(e.subject || '(sem assunto)').slice(0, 300), tamanho: m.size || 0, lida: !!(m.flags && m.flags.has && m.flags.has('\\Seen')) }); } }
        catch (e) { avisos.push(_rotPasta(b) + ': ' + String(e.responseText || e.message || e).slice(0, 80)); } finally { lock.release(); } } };
    const base = desde ? { since: desde } : {};
    await varrer(() => client.search({ ...base, text: frase }, { uid: true }));
    if (!achados.length && palavras.length && !parcial) { modo = 'todas as palavras'; pastas.length = 0;
      await varrer(async () => { let inter = null; for (const w of palavras) { const u = new Set((await client.search({ ...base, text: w }, { uid: true })) || []); inter = inter ? new Set([...inter].filter(x => u.has(x))) : u; if (!inter.size) break; } return [...(inter || [])].sort((a, b) => a - b); }); }
  } finally { try { await client.logout(); } catch (_) {} }
  achados.sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
  return { texto: frase, modo, palavras, dias, caixa: user, total: achados.length, mensagens: achados.slice(0, max * 2), pastas, avisos, parcial, ms: Date.now() - t0 };
}
// abre UMA mensagem (texto do corpo e nomes dos anexos) sem marcá-la como lida
export async function lerMensagemCaixa({ user, pass, host, port = 993, relaxado = false, pasta, uid }) {
  const client = await _conectar({ user, pass, host, port, relaxado });
  try { const lock = await client.getMailboxLock(String(pasta), { readOnly: true });
    try { const m = await client.fetchOne(Number(uid), { envelope: true, bodyStructure: true }, { uid: true }); if (!m) throw Object.assign(new Error('Mensagem não encontrada (pode ter sido movida)'), { status: 404 });
      let parte = null, html = false; const anexos = [];
      (function ach(n) { if (!n) return; if (n.disposition === 'attachment' || (n.dispositionParameters && n.dispositionParameters.filename)) anexos.push({ nome: String(n.dispositionParameters?.filename || n.parameters?.name || 'anexo').slice(0, 160), tipo: n.type, tamanho: n.size || 0 }); else if (!parte && /^text\/plain$/i.test(n.type || '')) parte = n; (n.childNodes || []).forEach(ach); })(m.bodyStructure);
      if (!parte) { (function ach(n) { if (!n || parte) return; if (/^text\/html$/i.test(n.type || '') && n.disposition !== 'attachment') parte = n; (n.childNodes || []).forEach(ach); })(m.bodyStructure); html = true; }
      let corpo = ''; if (parte) { const dl = await client.download(Number(uid), parte.part || '1', { uid: true }); const ch = []; let n = 0; for await (const c of dl.content) { ch.push(c); n += c.length; if (n > 400000) break; }
        corpo = Buffer.concat(ch).toString(/iso-8859-1|latin1|windows-1252/i.test(parte.parameters?.charset || '') ? 'latin1' : 'utf8');
        if (html || /<(html|body|div|p|br|table)\b/i.test(corpo)) corpo = corpo.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<head[\s\S]*?<\/head>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        corpo = corpo.replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 30000); }
      const e = m.envelope || {};
      return { pasta, uid: Number(uid), data: e.date ? new Date(e.date).toISOString() : null, de: _end(e.from), para: _end(e.to), cc: _end(e.cc), assunto: String(e.subject || '(sem assunto)').slice(0, 300), corpo, anexos };
    } finally { lock.release(); }
  } finally { try { await client.logout(); } catch (_) {} }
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
