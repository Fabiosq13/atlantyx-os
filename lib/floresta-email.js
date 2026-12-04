// lib/floresta-email.js — aviso INTERNO por e-mail para o vendedor (Ademir): reunião marcada e lead que entrou na ligação.
// É aviso da equipe (não é envio a cliente). Usa o mesmo e-mail do sistema do retorno da IARA (EMAIL_SMTP_USER/EMAIL_SMTP_PASS).
// v3.540: QUEM RECEBE — lead do funil/atributo WX (Patricia) vai para a Patricia; os demais, para o Ademir. O fundador recebe cópia de tudo.
export const VENDEDORES = { padrao: { nome: 'Ademir Souza', email: 'ademir.souza@atlanteam.com.br' }, wx: { nome: 'Patricia Toscano', email: 'pt@wxc.one' } };
export const COPIA_FUNDADOR = 'contato@atlanteam.com.br';
export const COPIA_FUNDADOR_GMAIL = 'atlanteambr@gmail.com';   // v3.611: cópia também no Gmail (reuniões e avisos do vendedor)
const RX_WX = /(^|[^a-z0-9])wx([^a-z0-9]|$)|wxc|patr[ií]cia/i;
// card da Floresta (ou objeto com os mesmos campos): funil do negócio, etapa no HubSpot, abordagem, campanha, origem ou dono com "WX"/"Patricia"
export function ehWX(c = {}) { return RX_WX.test([c.pipeline_nome, c.etapa_hs, c.abordagem, c.campanha, c.origem, c.dono, c.funil].filter(Boolean).join(' | ')); }
export const vendedorDe = c => (ehWX(c) ? VENDEDORES.wx : VENDEDORES.padrao);
// card da Floresta de um contato do HubSpot: negócio em que ele é QUALQUER um dos contatos associados (não só o primeiro) ou o card do próprio contato
export const cardDoContato = (cards, id) => (cards || []).find(k => k.tipo === 'negocio' && (String(k.contato_id) === String(id) || (k.contatos || []).some(q => String(q.id) === String(id)))) || (cards || []).find(k => k.tipo === 'contato' && String(k.hs_id) === String(id)) || null;
export const escE = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// bloco com TODOS os dados do lead para o e-mail
export function blocoLead(c, extra = {}) {
  const l = (r, v) => v ? `<div><b>${r}:</b> ${escE(v)}</div>` : '';
  return `<tr><td style="padding:12px 14px;border-bottom:1px solid #e5e9f0;font-family:Arial,sans-serif;font-size:14px;color:#0b1220">
    <div style="font-size:15px;font-weight:700">${escE(c.nome || 'Lead')}${c.nivel ? ' · N' + c.nivel : ''}</div>
    <div style="color:#5b6670;font-size:13px">${escE([c.cargo, c.empresa].filter(Boolean).join(' · '))}</div>
    ${extra.reuniao ? `<div style="margin-top:6px;font-size:15px;color:#047857"><b>📅 Reunião:</b> ${escE(extra.reuniao)}</div>` : ''}
    <div style="margin-top:6px">${l('Telefone', c.telefone || c.tel) || '<div><b>Telefone:</b> não informado</div>'}${l('E-mail', c.email) || '<div><b>E-mail:</b> não informado</div>'}${l('Setor', c.setor)}${l('Caminho', extra.caminho)}${l('Origem', extra.origem)}</div>
    ${extra.nota ? `<div style="margin-top:6px;white-space:pre-wrap">${escE(String(extra.nota).substring(0, 1500))}</div>` : ''}
    ${c.briefing?.gancho || c.briefing?.setor_linha ? `<div style="margin-top:4px;color:#5b6670"><b>Briefing:</b> ${escE(c.briefing.gancho || c.briefing.setor_linha)}</div>` : ''}
    ${c.resumo_sdr ? `<details style="margin-top:6px"><summary style="cursor:pointer;color:#5b6670">Resumo da IARA</summary><div style="white-space:pre-wrap;font-size:13px">${escE(String(c.resumo_sdr).substring(0, 2500))}</div></details>` : ''}
    ${c.link ? `<div style="margin-top:6px"><a href="${c.link}" style="color:#00708A">Abrir no HubSpot</a></div>` : ''}</td></tr>`;
}
// v3.608: convite de calendário (.ics) da reunião marcada na ligação. data = 'YYYY-MM-DDTHH:MM' (horário de Brasília, sem horário de verão).
export function icsReuniao({ data, titulo, descricao = '', organizador, participantes = [], minutos = 30, uid }) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(data || '')); if (!m) return null;
  const ini = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 3, +m[5])), fim = new Date(ini.getTime() + minutos * 60000);
  const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), esc = t => String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Atlantyx OS//Floresta//PT', 'CALSCALE:GREGORIAN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:' + (uid || 'atx-' + ini.getTime()) + '@atlantyx-os', 'DTSTAMP:' + f(new Date()), 'DTSTART:' + f(ini), 'DTEND:' + f(fim),
    'SUMMARY:' + esc(titulo), 'DESCRIPTION:' + esc(descricao), 'STATUS:CONFIRMED', 'SEQUENCE:0', organizador ? 'ORGANIZER;CN=Atlantyx OS:mailto:' + organizador : '',
    ...participantes.map(e => 'ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:' + e), 'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:Reunião em 30 minutos', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
}
export async function enviarAvisoVendedor({ assunto, intro, blocos = [], vendedorEmail = VENDEDORES.padrao.email, convite = null }) {
  const user = process.env.EMAIL_SMTP_USER || process.env.EMAIL_IMAP_USER || process.env.EMAIL_USER || process.env.SMTP_USER || process.env.GMAIL_USER, pass = process.env.EMAIL_SMTP_PASS || process.env.EMAIL_IMAP_PASS || process.env.EMAIL_PASS || process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return { ok: false, erro: 'e-mail do sistema não configurado (EMAIL_SMTP_USER/EMAIL_SMTP_PASS)' };
  const nodemailer = (await import('nodemailer')).default; const dom = String(user).split('@')[1] || '';
  const host = process.env.EMAIL_SMTP_HOST || (/gmail\.com$/i.test(dom) ? 'smtp.gmail.com' : (dom ? 'mail.' + dom : 'smtp.gmail.com')), port = parseInt(process.env.EMAIL_SMTP_PORT || '465', 10);
  // v3.546: lead WX → SÓ a Patricia (e a cópia do fundador); os destinatários extras da variável IARA_RETORNO_PARA valem apenas para os leads do vendedor padrão
  let para = [...new Set([vendedorEmail, COPIA_FUNDADOR, COPIA_FUNDADOR_GMAIL, ...(vendedorEmail === VENDEDORES.padrao.email ? (process.env.IARA_RETORNO_PARA || '').split(',') : [])].map(x => x.trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))].join(', ');
  const base = (process.env.MEDIA_PUBLIC_BASE || 'https://atlantyx-os.vercel.app').replace(/\/$/, '');
  const html = `<div style="font-family:Arial,sans-serif;max-width:680px"><p style="font-size:15px">${intro}</p><table style="border-collapse:collapse;width:100%;border:1px solid #e5e9f0">${blocos.join('')}</table>
    <p style="font-size:13px;color:#5b6670">Floresta de Vendas: <a href="${base}" style="color:#00708A">${base}</a> → Vendas → Floresta. Aviso automático do Atlantyx OS.</p></div>`;
  const t = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 30000, ...(process.env.EMAIL_SMTP_TLS_RELAXADO === '1' ? { tls: { rejectUnauthorized: false } } : {}) });
  // convite: vai para a equipe; o lead só recebe se FLORESTA_CONVITE_LEAD=1 (regra de envio externo aprovada pelo fundador)
  let icalEvent; if (convite?.data) { const lead = convite.leadEmail && process.env.FLORESTA_CONVITE_LEAD === '1' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(convite.leadEmail) ? [convite.leadEmail.toLowerCase()] : [];
    const ics = icsReuniao({ data: convite.data, titulo: convite.titulo || assunto, descricao: convite.descricao, organizador: user, participantes: [...para.split(', '), ...lead], uid: convite.uid }); if (ics) icalEvent = { method: 'REQUEST', content: ics }; if (lead.length) para += ', ' + lead[0]; }
  await t.sendMail({ from: `Atlantyx OS <${user}>`, to: para, subject: assunto, html, ...(icalEvent ? { icalEvent } : {}) }); return { ok: true, para, convite: !!icalEvent };
}

// v3.652: e-mail de abordagem para o LEAD — sai da caixa do sistema em nome do vendedor, com resposta indo para o vendedor (e cópia oculta para ele)
// v3.665: caixa de onde saem os e-mails de abordagem — por decisão do fundador é contato@atlanteam.com.br.
// Credenciais: EMAIL_VENDAS_USER/EMAIL_VENDAS_PASS (ou a caixa do sistema, se ela já for a contato@). Nunca envia de outra caixa em silêncio.
export const CAIXA_VENDAS = 'contato@atlanteam.com.br';
export function caixaVendas(env = process.env) {
  const alvo = String(env.EMAIL_VENDAS_FROM || CAIXA_VENDAS).trim().toLowerCase(), igual = u => String(u || '').trim().toLowerCase() === alvo;
  // v3.667: procura a credencial da caixa em TODOS os pares já cadastrados (a contato@ costuma estar em EMAIL_IMAP_*, usada para ler a caixa; na HostGator a mesma senha vale para enviar)
  const pares = [['EMAIL_VENDAS_USER', 'EMAIL_VENDAS_PASS', true], ['EMAIL_SMTP_USER', 'EMAIL_SMTP_PASS'], ['EMAIL_IMAP_USER', 'EMAIL_IMAP_PASS'], ['EMAIL_USER', 'EMAIL_PASS'], ['SMTP_USER', 'SMTP_PASS'], ['RFP_IMAP_USER', 'RFP_IMAP_PASS']];
  const par = pares.find(([u, p, livre]) => env[u] && env[p] && (livre || igual(env[u])));
  if (!par) return { ok: false, alvo, erro: 'O envio pela caixa ' + alvo + ' ainda não está configurado: cadastre EMAIL_VENDAS_USER (' + alvo + ') e EMAIL_VENDAS_PASS (senha dessa caixa na HostGator) nas variáveis da Vercel e publique de novo.' };
  const user = String(env[par[0]]).trim(), pass = env[par[1]], dom = user.split('@')[1] || '';
  const hostSis = par[0] === 'EMAIL_SMTP_USER' ? env.EMAIL_SMTP_HOST : null;
  return { ok: true, alvo, user, pass, origem: par[0], host: env.EMAIL_VENDAS_HOST || hostSis || (/gmail\.com$/i.test(dom) ? 'smtp.gmail.com' : 'mail.' + dom), port: parseInt(env.EMAIL_VENDAS_PORT || (hostSis && env.EMAIL_SMTP_PORT) || '465', 10) };
}
const transporteVendas = cx => ({ host: cx.host, port: cx.port, secure: cx.port === 465, auth: { user: cx.user, pass: cx.pass }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 30000, ...(process.env.EMAIL_SMTP_TLS_RELAXADO === '1' ? { tls: { rejectUnauthorized: false } } : {}) });
// v3.667: testa o login da caixa de vendas SEM enviar nada
export async function testarCaixaVendas() { const cx = caixaVendas(); if (!cx.ok) return { ok: false, erro: cx.erro };
  try { const nodemailer = (await import('nodemailer')).default; await nodemailer.createTransport(transporteVendas(cx)).verify(); return { ok: true, de: cx.user, servidor: cx.host + ':' + cx.port, credencial: cx.origem }; }
  catch (e) { const m = String(e.message || e); return { ok: false, de: cx.user, servidor: cx.host + ':' + cx.port, credencial: cx.origem, erro: /certificate|self.signed|altnames/i.test(m) ? 'O servidor de e-mail respondeu com um certificado que não confere (comum na HostGator). Cadastre EMAIL_SMTP_TLS_RELAXADO=1 na Vercel ou EMAIL_VENDAS_HOST com o servidor informado pela HostGator. Detalhe: ' + m.slice(0, 140) : /auth|login|535|credentials/i.test(m) ? 'O servidor recusou usuário/senha da caixa ' + cx.user + ' (credencial lida de ' + cx.origem + '). Detalhe: ' + m.slice(0, 140) : 'Não consegui conectar em ' + cx.host + ':' + cx.port + ' — ' + m.slice(0, 160) }; } }
export async function enviarEmailLead({ para, assunto, corpo, funil, remetente, assinaturaImagem = 'auto' }) {
  const cx = caixaVendas(); if (!cx.ok) throw Object.assign(new Error(cx.erro), { status: 503 });
  const nodemailer = (await import('nodemailer')).default;
  const v = funil === 'wx' ? VENDEDORES.wx : VENDEDORES.padrao, e = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const t = nodemailer.createTransport(transporteVendas(cx));
  const quem = String(remetente || v.nome).replace(/[<>"\r\n]/g, '').slice(0, 60);   // v3.700: e-mail das Decisões sai em nome de quem assina
  // v3.711: assinatura em IMAGEM no padrão da Atlantyx — do Fabio quando ele assina; do Ademir nos e-mails da Floresta do funil padrão (envio continua pela contato@).
  // assinaturaImagem: true/'auto' escolhe por quem assina · 'fabio' · 'ademir' · false = sem imagem. Lead WX (Patricia) segue com a assinatura em texto.
  const { separarAssinatura } = await import('./assinatura-email.js');
  const qual = assinaturaImagem === false ? null : (assinaturaImagem === 'fabio' || assinaturaImagem === 'ademir') ? assinaturaImagem : /fabio/i.test(quem) ? 'fabio' : (funil !== 'wx' && /ademir/i.test(quem)) ? 'ademir' : null;
  const A = qual ? (await import('./assinatura-img.js')) : null, sig = A ? A.ASSINATURAS[qual] : null;
  const { cabeca, tinhaAssinatura } = sig ? separarAssinatura(corpo) : { cabeca: corpo, tinhaAssinatura: false };
  const info = await t.sendMail({ from: `${quem} | Atlantyx <${cx.user}>`, to: para, replyTo: `${quem} | Atlantyx <${cx.user}>` /* v3.671: a resposta volta para a caixa de vendas — o sistema detecta, marca o card e ENCAMINHA ao vendedor */, bcc: v.email, subject: assunto,
    text: sig && !tinhaAssinatura ? corpo + '\n\n' + sig.texto : corpo,
    html: '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' + e(sig ? cabeca : corpo).replace(/\r?\n/g, '<br>') + (sig ? '<br><br><img src="cid:assinatura-atlantyx" width="' + A.ASSINATURA_LARGURA + '" alt="' + sig.alt + '" style="display:block;max-width:100%;height:auto;border:0;">' : '') + '</div>',
    ...(sig ? { attachments: [{ filename: 'assinatura-atlantyx.png', content: Buffer.from(sig.png, 'base64'), cid: 'assinatura-atlantyx', contentDisposition: 'inline' }] } : {}) });
  return { ok: true, de: cx.user, responder_para: cx.user, aceitos: info.accepted || [], rejeitados: info.rejected || [] };
}

// v3.671: encaminha ao vendedor a resposta (ou devolução) de um e-mail de abordagem. O "Responder" do vendedor vai direto para o lead.
export async function encaminharResposta({ funil, tipo, lead = {}, assunto, texto, original = {} }) {
  const cx = caixaVendas(); if (!cx.ok) throw new Error(cx.erro); const nodemailer = (await import('nodemailer')).default, v = funil === 'wx' ? VENDEDORES.wx : VENDEDORES.padrao;
  const e = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), quem = [lead.nome, lead.empresa].filter(Boolean).join(' · ') || lead.email || 'lead';
  const rot = tipo === 'devolvido' ? '⚠ E-mail devolvido' : tipo === 'automatica' ? 'Resposta automática' : '↩ Resposta do lead';
  const corpo = [rot + ': ' + quem + (lead.email ? ' <' + lead.email + '>' : ''), tipo === 'respondeu' ? 'Para continuar a conversa, basta clicar em Responder: a sua resposta vai direto para o lead.' : tipo === 'devolvido' ? 'O e-mail não foi entregue. Confira o endereço no HubSpot.' : 'Resposta automática (férias/ausência). Nenhuma ação necessária agora.', '— O que o lead escreveu —\n' + (texto || '(sem texto)'), '— E-mail que enviamos —\nAssunto: ' + (original.assunto || '') + '\n\n' + (original.corpo || '')].join('\n\n');
  const t = nodemailer.createTransport(transporteVendas(cx));
  await t.sendMail({ from: `Atlantyx OS · Vendas <${cx.user}>`, to: v.email, ...(tipo === 'respondeu' && lead.email ? { replyTo: lead.email } : {}), subject: (rot + ' — ' + quem + ': ' + (assunto || '')).slice(0, 180), text: corpo, html: '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' + e(corpo).replace(/\r?\n/g, '<br>') + '</div>' });
  return { ok: true, para: v.email };
}
