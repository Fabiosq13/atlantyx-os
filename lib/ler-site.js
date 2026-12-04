// v3.705: LÊ O SITE informado pelo lead (página inicial + uma página "sobre/quem somos", se houver) para a IA gerar as
// oportunidades a partir do que a própria empresa publica. Só leitura, com prazo curto; nunca acessa endereço interno.
const UA = 'Mozilla/5.0 (compatible; AtlantyxOS/1.0; +https://www.atlantyx.io)';
export function urlDoSite(site) {
  let s = String(site || '').trim(); if (!s) return null; if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u; try { u = new URL(s); } catch (_) { return null; }
  const h = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !h.includes('.') || /^(localhost|.*\.local|.*\.internal)$/.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return null;   // sem IP nem rede interna
  return u;
}
const ent = t => String(t || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (_) { return ' '; } });
const meta = (h, nome) => { const m = h.match(new RegExp('<meta[^>]+(?:name|property)=["\']' + nome + '["\'][^>]*content=["\']([^"\']*)["\']', 'i')) || h.match(new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:name|property)=["\']' + nome + '["\']', 'i')); return m ? ent(m[1]).trim() : ''; };
export function textoDeHtml(html, max = 5000) {
  const h = String(html || '');
  const titulo = ent((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const descricao = (meta(h, 'description') || meta(h, 'og:description')).slice(0, 400);
  const corpo = ent(h.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<\/(p|div|li|h\d|tr|section|article|header|footer)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r]+/g, ' ').split('\n').map(l => l.trim()).filter(l => l.length > 2);
  const vistos = new Set(), linhas = []; for (const l of corpo) { const k = l.toLowerCase(); if (!vistos.has(k)) { vistos.add(k); linhas.push(l); } }   // menus repetidos saem
  return { titulo, descricao, texto: linhas.join('\n').slice(0, max) };
}
export function linkSobre(html, base) {
  const re = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(String(html || '')))) { const rot = m[2].replace(/<[^>]+>/g, ' ').trim();
    if (/sobre|quem somos|a empresa|institucional|about|nossa hist[oó]ria/i.test(rot) || /\/(sobre|quem-somos|institucional|about|a-empresa)/i.test(m[1])) { try { const u = new URL(m[1], base); if (u.hostname === base.hostname) return u; } catch (_) {} } }
  return null;
}
async function baixar(u, prazoMs) {
  const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(prazoMs), headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'pt-BR,pt;q=0.9' } });
  if (!r.ok) throw new Error('o site respondeu ' + r.status);
  if (!/html|text/i.test(r.headers.get('content-type') || 'html')) throw new Error('o endereço não é uma página');
  return (await r.text()).slice(0, 600000);
}
export async function lerSite(site, { prazoMs = 9000 } = {}) {
  const u = urlDoSite(site); if (!u) return { ok: false, erro: 'endereço do site inválido' };
  const t0 = Date.now();
  try { const html = await baixar(u, prazoMs), p = textoDeHtml(html, 4000); let extra = '';
    const s = linkSobre(html, u), resta = prazoMs - (Date.now() - t0);
    if (s && resta > 2500) { try { extra = textoDeHtml(await baixar(s, Math.min(resta, 6000)), 2500).texto; } catch (_) {} }
    const texto = [p.texto, extra ? '— página institucional —\n' + extra : ''].filter(Boolean).join('\n');
    if (!p.titulo && !p.descricao && texto.length < 80) return { ok: false, url: u.href, erro: 'o site não mostrou texto legível (página montada só por programa)' };
    return { ok: true, url: u.href, titulo: p.titulo, descricao: p.descricao, texto };
  } catch (e) { return { ok: false, url: u.href, erro: /timeout|aborted/i.test(String(e.name + ' ' + e.message)) ? 'o site demorou demais para responder' : String(e.message || e).slice(0, 140) }; }
}
