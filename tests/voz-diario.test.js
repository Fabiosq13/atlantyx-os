import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
test('voz: diário de tentativas, situação da ligação e rotina automática existem e a rotina respeita o limite 0', () => {
  const s = fs.readFileSync(new URL('../lib/floresta-voz.js', import.meta.url), 'utf8');
  assert.ok(/async function logTent/.test(s) && /tentativas: \(S\.log/.test(s)); assert.ok(/situacao/.test(s));
  assert.ok(/if \(!limite\) return \{ desligado: true/.test(s)); assert.ok(/dentroDoHorario\(agora\(\)\)\) return \{ fora_do_horario/.test(s));
  const v = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')); assert.equal(v.crons.filter(c => /cron=floresta_voz/.test(c.path)).length, 4);   // v3.767: 10h30, 12h, 15h e 16h30
});
