import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { mkdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

// Real Chromium exercising the compiled ReactLynx UI through Lynx for Web.
// This is an offline, no-provider-call test; it cannot qualify native CEF.
const repo = new URL('../', import.meta.url);
const screenshotDir = resolve(process.env.BROWSER_SCREENSHOT_DIR ?? 'test-results/browser');
async function reservePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((ok, reject) => server.close(err => err ? reject(err) : ok()));
  return port;
}
async function content(locator, value) {
  await locator.waitFor({state:'visible'});
  const deadline = Date.now() + 8_000;
  let actual;
  do {
    actual = (await locator.textContent())?.trim();
    if (actual === value) return;
    await new Promise(ok => setTimeout(ok,50));
  } while (Date.now() < deadline);
  assert.equal(actual, value);
}

async function screenshot(page, name) {
  const path = resolve(screenshotDir, `${name}.png`);
  await page.screenshot({path, animations:'disabled'});
  assert.ok((await stat(path)).size > 1000, `empty screenshot: ${name}`);
}

async function withinViewport(locator) {
  const rect = await locator.boundingBox();
  const viewport = locator.page().viewportSize();
  assert.ok(rect && viewport && rect.width > 0 && rect.height > 0, 'element has no visible rectangle');
  assert.ok(rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= viewport.width + 1 && rect.y + rect.height <= viewport.height + 1,
    `element clipped outside viewport: ${JSON.stringify(rect)} in ${JSON.stringify(viewport)}`);
}

test('real web preview switches destinations, theme and sidebar without pretending native accounts are connected', {timeout:90_000}, async () => {
  await mkdir(screenshotDir, {recursive:true});
  await stat(new URL('dist/web/index.html', repo));
  const port = await reservePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['scripts/preview.mjs'], {
    cwd: repo, env:{...process.env,PORT:String(port)}, stdio:['ignore','pipe','pipe'],
  });
  let serverOutput = '';
  server.stdout.on('data', chunk => {serverOutput += chunk.toString();});
  server.stderr.on('data', chunk => {serverOutput += chunk.toString();});
  let browser;
  try {
    const deadline = Date.now() + 10_000;
    while (true) {
      if (server.exitCode !== null) throw new Error(`Preview server exited: ${serverOutput}`);
      if (Date.now() > deadline) throw new Error(`Preview server did not start: ${serverOutput}`);
      try { if (serverOutput.includes(origin) && (await fetch(origin)).ok) break; } catch { /* wait for local server */ }
      await new Promise(ok => setTimeout(ok,100));
    }
    browser = await chromium.launch({
      headless:true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {}),
    });
    console.log(`Browser: Chromium ${browser.version()}`);
    const context = await browser.newContext({viewport:{width:1440,height:900}, deviceScaleFactor:1, serviceWorkers:'block'});
    const outsideRequests = [];
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) await route.continue();
      else { outsideRequests.push(url.origin); await route.abort(); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    const title = page.locator('.toolbar-title');
    const launch = page.locator('.origin-value');
    const status = page.locator('.status-title');
    const placeholder = page.locator('.placeholder-title');
    const description = page.locator('.placeholder-subtitle');
    const assertDestination = async (name, destination) => {
      await content(title,name);
      await content(placeholder,`Open ${name}`);
      await content(launch,destination);
      await content(status,'Browser preview');
      await content(description,'Native WebView unavailable in browser preview');
      assert.equal(await page.locator('.native-webview').count(),0,'preview must never mount CEF provider content');
    };
    await assertDestination('ChatGPT Dot','https://chatgpt.com');
    await screenshot(page,'desktop-dark');
    const clickProvider = async name => {
      await page.locator('.provider-row').filter({has:page.getByText(name,{exact:true})}).click();
    };
    await clickProvider('Muse');
    await assertDestination('Muse','https://muse.ai');
    await clickProvider('Grok');
    await assertDestination('Grok','https://grok.com');
    // The preview's explicit browser fallback is unavailable, not a fake open.
    const external = page.locator('.launch-route .action').filter({hasText:'Open provider home'});
    assert.match(await external.getAttribute('class') ?? '',/disabled-action/);
    await external.click({force:true});
    assert.equal(context.pages().length,1);
    await assertDestination('Grok','https://grok.com');
    assert.equal(await page.locator('.notice-strip').count(),0,'preview must not claim browser opened');
    await page.locator('.sidebar-footer .action').click();
    await page.locator('.shell.light').waitFor({state:'visible'});
    await screenshot(page,'desktop-light');
    await page.locator('.sidebar-footer .action').click();
    await page.locator('.shell.dark').waitFor({state:'visible'});
    await page.setViewportSize({width:760,height:520});
    await page.locator('.sidebar-top .compact-action').click();
    await page.locator('.sidebar-collapsed').waitFor({state:'visible'});
    await withinViewport(page.locator('.toolbar-actions'));
    await withinViewport(page.locator('.placeholder'));
    await assertDestination('Grok','https://grok.com');
    await screenshot(page,'compact-dark');
    await page.locator('.sidebar-top .compact-action').click();
    await page.locator('.sidebar:not(.sidebar-collapsed)').waitFor({state:'visible'});
    await clickProvider('ChatGPT Dot');
    await assertDestination('ChatGPT Dot','https://chatgpt.com');
    // Configure only synthetic destinations; reject ambiguous URL forms and
    // ensure adding/editing/removing affects session state without a network call.
    await page.setViewportSize({width:1440,height:900});
    await page.locator('.manage-row').click();
    await content(page.locator('.toolbar-title'),'Manage agents');
    const fieldName = page.locator('input[placeholder="Agent or workspace name"]');
    const fieldUrl = page.locator('input[placeholder="https://workspace.example.com/"]');
    const save = page.locator('.form-actions .action').filter({hasText:'Save & open'});
    // Tab clicks dispatch to the Lynx worker asynchronously. Wait for the
    // selected form's own mounted, initialized controls, not generic old inputs.
    const readyConfig=async (slot,name,url)=>{
      await content(page.locator('.settings-tabs .selected-action'),slot==='buzz'?'Buzz workspace':'Custom agent');
      const read=input=>input.evaluate(el=>({id:el.getRootNode().host.id,disabled:el.disabled,value:el.value}));
      const deadline=Date.now()+8000;
      let fields;
      do {
        fields=await Promise.all([read(fieldName),read(fieldUrl)]);
        const nameRevision=fields[0].id.match(new RegExp(`^config-name-${slot}-(\\d+)$`))?.[1];
        const urlRevision=fields[1].id.match(new RegExp(`^config-url-${slot}-(\\d+)$`))?.[1];
        if(nameRevision&&nameRevision===urlRevision&&fields.every(f=>!f.disabled)&&fields[0].value===name&&fields[1].value===url) return;
        await new Promise(ok=>setTimeout(ok,50));
      } while(Date.now()<deadline);
      assert.fail(`Config ${slot} did not become ready with expected draft: ${JSON.stringify(fields)}`);
    };
    await readyConfig('buzz','Buzz workspace','');
    await fieldName.fill('Synthetic Buzz');
    await fieldUrl.fill('https://workspace.example.test/?token=synthetic');
    // Unsaved input survives switching optional-destination tabs.
    const oldNameId=await fieldName.evaluate(input=>input.getRootNode().host.id);
    await page.locator('.settings-tabs .action').filter({hasText:'Custom agent'}).click();
    await readyConfig('custom','','');
    // Model an already queued native selector invocation for the outgoing form.
    // It may arrive after the new slot mounted; it must not address that slot.
    await fieldName.evaluate((input, oldId)=>{
      const host=input.getRootNode().host;
      if(host.id===oldId) host.setValue({value:'Synthetic Buzz'});
    },oldNameId);
    assert.equal(await fieldName.inputValue(),'', 'stale outgoing selector must not overwrite the incoming slot');
    await fieldName.fill('Custom older draft');
    await fieldUrl.fill('https://older.example.test/');
    // Visible values can still be ahead of the worker input events on a tab switch.
    await fieldName.evaluate(input=>input.getRootNode().host.setValue({value:'Custom draft'}));
    await fieldUrl.evaluate(input=>input.getRootNode().host.setValue({value:'https://custom.example.test/'}));
    await page.locator('.settings-tabs .action').filter({hasText:'Buzz workspace'}).click();
    await readyConfig('buzz','Synthetic Buzz','https://workspace.example.test/?token=synthetic');
    assert.equal(await fieldName.inputValue(),'Synthetic Buzz');
    assert.equal(await fieldUrl.inputValue(),'https://workspace.example.test/?token=synthetic');
    await page.locator('.settings-tabs .action').filter({hasText:'Custom agent'}).click();
    await readyConfig('custom','Custom draft','https://custom.example.test/');
    await fieldName.evaluate(input=>input.getRootNode().host.setValue({value:'Custom draft after leave'}));
    await page.locator('.toolbar-actions .action').filter({hasText:'Back to provider'}).click();
    await assertDestination('ChatGPT Dot','https://chatgpt.com');
    await page.locator('.manage-row').click();
    await readyConfig('buzz','Synthetic Buzz','https://workspace.example.test/?token=synthetic');
    await page.locator('.settings-tabs .action').filter({hasText:'Custom agent'}).click();
    await readyConfig('custom','Custom draft after leave','https://custom.example.test/');
    await page.locator('.form-actions .action').filter({hasText:'Reset draft'}).click();
    await readyConfig('custom','','');
    await page.locator('.settings-tabs .action').filter({hasText:'Buzz workspace'}).click();
    await readyConfig('buzz','Synthetic Buzz','https://workspace.example.test/?token=synthetic');
    await save.click();
    await page.locator('.form-notice').waitFor({state:'visible'});
    assert.match(await page.locator('.form-notice').textContent(),/valid HTTPS|credentials|query/i);
    assert.equal(await page.locator('.configured-item').count(),0);
    await fieldUrl.fill('https://workspace.example.test/');
    await save.click();
    await assertDestination('Synthetic Buzz','https://workspace.example.test');
    assert.match(await page.locator('.origin-label').textContent(),/User-configured/);
    assert.match(await page.locator('.provider-row').filter({hasText:'Synthetic Buzz'}).textContent(),/User-configured/);
    await page.locator('.manage-row').click();
    await page.locator('.configured-item').waitFor({state:'visible'});
    await screenshot(page,'workspace-settings');
    await readyConfig('buzz','Synthetic Buzz','https://workspace.example.test/');
    const editMountId=await fieldName.evaluate(input=>input.getRootNode().host.id);
    await page.locator('.configured-item .action').filter({hasText:'Edit'}).click();
    await readyConfig('buzz','Synthetic Buzz','https://workspace.example.test/');
    assert.equal(await fieldName.evaluate(input=>input.getRootNode().host.id),editMountId,
      'editing the already selected slot must not remount an identical form');
    // Model a native text edit whose bindinput delivery is delayed behind Save.
    // setValue changes the actual x-input contents without emitting bindinput.
    await fieldName.evaluate(input=>input.getRootNode().host.setValue({value:'Renamed Buzz'}));
    await fieldUrl.evaluate(input=>input.getRootNode().host.setValue({value:'https://edited.example.test/'}));
    assert.equal(await fieldName.inputValue(),'Renamed Buzz');
    assert.equal(await fieldUrl.inputValue(),'https://edited.example.test/');
    // If native readback does not provide both strings, fail closed. No old
    // cached draft may be submitted and the live text stays available to retry.
    await fieldUrl.evaluate(input=>{input.getRootNode().host.getValue=()=>({});});
    await save.click();
    await content(page.locator('.form-notice'),'Could not read or save this configuration. Your edits are still here. Try again.');
    await content(page.locator('.toolbar-title'),'Manage agents');
    assert.match(await page.locator('.configured-item').textContent(),/Synthetic Buzz/);
    assert.equal(await fieldName.inputValue(),'Renamed Buzz');
    assert.equal(await fieldUrl.inputValue(),'https://edited.example.test/');
    await fieldUrl.evaluate(input=>{delete input.getRootNode().host.getValue;});
    await readyConfig('buzz','Renamed Buzz','https://edited.example.test/');
    await save.click();
    await assertDestination('Renamed Buzz','https://edited.example.test');
    await page.locator('.manage-row').click();
    await page.locator('.configured-item .action').filter({hasText:'Remove shortcut'}).click();
    await content(page.locator('.form-notice'),'Provider shortcut removed from this session.');
    assert.equal(await page.locator('.configured-item').count(),0);
    assert.equal(await page.locator('.provider-row').count(),3);
    await page.locator('.toolbar-actions .action').filter({hasText:'Back to provider'}).click();
    await assertDestination('ChatGPT Dot','https://chatgpt.com');
    // A user-chosen label may match a built-in, but provenance must remain visible.
    await page.locator('.manage-row').click();
    await page.locator('.settings-tabs .action').filter({hasText:'Custom agent'}).click();
    await readyConfig('custom','','');
    await fieldName.fill('ChatGPT Dot');
    await fieldUrl.fill('https://custom.example.test/');
    await save.click();
    await assertDestination('ChatGPT Dot','https://custom.example.test');
    assert.match(await page.locator('.origin-label').textContent(),/User-configured/);
    const duplicateRows = page.locator('.provider-row').filter({hasText:'ChatGPT Dot'});
    assert.equal(await duplicateRows.count(),2);
    assert.equal(await duplicateRows.filter({hasText:'User-configured'}).count(),1);
    await page.locator('.manage-row').click();
    await page.locator('.configured-item .action').filter({hasText:'Remove shortcut'}).click();
    await content(page.locator('.form-notice'),'Provider shortcut removed from this session.');
    await page.locator('.toolbar-actions .action').filter({hasText:'Back to provider'}).click();
    await assertDestination('ChatGPT Dot','https://chatgpt.com');
    assert.doesNotMatch(await page.locator('.origin-label').textContent(),/User-configured/);
    assert.equal(new URL(page.url()).origin, origin);
    assert.deepEqual(outsideRequests, [], 'preview attempted a non-local request');
    assert.deepEqual(errors, [], 'uncaught browser errors');
    await context.close();
  } finally {
    await browser?.close();
    if (server.exitCode === null) {
      server.kill();
      await once(server,'exit');
    }
  }
});
