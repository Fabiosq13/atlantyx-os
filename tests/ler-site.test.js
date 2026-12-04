// v3.705 — leitura do site do lead (dados sintéticos, sem rede)
import test from 'node:test';
import assert from 'node:assert/strict';
import { urlDoSite, textoDeHtml, linkSobre } from '../lib/ler-site.js';

test('endereço: completa https, recusa IP, rede interna e lixo', () => {
  assert.equal(urlDoSite('www.exemplo.com.br').href, 'https://www.exemplo.com.br/');
  assert.equal(urlDoSite('https://loja.exemplo.com.br/a?b=1').hostname, 'loja.exemplo.com.br');
  for (const x of ['', 'localhost', 'http://127.0.0.1/', 'http://10.0.0.5', 'ftp://exemplo.com', 'intranet', 'http://servidor.internal/x']) assert.equal(urlDoSite(x), null, x);
});
test('extrai título, descrição e texto sem scripts, estilos e menus repetidos', () => {
  const html = '<html><head><title>Empresa Exemplo &amp; Cia</title><meta name="description" content="Bebidas entregues na sua casa"><style>.a{}</style></head><body><script>var x="<p>não</p>"</script><nav><a href="/sobre">Sobre nós</a></nav><h1>Peça online</h1><p>Entregamos em 24 horas.</p><p>Entregamos em 24 horas.</p></body></html>';
  const t = textoDeHtml(html);
  assert.equal(t.titulo, 'Empresa Exemplo & Cia'); assert.equal(t.descricao, 'Bebidas entregues na sua casa');
  assert.ok(/Peça online/.test(t.texto)); assert.ok(!/var x|não/.test(t.texto)); assert.equal(t.texto.match(/Entregamos/g).length, 1);
  assert.equal(linkSobre(html, new URL('https://www.exemplo.com.br/')).href, 'https://www.exemplo.com.br/sobre');
  assert.equal(linkSobre('<a href="https://outro.com/sobre">Sobre</a>', new URL('https://www.exemplo.com.br/')), null);
});
