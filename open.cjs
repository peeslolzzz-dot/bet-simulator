const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const hash of ['', '#friends']) {
    const p = await (await b.newContext({ ...devices['Pixel 7'] })).newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', hash, e.message, (e.stack || '').split('\n').slice(0, 4).join(' / ')));
    p.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', hash, m.text().slice(0, 300)));
    p.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url()));
    await p.goto('https://playpitchwise.com/' + hash);
    await p.waitForTimeout(6000);
    await p.reload();
    await p.waitForTimeout(6000);
    console.log('TEXT', hash, (await p.locator('body').innerText()).replace(/\n/g, ' | ').slice(0, 300));
    await p.screenshot({ path: `shot${hash.replace('#', '-')}.png` });
  }
  await b.close();
})();
