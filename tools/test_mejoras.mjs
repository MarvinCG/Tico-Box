// Pruebas de las mejoras de enganche, veracidad, rendimiento y estabilidad:
// repaso espaciado (cola, notas, máximo de nuevas, racha, meta), avance por situación, motivos de «Pregunta al tutor»,
// lista paginada, vista protegida ante errores y rendimiento por pestaña con CPU x4.
// Uso: cd tools && node test_mejoras.mjs     (servidor local en el puerto 8770)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const B = 'http://localhost:8770/';
const errs = [];
const ok = (c, m) => { if (!c) { errs.push('FALLA ' + m); console.log('✗', m); } else console.log('✓', m); };
mkdirSync(join(ROOT, 'shots'), { recursive: true });
const srv = spawn('python3', ['-m', 'http.server', '8770', '--bind', '127.0.0.1', '--directory', join(ROOT, 'web')], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 700));
const br = await chromium.launch();
async function device(name, vp, lang) {
  const ctx = await br.newContext({ viewport: vp || { width: 412, height: 860 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(name + ': ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(name + ' consola: ' + m.text()); });
  await p.goto(B); await p.waitForTimeout(300);
  await p.click(`[data-a="lang"][data-v="${lang || 'es'}"]`);
  return { ctx, p };
}

/* ---- 1. repaso espaciado */
{
  const { ctx, p } = await device('repaso');
  const txt = await p.textContent('main');
  ok(txt.includes('Repaso de hoy') && txt.includes('0 para repasar · 3 nuevas'), 'Hoy: tarjeta «Repaso de hoy» con 3 nuevas (máximo por sesión)');
  ok(await p.isVisible('.streak') && await p.isVisible('.ring'), 'Hoy: racha y anillo de la meta diaria');
  await p.screenshot({ path: join(ROOT, 'shots/mej_hoy.png') });
  await p.click('[data-a="rvstart"]');
  ok(await p.isVisible('[data-a="rvshow"]') && !(await p.isVisible('[data-a="rvgrade"]')), 'la ficha muestra primero el texto tico; la respuesta se revela después');
  await p.click('[data-a="rvshow"]');
  ok((await p.textContent('.rv-btns')).includes('mañana'), 'botones Otra vez / Bien / Fácil con el próximo repaso');
  await p.screenshot({ path: join(ROOT, 'shots/mej_repaso.png') });
  const first = await p.evaluate(() => window.__tb.V.sheet.q[0]);
  await p.click('[data-a="rvgrade"][data-g="0"]');            // otra vez: vuelve al final de la sesión
  ok(await p.evaluate(() => window.__tb.V.sheet.q.length) === 4, '«Otra vez» devuelve la frase al final de la sesión');
  for (let k = 0; k < 3; k++) { await p.click('[data-a="rvshow"]'); await p.click(`[data-a="rvgrade"][data-g="${k === 0 ? 2 : 1}"]`); }
  ok(await p.isVisible('.rv-end'), 'pantalla final de la sesión');
  const c = await p.evaluate(i => window.__tb.S().cards[i], first), d = await p.evaluate(() => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5));
  ok(c.b === 1 && c.due === d + 1 && c.r === 2, `nota y fecha del próximo repaso guardadas (caja ${c.b}, en ${c.due - d} día)`);
  ok(await p.evaluate(() => window.__tb.LG(Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5)).r) === 4, 'la meta diaria cuenta los repasos (4)');
  ok(await p.evaluate(() => window.__tb.streak()) === 1, 'racha de 1 día');
  await p.click('.rv-end [data-a="close"]');
  ok((await p.textContent('main')).includes('Seguir repasando'), 'después de una sesión la nueva sesión trae más frases nuevas');
  /* simular días: lo pendiente vuelve, y la racha suma días seguidos */
  await p.evaluate(() => { const S = window.__tb.S(), d = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5); S.log[d - 1] = { v: 2 }; S.log[d - 2] = { r: 3 }; S.log[d - 4] = { r: 1 }; for (const k in S.cards) S.cards[k].due = d; window.__tb.render(); });
  ok(await p.evaluate(() => window.__tb.streak()) === 3 && (await p.textContent('.streak')).includes('3'), 'racha de días seguidos (se corta con un día sin práctica)');
  ok((await p.textContent('main')).includes('3 para repasar'), 'las frases vencidas aparecen para repasar');
  /* «La sé» las saca del repaso */
  const q = await p.evaluate(() => window.__tb.reviewQueue());
  await p.evaluate(i => { window.__tb.A.entry({ i }); }, q[0]); await p.click('[data-a="known"]');
  ok(await p.evaluate(i => window.__tb.S().cards[i].b >= 3 && window.__tb.S().cards[i].due > Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5), q[0]), '«La sé» manda la frase a una caja alta (repaso lejano)');
  await ctx.close();
}

/* ---- 2. avance por situación, lista paginada, motivos de la pregunta */
{
  const { ctx, p } = await device('situaciones', { width: 1280, height: 860 }, 'pl');
  await p.evaluate(() => { const S = window.__tb.S(); window.__tb.E().filter(e => e && e.s === 0).slice(0, 7).forEach(e => { S.cards[e.i] = { k: 1, t: Date.now() }; }); window.__tb.A.tab({ k: 'sit' }); });
  const pct = await p.evaluate(() => document.querySelector('[data-a="sit"][data-s="0"] .pct').textContent);
  ok(pct === '25%', `cada situación muestra su avance (${pct})`);
  await p.screenshot({ path: join(ROOT, 'shots/mej_situaciones.png') });
  await p.evaluate(() => window.__tb.A.tab({ k: 'words' }));
  ok(await p.evaluate(() => document.querySelectorAll('#wres .wrow').length) === 60 && await p.isVisible('[data-a="wmore"]'), 'Frases: primero 60 filas y «Pokaż więcej»');
  await p.click('[data-a="wmore"]');
  ok(await p.evaluate(() => document.querySelectorAll('#wres .wrow').length) === 180, '«Mostrar más» agrega 120');
  await p.evaluate(() => { TBSync.conf = () => ({ repo: 'me/data', token: 'x', n: 'est' }); window.__tb.A.ask({ i: 0 }); });
  ok(await p.evaluate(() => document.querySelectorAll('.chipq').length) === 4 && (await p.textContent('#ov')).includes('Czy tak się mówi w Kostaryce?'), 'Pregunta al tutor: 4 motivos rápidos (en polaco)');
  await p.click('.chipq[data-v="tagPl"]');
  ok(await p.evaluate(() => window.__tb.V.sheet.tag === 'tagPl' && document.querySelector('.chipq.on') !== null), 'elegir un motivo lo marca');
  await ctx.close();
}

/* ---- 3. vista protegida: un error al pintar no deja la app en blanco */
{
  const { ctx, p } = await device('estabilidad');
  const errsBefore = errs.length;
  await p.evaluate(() => { window.__tb.V.tab = 'sit'; window.__tb.V.sit = 0; window.__tb.SITS[0].dl = null; window.__tb.render(); });
  ok((await p.textContent('main')).includes('Algo salió mal') && await p.isVisible('nav'), 'si una vista falla se muestra un aviso y la navegación sigue');
  errs.length = errsBefore;
  await ctx.close();
}

/* ---- 5. favoritas: estrella en la ficha y en el repaso, sección propia, búsqueda, repaso y sincronización */
{
  const { ctx, p } = await device('favoritas');
  await p.click('[data-a="tab"][data-k="fav"]');
  ok((await p.textContent('main')).includes('Todavía no tienes favoritas'), 'Favoritas vacía explica cómo guardar');
  const ids = await p.evaluate(() => window.__tb.E().filter(e => e).slice(0, 10).map(e => e.i));
  for (const i of ids.slice(0, 9)) { await p.evaluate(i => window.__tb.A.entry({ i }), i); await p.click('#ov [data-a="fav"]'); }
  ok(await p.evaluate(() => document.querySelector('#ov .star').classList.contains('on')), 'la estrella de la ficha queda marcada');
  await p.click('#ov .sheet [data-a="close"]');
  ok(await p.evaluate(() => document.querySelectorAll('#fres .frow').length) === 9, 'las 9 favoritas aparecen en su sección');
  ok(await p.isVisible('#fq') && await p.isVisible('[data-a="favrev"]'), 'búsqueda y «Repasar favoritas»');
  await p.screenshot({ path: join(ROOT, 'shots/mej_favoritas.png') });
  const tx = await p.evaluate(i => window.__tb.E()[i].tx, ids[0]);
  await p.fill('#fq', tx);
  ok(await p.evaluate(() => document.querySelectorAll('#fres .frow').length) >= 1 && (await p.textContent('#fres')).includes(tx), 'buscar dentro de favoritas');
  await p.fill('#fq', '');
  await p.click('#fres .frow:first-child [data-a="fav"]');
  ok(await p.evaluate(() => document.querySelectorAll('#fres .frow').length) === 8, 'quitar la estrella la saca de la lista');
  await p.click('[data-a="favrev"]');
  ok(await p.evaluate(() => window.__tb.V.sheet.q.length) === 8 && await p.isVisible('#ov .star.on'), 'el repaso de favoritas trae todas, con su estrella');
  await p.click('[data-a="rvshow"]'); await p.click('[data-a="rvgrade"][data-g="1"]');
  ok(await p.evaluate(() => window.__tb.V.sheet.done) === 1, 'el repaso de favoritas también guarda la nota');
  await p.click('.rv-x');
  /* durante el repaso normal también se puede marcar */
  await p.evaluate(() => window.__tb.A.tab({ k: 'today' })); await p.click('[data-a="rvstart"]'); await p.click('#ov [data-a="fav"]');
  const vk = await p.evaluate(() => window.__tb.E()[window.__tb.V.sheet.q[0]].vk);
  ok(await p.evaluate(k => !!(window.__tb.S().fav[k] && window.__tb.S().fav[k].f !== undefined), vk), 'se marca o desmarca desde el repaso');
  /* fusión: por clave gana el último cambio */
  const m = await p.evaluate(() => { const a = { cards: {}, fav: { e1: { f: true, t: 10 }, e2: { f: true, t: 50 } }, log: {}, hid: {}, ed: {} }; const r = { fav: { e1: { f: false, t: 20 }, e2: { f: false, t: 40 }, e3: { f: true, t: 5 } } }; const o = TBSync.merge(a, r); return [o.fav.e1.f, o.fav.e2.f, o.fav.e3.f, 'fav' in TBSync.toRemote(Object.assign({ cfg: {}, log: {}, dev: 'x' }, o))]; });
  ok(JSON.stringify(m) === '[false,true,true,true]', 'favoritas se sincronizan entre dispositivos (gana el último cambio)');
  await p.keyboard.press('Escape'); await p.keyboard.press('3');
  ok(await p.evaluate(() => window.__tb.V.tab) === 'fav', 'tecla 3 abre Favoritas');
  await ctx.close();
}

/* ---- 6. tema navideño Costa Rica · Polonia */
{
  const { ctx, p } = await device('navidad');
  await p.evaluate(() => { window.__tb.S().cfg.xmas = 'on'; window.__tb.render(); });
  ok(await p.isVisible('.xm-card') && await p.evaluate(() => document.body.classList.contains('xmas')) && (await p.textContent('.hero')).includes('Wesołych Świąt'), 'tema navideño: luces, saludo doble y tarjeta «Navidad en dos países»');
  const miss = await p.evaluate(() => window.__tb.XMAS.filter(x => x.cr.k && !window.__tb.byKey(x.cr.k)).map(x => x.cr.k));
  ok(!miss.length, 'cada tradición tica enlaza una frase publicada' + (miss.length ? ' (faltan ' + miss + ')' : ''));
  const seen = new Set();
  for (let k = 0; k < 14; k++) { seen.add(await p.textContent('.xm-side.xpl b')); await p.click('[data-a="xmstep"][data-v="1"]'); }
  ok(seen.size === 14, 'las flechas recorren las 14 tradiciones');
  if (await p.isVisible('.xm-side.xcr [data-a="entry"]')) { await p.click('.xm-side.xcr [data-a="entry"]'); ok(await p.isVisible('#ov .ttl'), 'la tradición tica abre su ficha'); await p.click('#ov .sheet [data-a="close"]'); }
  await p.screenshot({ path: join(ROOT, 'shots/mej_navidad.png') });
  await p.evaluate(() => window.__tb.A.tab({ k: 'me' })); await p.click('[data-a="cfg"][data-k="xmas"][data-v="off"]');
  await p.evaluate(() => window.__tb.A.tab({ k: 'today' }));
  ok(!(await p.isVisible('.xm-card')) && !(await p.evaluate(() => document.body.classList.contains('xmas'))), 'el tema se apaga en Progreso › Tema navideño');
  await ctx.close();
}

/* ---- 4. rendimiento con CPU x4: cada pestaña se pinta en menos de 20 ms (objetivo de F6) */
{
  const { ctx, p } = await device('rendimiento');
  await p.evaluate(() => { window.__tb.S().cfg.xmas = 'on'; });
  const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const res = await p.evaluate(() => {
    const tb = window.__tb, o = {};
    for (const k of ['today', 'sit', 'fav', 'words', 'me']) { tb.A.tab({ k }); const ts = []; for (let n = 0; n < 6; n++) { const t0 = performance.now(); tb.render(); ts.push(performance.now() - t0); } ts.sort((a, b) => a - b); o[k] = +ts[3].toFixed(1); }
    tb.A.tab({ k: 'today' }); const rs = []; for (let n = 0; n < 5; n++) { const t0 = performance.now(); tb.A.rvstart(); rs.push(performance.now() - t0); tb.A.close(); } rs.sort((a, b) => a - b); o.repaso = +rs[2].toFixed(1);
    return o;
  });
  console.log('  · ms por pintado con CPU x4:', JSON.stringify(res));
  ok(Object.values(res).every(v => v < 20), 'cada pestaña y el repaso se pintan en < 20 ms con CPU x4');
  await ctx.close();
}

await br.close(); srv.kill();
const uniq = [...new Set(errs)];
console.log(uniq.length ? `\n${uniq.length} ERRORES\n` + uniq.join('\n') : '\nTodas las pruebas pasaron.');
process.exit(uniq.length ? 1 : 0);
