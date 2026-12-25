// Every language of the sequel, without playing: each text reaches the page in that language, and the longest ones fit the
// title, the three questions, the ending, the reader and the on-screen lines, on a desktop and on a phone held sideways.
// Usage: node DerinlikII/test_lang.mjs [shots dir] (SHOTS=regex picks the pictures, e.g. SHOTS='de_|ja_')
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { createRequire } from 'node:module'; import { execSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), shots = process.argv[2], req = createRequire(import.meta.url);
let pw; try { pw = req('playwright'); } catch (_) { pw = req(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }
const html = fs.readFileSync(path.join(here, 'dist/index.html'), 'utf8').replace(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');
const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); }).listen(0);
const own = Object.fromEntries(fs.readdirSync(path.join(here, 'i18n')).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(here, 'i18n', f), 'utf8'))]));
const browser = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); let bad = 0, n = 0;
const check = (what, ok, extra = '') => { n++; if (!ok) { bad++; console.log('FAIL', what, extra); } };
for (const [size, width, height] of [['desk', 1280, 720], ['phone', 844, 390]]) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: size === 'phone' }); const errors = []; page.on('pageerror', (e) => { if (!/AudioContext/.test(e.message)) errors.push(e.message); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.__derinlik2 && window.__derinlik?.renderer.info.render.frame > 0, null, { timeout: 60000 });
  await page.evaluate(() => { const d = window.__derinlik; d.DEBUG.manual = true; d.renderer.render = () => {}; d.FX.render = null; });
  const shot = async (name) => { if (shots && new RegExp(process.env.SHOTS || '.').test(name)) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + '.png') }); } };
  // texts wider than their box or past the side of the screen
  const wide = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline' || e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1)).map((e) => `${e.tagName}.${e.className}#${e.id} "${e.textContent.trim().slice(0, 40)}"`), sel);
  for (const l of Object.keys(own)) {
    const id = `${l}_${size}`;
    await page.evaluate((v) => { const s = document.querySelector('#start .langSel'); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); }, l);
    const wrong = await page.evaluate(([v, d]) => (document.documentElement.lang === v ? Object.keys(d).filter((k) => window.__derinlik2.tr(k) !== d[k]) : ['the page is still ' + document.documentElement.lang]), [l, own[l]]);
    check(`${id} texts`, !wrong.length, wrong.slice(0, 3).join(' | '));
    let w = await wide('#start *'); check(`${id} title`, !w.length, w.slice(0, 3).join(' | ')); check(`${id} title on one line`, await page.evaluate(() => { const h = document.querySelector('#start h1'); return h.getBoundingClientRect().height < 1.5 * parseFloat(getComputedStyle(h).fontSize); })); check(`${id} start button in view`, await page.evaluate(() => { const r = document.getElementById('startBtn').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })); await shot(`${id}_1title`);
    // the longest text of each kind, put in the game's own boxes
    const longest = (f) => Object.entries(own[l]).filter(([k]) => f(k)).sort((a, b) => b[1].length - a[1].length)[0][1];
    const doc = longest((k) => k.length > 150), line = longest((k) => k.length > 40 && k.length < 110), choice = longest((k) => k.includes(' · ') && k.length < 80);
    await page.evaluate(([dc, ln, ch, d]) => { const $ = (i) => document.getElementById(i); $('start').hidden = true; $('end').hidden = false; $('endEyebrow').textContent = d['Beşinci mühür']; $('endTitle').textContent = d['BEŞİNCİ MÜHÜR']; $('endText').textContent = dc; $('endStats').textContent = ln; }, [doc, line, choice, own[l]]);
    w = await wide('#end *'); check(`${id} ending`, !w.length, w.slice(0, 3).join(' | ')); await shot(`${id}_2end`);
    await page.evaluate(([dc, ln, ch, d]) => { const $ = (i) => document.getElementById(i); $('end').hidden = true; $('reader').hidden = false; $('readerTitle').textContent = d['Hiç doğmamış olanlar']; $('readerText').textContent = dc; }, [doc, line, choice, own[l]]);
    w = await wide('#reader *'); check(`${id} reader`, !w.length, w.slice(0, 3).join(' | ')); await shot(`${id}_3reader`);
    await page.evaluate(([dc, ln, ch, d]) => { const $ = (i) => document.getElementById(i); $('reader').hidden = true; $('hud').hidden = false; $('objective').hidden = false; $('prompt').hidden = false; $('fade').style.opacity = '0'; $('objText').textContent = ln; $('subs').innerHTML = `<p><span>${d['Operatör (telsiz)']}</span>${ln}</p>`; $('prompt').innerHTML = `<kbd>E</kbd>${ch}`; $('prompt').classList.add('show'); }, [doc, line, choice, own[l]]);
    const seen = await page.evaluate(() => ['objText', 'prompt', 'subs'].filter((i) => !document.getElementById(i).getBoundingClientRect().height)); check(`${id} play is on screen`, !seen.length, seen.join());
    w = await wide('#objText, #subs p, #prompt'); check(`${id} play`, !w.length, w.slice(0, 3).join(' | ')); await shot(`${id}_4play`);
    await page.evaluate(() => { document.getElementById('subs').replaceChildren(); document.getElementById('prompt').classList.remove('show'); document.getElementById('hud').hidden = true; document.getElementById('start').hidden = false; });
  }
  // the three questions, once the languages above are known to work: in each one, first question and the Volkova one's length
  for (const l of Object.keys(own)) {
    await page.evaluate((v) => { const s = document.querySelector('#start .langSel'); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); localStorage.removeItem('derinlik2.past.v1'); document.getElementById('startBtn').click(); }, l);
    await page.waitForSelector('#past button', { timeout: 20000 }); const w = await wide('#past *'); check(`${l}_${size} questions`, !w.length, w.slice(0, 3).join(' | ')); await shot(`${l}_${size}_5past`);
    await page.evaluate(() => { document.getElementById('past').remove(); document.getElementById('start').hidden = false; });
  }
  check(`${size} page errors`, !errors.length, errors.slice(0, 2).join(' | ')); await page.close();
}
await browser.close(); server.close(); console.log(`${n - bad}/${n} ok`); process.exit(bad ? 1 : 0);
