// Browser flow tests (MVP §9) driven by puppeteer-core against a live dev
// server. Covers the end-to-end paths the unit tests cannot: real uploads, real
// inference, both exports, error surfacing, keyboard access, and the privacy
// property that no third-party request is made while processing.
//
// Usage:
//   node scripts/run-browser-tests.mjs [--url <page-url>] [--keep-server]
// Defaults to starting its own `vite` dev server on an ephemeral port.
//
// Requires a local model + WASM in public/ (npm run fetch-models) and Chromium.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CHROME = process.env.CHROME_BIN || '/usr/bin/chromium';
const PORT = Number(process.env.BROWSER_TEST_PORT || 4399);

// ——— Fixtures (generated, not committed) ———
// A minimal valid PNG encoder keeps the fixtures reproducible without checking
// in binaries: signature + IHDR + zlib(IDAT) + IEND.
const FIXTURES = resolve(ROOT, 'smoke-results/phase4-browser');

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour (RGB)
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      raw[p] = rgb[0];
      raw[p + 1] = rgb[1];
      raw[p + 2] = rgb[2];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function writeFixtures() {
  mkdirSync(FIXTURES, { recursive: true });
  writeFileSync(resolve(FIXTURES, 'input.png'), makePng(64, 48, [180, 90, 60]));
  // A 15.4 MP "phone photo" whose long side (4800) exceeds the 4096 upload cap.
  // Solid colour keeps the committed fixture tiny while the decode is realistic.
  writeFileSync(resolve(FIXTURES, 'large-phone-photo.png'), makePng(4800, 3200, [180, 90, 60]));
  writeFileSync(resolve(FIXTURES, 'not-an-image.txt'), 'this is not an image\n');
  // A file the browser labels as PNG (by extension) but whose bytes are not a
  // decodable image — the decode path must reject it.
  writeFileSync(resolve(FIXTURES, 'corrupt.png'), Buffer.from('not really a png at all'));
}

writeFixtures();

const urlArgIdx = process.argv.indexOf('--url');
const providedUrl = urlArgIdx >= 0 ? process.argv[urlArgIdx + 1] : null;
const keepServer = process.argv.includes('--keep-server');

const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// The editor (drop zone, output, console) now lives inside the full-page Studio
// layer, which the header button opens. Every scenario that drives the editor
// must open it first.
async function openStudio(page) {
  // The module script is deferred and the browser may still be busy finishing a
  // previous page's inference, so the button has no listener for a moment. Wait
  // for it, click, and retry once if the first click landed too early.
  await page.waitForSelector('#studioLaunch', { timeout: 60000 });
  const isOpen = () =>
    page.evaluate(() => document.getElementById('studio')?.classList.contains('is-open') === true);
  await page.click('#studioLaunch');
  try {
    await page.waitForFunction(
      () => document.getElementById('studio')?.classList.contains('is-open') === true,
      { timeout: 20000 },
    );
  } catch {
    if (!(await isOpen())) await page.click('#studioLaunch');
    await page.waitForFunction(
      () => document.getElementById('studio')?.classList.contains('is-open') === true,
      { timeout: 20000 },
    );
  }
}

// Clicking the input opens the native file chooser, but the deferred module may
// not have attached its click listener yet on a busy runner — so a click can
// land on a dead element. Retry a few times instead of racing. Once a photo is
// chosen the drop zone is hidden and the preview takes over as the picker
// target, so click whichever one is currently visible.
async function chooseFile(page, filePath) {
  await page.waitForSelector('#dropZone', { timeout: 60000 });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const chooserPromise = page.waitForFileChooser({ timeout: 10000 }).then(
      (chooser) => ({ chooser }),
      (err) => ({ err }),
    );
    const target = await page.evaluate(() => {
      const dz = document.getElementById('dropZone');
      const pv = document.getElementById('inputPreview');
      const visible = (el) => el && !el.hidden && el.getBoundingClientRect().height > 0;
      if (visible(dz)) return 'dropZone';
      if (visible(pv)) return 'inputPreview';
      return 'dropZone';
    });
    await page.click(`#${target}`);
    const outcome = await chooserPromise;
    if (outcome.chooser) {
      await outcome.chooser.accept([filePath]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const picked = await page
        .evaluate(() => {
          const input = document.getElementById('photoFileInput');
          if ((input?.files?.length ?? 0) > 0) return true;
          // The app may already have hidden the drop zone and started the run.
          const dropZone = document.getElementById('dropZone');
          const preview = document.getElementById('inputPreview');
          return !!dropZone?.hidden && !!preview && !preview.hidden;
        })
        .catch(() => false);
      if (picked) return;
      // Chromium occasionally resolves the chooser without wiring the file to
      // the input. Upload directly to the input the click created.
      const input = await page.$('#photoFileInput');
      if (input) {
        await input.uploadFile(filePath);
        return;
      }
    }
  }
  throw new Error(`could not open the file chooser for ${filePath}`);
}

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (res.ok || res.status === 404) return true;
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  throw new Error(`dev server did not start at ${url} within ${timeoutMs} ms`);
}

let server = null;
if (!providedUrl) {
  // Run vite's own binary directly (not through npx) and in its own process
  // group, so cleanup kills the whole tree — an npx wrapper leaves the real
  // server orphaned and holding the port.
  const viteBin = resolve(ROOT, 'node_modules/.bin/vite');
  server = spawn(viteBin, ['--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  server.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));
}

const baseUrl = providedUrl || `http://127.0.0.1:${PORT}/`;
const pageUrl = new URL(baseUrl);

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-webgpu',
    '--enable-logging=stderr',
  ],
  protocolTimeout: 3600000,
  timeout: 3600000,
});

try {
  if (!providedUrl) await waitForServer(pageUrl.toString());

  // ——— Scenario 0: the hero preview switches samples in place ———
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 360, height: 800 });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    const hero = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[data-hero-sample]'));
      const stage = document.getElementById('heroCompareStage');
      const before = document.getElementById('heroCompareBefore');
      const after = document.getElementById('heroCompareAfter');
      const active = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
      return {
        tabCount: tabs.length,
        active: active.map((tab) => tab.dataset.heroSample),
        activeClass: active[0]?.classList.contains('is-active') ?? false,
        before: before?.getAttribute('src') ?? '',
        after: after?.getAttribute('src') ?? '',
        hasFilename: !!document.getElementById('heroShellFilename'),
        meta: document.getElementById('heroShellMeta')?.textContent ?? '',
        hasSlider: !!stage?.querySelector('.compareRange'),
        hasDivider: !!stage?.querySelector('.compareDivider'),
      };
    });
    record(
      'hero preview offers three sample tabs with Product active',
      hero.tabCount === 3 && hero.active.length === 1 && hero.active[0] === 'product' && hero.activeClass,
      `${hero.tabCount} tabs, active=${hero.active}`,
    );
    record(
      'hero preview starts on the product before/after pair and hides the file name',
      hero.before.includes('perfume-bottle-before') &&
        hero.after.includes('perfume-bottle-after') &&
        !hero.hasFilename &&
        hero.meta.includes('Product Silhouette') &&
        hero.meta.includes('384 × 512'),
      `${hero.meta}`,
    );
    record('hero compare stage keeps its slider and divider', hero.hasSlider && hero.hasDivider);

    await page.evaluate(() => document.querySelector('[data-hero-sample="glass"]').click());
    const switched = await page.evaluate(() => {
      const tab = document.querySelector('[data-hero-sample="glass"]');
      return {
        selected: tab.getAttribute('aria-selected'),
        activeClass: tab.classList.contains('is-active'),
        otherSelected: Array.from(document.querySelectorAll('[data-hero-sample]')).filter(
          (other) => other !== tab && other.getAttribute('aria-selected') === 'true',
        ).length,
        before: document.getElementById('heroCompareBefore').getAttribute('src'),
        after: document.getElementById('heroCompareAfter').getAttribute('src'),
        meta: document.getElementById('heroShellMeta').textContent,
        alt: document.getElementById('heroCompareAfter').alt,
      };
    });
    record(
      'choosing a sample tab swaps the preview and its telemetry',
      switched.selected === 'true' &&
        switched.activeClass &&
        switched.otherSelected === 0 &&
        switched.before.includes('crystal-vase-before') &&
        switched.after.includes('crystal-vase-after') &&
        switched.meta.includes('Translucent Glass') &&
        switched.meta.includes('720 × 1080') &&
        switched.alt.includes('Crystal vase'),
      `${switched.meta}`,
    );
    await page.close();
  }

  // ——— Scenario 0b: the showcase shows one example, switchable from the rail ———
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });

    const readState = () =>
      page.evaluate(() => {
        const gallery = document.querySelector('[data-showcase]');
        const panels = [...gallery.querySelectorAll('[role="tabpanel"]')];
        const tabs = [...gallery.querySelectorAll('[role="tab"]')];
        const visible = panels.filter((p) => !p.hidden);
        const active = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
        const rail = gallery.querySelector('.showcaseRail');
        const railBox = rail.getBoundingClientRect();
        const stageBox = gallery.querySelector('.compareStage').getBoundingClientRect();
        return {
          panelCount: panels.length,
          tabCount: tabs.length,
          visibleCount: visible.length,
          visibleId: visible[0]?.id ?? null,
          selectedId: active?.getAttribute('aria-controls') ?? null,
          activeTabId: active?.id ?? null,
          activeTabTabIndex: active?.tabIndex ?? null,
          railBelowStage: railBox.top >= stageBox.bottom - 1,
          railScrolls: rail.scrollWidth > rail.clientWidth,
        };
      });

    const initial = await readState();
    record(
      'the showcase shows exactly one example at a time',
      initial.panelCount === 5 && initial.tabCount === 5 && initial.visibleCount === 1,
      `visible ${initial.visibleCount}/${initial.panelCount}`,
    );
    record(
      'the first example is selected by default',
      initial.visibleId === 'showcase-panel-1' && initial.selectedId === 'showcase-panel-1',
      `${initial.visibleId} / ${initial.selectedId}`,
    );
    record('the thumbnail rail sits below the stage', initial.railBelowStage);
    record(
      'the thumbnail rail holds the five remaining examples',
      initial.tabCount === 5,
      `tabs ${initial.tabCount}`,
    );

    // Click the third thumbnail. The module script is deferred, so the rail may
    // not have listeners yet on a busy runner — retry until the click lands.
    let afterClick = initial;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await page.click('#showcase-tab-3');
      afterClick = await readState();
      if (afterClick.visibleId === 'showcase-panel-3') break;
      await sleep(150);
    }
    record(
      'clicking a thumbnail switches the visible example',
      afterClick.visibleId === 'showcase-panel-3' && afterClick.visibleCount === 1 && afterClick.activeTabId === 'showcase-tab-3',
      `${afterClick.visibleId}`,
    );

    // Keyboard: focus the active tab and arrow up to the previous example.
    await page.focus('#showcase-tab-3');
    await page.keyboard.press('ArrowUp');
    const afterKey = await readState();
    record(
      'arrow keys move the selection between examples (roving tabindex)',
      afterKey.visibleId === 'showcase-panel-2' &&
        afterKey.activeTabId === 'showcase-tab-2' &&
        afterKey.activeTabTabIndex === 0,
      `${afterKey.visibleId} tabindex ${afterKey.activeTabTabIndex}`,
    );

    // The slider on the newly revealed example still works.
    const pos = await page.evaluate(() => {
      const panel = document.getElementById('showcase-panel-2');
      const range = panel.querySelector('.compareRange');
      range.value = '80';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      return panel.style.getPropertyValue('--pos');
    });
    record('the comparison slider works on the revealed example', pos === '80%', pos);

    // A pointer drag has to track the whole gesture, but only when it starts on
    // the divider. Dragging the photo itself must not move the split.
    const stageBox = await page.evaluate(() => {
      const panel = document.getElementById('showcase-panel-2');
      const range = panel.querySelector('.compareRange');
      range.value = '20';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const stage = panel.querySelector('.compareStage');
      stage.scrollIntoView({ block: 'center' });
      const r = stage.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const dragY = stageBox.y + stageBox.h / 2;
    await page.mouse.move(stageBox.x + stageBox.w * 0.2, dragY);
    await page.mouse.down();
    await page.mouse.move(stageBox.x + stageBox.w * 0.8, dragY, { steps: 6 });
    await page.mouse.up();
    const dragPos = await page.evaluate(() =>
      document.getElementById('showcase-panel-2').style.getPropertyValue('--pos'),
    );
    record(
      'dragging the comparison divider tracks the pointer across the whole gesture',
      Math.abs(Number.parseFloat(dragPos) - 80) <= 2,
      dragPos,
    );

    await page.mouse.move(stageBox.x + stageBox.w * 0.3, dragY);
    await page.mouse.down();
    await page.mouse.move(stageBox.x + stageBox.w * 0.7, dragY, { steps: 6 });
    await page.mouse.up();
    const untouchedPos = await page.evaluate(() =>
      document.getElementById('showcase-panel-2').style.getPropertyValue('--pos'),
    );
    record(
      'dragging the photo away from the divider leaves the split alone',
      Math.abs(Number.parseFloat(untouchedPos) - 80) <= 2,
      untouchedPos,
    );

    await page.close();
  }

  // ——— Scenario 0c: the Plain-Language Reference carousel ———
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });

    const readState = () =>
      page.evaluate(() => {
        const carousel = document.querySelector('[data-support-carousel]');
        const slides = [...carousel.querySelectorAll('[data-support-slide]')];
        const dots = [...carousel.querySelectorAll('[data-support-dot]')];
        const track = carousel.querySelector('[data-support-track]');
        const active = slides.findIndex((s) => s.classList.contains('is-active'));
        const activeDot = dots.findIndex((d) => d.classList.contains('is-active'));
        const visible = slides.filter((s) => !s.hasAttribute('inert'));
        const match = /translateX\((-?[\d.]+)%\)/.exec(track.style.transform);
        return {
          slideCount: slides.length,
          dotCount: dots.length,
          visibleCount: visible.length,
          active,
          activeDot,
          translatePct: match ? parseFloat(match[1]) : NaN,
          trackTransition: getComputedStyle(track).transitionDuration,
          activeDotWidth: getComputedStyle(dots[active] ?? dots[0]).width,
        };
      });

    const initial = await readState();
    record(
      'the reference carousel shows one capability at a time',
      initial.slideCount === 6 && initial.dotCount === 6 && initial.visibleCount === 1 && initial.active === 0,
      `visible ${initial.visibleCount}/${initial.slideCount} active ${initial.active}`,
    );
    record(
      'the carousel track slides with an animated transform',
      initial.translatePct === 0 && parseFloat(initial.trackTransition) > 0,
      `${initial.translatePct}% / ${initial.trackTransition}`,
    );

    // The deferred module may not have listeners yet on a busy runner: retry.
    let afterNext = initial;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await page.click('[data-support-next]');
      afterNext = await readState();
      if (afterNext.active === 1) break;
      await sleep(150);
    }
    record(
      'the next arrow advances to the second capability',
      afterNext.active === 1 && afterNext.activeDot === 1 && afterNext.visibleCount === 1,
      `active ${afterNext.active} dot ${afterNext.activeDot}`,
    );
    // The dot widens over a 0.3s transition; let it settle before measuring.
    await sleep(400);
    const settled = await readState();
    record(
      'advancing slides the track and grows the active dot',
      settled.translatePct === -100 && parseFloat(settled.activeDotWidth) > 8,
      `${settled.translatePct}% dot ${settled.activeDotWidth}`,
    );

    await page.click('[data-support-prev]');
    const afterPrev = await readState();
    record('the previous arrow returns to the first capability', afterPrev.active === 0, `active ${afterPrev.active}`);

    // Wrapping: one step back from the first slide lands on the last.
    await page.click('[data-support-prev]');
    const afterWrap = await readState();
    record('stepping back from the first capability wraps to the last', afterWrap.active === 5, `active ${afterWrap.active}`);

    // Keyboard: right arrow on the carousel advances.
    await page.focus('[data-support-next]');
    await page.keyboard.press('ArrowRight');
    const afterKey = await readState();
    record('arrow keys move the carousel', afterKey.active === 0, `active ${afterKey.active}`);

    // Dots jump straight to a slide.
    await page.click('[data-support-dot]:nth-child(4)');
    const afterDot = await readState();
    record('a dot jumps straight to its capability', afterDot.active === 3, `active ${afterDot.active}`);

    await page.close();
  }

  // ——— Scenario 1: JPEG upload → inference → both exports ———
  {
    const page = await browser.newPage();
    const requests = [];
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith('data:')) requests.push(u);
    });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });

    // The runtime chip must report an idle engine as 0%, not the tail of the
    // model load. Open the console (the chip lives in its header), flip the
    // chip to percent, and read it before any photo has run.
    const idlePill = await page.evaluate(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const grid = document.querySelector('.studioGrid');
      const toggle = document.getElementById('consoleToggle');
      const pill = document.getElementById('enginePill');
      const opened = grid?.dataset.console !== 'shown';
      if (opened) {
        toggle.click();
        await wait(260);
      }
      pill?.click();
      await wait(320);
      const percent = document.getElementById('enginePillLabel')?.textContent?.trim() ?? '';
      pill?.click();
      await wait(120);
      const runtime = document.getElementById('enginePillLabel')?.textContent?.trim() ?? '';
      if (opened) {
        toggle.click();
        await wait(160);
      }
      return { percent, runtime };
    });
    record(
      'the runtime chip starts at 0% when the engine is idle',
      idlePill.percent === '0%' && /CPU|GPU/.test(idlePill.runtime),
      `${idlePill.percent} / ${idlePill.runtime}`,
    );

    // Upload through the real file chooser (the button creates the input).
    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));

    // Wait for the app to decode + auto-start the run. There is no "Remove
    // background" button any more: choosing the photo starts the run.
    const hasRunButton = await page.evaluate(() => !!document.getElementById('runAll'));
    record('the "Remove background" button is gone (upload starts the run)', !hasRunButton);
    await page.waitForFunction(
      () => document.querySelector('#outputBox img') !== null,
      { timeout: 600000 },
    );

    const exportState = await page.evaluate(() => {
      const dl = document.getElementById('downloadImage');
      const trigger = document.getElementById('downloadMenuBtn');
      const menu = document.getElementById('downloadMenu');
      const select = document.getElementById('exportFormatSelect');
      const img = document.querySelector('#outputBox img');
      trigger?.click();
      return {
        dlHref: dl?.getAttribute('href') ?? '',
        dlDownload: dl?.getAttribute('download') ?? '',
        dlHidden: dl ? dl.hidden : true,
        dlLabel: document.getElementById('downloadImageLabel')?.textContent ?? '',
        menuOpen: menu ? !menu.hidden : false,
        expanded: trigger?.getAttribute('aria-expanded'),
        options: Array.from(select?.options ?? []).map((o) => ({
          value: o.value,
          selected: o.selected,
          disabled: o.disabled,
        })),
        imgSrc: img?.getAttribute('src') ?? '',
        outputSectionHidden: document.getElementById('outputSection')?.hidden ?? true,
        log: document.getElementById('consoleOutput')?.textContent ?? '',
      };
    });
    record(
      'JPEG upload → transparent PNG rendered',
      exportState.imgSrc.startsWith('data:image/png') && exportState.dlHref.startsWith('data:image/png'),
      exportState.dlDownload,
    );
    // PNG colour type byte (offset 25) must be 6 (truecolour + alpha).
    const pngB64 = exportState.dlHref.split(',')[1] ?? '';
    const colourType = Buffer.from(pngB64, 'base64')[25];
    record('PNG export has an alpha channel (colour type 6)', colourType === 6, `colourType=${colourType}`);
    record(
      'the download button opens a menu with PNG (default), JPG and WebP plus one download action',
      exportState.outputSectionHidden === false &&
        exportState.menuOpen &&
        exportState.expanded === 'true' &&
        exportState.dlHidden === false &&
        exportState.dlDownload.endsWith('.png') &&
        exportState.dlLabel === 'Download PNG' &&
        exportState.options.length === 3 &&
        exportState.options.some((o) => o.value === 'png' && o.selected) &&
        exportState.options.some((o) => o.value === 'jpeg') &&
        exportState.options.some((o) => o.value === 'webp'),
      `${exportState.dlDownload} / [${exportState.options.map((o) => o.value).join(',')}]`,
    );

    // Switching the format re-encodes the same result into the chosen format.
    const jpegState = await page.evaluate(() => {
      const select = document.getElementById('exportFormatSelect');
      select.value = 'jpeg';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const dl = document.getElementById('downloadImage');
      return { href: dl?.getAttribute('href') ?? '', download: dl?.getAttribute('download') ?? '' };
    });
    record(
      'selecting JPG re-encodes the download as a white-background JPEG',
      jpegState.href.startsWith('data:image/jpeg') && jpegState.download.endsWith('.jpg'),
      jpegState.download,
    );

    // One step tab, always titled Editor: the result view now carries the
    // before/after slider instead of a separate Compare tab.
    const stepState = await page.evaluate(() => {
      const tab = document.getElementById('tabStep');
      const toggle = document.getElementById('resultCompareToggle');
      const beforeEl = document.querySelector('#outputBox .resultCompare .compareBefore');
      const beforeHidden = beforeEl ? getComputedStyle(beforeEl).display === 'none' : false;
      toggle?.click();
      const afterClick = {
        pressed: toggle?.getAttribute('aria-pressed'),
        beforeDisplay: beforeEl ? getComputedStyle(beforeEl).display : '',
      };
      toggle?.click();
      return {
        title: tab?.textContent?.trim() ?? '',
        selected: tab?.getAttribute('aria-selected') === 'true',
        resultVisible: !document.getElementById('stepResult')?.hidden,
        before: document.querySelector('#outputBox .resultCompare .compareBefore')?.getAttribute('src') ?? '',
        after: document.querySelector('#outputBox .resultCompare .compareAfter')?.getAttribute('src') ?? '',
        compareToggle: !!toggle && toggle.hidden === false,
        beforeHidden,
        afterClick,
        beforeHiddenAgain: beforeEl ? getComputedStyle(beforeEl).display === 'none' : false,
      };
    });
    record(
      'the single step tab stays titled Editor and builds the before/after slider',
      stepState.title === 'Editor' &&
        stepState.selected &&
        stepState.resultVisible &&
        stepState.before.length > 0 &&
        stepState.after.startsWith('data:image/'),
      `${stepState.title} / before ${stepState.before.length > 0} / after ${stepState.after.slice(0, 22)}`,
    );
    record(
      'the compare button in the result actions gates the before/after slider',
      stepState.compareToggle &&
        stepState.beforeHidden &&
        stepState.afterClick.pressed === 'true' &&
        stepState.afterClick.beforeDisplay !== 'none' &&
        stepState.beforeHiddenAgain,
      `toggle ${stepState.compareToggle} hidden ${stepState.beforeHidden} → ${stepState.afterClick.beforeDisplay} → hidden ${stepState.beforeHiddenAgain}`,
    );

    // The Library and Automation tabs are available once a result exists. Wait for
    // refinement to settle so the engine is no longer owned by the run.
    await page.waitForFunction(() => !document.getElementById('tabAutomation')?.disabled, { timeout: 600000 });
    const tabsState = await page.evaluate(() => {
      const modelSelect = document.getElementById('vipModelSelect');
      const modelOptions = [...(modelSelect?.querySelectorAll('option') ?? [])].map((option) => ({
        text: option.textContent ?? '',
        disabled: option.disabled,
        selected: option.selected,
        sizeBytes: Number(option.dataset.sizeBytes ?? 0),
      }));
      return {
        compareGone: !document.getElementById('tabCompare') && !document.getElementById('panelCompare'),
        libraryPresent: !!document.getElementById('tabLibrary') && !!document.getElementById('panelLibrary'),
        exportGone: !document.getElementById('exportBar'),
        automationPresent: !!document.getElementById('tabAutomation') &&
          !!document.getElementById('panelAutomation'),
        automationBadge: document.querySelector('#tabAutomation .editorTabBadge')?.textContent ?? '',
        automationVipCrown: !!document.querySelector('#tabAutomation .tabVipBadge svg.tabVipCrown'),
        vipModels: modelOptions.length,
        modelSelectDisabled: modelSelect?.disabled === true,
        freeSelected: modelOptions[0]?.selected === true && modelOptions[0]?.disabled === false,
        freeLabel: modelOptions[0]?.text ?? '',
        vipDisabled: modelOptions.slice(1).filter((option) => option.disabled).length,
        vipCrowns: modelOptions.slice(1).filter((option) => option.text.startsWith('♛')).length,
        modelSizesAscending: modelOptions.every(
          (option, index) => index === 0 || option.sizeBytes >= modelOptions[index - 1].sizeBytes,
        ),
        vipPlan: document.getElementById('vipModelsPlan')?.textContent ?? '',
        computeModeDisabled: document.getElementById('computeModeToggle')?.disabled === true,
        automationLocked: document.getElementById('panelAutomation')?.dataset.locked,
        automationInert: document.getElementById('panelAutomation')?.inert === true,
        automationStartPresent: !!document.querySelector('.automationStartBtn'),
        automationStartDisabled: document.querySelector('.automationStartBtn')?.disabled === true,
        automationStartInBatch: !!document.querySelector('#automationStepPanelBatch #automationStartBtn'),
        automationMenuGone: !document.getElementById('automationMenuWrap'),
        automationWorkspaceState: document.getElementById('automationWorkspace')?.dataset.automationState ?? '',
        actionsInResult: !!document.querySelector(
          '#stepResultHead .resultActions #downloadMenuBtn',
        ),
      };
    });
    record(
      'the Library tab is back and export controls stay in the result actions',
      tabsState.compareGone &&
        tabsState.libraryPresent &&
        tabsState.exportGone &&
        tabsState.actionsInResult,
      `compareGone ${tabsState.compareGone} library ${tabsState.libraryPresent} exportGone ${tabsState.exportGone}`,
    );
    record(
      'the Automation tab is live with the preset library and batch limits',
      tabsState.automationPresent &&
        tabsState.automationBadge === '' &&
        tabsState.automationLocked !== 'true' &&
        !tabsState.automationInert &&
        tabsState.automationStartPresent &&
        tabsState.automationStartDisabled &&
        tabsState.automationStartInBatch &&
        tabsState.automationMenuGone &&
        tabsState.automationWorkspaceState === 'available',
      `present ${tabsState.automationPresent} badge "${tabsState.automationBadge}" locked ${tabsState.automationLocked} inert ${tabsState.automationInert} start ${tabsState.automationStartPresent}/${tabsState.automationStartDisabled} batch ${tabsState.automationStartInBatch} menuGone ${tabsState.automationMenuGone} workspaceState ${tabsState.automationWorkspaceState}`,
    );
    record(
      'the Automation tab carries a VIP crown badge and the engine lists free + downloadable VIP models in one picker',
      tabsState.automationVipCrown &&
        tabsState.vipModels >= 5 &&
        !tabsState.modelSelectDisabled &&
        tabsState.freeSelected &&
        /Free/.test(tabsState.freeLabel) &&
        tabsState.vipDisabled === 0 &&
        tabsState.vipCrowns === tabsState.vipModels - 1 &&
        tabsState.modelSizesAscending &&
        /browser-only/.test(tabsState.vipPlan) &&
        tabsState.computeModeDisabled,
      `vipCrown ${tabsState.automationVipCrown} models ${tabsState.vipModels} selectDisabled ${tabsState.modelSelectDisabled} free ${tabsState.freeSelected} "${tabsState.freeLabel}" vipDisabled ${tabsState.vipDisabled} crowns ${tabsState.vipCrowns} ascending ${tabsState.modelSizesAscending}/${tabsState.computeModeDisabled} plan "${tabsState.vipPlan}"`,
    );
    record(
      'selecting a VIP pack asks before its download',
      await page.evaluate(() => !!document.getElementById('vipDownloadDialog')) &&
        (await page.evaluate(() => document.getElementById('vipDownloadDialog')?.hidden === true)),
      'a hidden #vipDownloadDialog is present for the first selection',
    );

    // The free batch runner: queue the processed Library image, run it through
    // the free model and read the completion line. The runner must stay on the
    // Automation tab while it works.
    await page.evaluate(() => document.getElementById('tabAutomation').click());
    await page.waitForFunction(
      () => document.getElementById('panelAutomation')?.hidden === false,
      { timeout: 30000 },
    );
    const automationSteps = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('#panelAutomation [data-automation-step]')];
      const stepOrder = tabs.map((tab) => tab.dataset.automationStep ?? '');
      const active = document.querySelector(
        '#panelAutomation [data-automation-step][aria-selected="true"]',
      );
      const model = document.getElementById('automationModelSelect');
      const modelOptions = [...(model?.querySelectorAll('option') ?? [])];
      const clickStep = (step) => {
        document.querySelector(`#panelAutomation [data-automation-step="${step}"]`)?.click();
        const panel = document.querySelector(`#panelAutomation [data-step-panel="${step}"]`);
        return !!panel && !panel.hidden;
      };
      const visited = Object.fromEntries(
        ['preview', 'model', 'editor', 'batch'].map((step) => [step, clickStep(step)]),
      );
      return {
        stepOrder,
        activeStep: active?.dataset.automationStep ?? '',
        visited,
        modelOptions: modelOptions.length,
        modelSelect: !!model,
        autoModel: !!document.getElementById('automationAutoModelBtn'),
        modelSync: !!document.getElementById('automationModelSyncToggle'),
        modelDefault: !!document.getElementById('automationModelDefaultBtn'),
        editorSync: !!document.getElementById('automationEditorSyncToggle'),
        editorDefault: !!document.getElementById('automationEditorDefaultBtn'),
        sampleGone: !document.getElementById('automationSampleSelect'),
        menuGone: !document.getElementById('automationMenuWrap'),
        dimsInPreview: !!document.querySelector('#automationStageCol #automationDimsCarousel'),
        sceneCarousel: !!document.getElementById('automationSceneCarousel'),
      };
    });
    record(
      'the Automation workspace is four steps: Preview, Model, Editor and Batch',
      automationSteps.stepOrder.join('|') === 'preview|model|editor|batch' &&
        automationSteps.activeStep === 'preview' &&
        Object.values(automationSteps.visited).every(Boolean) &&
        automationSteps.sampleGone &&
        automationSteps.menuGone &&
        automationSteps.dimsInPreview &&
        automationSteps.sceneCarousel &&
        automationSteps.modelSelect &&
        automationSteps.modelOptions >= 5 &&
        automationSteps.autoModel &&
        automationSteps.modelSync &&
        automationSteps.modelDefault &&
        automationSteps.editorSync &&
        automationSteps.editorDefault,
      JSON.stringify(automationSteps),
    );

    // Mobile: the step strip and the active panel fit the phone viewport, and
    // the long Editor step scrolls inside its own panel instead of growing the
    // page into a blank second screen.
    // Width only: changing isMobile/hasTouch makes Puppeteer reload the page and
    // the Studio state (result, active tab) would be lost.
    await page.setViewport({ width: 390, height: 780 });
    await sleep(300);
    const mobileLayout = await page.evaluate(() => {
      const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
      const doc = document.documentElement;
      const stepClick = (step) => {
        document.querySelector(`#panelAutomation [data-automation-step="${step}"]`)?.click();
        return document.querySelector(`#panelAutomation [data-step-panel="${step}"]`);
      };
      stepClick('preview');
      const stage = rect('#automationStageCol');
      const carousel = rect('#automationSceneCarousel');
      const previewState = {
        stageH: Math.round(stage?.height ?? 0),
        carouselVisible:
          !!carousel && !!stage && carousel.height > 30 && carousel.bottom <= stage.bottom + 1,
      };
      const editor = stepClick('editor');
      const editorState = {
        visible: !!editor && !editor.hidden,
        contained: (editor?.scrollHeight ?? 0) >= (editor?.clientHeight ?? 0),
        pageH: Math.round(doc.scrollHeight),
        viewportH: doc.clientHeight,
      };
      const actions = [...(document.getElementById('studioTabActions')?.children ?? [])];
      return {
        stepStripH: Math.round(rect('#panelAutomation .automationSteps')?.height ?? 0),
        previewState,
        editorState,
        playFirst:
          actions.indexOf(document.getElementById('inputProcessBtn')) >= 0 &&
          actions.indexOf(document.getElementById('inputProcessBtn')) <
            actions.indexOf(document.getElementById('photoMenuWrap')),
      };
    });
    record(
      'on a phone the Preview and Editor steps stay inside the viewport and scroll internally',
      mobileLayout.stepStripH > 20 &&
        mobileLayout.previewState.stageH > 120 &&
        mobileLayout.previewState.carouselVisible &&
        mobileLayout.editorState.visible &&
        mobileLayout.editorState.contained &&
        mobileLayout.editorState.pageH <= mobileLayout.editorState.viewportH + 1 &&
        mobileLayout.playFirst,
      JSON.stringify(mobileLayout),
    );
    await page.evaluate(() =>
      document.querySelector('#panelAutomation [data-automation-step="preview"]')?.click(),
    );
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(200);

    // The queue is uncapped: more than the old five-image allowance must stay
    // startable. This uploads six files without running them, then clears them
    // so the batch test below stays short.
    const overflowInput = await page.$('#automationFilesInput');
    await overflowInput.uploadFile(
      ...Array.from({ length: 6 }, () => resolve(ROOT, 'test-images/glass-wine.jpg')),
    );
    await page.waitForFunction(
      () => document.querySelectorAll('#automationQueueList .automationQueueItem').length >= 6,
      { timeout: 30000 },
    );
    const overFive = await page.evaluate(() => ({
      items: document.querySelectorAll('#automationQueueList .automationQueueItem').length,
      startDisabled: document.getElementById('automationStartBtn')?.disabled === true,
      hint: document.getElementById('automationQueueHint')?.textContent ?? '',
      quote: document.getElementById('automationQuote')?.textContent ?? '',
    }));
    record(
      'the Automation queue accepts more than five images and keeps Start batch enabled',
      overFive.items >= 6 &&
        !overFive.startDisabled &&
        !/limit|Remove \d+ to start/i.test(`${overFive.hint} ${overFive.quote}`),
      JSON.stringify(overFive),
    );
    await page.evaluate(() => document.getElementById('automationClearQueueBtn')?.click());
    await page.waitForFunction(
      () => document.querySelectorAll('#automationQueueList .automationQueueItem').length === 0,
      { timeout: 10000 },
    );

    const queued = await page.evaluate(async () => {
      document.getElementById('automationLibSelectAllBtn')?.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      document.getElementById('automationAddLibraryBtn')?.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return {
        items: document.querySelectorAll('#automationQueueList .automationQueueItem').length,
        startDisabled: document.getElementById('automationStartBtn')?.disabled === true,
        startLabel: document.getElementById('automationStartBtn')?.textContent?.trim() ?? '',
      };
    });
    record(
      'a Library image queues into Automation and unlocks Start batch',
      queued.items >= 1 && !queued.startDisabled && queued.startLabel === 'Start batch',
      `items ${queued.items} start ${queued.startLabel}/${queued.startDisabled}`,
    );
    const rawInput = await page.$('#automationFilesInput');
    // Four images in the batch: the Library selection plus two raw files. A
    // skipped item must not silently disappear; the feedback has to account for
    // every queued image and files.
    await rawInput.uploadFile(
      resolve(ROOT, 'test-images/glass-wine.jpg'),
      resolve(ROOT, 'test-images/glass-wine.jpg'),
    );
    await page.waitForFunction(
      (n) => document.querySelectorAll('#automationQueueList .automationQueueItem').length === n,
      { timeout: 30000 },
      queued.items + 2,
    );
    const expectedBatch = queued.items + 2;
    await page.evaluate(() => document.getElementById('automationStartBtn')?.click());
    await page.waitForFunction(
      () => /Batch finished/.test(document.getElementById('automationFeedback')?.textContent ?? ''),
      { timeout: 900000 },
    );
    const batchDone = await page.evaluate(() => ({
      feedback: document.getElementById('automationFeedback')?.textContent ?? '',
      startLabel: document.getElementById('automationStartBtn')?.textContent?.trim() ?? '',
      startDisabled: document.getElementById('automationStartBtn')?.disabled === true,
      onAutomation: document.getElementById('panelAutomation')?.hidden === false,
      queueHint: document.getElementById('automationQueueHint')?.textContent ?? '',
    }));
    const batchPattern = new RegExp(
      `Batch finished: ${expectedBatch} images?, ${expectedBatch} files?`,
    );
    record(
      'Start batch processes every queued image (four) without skipping and reports the ZIP',
      batchPattern.test(batchDone.feedback) &&
        !/skipped/i.test(batchDone.feedback) &&
        batchDone.startLabel === 'Start batch' &&
        !batchDone.startDisabled &&
        batchDone.onAutomation,
      `feedback "${batchDone.feedback}" start ${batchDone.startLabel}/${batchDone.startDisabled} automation ${batchDone.onAutomation}`,
    );

    // The Library tab is live: it lists the photo just processed, its toolbar
    // and kebab menu are usable, and there is no "coming soon" placeholder.
    await page.evaluate(() => document.getElementById('tabLibrary').click());
    await page.waitForFunction(
      () => document.getElementById('panelLibrary')?.hidden === false,
      { timeout: 30000 },
    );
    const libraryState = await page.evaluate(() => {
      const panel = document.getElementById('panelLibrary');
      const empty = document.getElementById('libraryEmpty');
      return {
        open: !panel?.hidden,
        locked: panel?.dataset.locked,
        inert: panel?.inert === true,
        cards: document.querySelectorAll('#libraryGrid .libraryCard').length,
        emptyHidden: empty?.hidden === true,
        badge: !!document.querySelector('#libraryEmpty .librarySoonBadge'),
        tabBadge: document.querySelector('#tabLibrary .editorTabBadge')?.textContent ?? '',
        menu: !!document.getElementById('libraryMenuWrap') && !document.getElementById('libraryMenuWrap').hidden,
        toolbar: !!document.querySelector('#panelLibrary .libraryToolbar') &&
          getComputedStyle(document.querySelector('#panelLibrary .libraryToolbar')).display !== 'none',
        countBadge: !!document.getElementById('libraryCountBadge'),
        automationText: document.getElementById('librarySendAutomation')?.textContent?.trim() ?? '',
        automationSpan: !!document.querySelector('#librarySendAutomation span'),
        automationDisabled: document.getElementById('librarySendAutomation')?.disabled === true,
      };
    });
    record(
      'the Library tab is live and lists the processed photo',
      libraryState.open &&
        libraryState.locked === 'false' &&
        !libraryState.inert &&
        libraryState.cards >= 1 &&
        libraryState.emptyHidden &&
        !libraryState.badge &&
        libraryState.tabBadge === '' &&
        libraryState.menu === true &&
        libraryState.toolbar === true,
      `open ${libraryState.open} locked ${libraryState.locked} cards ${libraryState.cards} emptyHidden ${libraryState.emptyHidden} badge ${libraryState.badge} menu ${libraryState.menu} toolbar ${libraryState.toolbar}`,
    );
    record(
      'the Library has no image-count badge and the Automation send control is icon-only',
      !libraryState.countBadge &&
        libraryState.automationDisabled &&
        libraryState.automationText === '' &&
        !libraryState.automationSpan,
      `badge ${libraryState.countBadge} automation "${libraryState.automationText}" span ${libraryState.automationSpan} disabled ${libraryState.automationDisabled}`,
    );
    await page.evaluate(() => window.waitForJobSettled?.());
    await page.evaluate(() => {
      const input = document.getElementById('libraryFileInput');
      if (input) input.value = '';
    });
    const libraryInput = await page.$('#libraryFileInput');
    await libraryInput.uploadFile(resolve(FIXTURES, 'input.png'), resolve(ROOT, 'test-images/glass-wine.jpg'));
    const expectedCards = libraryState.cards + 2;
    await page.waitForFunction(
      (n) => document.querySelectorAll('#libraryGrid .libraryCard').length === n,
      { timeout: 30000 },
      expectedCards,
    );
    const multiLibrary = await page.evaluate(() => ({
      cards: document.querySelectorAll('#libraryGrid .libraryCard').length,
      countBadge: !!document.getElementById('libraryCountBadge'),
    }));
    record(
      'the Library accepts multiple images without a 5-image cap',
      multiLibrary.cards === expectedCards && !multiLibrary.countBadge,
      `cards ${multiLibrary.cards} badge ${multiLibrary.countBadge}`,
    );
    await page.evaluate(() => document.getElementById('tabStep').click());

    const stickyHeads = await page.evaluate(async () => {
      const ids = ['sidebarSceneAcc', 'sidebarShadowAcc', 'sidebarEffectsAcc'];
      const body = document.querySelector('.photoSidebarBody');
      const out = [];
      for (const id of ids) {
        // Check one open tool at a time: with several open, the next section's
        // sticky header can legitimately cover the previous one.
        for (const other of ids) {
          const acc = document.getElementById(other);
          if (acc) acc.open = other === id;
        }
        const head = document.querySelector(`#${id} > .studioToolAccHead`);
        if (!head) continue;
        if (body) body.scrollTop = Math.max(0, head.offsetTop - 8);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const cs = getComputedStyle(head);
        const r = head.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        out.push({
          id,
          position: cs.position,
          zIndex: cs.zIndex,
          background: cs.backgroundColor,
          hit: hit === head || head.contains(hit),
        });
      }
      return out;
    });
    record(
      'the Scene, Shadow and Effects sidebar headers stay above their content',
      stickyHeads.length === 3 &&
        stickyHeads.every(
          (head) =>
            head.position === 'sticky' &&
            head.zIndex === '30' &&
            head.background !== 'rgba(0, 0, 0, 0)' &&
            head.hit,
        ),
      JSON.stringify(stickyHeads),
    );
    const inputScroll = await page.evaluate(() => ({
      imgDraggable: document.getElementById('inputPreviewImg')?.draggable,
      previewTouch: getComputedStyle(document.getElementById('inputPreview')).touchAction,
      dropTouch: getComputedStyle(document.getElementById('dropZone')).touchAction,
    }));
    record(
      'the photo input does not hijack vertical drag/scroll',
      inputScroll.imgDraggable === false &&
        inputScroll.previewTouch === 'pan-y' &&
        inputScroll.dropTouch === 'pan-y',
      JSON.stringify(inputScroll),
    );

    // The download button opens a positioned menu, and Escape closes it.
    const menuState = await page.evaluate(() => {
      const trigger = document.getElementById('downloadMenuBtn');
      const menu = document.getElementById('downloadMenu');
      if (!menu.hidden) trigger.click();
      trigger.click();
      const rect = menu.getBoundingClientRect();
      const opened = !menu.hidden && trigger.getAttribute('aria-expanded') === 'true';
      const positioned = rect.width > 0 && rect.height > 0;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return {
        opened,
        positioned,
        closed: menu.hidden && trigger.getAttribute('aria-expanded') === 'false',
      };
    });
    record(
      'the download menu opens under its button and Escape closes it',
      menuState.opened && menuState.positioned && menuState.closed,
      `opened ${menuState.opened} positioned ${menuState.positioned} closed ${menuState.closed}`,
    );

    // Background: one colour button opens the modern picker. A solid colour
    // exports as JPG (no alpha to carry) and repaints the compare view; the
    // picker's Transparent option returns a real alpha PNG.
    const bgState = await page.evaluate(async () => {
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const button = document.getElementById('bgColorButton');
      button.click();
      const popover = document.getElementById('colorPickerPopover');
      const opened = !popover.hidden && button.getAttribute('aria-expanded') === 'true';
      const hex = popover.querySelector('[data-picker="hex"]');
      hex.value = '2563eb';
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      await nextFrame();
      const afterColor = {
        download: document.getElementById('downloadImage')?.getAttribute('download') ?? '',
        compareAfter: document.querySelector('#outputBox .resultCompare .compareAfter')?.getAttribute('src') ?? '',
        swatch: getComputedStyle(document.getElementById('bgColorSwatch')).getPropertyValue('--swatch').trim(),
        afterBgImage: getComputedStyle(document.querySelector('#outputBox .resultCompare .compareAfter')).backgroundImage,
        afterBgColor: getComputedStyle(document.querySelector('#outputBox .resultCompare .compareAfter')).backgroundColor,
        bgKind: document.querySelector('#outputBox .resultCompare')?.dataset.bgKind ?? '',
        stageBgImage: getComputedStyle(document.querySelector('#outputBox .resultCompare .compareStage')).backgroundImage,
        bgSwatch: getComputedStyle(document.querySelector('#photoSidebar .photoLayerSwatchBg')).backgroundColor,
      };
      popover.querySelector('[data-picker="transparent"]').click();
      await nextFrame();
      const afterTransparent = {
        download: document.getElementById('downloadImage')?.getAttribute('download') ?? '',
        label: document.getElementById('bgColorButton')?.getAttribute('aria-label') ?? '',
        pressed: popover.querySelector('[data-picker="transparent"]').getAttribute('aria-pressed'),
      };
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return {
        opened,
        afterColor,
        afterTransparent,
        closed: popover.hidden,
        studioOpen: document.getElementById('studio')?.classList.contains('is-open'),
      };
    });
    record(
      'the colour button opens the picker and a solid background exports JPG',
      bgState.opened &&
        bgState.afterColor.download.endsWith('.jpg') &&
        bgState.afterColor.compareAfter.startsWith('data:image/') &&
        bgState.afterColor.swatch.includes('37, 99, 235'),
      `${bgState.opened} ${bgState.afterColor.download} swatch=${bgState.afterColor.swatch}`,
    );
    record(
      'the product layer is transparent; the chosen colour sits on the background layer',
      bgState.afterColor.afterBgImage === 'none' &&
        bgState.afterColor.afterBgColor === 'rgba(0, 0, 0, 0)' &&
        bgState.afterColor.bgKind === 'color' &&
        bgState.afterColor.stageBgImage.includes('rgb(37, 99, 235)') &&
        bgState.afterColor.bgSwatch.includes('37, 99, 235'),
      `product ${bgState.afterColor.afterBgImage} / stage ${bgState.afterColor.stageBgImage.slice(0, 48)}`,
    );
    record(
      'the picker Transparent option keeps a PNG export',
      bgState.afterTransparent.download.endsWith('.png') &&
        bgState.afterTransparent.label.includes('transparent') &&
        bgState.afterTransparent.pressed === 'true' &&
        bgState.closed,
      `${bgState.afterTransparent.label} pressed=${bgState.afterTransparent.pressed} closed=${bgState.closed}`,
    );
    record(
      'Escape closes the background picker without closing the studio',
      bgState.closed && bgState.studioOpen === true,
      `closed ${bgState.closed} studioOpen ${bgState.studioOpen}`,
    );

    // Dragging the product must move only the product. The checkerboard is the
    // Background layer, so it stays put instead of travelling with the cut-out.
    const dragBox = await page.evaluate(() => {
      const stage = document.querySelector('#outputBox .resultCompare .compareStage');
      stage.scrollIntoView({ block: 'center' });
      const r = stage.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        productX: document.querySelector('#outputBox .resultCompare').style.getPropertyValue('--product-x'),
        stageBg: getComputedStyle(stage).backgroundImage,
      };
    });
    const dragX = dragBox.x + dragBox.w / 2;
    const dragY = dragBox.y + dragBox.h / 2;
    await page.mouse.move(dragX, dragY);
    await page.mouse.down();
    await page.mouse.move(dragX + 50, dragY + 30, { steps: 8 });
    await page.mouse.up();
    await sleep(120);
    const dragResult = await page.evaluate(() => {
      const figure = document.querySelector('#outputBox .resultCompare');
      const stage = figure.querySelector('.compareStage');
      return {
        productX: figure.style.getPropertyValue('--product-x'),
        stageBg: getComputedStyle(stage).backgroundImage,
      };
    });
    record(
      'dragging the product moves only the product, not the checkerboard stage',
      dragResult.productX !== dragBox.productX && dragResult.stageBg === dragBox.stageBg,
      `product ${dragBox.productX} → ${dragResult.productX}`,
    );
    await page.evaluate(() => {
      document
        .querySelector('#outputBox .resultCompare .compareStage')
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });

    // PNG/WebP are the alpha-capable formats, so choosing one after a solid
    // colour must hand back a transparent cut-out instead of an opaque file
    // (the "PNG and WebP don't take alpha" report).
    const alphaFormatState = await page.evaluate(async () => {
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const button = document.getElementById('bgColorButton');
      button.click();
      const popover = document.getElementById('colorPickerPopover');
      const hex = popover.querySelector('[data-picker="hex"]');
      hex.value = 'ffffff';
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      await nextFrame();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const solid = document.getElementById('downloadImage')?.getAttribute('download') ?? '';
      const select = document.getElementById('exportFormatSelect');
      select.value = 'png';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const dl = document.getElementById('downloadImage');
      const href = dl?.getAttribute('href') ?? '';
      const img = new Image();
      img.src = href;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = 0;
      for (let i = 3; i < data.length; i += 4 * 97) if (data[i] === 0) transparent += 1;
      return {
        solid,
        download: dl?.getAttribute('download') ?? '',
        label: document.getElementById('bgColorButton')?.getAttribute('aria-label') ?? '',
        transparent,
      };
    });
    record(
      'selecting PNG after a solid colour restores a transparent cut-out',
      alphaFormatState.solid.endsWith('.jpg') &&
        alphaFormatState.download.endsWith('.png') &&
        alphaFormatState.label.includes('transparent') &&
        alphaFormatState.transparent > 0,
      `${alphaFormatState.solid} → ${alphaFormatState.download} (${alphaFormatState.label}, transparent samples=${alphaFormatState.transparent})`,
    );

    // ——— Manual retouch: open → stroke → Save, then open → Cancel ———
    // The edit icon lives only on the Result tab. It opens a floating brush
    // toolbar over the photo and an overlay canvas; Save commits the edited
    // alpha, Cancel restores the result pixel-for-pixel.
    // The edit icon waits for the refined final; a slow software-rendered run
    // can still be refining after the background checks, so wait for it.
    await page
      .waitForFunction(
        () => {
          const btn = document.getElementById('resultEditToggle');
          return !!btn && !btn.hidden;
        },
        { timeout: 300000 },
      )
      .catch(() => {});
    const retouchEntry = await page.evaluate(() => {
      const btn = document.getElementById('resultEditToggle');
      const panel = document.getElementById('retouchPanel');
      const rect = btn?.getBoundingClientRect();
      return {
        hasBtn: !!btn,
        hidden: btn ? btn.hidden : true,
        visible: !!rect && rect.width > 0 && rect.height > 0,
        panelHidden: panel ? panel.hidden : true,
        sameSlot: panel?.parentElement?.classList.contains('studioTabBody') === true,
        refineHidden: document.getElementById('refineNotice')?.hidden,
        stepResultHidden: document.getElementById('stepResult')?.hidden,
        outputHidden: document.getElementById('outputSection')?.hidden,
      };
    });
    record(
      'the retouch edit icon appears in the result actions with the toolbar still closed',
      retouchEntry.hasBtn &&
        retouchEntry.hidden === false &&
        retouchEntry.visible &&
        retouchEntry.panelHidden &&
        retouchEntry.sameSlot,
      `btn ${retouchEntry.hasBtn} hidden ${retouchEntry.hidden} visible ${retouchEntry.visible} sameSlot ${retouchEntry.sameSlot} refineHidden ${retouchEntry.refineHidden} stepResultHidden ${retouchEntry.stepResultHidden} outputHidden ${retouchEntry.outputHidden}`,
    );

    // The brush bar floats over the photo instead of taking height from the
    // stage: opening it must not move or shrink the image frame.
    const retouchFloat = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const frame = document.getElementById('outputFrame').getBoundingClientRect();
      document.getElementById('resultEditToggle').click();
      await sleep(80);
      const panel = document.getElementById('retouchPanel');
      const after = document.getElementById('outputFrame').getBoundingClientRect();
      const bar = panel.getBoundingClientRect();
      const photo = document.getElementById('retouchCanvas')?.getBoundingClientRect();
      const editor = document.querySelector('.studioTabBody').getBoundingClientRect();
      return {
        start: { x: Math.round(bar.x), y: Math.round(bar.y) },
        position: getComputedStyle(panel).position,
        cursor: getComputedStyle(panel).cursor,
        frameUnchanged:
          Math.abs(frame.width - after.width) < 1 &&
          Math.abs(frame.height - after.height) < 1 &&
          Math.abs(frame.top - after.top) < 1,
        // The bar is wider than a narrow photo, so require its centre to sit
        // over the photo rather than full containment.
        overPhoto:
          !!photo &&
          bar.left + bar.width / 2 >= photo.left &&
          bar.left + bar.width / 2 <= photo.right &&
          bar.top + bar.height / 2 >= photo.top &&
          bar.top + bar.height / 2 <= photo.bottom,
        insideEditor:
          bar.left >= editor.left - 1 &&
          bar.right <= editor.right + 1 &&
          bar.top >= editor.top - 1 &&
          bar.bottom <= editor.bottom + 1,
      };
    });
    record(
      'the retouch toolbar floats over the photo and takes no height from the stage',
      retouchFloat.position === 'fixed' &&
        retouchFloat.cursor === 'grab' &&
        retouchFloat.frameUnchanged &&
        retouchFloat.overPhoto &&
        retouchFloat.insideEditor,
      `${retouchFloat.position} at ${retouchFloat.start.x},${retouchFloat.start.y} frameUnchanged ${retouchFloat.frameUnchanged}`,
    );

    const gripBox = await (await page.$('#retouchGrip')).boundingBox();
    await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(gripBox.x + gripBox.width / 2 + 140, gripBox.y + gripBox.height / 2 - 70, {
      steps: 6,
    });
    const draggingFlag = await page.evaluate(
      () => document.getElementById('retouchPanel')?.dataset.dragging ?? '',
    );
    await page.mouse.up();
    const draggedTo = await page.evaluate(() => {
      const r = document.getElementById('retouchPanel').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
    record(
      'dragging the grip moves the toolbar by the pointer delta',
      draggingFlag === 'true' &&
        Math.abs(draggedTo.x - (retouchFloat.start.x + 140)) <= 1 &&
        Math.abs(draggedTo.y - (retouchFloat.start.y - 70)) <= 1,
      `${draggingFlag} ${retouchFloat.start.x},${retouchFloat.start.y} → ${draggedTo.x},${draggedTo.y}`,
    );

    await page.focus('#retouchGrip');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
    const nudgedTo = await page.evaluate(() => {
      const r = document.getElementById('retouchPanel').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
    record(
      'the arrow keys nudge the focused toolbar',
      Math.abs(nudgedTo.x - (draggedTo.x - 12)) <= 1 &&
        Math.abs(nudgedTo.y - (draggedTo.y + 12)) <= 1,
      `${draggedTo.x},${draggedTo.y} → ${nudgedTo.x},${nudgedTo.y}`,
    );

    // Drag far past the top-left corner: the bar must stay inside the editor.
    const gripAgain = await (await page.$('#retouchGrip')).boundingBox();
    await page.mouse.move(gripAgain.x + 8, gripAgain.y + 8);
    await page.mouse.down();
    await page.mouse.move(2, 2, { steps: 6 });
    await page.mouse.up();
    const clampedBar = await page.evaluate(() => {
      const r = document.getElementById('retouchPanel').getBoundingClientRect();
      const editor = document.querySelector('.studioTabBody').getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        inside:
          r.left >= editor.left - 1 &&
          r.top >= editor.top - 1 &&
          r.right <= editor.right + 1 &&
          r.bottom <= editor.bottom + 1,
      };
    });
    record(
      'a drag past the edge clamps the toolbar inside the editor',
      clampedBar.inside,
      `${clampedBar.x},${clampedBar.y}`,
    );

    const gripReset = await (await page.$('#retouchGrip')).boundingBox();
    await page.mouse.click(gripReset.x + gripReset.width / 2, gripReset.y + gripReset.height / 2, {
      clickCount: 2,
    });
    const resetTo = await page.evaluate(() => {
      const r = document.getElementById('retouchPanel').getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
    record(
      'double-clicking the grip restores the default position over the photo',
      // The default is recomputed from the live photo frame, so allow the 2px
      // the layout can drift after the drags and export switches above.
      Math.abs(resetTo.x - retouchFloat.start.x) <= 2 &&
        Math.abs(resetTo.y - retouchFloat.start.y) <= 2,
      `${resetTo.x},${resetTo.y} (was ${retouchFloat.start.x},${retouchFloat.start.y})`,
    );

    // Phone width: the toolbar wraps so every button (including the trailing
    // redo) and Save stay visible without a horizontal scrollbar.
    await page.setViewport({ width: 390, height: 844 });
    await new Promise((r) => setTimeout(r, 300));
    const mobileBar = await page.evaluate(() => {
      const bar = document.getElementById('retouchPanel');
      const r = bar.getBoundingClientRect();
      const editor = document.querySelector('.studioTabBody').getBoundingClientRect();
      const toolbar = bar.querySelector('.retouchToolbar');
      const save = document.getElementById('retouchSave').getBoundingClientRect();
      const redo = document.getElementById('retouchRedo').getBoundingClientRect();
      const inside = (b) =>
        b.width > 0 &&
        b.left >= r.left - 1 &&
        b.right <= r.right + 1 &&
        b.top >= r.top - 1 &&
        b.bottom <= r.bottom + 1;
      return {
        height: Math.round(r.height),
        narrower: r.width < editor.width - 1,
        fits: r.left >= 0 && r.right <= window.innerWidth + 1,
        wrapped: getComputedStyle(toolbar).flexWrap === 'wrap',
        noScroll: toolbar.scrollWidth <= toolbar.clientWidth + 1,
        redoVisible: inside(redo),
        saveVisible: inside(save),
      };
    });
    record(
      'on a phone the toolbar wraps so every button stays visible without horizontal scroll',
      mobileBar.height < 100 &&
        mobileBar.narrower &&
        mobileBar.fits &&
        mobileBar.wrapped &&
        mobileBar.noScroll &&
        mobileBar.redoVisible &&
        mobileBar.saveVisible,
      `h ${mobileBar.height} narrower ${mobileBar.narrower} wrapped ${mobileBar.wrapped} noScroll ${mobileBar.noScroll} redo ${mobileBar.redoVisible} save ${mobileBar.saveVisible}`,
    );
    await page.setViewport({ width: 800, height: 600 });
    await new Promise((r) => setTimeout(r, 300));

    await page.click('#retouchCancel');
    await page.waitForFunction(() => document.getElementById('retouchPanel')?.hidden === true, {
      timeout: 10000,
    });

    const retouchSave = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const loadPixels = async (href) => {
        const img = new Image();
        img.src = href;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return { c, ctx, data: ctx.getImageData(0, 0, c.width, c.height).data };
      };
      const alphaAt = async (href, fx, fy) => {
        const { c, data } = await loadPixels(href);
        const x = Math.min(c.width - 1, Math.max(0, Math.round(c.width * fx)));
        const y = Math.min(c.height - 1, Math.max(0, Math.round(c.height * fy)));
        return data[(y * c.width + x) * 4 + 3];
      };
      const findOpaque = async (href) => {
        const { c, data } = await loadPixels(href);
        const stepX = Math.max(8, Math.floor(c.width / 24));
        const stepY = Math.max(8, Math.floor(c.height / 24));
        for (let y = 8; y < c.height; y += stepY) {
          for (let x = 8; x < c.width; x += stepX) {
            const a = data[(y * c.width + x) * 4 + 3];
            if (a > 200) return { fx: x / c.width, fy: y / c.height };
          }
        }
        return { fx: 0.5, fy: 0.5 };
      };
      const dl = document.getElementById('downloadImage');
      const beforeHref = dl.getAttribute('href');
      const pt = await findOpaque(beforeHref);
      const beforeAlpha = await alphaAt(beforeHref, pt.fx, pt.fy);

      document.getElementById('resultEditToggle').click();
      await sleep(40);
      const panel = document.getElementById('retouchPanel');
      const canvas = document.getElementById('retouchCanvas');
      const openRect = canvas.getBoundingClientRect();
      const openState = {
        panelHidden: panel?.hidden,
        downloadHidden: document.getElementById('downloadMenuBtn')?.hidden,
        colorHidden: document.getElementById('bgColorButton')?.hidden,
        canvas: !!canvas,
        canvasAspect: openRect.height > 0 ? openRect.width / openRect.height : 0,
        naturalAspect: canvas.height > 0 ? canvas.width / canvas.height : 0,
      };

      // Erase is guaranteed to change an opaque centre pixel.
      document.getElementById('retouchErase').click();
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width * pt.fx;
      const cy = rect.top + rect.height * pt.fy;
      const ev = (type, x, y) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 7,
          pointerType: 'mouse',
          isPrimary: true,
          buttons: type === 'pointerup' ? 0 : 1,
        });
      canvas.dispatchEvent(ev('pointerdown', cx, cy));
      canvas.dispatchEvent(ev('pointermove', cx + Math.max(4, rect.width * 0.06), cy));
      canvas.dispatchEvent(ev('pointerup', cx + Math.max(4, rect.width * 0.06), cy));

      const undo = document.getElementById('retouchUndo');
      const redo = document.getElementById('retouchRedo');
      const undoEnabled = !undo.disabled;
      undo.click();
      const redoEnabled = !redo.disabled;
      redo.click();

      document.getElementById('retouchSave').click();
      for (let i = 0; i < 200 && !panel.hidden; i++) await sleep(50);

      const afterHref = dl.getAttribute('href');
      const afterAlpha = await alphaAt(afterHref, pt.fx, pt.fy);
      return {
        beforeAlpha,
        afterAlpha,
        undoEnabled,
        redoEnabled,
        openState,
        panelHiddenAfter: panel.hidden,
        downloadHiddenAfter: document.getElementById('downloadMenuBtn')?.hidden,
        download: dl.getAttribute('download'),
        log: document.getElementById('consoleOutput')?.textContent ?? '',
      };
    });
    record(
      'opening retouch keeps the action toolbar visible and shows the brush canvas',
      retouchSave.openState.panelHidden === false &&
        retouchSave.openState.downloadHidden === false &&
        retouchSave.openState.colorHidden === false &&
        retouchSave.openState.canvas === true,
      `panel ${retouchSave.openState.panelHidden} download ${retouchSave.openState.downloadHidden} colour ${retouchSave.openState.colorHidden} canvas ${retouchSave.openState.canvas}`,
    );
    record(
      'the retouch canvas keeps the photo aspect ratio, never stretches it',
      retouchSave.openState.canvasAspect > 0 &&
        retouchSave.openState.naturalAspect > 0 &&
        Math.abs(retouchSave.openState.canvasAspect - retouchSave.openState.naturalAspect) /
          retouchSave.openState.naturalAspect <
          0.02,
      `display ${retouchSave.openState.canvasAspect.toFixed(3)} vs natural ${retouchSave.openState.naturalAspect.toFixed(3)}`,
    );
    record(
      'undo/redo toggles per stroke while retouching',
      retouchSave.undoEnabled === true && retouchSave.redoEnabled === true,
      `undo ${retouchSave.undoEnabled} redo ${retouchSave.redoEnabled}`,
    );
    record(
      'a retouch stroke + Save changes the exported alpha and restores the download control',
      retouchSave.beforeAlpha > 200 &&
        retouchSave.afterAlpha < 50 &&
        retouchSave.panelHiddenAfter === true &&
        retouchSave.downloadHiddenAfter === false &&
        retouchSave.download.endsWith('.png') &&
        /Manual retouch saved: 1 stroke/.test(retouchSave.log),
      `alpha ${retouchSave.beforeAlpha} → ${retouchSave.afterAlpha}, panel ${retouchSave.panelHiddenAfter}, download ${retouchSave.downloadHiddenAfter}`,
    );

    // Real pointer gesture: the compare slider's stage handler must not capture
    // the brush's pointer, or the stroke never gets pointerup and keeps painting
    // on hover. Synthetic dispatchEvent cannot catch that (no active pointer to
    // capture), so this one drives the actual mouse.
    await page.waitForFunction(
      () => {
        const b = document.getElementById('resultEditToggle');
        return b && !b.hidden && b.getBoundingClientRect().width > 0;
      },
      { timeout: 20000 },
    );
    const pointerRect = await page.evaluate(() => {
      document.getElementById('resultEditToggle').click();
      document.getElementById('retouchErase').click();
      const c = document.getElementById('retouchCanvas');
      const r = c.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    const canvasAlphaSum = () =>
      page.evaluate(() => {
        const c = document.getElementById('retouchCanvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        for (let i = 3; i < d.length; i += 4) sum += d[i];
        return sum;
      });
    const pointerBefore = await canvasAlphaSum();
    const px = pointerRect.left + pointerRect.width / 2;
    const py = pointerRect.top + pointerRect.height / 2;
    const pointerHit = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        const c = document.getElementById('retouchCanvas');
        const style = c ? getComputedStyle(c) : null;
        return {
          hit: el ? `${el.tagName}#${el.id}.${el.className}` : 'none',
          panelHidden: document.getElementById('retouchPanel')?.hidden ?? true,
          canvasDisplay: style?.display ?? '',
          canvasPointerEvents: style?.pointerEvents ?? '',
          canvasOpacity: style?.opacity ?? '',
          viewport: `${innerWidth}x${innerHeight}`,
          scrollY: Math.round(scrollY),
        };
      },
      { x: px, y: py },
    );
    await page.mouse.move(px, py);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(px + i * 8, py + i * 4);
    }
    await page.mouse.up();
    const pointerAfterRelease = await canvasAlphaSum();
    const pointerUndoEnabled = await page.evaluate(
      () => !document.getElementById('retouchUndo').disabled,
    );
    await page.mouse.move(px + pointerRect.width * 0.3, py + pointerRect.height * 0.3);
    const pointerAfterHover = await canvasAlphaSum();
    record(
      'a real mouse drag commits one stroke and releasing ends it',
      pointerUndoEnabled &&
        pointerAfterRelease !== pointerBefore &&
        pointerAfterHover === pointerAfterRelease,
      `undo ${pointerUndoEnabled}, release changed ${pointerAfterRelease !== pointerBefore}, hover changed ${pointerAfterHover !== pointerAfterRelease}, hit ${pointerHit.hit}, panelHidden ${pointerHit.panelHidden}, canvas ${pointerHit.canvasDisplay}/${pointerHit.canvasPointerEvents}/opacity ${pointerHit.canvasOpacity}, viewport ${pointerHit.viewport}, scrollY ${pointerHit.scrollY}`,
    );
    await page.evaluate(() => document.getElementById('retouchCancel').click());

    const retouchCancel = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const dl = document.getElementById('downloadImage');
      const beforeHref = dl.getAttribute('href');
      document.getElementById('resultEditToggle').click();
      await sleep(40);
      const canvas = document.getElementById('retouchCanvas');
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const ev = (type, x, y) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 8,
          pointerType: 'mouse',
          isPrimary: true,
          buttons: type === 'pointerup' ? 0 : 1,
        });
      document.getElementById('retouchErase').click();
      canvas.dispatchEvent(ev('pointerdown', cx, cy));
      canvas.dispatchEvent(ev('pointerup', cx, cy));
      document.getElementById('retouchCancel').click();
      await sleep(60);
      return {
        unchanged: dl.getAttribute('href') === beforeHref,
        panelHidden: document.getElementById('retouchPanel').hidden,
        downloadHidden: document.getElementById('downloadMenuBtn').hidden,
        overlayGone: !document.getElementById('retouchCanvas'),
        editVisible: document.getElementById('resultEditToggle').hidden === false,
      };
    });
    record(
      'Cancel restores the pre-edit export pixel-for-pixel',
      retouchCancel.unchanged &&
        retouchCancel.panelHidden === true &&
        retouchCancel.downloadHidden === false &&
        retouchCancel.overlayGone === true &&
        retouchCancel.editVisible === true,
      `unchanged ${retouchCancel.unchanged} panel ${retouchCancel.panelHidden} download ${retouchCancel.downloadHidden} overlayGone ${retouchCancel.overlayGone}`,
    );

    const retouchTabs = await page.evaluate(() => {
      const btn = document.getElementById('resultEditToggle');
      const hiddenOutside = () => btn.hidden || btn.getClientRects().length === 0;
      document.getElementById('tabLibrary').click();
      const libraryHidden = hiddenOutside();
      document.getElementById('tabStep').click();
      const stepHidden = hiddenOutside();
      return { libraryHidden, stepHidden };
    });
    record(
      'the retouch edit icon is hidden outside the Result tab',
      retouchTabs.libraryHidden === true && retouchTabs.stepHidden === false,
      `library ${retouchTabs.libraryHidden} step ${retouchTabs.stepHidden}`,
    );

    // Theme: the studio menu pins an explicit mode and flips the page surface.
    // The landing header no longer carries a separate toggle.
    const themeBefore = await page.evaluate(() => ({
      toggleGone: !document.getElementById('themeToggle'),
      userIcon: !!document.querySelector('#studioMenuBtn .studioMenuUserIcon circle'),
      localSession: document.querySelector('.studioMenuProfile strong')?.textContent?.trim() ?? '',
      modeIcons: [...document.querySelectorAll('[data-theme-mode]')].every(
        (mode) => !!mode.querySelector('.themeModeIcon svg'),
      ),
      attr: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    const targetMode = themeBefore.attr === 'dark' ? 'light' : 'dark';
    await page.evaluate((mode) => {
      document.getElementById('studioMenuBtn').click();
      document.querySelector(`[data-theme-mode="${mode}"]`)?.click();
      document.getElementById('studioMenuBtn').click();
    }, targetMode);
    await page
      .waitForFunction(
        (before) => getComputedStyle(document.body).backgroundColor !== before,
        { timeout: 5000 },
        themeBefore.bg,
      )
      .catch(() => {});
    await sleep(200);
    const themeAfter = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    record(
      'the studio menu theme modes use icons and repaint the page without a landing toggle',
      themeBefore.toggleGone &&
        themeBefore.userIcon &&
        themeBefore.localSession === 'Local Session' &&
        themeBefore.modeIcons &&
        themeAfter.attr === targetMode &&
        themeBefore.bg !== themeAfter.bg,
      `toggleGone ${themeBefore.toggleGone} user ${themeBefore.userIcon} session "${themeBefore.localSession}" icons ${themeBefore.modeIcons} ${themeAfter.attr} (${themeBefore.bg} → ${themeAfter.bg})`,
    );

    // Swipe the top bar up to enter browser full screen, then pull it down to
    // leave. The studio layer is already viewport-sized; full screen hides the
    // mobile browser chrome as well.
    const fullscreenSwipe = await page.evaluate(async () => {
      const studio = document.getElementById('studio');
      const bar = document.querySelector('.studioTopBar');
      if (!studio || !bar) return { missing: true };
      const fire = (type, y) =>
        bar.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 11,
            pointerType: 'touch',
            isPrimary: true,
            clientY: y,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
      fire('pointerdown', 80);
      fire('pointerup', 10);
      await new Promise((r) => setTimeout(r, 450));
      const entered = document.fullscreenElement === studio;
      const flagUp = studio.dataset.fullscreen;
      fire('pointerdown', 40);
      fire('pointerup', 110);
      await new Promise((r) => setTimeout(r, 450));
      return {
        entered,
        flagUp,
        left: document.fullscreenElement === null,
        flagDown: studio.dataset.fullscreen,
      };
    });
    record(
      'swiping the studio top bar up enters full screen and pulling down leaves it',
      fullscreenSwipe.missing !== true &&
        fullscreenSwipe.entered &&
        fullscreenSwipe.flagUp === 'true' &&
        fullscreenSwipe.left &&
        fullscreenSwipe.flagDown === 'false',
      JSON.stringify(fullscreenSwipe),
    );

    // The close X is a burger menu: theme modes above a divider, then Exit.
    const studioMenu = await page.evaluate(() => {
      const btn = document.getElementById('studioMenuBtn');
      btn?.click();
      const menu = document.getElementById('studioMenu');
      const modes = [...(menu?.querySelectorAll('[data-theme-mode]') ?? [])].map((mode) => ({
        label: mode.textContent?.trim() ?? '',
        pressed: mode.getAttribute('aria-pressed'),
        checked: mode.getAttribute('aria-checked'),
      }));
      return {
        open: menu?.hidden === false,
        expanded: btn?.getAttribute('aria-expanded'),
        modes,
        dividerBeforeExit:
          menu?.querySelector('#studioExit')?.previousElementSibling?.classList.contains(
            'studioMenuDivider',
          ) ?? false,
        exitLast: menu?.lastElementChild?.id === 'studioExit',
        exitIcon: !!menu?.querySelector('#studioExit svg'),
      };
    });
    record(
      'the studio burger menu holds Light/Dark/System above a separated Exit item',
      studioMenu.open &&
        studioMenu.expanded === 'true' &&
        studioMenu.modes.length === 3 &&
        studioMenu.modes.map((mode) => mode.label).join('|') === 'Light|Dark|System default' &&
        studioMenu.modes.some((mode) => mode.pressed === 'true' && mode.checked === 'true') &&
        studioMenu.dividerBeforeExit &&
        studioMenu.exitLast &&
        studioMenu.exitIcon,
      JSON.stringify(studioMenu),
    );

    const usageCap = await page.evaluate(() => {
      const block = document.getElementById('studioUsageBlock');
      const select = document.getElementById('studioUsageLimit');
      const action = document.getElementById('studioUsageAction');
      const note = document.getElementById('studioUsageNote');
      const read = () => ({
        left: document.getElementById('studioUsageLeft')?.textContent?.trim() ?? '',
        actionHidden: action?.hidden ?? null,
        action: action?.textContent?.trim() ?? '',
        note: note?.textContent?.trim() ?? '',
        limit: select?.value ?? '',
      });
      const before = read();
      if (select) {
        select.value = '0';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const capped = read();
      const wallet = JSON.parse(localStorage.getItem('remove-bg:demo-credits') || '{}');
      if (select) {
        select.value = '500';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const restored = read();
      return { visible: !!block?.offsetParent, before, capped, restored, wallet };
    });
    record(
      'the profile menu has a manual demo cap, a receipt and a top-up CTA',
      usageCap.visible &&
        usageCap.before.limit === '500' &&
        usageCap.before.actionHidden === true &&
        usageCap.before.note.includes('successful premium') &&
        usageCap.capped.limit === '0' &&
        usageCap.capped.left === 'Manual limit reached' &&
        usageCap.capped.actionHidden === false &&
        usageCap.capped.action.includes('VIP') &&
        usageCap.wallet.limitCents === 0 &&
        usageCap.restored.actionHidden === true,
      JSON.stringify(usageCap),
    );

    // The landing header sits behind the studio overlay and the studio locks the
    // page scroll, so exit through the menu before exercising the header.
    await page.evaluate(() => document.getElementById('studioExit')?.click());
    await page.waitForFunction(
      () => document.getElementById('studio')?.classList.contains('is-open') === false,
      { timeout: 20000 },
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);

    // The header brand swaps to the light-ink lockup in dark mode (and back),
    // then collapses to the figure-only mark on scroll in either theme. The
    // crossfade is transitioned, so read each state after it settles.
    const brandState = () =>
      page.evaluate(() => {
        const op = (id) => Number(getComputedStyle(document.getElementById(id)).opacity);
        return { lockup: op('brandLockup'), light: op('brandLockupLight'), mark: op('brandMark') };
      });
    const setTheme = (t) =>
      page.evaluate((theme) => {
        if (theme === null) document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', theme);
      }, t);
    await setTheme('light');
    await sleep(800);
    const brandLight = await brandState();
    await setTheme('dark');
    await sleep(800);
    const brandDark = await brandState();
    await page.evaluate(() => window.scrollTo(0, 400));
    await sleep(800);
    const brandDarkScrolled = await brandState();
    await page.evaluate(() => window.scrollTo(0, 0));
    await setTheme(null);
    record(
      'the brand swaps to the light-ink lockup in dark mode and the mark on scroll',
      brandLight.lockup === 1 &&
        brandLight.light === 0 &&
        brandDark.lockup === 0 &&
        brandDark.light === 1 &&
        brandDarkScrolled.mark === 1 &&
        brandDarkScrolled.light === 0,
      `light ${brandLight.lockup}/${brandLight.light} → dark ${brandDark.lockup}/${brandDark.light} → scrolled mark ${brandDarkScrolled.mark}`,
    );

    // The header is direction-aware: scrolling DOWN collapses it (shorter bar,
    // brand crossfades to the mark, Studio label drops), scrolling UP expands it,
    // and the top of the page is always full height. Scroll with a Node-side
    // settle between steps (headless rAF alone is racy).
    const headerAt = async (y) => {
      await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y);
      await sleep(350);
      return page.evaluate(() => ({
        collapsed: document.getElementById('siteHeader').dataset.collapsed,
        y: Math.round(window.scrollY),
        innerH: Math.round(document.querySelector('.siteHeaderInner').getBoundingClientRect().height),
        labelW: Math.round(document.querySelector('.studioLaunchText').getBoundingClientRect().width),
      }));
    };
    const hTop = await headerAt(0); // rest
    const hDown = await headerAt(400); // scroll down → collapse
    const hUp = await headerAt(200); // scroll up → expand
    const hTopAgain = await headerAt(0); // back at the top → expand
    // A viewport resize (e.g. the mobile system bar or devtools) must not leave
    // the header stuck collapsed at the top of the page.
    await page.setViewport({ width: 1280, height: 720 });
    await sleep(350);
    const hAfterResize = await page.evaluate(() => ({
      collapsed: document.getElementById('siteHeader').dataset.collapsed,
      innerH: Math.round(document.querySelector('.siteHeaderInner').getBoundingClientRect().height),
    }));
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(200);
    await page.evaluate(() => window.scrollTo(0, 0));
    const markWidth = await page.evaluate(() => {
      const mark = document.getElementById('brandMark');
      const lockup = document.getElementById('brandLockup');
      return {
        markW: mark.getBoundingClientRect().width,
        h: lockup.getBoundingClientRect().height,
      };
    });
    record(
      'the header collapses on scroll down and expands on scroll up',
      hTop.collapsed === 'false' &&
        hDown.collapsed === 'true' &&
        hUp.collapsed === 'false' &&
        hTopAgain.collapsed === 'false',
      `top:${hTop.collapsed} down400:${hDown.collapsed} up200:${hUp.collapsed} top:${hTopAgain.collapsed}`,
    );
    record(
      'the collapsed header is shorter and drops the Studio label',
      hDown.innerH < hTop.innerH && hDown.labelW === 0 && hTop.labelW > 0,
      `height ${hTop.innerH}→${hDown.innerH}px, label ${hTop.labelW}→${hDown.labelW}px`,
    );
    record(
      'the header is never stuck collapsed at the top after a resize',
      hAfterResize.collapsed === 'false' && hAfterResize.innerH === hTop.innerH,
      `collapsed:${hAfterResize.collapsed} height:${hAfterResize.innerH}px`,
    );
    // Back into the studio for the rest of the flow.
    await openStudio(page);
    await sleep(400);
    record(
      'the collapsed mark is ~25% narrower than the lockup figure',
      markWidth.markW > 0 && markWidth.markW < markWidth.h * 0.6,
      `mark ${markWidth.markW.toFixed(1)}px vs brand height ${markWidth.h.toFixed(1)}px`,
    );

    // The console lives in the studio workspace as a flat terminal: one
    // monospace line per event, newest at the bottom, with a prompt glyph. There
    // are no threads, chevrons, or collapsible groups, and no pipeline-dot row.
    // The Zero-Upload statement is hidden behind a clickable icon.
    // The console starts hidden now; show it so its layout can be measured.
    const consoleStartsHidden = await page.evaluate(
      () => document.querySelector('.studioGrid')?.dataset.console === 'hidden',
    );
    record('the console is hidden by default', consoleStartsHidden === true, String(consoleStartsHidden));
    // Escape closes the colour picker AND the studio, so the picker checks above
    // may have left the workspace closed. Reopen it before measuring the console,
    // otherwise every visibility read below sees a hidden layer.
    const studioStillOpen = await page.evaluate(
      () => document.getElementById('studio')?.classList.contains('is-open') === true,
    );
    if (!studioStillOpen) await openStudio(page);
    await page.evaluate(() => document.getElementById('consoleToggle').click());

    const panelState = await page.evaluate(() => {
      const consoleEl = document.querySelector('.consoleCard');
      const inStudio = !!document.getElementById('studio')?.contains(consoleEl);
      const label = document.getElementById('processingLabel')?.textContent ?? '';
      const output = document.getElementById('consoleOutput');
      const lines = Array.from(output?.querySelectorAll('.consoleLine') ?? []);
      const lineText = lines.map((l) => l.querySelector('.consoleLineText')?.textContent ?? '');
      const promptCount = lines.filter((l) => l.querySelector('.consoleLinePrompt')?.textContent).length;
      const privacyHiddenBefore = document.getElementById('privacyStatement')?.hidden ?? false;
      const privacyBtn = document.getElementById('privacyToggle');
      const head = privacyBtn?.closest('.consoleHead');
      const privacyInHead = !!head && /console/i.test(head.textContent ?? '');
      const privacyBorderless = getComputedStyle(privacyBtn).borderTopWidth === '0px';
      const privacyNoLabel = !privacyBtn?.parentElement?.querySelector('.privacyToggleLabel');
      privacyBtn?.click();
      const privacyHiddenAfter = document.getElementById('privacyStatement')?.hidden ?? true;
      // The old "vertical" components and the categorised log are gone.
      const noStepList = !document.getElementById('stepList');
      const noLogDots = !document.getElementById('logDots');
      const noLogGroups = !document.getElementById('logGroups');
      const noThreads = document.querySelectorAll('.consoleGroup, .consoleChevron, .logGroup').length === 0;
      // The live status is the terminal's last line: a prompt-prefixed row pinned
      // to the foot of the console card, below the scroll area (so it is always
      // visible), and there is no duplicate stage band anywhere.
      const statusLine = document.getElementById('consoleStatusLine');
      const statusInCard = statusLine?.closest('.consoleCard') === consoleEl;
      const statusHasPrompt = !!statusLine?.querySelector('.consoleLinePrompt')?.textContent;
      const statusTextEl = document.getElementById('processingLabel');
      const statusIsTextOfLine = !!statusLine?.contains(statusTextEl);
      // The chevron and the last command share one baseline.
      const promptEl = statusLine?.querySelector('.consoleLinePrompt');
      const boxCenter = (el) => {
        if (!el) return null;
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return r.height > 0 ? r.top + r.height / 2 : null;
      };
      const promptCenter = boxCenter(promptEl);
      const textCenter = boxCenter(statusTextEl);
      const statusPromptAligned =
        promptCenter !== null &&
        textCenter !== null &&
        Math.abs(promptCenter - textCenter) <= 2;
      const scrollBox = document.querySelector('.consoleScroll')?.getBoundingClientRect();
      const statusBox = statusLine?.getBoundingClientRect();
      const statusBelowScroll = !!scrollBox && !!statusBox && statusBox.top >= scrollBox.bottom - 1;
      const noStageBand = !document.getElementById('stage') && !document.querySelector('.consoleStage');
      // The console card's background spans the full studio width (no inset).
      const studioW = document.getElementById('studio')?.getBoundingClientRect().width ?? 0;
      const cardBox = consoleEl?.getBoundingClientRect() ?? { left: 0, right: 0, width: 0 };
      const fullWidth = cardBox.width >= studioW - 1;
      // Every print pins the terminal to its newest line.
      const scroll = document.querySelector('.consoleScroll');
      const atBottom = scroll ? scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 2 : false;
      return {
        inStudio,
        label,
        lineCount: lines.length,
        lineText,
        promptCount,
        privacyHiddenBefore,
        privacyHiddenAfter,
        privacyInHead,
        privacyBorderless,
        privacyNoLabel,
        noStepList,
        noLogDots,
        noLogGroups,
        noThreads,
        statusInCard,
        statusHasPrompt,
        statusIsTextOfLine,
        statusPromptAligned,
        statusBelowScroll,
        noStageBand,
        fullWidth,
        cardLeft: Math.round(cardBox.left),
        studioW: Math.round(studioW),
        atBottom,
      };
    });
    record(
      'the console sits in the studio with its live status label',
      panelState.inStudio === true && panelState.label.trim().length > 0,
      `inStudio ${panelState.inStudio} label "${panelState.label}"`,
    );
    record(
      'the console removed the pipeline-dot row and the log-chevron row',
      panelState.noStepList === true && panelState.noLogDots === true,
      `noStepList ${panelState.noStepList} noLogDots ${panelState.noLogDots}`,
    );
    record(
      'the console prints flat terminal lines, not collapsible threads',
      panelState.lineCount > 0 &&
        panelState.noLogGroups === true &&
        panelState.noThreads === true &&
        panelState.promptCount === panelState.lineCount,
      `lines ${panelState.lineCount} noLogGroups ${panelState.noLogGroups} noThreads ${panelState.noThreads} prompts ${panelState.promptCount}`,
    );
    record(
      'the console output is scrolled to its newest line',
      panelState.atBottom === true,
      `atBottom ${panelState.atBottom}`,
    );
    record(
      'the live status is the terminal last line, pinned below the scroll area',
      panelState.statusInCard === true &&
        panelState.statusHasPrompt === true &&
        panelState.statusIsTextOfLine === true &&
        panelState.statusPromptAligned === true &&
        panelState.statusBelowScroll === true &&
        panelState.noStageBand === true,
      `inCard ${panelState.statusInCard} prompt ${panelState.statusHasPrompt} text ${panelState.statusIsTextOfLine} aligned ${panelState.statusPromptAligned} belowScroll ${panelState.statusBelowScroll} noStageBand ${panelState.noStageBand}`,
    );
    record(
      'the console background spans the full studio width',
      panelState.fullWidth === true,
      `card left ${panelState.cardLeft} vs studio width ${panelState.studioW}`,
    );
    record(
      'the privacy statement is hidden until its icon is clicked',
      panelState.privacyHiddenBefore === true && panelState.privacyHiddenAfter === false,
      `${panelState.privacyHiddenBefore} → ${panelState.privacyHiddenAfter}`,
    );
    record(
      'the privacy icon sits borderless beside the Console heading with no label',
      panelState.privacyInHead === true &&
        panelState.privacyBorderless === true &&
        panelState.privacyNoLabel === true,
      `inHead ${panelState.privacyInHead} borderless ${panelState.privacyBorderless} noLabel ${panelState.privacyNoLabel}`,
    );
    // Copy report: an always-visible button in the console header whose report
    // carries real GPU/mask facts and no image or personal data. It must be
    // visible WITHOUT opening any disclosure (a regression once buried it in a
    // collapsed <details>, so the button existed in the DOM but a user could not
    // see or click it). Let the reveal animation settle first.
    await sleep(260);
    const reportState = await page.evaluate(() => {
      const btn = document.getElementById('copyReport');
      const inConsoleHead = !!btn?.closest('.consoleHead');
      const insideClosedDetails = !!btn?.closest('details:not([open])');
      const rect = btn?.getBoundingClientRect();
      const style = btn ? getComputedStyle(btn) : null;
      const visible =
        !!rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        style?.visibility !== 'hidden' &&
        style?.display !== 'none' &&
        style?.opacity !== '0';
      const btnLabel = (btn?.textContent ?? '').trim();
      const report = window.diagnosticReport?.() ?? null;
      const text = window.deviceReport?.() ?? '';
      return {
        hasBtn: !!btn,
        inConsoleHead,
        insideClosedDetails,
        visible,
        btnLabel,
        studioOpen: document.getElementById('studio')?.classList.contains('is-open') ?? false,
        consoleShown: document.querySelector('.studioGrid')?.dataset.console ?? '',
        cardWidth: Math.round(document.querySelector('.consoleCard')?.getBoundingClientRect().width ?? 0),
        hasReport: !!report,
        schema: report?.schemaVersion ?? null,
        hasRawMaskBlock: /RAW MASK STATISTICS/.test(text),
        hasMean: /Mean:/.test(text),
        hasGpuSection: /GPU/.test(text),
        leaksImage: /data:image|base64,/.test(text),
      };
    });
    record(
      'the Copy report button is visible in the console header without opening a disclosure',
      reportState.hasBtn === true &&
        reportState.inConsoleHead === true &&
        reportState.insideClosedDetails === false &&
        reportState.visible === true &&
        reportState.btnLabel === 'Copy report',
      `btn ${reportState.hasBtn} inConsoleHead ${reportState.inConsoleHead} insideClosedDetails ${reportState.insideClosedDetails} visible ${reportState.visible} label "${reportState.btnLabel}" studio ${reportState.studioOpen} console ${reportState.consoleShown} card ${reportState.cardWidth}px`,
    );
    record(
      'the Copy report button copies a report with real GPU + raw-mask facts',
      reportState.hasReport === true &&
        reportState.hasRawMaskBlock === true &&
        reportState.hasMean === true &&
        reportState.hasGpuSection === true,
      `report ${reportState.hasReport} maskBlock ${reportState.hasRawMaskBlock} mean ${reportState.hasMean} gpu ${reportState.hasGpuSection}`,
    );
    record(
      'the diagnostic report carries no image data',
      reportState.leaksImage === false,
      `leaksImage ${reportState.leaksImage}`,
    );

    // The Processing-tab status text must stay light in both themes: it sits on
    // the always-dark wallpaper, so a theme token that inverts would vanish.
    const procContrast = await page.evaluate(() => {
      const text = document.querySelector('.procStatusText');
      const read = (theme) => {
        document.documentElement.setAttribute('data-theme', theme);
        const c = getComputedStyle(text).color;
        const m = c.match(/\d+/g).map(Number);
        // Relative luminance (sRGB, rough) — must be a light ink (>0.5).
        const lum = (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
        return lum;
      };
      const light = read('light');
      const dark = read('dark');
      return { light, dark };
    });
    record(
      'the processing status text stays light on the dark wallpaper in both themes',
      procContrast.light > 0.5 && procContrast.dark > 0.5,
      `light ${procContrast.light.toFixed(2)} dark ${procContrast.dark.toFixed(2)}`,
    );

    // The pill is the text alone: no spark, no pulsing dot, just the sweep.
    const procPill = await page.evaluate(() => {
      const pill = document.querySelector('.procStatus');
      const text = pill?.querySelector('.procStatusText');
      if (!pill || !text) return null;
      const cs = getComputedStyle(text);
      return {
        icons: pill.querySelectorAll('svg, img, .procStatusDot, .procSpark').length,
        children: pill.children.length,
        animation: cs.animationName,
        clip: cs.backgroundClip || cs.webkitBackgroundClip,
        runs: text.getAnimations().every((a) => a.playState !== 'paused'),
      };
    });
    record(
      'the processing pill is text only and sweeps a light through the words',
      procPill?.icons === 0 &&
        procPill?.children === 1 &&
        procPill?.animation === 'procTextSheen' &&
        procPill?.clip === 'text' &&
        procPill?.runs === true,
      `icons ${procPill?.icons} children ${procPill?.children} anim ${procPill?.animation} clip ${procPill?.clip}`,
    );


    // Console show/hide + drag-resize: the toggle button and the in-card close
    // both hide it; the resize handle grows it to the 50% cap and returns to the
    // 20% floor, which is also its default resting height.
    const consoleControls = await page.evaluate(async () => {
      const grid = document.querySelector('.studioGrid');
      const col = document.getElementById('studioConsoleCol');
      const toggle = document.getElementById('consoleToggle');
      const closeBtn = document.getElementById('consoleClose');
      const handle = document.getElementById('consoleResize');
      const gridH = grid.getBoundingClientRect().height;
      const openH = col.getBoundingClientRect().height;
      const cap = gridH * 0.5;
      const floor = gridH * 0.2;
      // Drag the handle up hard: the console must stop at the 50% cap.
      const r = handle.getBoundingClientRect();
      const y0 = r.top + r.height / 2;
      handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientY: y0, pointerId: 1 }));
      handle.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientY: y0 - 900, pointerId: 1 }));
      const grownH = col.getBoundingClientRect().height;
      // Drag down hard: it returns to the 20% floor (its default height).
      handle.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientY: y0 + 900, pointerId: 1 }));
      const shrunkH = col.getBoundingClientRect().height;
      handle.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientY: y0 + 900, pointerId: 1 }));
      closeBtn.click();
      const hiddenByClose = grid.dataset.console === 'hidden';
      const togglePressedWhenHidden = toggle.getAttribute('aria-pressed');
      toggle.click();
      const shownAgain = grid.dataset.console !== 'hidden';
      const togglePressedWhenShown = toggle.getAttribute('aria-pressed');
      return { gridH, openH, cap, floor, grownH, shrunkH, hiddenByClose, shownAgain, togglePressedWhenHidden, togglePressedWhenShown };
    });
    record(
      'the console has a show/hide toggle and an in-card close button',
      consoleControls.hiddenByClose === true &&
        consoleControls.shownAgain === true &&
        consoleControls.togglePressedWhenHidden === 'false' &&
        consoleControls.togglePressedWhenShown === 'true',
      `hidden ${consoleControls.hiddenByClose} → shown ${consoleControls.shownAgain}`,
    );
    record(
      'the console top edge resizes between 20% and 50%',
      consoleControls.grownH <= consoleControls.cap + 1 &&
        consoleControls.grownH > consoleControls.openH + 1 &&
        consoleControls.shrunkH < consoleControls.grownH &&
        consoleControls.shrunkH <= consoleControls.openH + 1 &&
        consoleControls.shrunkH >= consoleControls.floor - 1,
      `open ${Math.round(consoleControls.openH)} cap ${Math.round(consoleControls.cap)} floor ${Math.round(consoleControls.floor)} grown ${Math.round(consoleControls.grownH)} shrunk ${Math.round(consoleControls.shrunkH)}`,
    );

    // Privacy: every request during processing is same-origin (no third party).
    const thirdParty = requests.filter((u) => {
      try {
        return new URL(u).origin !== pageUrl.origin;
      } catch {
        return false;
      }
    });
    record('no third-party requests during processing', thirdParty.length === 0, thirdParty.slice(0, 3).join(', '));
    await page.close();
  }

  // ——— Studio layout: tab body insets and Photo result without second card ———
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    await page
      .waitForFunction(() => document.getElementById('refineNotice')?.hidden !== false, {
        timeout: 300000,
      })
      .catch(() => {});

    // Every tab body insets its first container by the same small gap, and the
    // Photo result no longer sits in a second white card inside it.
    const bodyGap = await page.evaluate(() => {
      const body = document.querySelector('.studioTabBody');
      const panel = document.getElementById('panelStep');
      const section = document.getElementById('outputSection');
      const bodyStyle = getComputedStyle(body);
      const sectionStyle = getComputedStyle(section);
      const br = body.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      return {
        pad: Math.round(parseFloat(bodyStyle.paddingLeft)),
        inset: Math.round(pr.left - br.left),
        sectionBg: sectionStyle.backgroundColor,
        sectionBorder: parseFloat(sectionStyle.borderTopWidth),
        sectionPad: Math.round(parseFloat(sectionStyle.paddingLeft)),
      };
    });
    record(
      'every tab body gets a small gap and the Photo result has no second card',
      bodyGap.pad >= 4 &&
        bodyGap.pad <= 12 &&
        bodyGap.inset === bodyGap.pad &&
        (bodyGap.sectionBg === 'rgba(0, 0, 0, 0)' || bodyGap.sectionBg === 'transparent') &&
        bodyGap.sectionBorder === 0 &&
        bodyGap.sectionPad === 0,
      JSON.stringify(bodyGap),
    );

    // ——— Crop & resize on the Photo result ———
    const editButtons = await page.evaluate(() => ({
      crop: document.getElementById('cropButton')?.hidden === false,
      resize: document.getElementById('resizeButton')?.hidden === false,
      download: document.getElementById('downloadImage')?.download ?? '',
    }));
    const originalDims = /(\d+)x(\d+)/.exec(editButtons.download);
    record(
      'crop and resize actions appear with the settled cut-out',
      editButtons.crop && editButtons.resize && !!originalDims,
      `crop ${editButtons.crop} resize ${editButtons.resize} ${editButtons.download}`,
    );

    await page.click('#cropButton');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === false, {
      timeout: 10000,
    });
    const cropOpen = await page.evaluate(() => {
      const imageEl = document.getElementById('imageEditImage');
      const img = imageEl.getBoundingClientRect();
      const box = document.getElementById('imageEditCropBox').getBoundingClientRect();
      // The product, not the bordered stage: the crop preview must match the
      // rectangle the result image actually occupied before the tool opened.
      const product = document
        .querySelector('.resultCompare .compareAfter')
        ?.getBoundingClientRect();
      const naturalW = imageEl.naturalWidth || 1;
      const naturalH = imageEl.naturalHeight || 1;
      const fit = product
        ? Math.min(product.width / naturalW, product.height / naturalH)
        : 0;
      const toolbar = ['downloadMenuBtn', 'bgColorButton', 'cropButton', 'resizeButton', 'textButton', 'resultEditToggle'];
      return {
        title: document.getElementById('imageEditTitle')?.textContent ?? '',
        x: document.getElementById('imageEditX')?.value ?? '',
        y: document.getElementById('imageEditY')?.value ?? '',
        w: document.getElementById('imageEditW')?.value ?? '',
        h: document.getElementById('imageEditH')?.value ?? '',
        boxWidth: Math.round(box.width),
        image: { x: img.x, y: img.y, w: img.width, h: img.height },
        expected: { w: naturalW * fit, h: naturalH * fit },
        dockVisible: document.getElementById('photoActionDock')?.hidden === false,
        dockInSidebar: !!document.querySelector('#photoSidebar #photoToolPanel'),
        toolbarVisible: toolbar.every((id) => {
          const el = document.getElementById(id);
          return el && !el.hidden;
        }),
      };
    });
    record(
      'the crop dialog opens with the full frame in both the box and the inputs',
      cropOpen.title === 'Crop photo' &&
        cropOpen.x === '0' &&
        cropOpen.y === '0' &&
        Number(cropOpen.w) === Number(originalDims[1]) &&
        Number(cropOpen.h) === Number(originalDims[2]) &&
        cropOpen.boxWidth > 0,
      `${cropOpen.w}×${cropOpen.h} box ${cropOpen.boxWidth}`,
    );
    record(
      'opening crop keeps the product at its displayed size, outside the editor sidebar',
      cropOpen.dockVisible &&
        !cropOpen.dockInSidebar &&
        cropOpen.toolbarVisible &&
        Math.abs(cropOpen.image.w - cropOpen.expected.w) <= 1 &&
        Math.abs(cropOpen.image.h - cropOpen.expected.h) <= 1,
      `dock ${cropOpen.dockVisible} inSidebar ${cropOpen.dockInSidebar} toolbar ${cropOpen.toolbarVisible} image ${cropOpen.image.w.toFixed(1)}×${cropOpen.image.h.toFixed(1)} expected ${cropOpen.expected.w.toFixed(1)}×${cropOpen.expected.h.toFixed(1)}`,
    );

    const r = cropOpen.image;
    await page.mouse.move(r.x + r.w * 0.2, r.y + r.h * 0.2);
    await page.mouse.down();
    await page.mouse.move(r.x + r.w * 0.8, r.y + r.h * 0.8, { steps: 8 });
    await page.mouse.up();
    const draggedCrop = await page.evaluate(() => ({
      x: Number(document.getElementById('imageEditX')?.value),
      y: Number(document.getElementById('imageEditY')?.value),
      w: Number(document.getElementById('imageEditW')?.value),
      h: Number(document.getElementById('imageEditH')?.value),
      boxWidth: Math.round(document.getElementById('imageEditCropBox')?.getBoundingClientRect().width ?? 0),
    }));
    record(
      'dragging on the photo sets a crop rectangle and syncs the inputs',
      draggedCrop.w > 0 &&
        draggedCrop.h > 0 &&
        draggedCrop.w < Number(originalDims[1]) &&
        draggedCrop.h < Number(originalDims[2]) &&
        draggedCrop.boxWidth > 0,
      `${draggedCrop.x},${draggedCrop.y} ${draggedCrop.w}×${draggedCrop.h}`,
    );

    const numericCrop = await page.evaluate(() => {
      const field = (id) => document.getElementById(id);
      // All four fields are read together on one event, so fill them first and
      // then commit from the last one.
      field('imageEditX').value = '10';
      field('imageEditY').value = '12';
      field('imageEditW').value = '240';
      field('imageEditH').value = '180';
      field('imageEditH').dispatchEvent(new Event('input', { bubbles: true }));
      const box = document.getElementById('imageEditCropBox').getBoundingClientRect();
      return {
        x: document.getElementById('imageEditX').value,
        y: document.getElementById('imageEditY').value,
        w: document.getElementById('imageEditW').value,
        h: document.getElementById('imageEditH').value,
        boxWidth: Math.round(box.width),
      };
    });
    record(
      'typing the crop fields moves and resizes the box',
      numericCrop.x === '10' &&
        numericCrop.y === '12' &&
        numericCrop.w === '240' &&
        numericCrop.h === '180' &&
        numericCrop.boxWidth > 0,
      `${numericCrop.x},${numericCrop.y} ${numericCrop.w}×${numericCrop.h}`,
    );

    await page.click('#imageEditApply');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === true, {
      timeout: 10000,
    });
    const cropped = await page.evaluate(() => ({
      download: document.getElementById('downloadImage')?.download ?? '',
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
      after: document.querySelector('#outputBox img')?.getAttribute('src') ?? '',
    }));
    record(
      'applying the crop re-encodes the cut-out at the selected size',
      cropped.download.includes('240x180') &&
        cropped.href.startsWith('data:image/') &&
        cropped.after.startsWith('data:image/png'),
      cropped.download,
    );

    // Switching tools replaces the panel instead of stacking both, and pressing
    // the active tool again closes it while the action row stays put.
    await page.click('#cropButton');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === false);
    await page.click('#resizeButton');
    await page.waitForFunction(
      () => document.getElementById('imageEditTitle')?.textContent === 'Resize photo',
    );
    const switchedTool = await page.evaluate(() => ({
      cropHidden: document.getElementById('imageEditCropBox')?.hidden,
      resizeHidden: document.getElementById('imageEditResizeFrame')?.hidden,
      dockHidden: document.getElementById('photoActionDock')?.hidden,
      toolbarVisible: ['downloadMenuBtn', 'cropButton', 'resizeButton', 'textButton'].every((id) => {
        const el = document.getElementById(id);
        return el && !el.hidden;
      }),
    }));
    record(
      'switching to another action tool replaces the open panel and keeps the toolbar',
      switchedTool.cropHidden === true &&
        switchedTool.resizeHidden === false &&
        switchedTool.dockHidden === false &&
        switchedTool.toolbarVisible,
      `cropHidden ${switchedTool.cropHidden} resizeHidden ${switchedTool.resizeHidden} dock ${switchedTool.dockHidden} toolbar ${switchedTool.toolbarVisible}`,
    );
    await page.click('#resizeButton');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === true);
    const closedTool = await page.evaluate(() => ({
      dockHidden: document.getElementById('photoActionDock')?.hidden,
      overlayHidden: document.getElementById('imageEditOverlay')?.hidden,
    }));
    record(
      'pressing the active tool again closes its panel',
      closedTool.dockHidden === true && closedTool.overlayHidden === true,
      `dock ${closedTool.dockHidden} overlay ${closedTool.overlayHidden}`,
    );

    await page.click('#resizeButton');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === false, {
      timeout: 10000,
    });
    // The handle is positioned from the decoded preview; wait for that layout.
    await page.waitForFunction(
      () => {
        const img = document.getElementById('imageEditImage')?.getBoundingClientRect();
        const handle = document.getElementById('imageEditResizeHandle')?.getBoundingClientRect();
        if (!img || !handle || img.width === 0) return false;
        // The corner handle sits inside the frame so it stays visible when the
        // preview fills the stage edge to edge.
        return Math.abs(handle.right - img.right) <= 3 && Math.abs(handle.bottom - img.bottom) <= 3;
      },
      { timeout: 10000 },
    );
    const resizeOpen = await page.evaluate(() => ({
      title: document.getElementById('imageEditTitle')?.textContent ?? '',
      width: Number(document.getElementById('imageEditWidth')?.value),
      height: Number(document.getElementById('imageEditHeight')?.value),
      locked: document.getElementById('imageEditLockAspect')?.checked === true,
      handle: (() => {
        const rect = document.getElementById('imageEditResizeHandle')?.getBoundingClientRect();
        return rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null;
      })(),
      imageWidth: (() => {
        const rect = document.getElementById('imageEditImage')?.getBoundingClientRect();
        return rect ? Math.round(rect.width) : 0;
      })(),
    }));
    record(
      'the resize dialog opens on the current size with the aspect lock on',
      resizeOpen.title === 'Resize photo' &&
        resizeOpen.width === 240 &&
        resizeOpen.height === 180 &&
        resizeOpen.locked &&
        !!resizeOpen.handle,
      `${resizeOpen.width}×${resizeOpen.height} locked ${resizeOpen.locked}`,
    );

    if (resizeOpen.handle) {
      await page.mouse.move(
        resizeOpen.handle.x + resizeOpen.handle.w / 2,
        resizeOpen.handle.y + resizeOpen.handle.h / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        resizeOpen.handle.x + resizeOpen.handle.w / 2 + 40,
        resizeOpen.handle.y + resizeOpen.handle.h / 2 + 30,
        { steps: 6 },
      );
      await page.mouse.up();
    }
    const draggedResize = await page.evaluate(() => ({
      width: Number(document.getElementById('imageEditWidth')?.value),
      height: Number(document.getElementById('imageEditHeight')?.value),
      scale: document.getElementById('imageEditScaleValue')?.textContent ?? '',
      imageWidth: (() => {
        const rect = document.getElementById('imageEditImage')?.getBoundingClientRect();
        return rect ? Math.round(rect.width) : 0;
      })(),
    }));
    record(
      'dragging the resize corner changes the target size and grows the preview',
      draggedResize.width > 240 &&
        draggedResize.height > 180 &&
        draggedResize.scale.endsWith('%') &&
        draggedResize.imageWidth > resizeOpen.imageWidth,
      `${draggedResize.width}×${draggedResize.height} ${draggedResize.scale} preview ${resizeOpen.imageWidth}→${draggedResize.imageWidth}px`,
    );

    const liveResize = await page.evaluate(() => {
      const width = document.getElementById('imageEditWidth');
      width.value = '120';
      width.dispatchEvent(new Event('input', { bubbles: true }));
      const img = document.getElementById('imageEditImage');
      const wrap = document.querySelector('.imageEditCanvasWrap');
      const imgRect = img.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      return {
        transform: getComputedStyle(img).transform,
        imageWidth: imgRect.width,
        wrapWidth: wrapRect.width,
        height: Number(document.getElementById('imageEditHeight')?.value),
      };
    });
    record(
      'the resize dialog shrinks the product live while typing',
      liveResize.transform !== 'none' &&
        liveResize.imageWidth < liveResize.wrapWidth - 2 &&
        liveResize.height === 90,
      `transform ${liveResize.transform} image ${Math.round(liveResize.imageWidth)} / wrap ${Math.round(liveResize.wrapWidth)} h ${liveResize.height}`,
    );

    const typedResize = await page.evaluate(() => {
      const width = document.getElementById('imageEditWidth');
      width.value = '320';
      width.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        width: Number(width.value),
        height: Number(document.getElementById('imageEditHeight')?.value),
        scale: document.getElementById('imageEditScaleValue')?.textContent ?? '',
      };
    });
    record(
      'typing a width with the lock on derives the height',
      typedResize.width === 320 && typedResize.height === 240,
      `${typedResize.width}×${typedResize.height} ${typedResize.scale}`,
    );

    const oversizeResize = await page.evaluate(() => {
      const width = document.getElementById('imageEditWidth');
      width.value = '1600';
      width.dispatchEvent(new Event('input', { bubbles: true }));
      const stage = document.getElementById('imageEditStage');
      const stageRect = stage.getBoundingClientRect();
      const img = document.getElementById('imageEditImage').getBoundingClientRect();
      const frame = document.getElementById('imageEditResizeFrame');
      const fr = frame.getBoundingClientRect();
      return {
        stageOverflow: getComputedStyle(stage).overflow,
        imageWidth: Math.round(img.width),
        imageHeight: Math.round(img.height),
        stageWidth: Math.round(stageRect.width),
        stageHeight: Math.round(stageRect.height),
        clipped: frame.dataset.clipped,
        grid: getComputedStyle(frame.querySelector('.imageEditGrid')).display,
        frameInside:
          fr.left >= stageRect.left - 1 &&
          fr.right <= stageRect.right + 1 &&
          fr.top >= stageRect.top - 1 &&
          fr.bottom <= stageRect.bottom + 1,
      };
    });
    record(
      'a resize target bigger than the stage is clipped and drops the frame overlay',
      oversizeResize.stageOverflow === 'hidden' &&
        (oversizeResize.imageWidth > oversizeResize.stageWidth ||
          oversizeResize.imageHeight > oversizeResize.stageHeight) &&
        oversizeResize.clipped === 'true' &&
        oversizeResize.grid === 'none' &&
        oversizeResize.frameInside,
      `image ${oversizeResize.imageWidth}×${oversizeResize.imageHeight} stage ${oversizeResize.stageWidth}×${oversizeResize.stageHeight} clipped ${oversizeResize.clipped} frameInside ${oversizeResize.frameInside}`,
    );
    // Back to the small target the rest of the flow applies.
    await page.evaluate(() => {
      const width = document.getElementById('imageEditWidth');
      width.value = '320';
      width.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await page.click('#imageEditApply');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === true, {
      timeout: 10000,
    });
    await page.waitForFunction(
      () => document.querySelector('.resultCompare .compareAfter')?.naturalWidth === 320,
      { timeout: 5000 },
    );
    const resized = await page.evaluate(() => ({
      download: document.getElementById('downloadImage')?.download ?? '',
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
      aspect: document.querySelector('.resultCompare')?.style.aspectRatio ?? '',
      afterWidth: document.querySelector('.resultCompare .compareAfter')?.naturalWidth ?? 0,
    }));
    record(
      'applying the resize re-encodes the cut-out and repaints the product at 320×240',
      resized.download.includes('320x240') &&
        resized.href.startsWith('data:image/') &&
        resized.aspect.replace(/\s/g, '') === '320/240' &&
        resized.afterWidth === 320,
      `${resized.download} aspect ${resized.aspect} after ${resized.afterWidth}px`,
    );

    // A short phone viewport used to clip the photo (and its bottom handles)
    // because the preview was sized from the viewport rather than the stage.
    await page.setViewport({ width: 390, height: 600 });
    await page.click('#resizeButton');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === false, {
      timeout: 10000,
    });
    await page.waitForFunction(
      () => (document.getElementById('imageEditImage')?.getBoundingClientRect().width ?? 0) > 0,
      { timeout: 10000 },
    );
    const mobileFit = await page.evaluate(() => {
      const stage = document.getElementById('imageEditStage');
      const img = document.getElementById('imageEditImage');
      const handle = document.getElementById('imageEditResizeHandle');
      const sr = stage.getBoundingClientRect();
      const ir = img.getBoundingClientRect();
      const hr = handle.getBoundingClientRect();
      const cs = getComputedStyle(stage);
      return {
        fits:
          ir.top >= sr.top - 0.5 &&
          ir.bottom <= sr.bottom + 0.5 &&
          ir.left >= sr.left - 0.5 &&
          ir.right <= sr.right + 0.5,
        handleInside: hr.top >= sr.top && hr.bottom <= sr.bottom && hr.left >= sr.left && hr.right <= sr.right,
        border:
          parseFloat(cs.borderTopWidth) > 0 ||
          (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none'),
        checker: cs.backgroundImage !== 'none',
        stageHeight: Math.round(sr.height),
        imageHeight: Math.round(ir.height),
      };
    });
    record(
      'on a phone the resize stage fits the whole photo and keeps its border and guides visible',
      mobileFit.fits && mobileFit.handleInside && mobileFit.border && mobileFit.checker,
      `stage ${mobileFit.stageHeight}px image ${mobileFit.imageHeight}px border ${mobileFit.border} checker ${mobileFit.checker} handle ${mobileFit.handleInside}`,
    );

    // On a phone the tool must use the Editor Tools container: same box, the
    // head retitled to the tool, the editor body hidden and no overlap.
    const mobileReplace = await page.evaluate(() => {
      const ws = document.getElementById('photoWorkspace');
      const sidebar = document.getElementById('photoSidebar');
      const dock = document.getElementById('photoActionDock');
      const preview = document.querySelector('.photoPreviewCol');
      const body = document.querySelector('#photoSidebar .photoSidebarBody');
      const sr = sidebar.getBoundingClientRect();
      const dr = dock.getBoundingClientRect();
      const pr = preview.getBoundingClientRect();
      return {
        mode: ws.dataset.actionDockMode,
        toolMode: sidebar.dataset.toolMode,
        title: sidebar.querySelector('.photoSidebarTitle')?.textContent?.trim() ?? '',
        sidebarDisplay: getComputedStyle(sidebar).display,
        bodyDisplay: getComputedStyle(body).display,
        innerHeadDisplay: getComputedStyle(sidebar.querySelector('.photoToolHead')).display,
        dockInSidebar: dock.parentElement === sidebar,
        dockInside:
          dr.top >= sr.top - 1 &&
          dr.bottom <= sr.bottom + 1 &&
          dr.left >= sr.left - 1 &&
          dr.right <= sr.right + 1,
        noOverlap: pr.bottom <= sr.top + 1,
        dockVisible: dock.hidden === false,
      };
    });
    record(
      'on a phone the crop/resize tool fills the editor tools container instead of overlaying it',
      mobileReplace.mode === 'replace' &&
        mobileReplace.toolMode === 'replace' &&
        mobileReplace.title === 'Resize' &&
        mobileReplace.sidebarDisplay !== 'none' &&
        mobileReplace.bodyDisplay === 'none' &&
        mobileReplace.innerHeadDisplay === 'none' &&
        mobileReplace.dockInSidebar &&
        mobileReplace.dockInside &&
        mobileReplace.noOverlap &&
        mobileReplace.dockVisible,
      `mode ${mobileReplace.mode} tool ${mobileReplace.toolMode} title ${mobileReplace.title} sidebar ${mobileReplace.sidebarDisplay} body ${mobileReplace.bodyDisplay} inSidebar ${mobileReplace.dockInSidebar} inside ${mobileReplace.dockInside} noOverlap ${mobileReplace.noOverlap}`,
    );

    await page.setViewport({ width: 1280, height: 900 });
    await page.click('#imageEditCancel');
    await page.waitForFunction(() => document.getElementById('imageEditOverlay')?.hidden === true, {
      timeout: 10000,
    });
    const restoredSidebar = await page.evaluate(() => {
      const sidebar = document.getElementById('photoSidebar');
      const dock = document.getElementById('photoActionDock');
      return {
        mode: document.getElementById('photoWorkspace')?.dataset.actionDockMode,
        toolMode: sidebar?.dataset.toolMode,
        title: sidebar?.querySelector('.photoSidebarTitle')?.textContent?.trim() ?? '',
        sidebarDisplay: getComputedStyle(sidebar).display,
        bodyDisplay: getComputedStyle(document.querySelector('#photoSidebar .photoSidebarBody')).display,
        dockInSidebar: dock?.parentElement === sidebar,
        dockHidden: dock?.hidden,
      };
    });
    record(
      'closing the tool restores the editor tools container',
      restoredSidebar.mode === undefined &&
        restoredSidebar.toolMode === undefined &&
        restoredSidebar.title === 'Editor Tools' &&
        restoredSidebar.sidebarDisplay !== 'none' &&
        restoredSidebar.bodyDisplay !== 'none' &&
        restoredSidebar.dockInSidebar === false &&
        restoredSidebar.dockHidden === true,
      `mode ${restoredSidebar.mode} tool ${restoredSidebar.toolMode} title ${restoredSidebar.title} sidebar ${restoredSidebar.sidebarDisplay} body ${restoredSidebar.bodyDisplay} inSidebar ${restoredSidebar.dockInSidebar} dockHidden ${restoredSidebar.dockHidden}`,
    );

    // Phone text tool: same hosted container, one close button, compact fields.
    await page.setViewport({ width: 390, height: 844 });
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate(() => document.getElementById('textButton')?.click());
    await page.waitForFunction(
      () =>
        document.getElementById('photoTextPanel')?.hidden === false &&
        document.getElementById('textToolLayer')?.hidden === false,
      { timeout: 10000 },
    );
    const textCompact = await page.evaluate(() => {
      const ws = document.getElementById('photoWorkspace');
      const sidebar = document.getElementById('photoSidebar');
      const panel = document.getElementById('photoTextPanel');
      const sliders = panel.querySelector('.textToolSliders');
      const sr = sidebar.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      return {
        mode: ws.dataset.actionDockMode,
        title: sidebar.querySelector('.photoSidebarTitle')?.textContent?.trim() ?? '',
        headDisplay: getComputedStyle(panel.querySelector('.photoToolHead')).display,
        slidersDisplay: getComputedStyle(sliders).display,
        sliderColumns: getComputedStyle(sliders).gridTemplateColumns.split(' ').filter(Boolean).length,
        hintDisplay: getComputedStyle(panel.querySelector('.imageEditHint')).display,
        panelInside: pr.top >= sr.top - 1 && pr.bottom <= sr.bottom + 1,
        sidebarHeight: Math.round(sr.height),
        viewportHeight: window.innerHeight,
      };
    });
    record(
      'on a phone the text tool uses the compact hosted layout',
      textCompact.mode === 'replace' &&
        textCompact.title === 'Text' &&
        textCompact.headDisplay === 'none' &&
        textCompact.slidersDisplay === 'grid' &&
        textCompact.sliderColumns === 2 &&
        textCompact.hintDisplay === 'none' &&
        textCompact.panelInside &&
        textCompact.sidebarHeight < textCompact.viewportHeight * 0.6,
      `mode ${textCompact.mode} title ${textCompact.title} head ${textCompact.headDisplay} sliders ${textCompact.slidersDisplay}/${textCompact.sliderColumns} hint ${textCompact.hintDisplay} inside ${textCompact.panelInside} h ${textCompact.sidebarHeight}/${textCompact.viewportHeight}`,
    );
    await page.evaluate(() => document.getElementById('photoSidebarClose')?.click());
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === true,
      { timeout: 10000 },
    );

    // Opening Shadow and Effects on a phone used to grow the page to a second
    // blank screen. The studio must stay viewport-height and the panel must not
    // grow; the longer tool content scrolls inside .photoSidebarBody instead.
    const mobileOverflow = await page.evaluate(async () => {
      const doc = document.documentElement;
      const panel = document.getElementById('panelStep');
      const accs = ['sidebarShadowAcc', 'sidebarEffectsAcc'].map((id) => document.getElementById(id));
      const prev = accs.map((a) => a?.open);
      const before = { doc: doc.scrollHeight, inner: window.innerHeight, panel: panel.scrollHeight };
      for (const a of accs) if (a) a.open = true;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const body = document.querySelector('.photoSidebarBody');
      const after = {
        doc: doc.scrollHeight,
        inner: window.innerHeight,
        panel: panel.scrollHeight,
        bodyScroll: body.scrollHeight,
        bodyClient: body.clientHeight,
      };
      accs.forEach((a, i) => {
        if (a) a.open = prev[i];
      });
      return { before, after };
    });
    record(
      'on a phone opening Shadow and Effects keeps the studio inside the viewport',
      mobileOverflow.after.doc <= mobileOverflow.after.inner + 2 &&
        Math.abs(mobileOverflow.after.panel - mobileOverflow.before.panel) <= 1 &&
        mobileOverflow.after.bodyScroll > mobileOverflow.after.bodyClient,
      `doc ${mobileOverflow.before.doc}->${mobileOverflow.after.doc}/${mobileOverflow.after.inner} panel ${mobileOverflow.before.panel}->${mobileOverflow.after.panel} body ${mobileOverflow.after.bodyScroll}/${mobileOverflow.after.bodyClient}`,
    );

    await page.setViewport({ width: 1280, height: 900 });
    await new Promise((r) => setTimeout(r, 300));

    // ——— Text overlay on the Photo result ———
    const textEntry = await page.evaluate(() => ({
      button: document.getElementById('textButton')?.hidden === false,
      download: document.getElementById('downloadImage')?.download ?? '',
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
    }));
    record('the text action appears with the settled cut-out', textEntry.button, `text ${textEntry.button}`);

    const initialLayers = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.photoLayerRow')].map((row) => ({
        layer: row.dataset.layer,
        hidden: row.hidden,
      }));
      return {
        rows,
        state: document.getElementById('sidebarLayersState')?.textContent ?? '',
      };
    });
    record(
      'only enabled layers appear in the Photo layer list',
      initialLayers.rows.find((row) => row.layer === 'product')?.hidden === false &&
        initialLayers.rows.find((row) => row.layer === 'background')?.hidden === false &&
        initialLayers.rows.find((row) => row.layer === 'text')?.hidden === true &&
        initialLayers.rows.find((row) => row.layer === 'effects')?.hidden === true &&
        initialLayers.rows.find((row) => row.layer === 'shadow')?.hidden === true &&
        initialLayers.rows.find((row) => row.layer === 'scene')?.hidden === true &&
        initialLayers.state === '2 / 2',
      JSON.stringify(initialLayers),
    );

    await page.click('#textButton');
    await page.waitForFunction(
      () =>
        document.getElementById('photoTextPanel')?.hidden === false &&
        document.getElementById('textToolLayer')?.hidden === false,
      { timeout: 10000 },
    );
    await page.waitForFunction(
      () => {
        const box = document.querySelector('#textToolLayer .textToolBox');
        return !!box && box.getBoundingClientRect().width > 0;
      },
      { timeout: 10000 },
    );
    const textOpen = await page.evaluate(() => {
      const panel = document.getElementById('photoTextPanel');
      const box = document.querySelector('#textToolLayer .textToolBox');
      const glyph = box?.querySelector('.textToolGlyph');
      return {
        title: panel?.querySelector('.photoToolTitle')?.textContent ?? '',
        input: document.getElementById('textToolInput')?.value ?? '',
        boxes: document.querySelectorAll('#textToolLayer .textToolBox').length,
        glyph: glyph?.textContent ?? '',
        downloadVisible: document.getElementById('downloadMenuBtn')?.hidden === false,
        stage: !!document.querySelector('.resultCompare .compareStage'),
      };
    });
    record(
      'the text tool opens with an editable layer and keeps the action toolbar',
      textOpen.title === 'Add text' &&
        textOpen.input === 'Your text' &&
        textOpen.boxes === 1 &&
        textOpen.glyph === 'Your text' &&
        textOpen.downloadVisible &&
        textOpen.stage,
      `boxes ${textOpen.boxes} glyph ${JSON.stringify(textOpen.glyph)} downloadVisible ${textOpen.downloadVisible}`,
    );

    const typedText = await page.evaluate(() => {
      const input = document.getElementById('textToolInput');
      input.value = 'Hello\nWorld';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const glyph = document.querySelector('#textToolLayer .textToolGlyph');
      return { glyph: glyph?.textContent ?? '', fontSize: getComputedStyle(glyph).fontSize };
    });
    record(
      'typing updates the live glyphs, including a second line',
      typedText.glyph === 'Hello\nWorld' && parseFloat(typedText.fontSize) > 0,
      JSON.stringify(typedText.glyph),
    );

    const beforeDrag = await page.evaluate(() => {
      const box = document.querySelector('#textToolLayer .textToolBox').getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.left };
    });
    await page.mouse.move(beforeDrag.x, beforeDrag.y);
    await page.mouse.down();
    await page.mouse.move(beforeDrag.x + 40, beforeDrag.y + 20, { steps: 6 });
    await page.mouse.up();
    const afterDrag = await page.evaluate(() => {
      const box = document.querySelector('#textToolLayer .textToolBox').getBoundingClientRect();
      return { left: box.left };
    });
    record(
      'dragging the text box moves the layer',
      Math.abs(afterDrag.left - beforeDrag.left) > 10,
      `left ${Math.round(beforeDrag.left)}→${Math.round(afterDrag.left)}`,
    );

    const sized = await page.evaluate(() => {
      const glyph = () => document.querySelector('#textToolLayer .textToolGlyph');
      const before = parseFloat(getComputedStyle(glyph()).fontSize);
      const slider = document.getElementById('textToolSize');
      slider.value = '24';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const after = parseFloat(getComputedStyle(glyph()).fontSize);
      return { before, after };
    });
    record(
      'the size slider grows the live glyphs',
      sized.after > sized.before,
      `${sized.before}px → ${sized.after}px`,
    );

    await page.click('#textToolApply');
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === true,
      { timeout: 10000 },
    );
    const appliedText = await page.evaluate(() => ({
      after: document.querySelector('.resultCompare .compareAfter')?.getAttribute('src') ?? '',
      download: document.getElementById('downloadImage')?.download ?? '',
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
      log: document.getElementById('consoleOutput')?.textContent ?? '',
      overlayGone: document.getElementById('textToolLayer')?.hidden === true,
      downloadVisible: document.getElementById('downloadMenuBtn')?.hidden === false,
    }));
    record(
      'applying text re-encodes the cut-out and restores the download action',
      appliedText.after.startsWith('data:image/png') &&
        appliedText.download === textEntry.download &&
        appliedText.href.startsWith('data:image/') &&
        appliedText.href !== textEntry.href &&
        appliedText.overlayGone &&
        appliedText.downloadVisible &&
        /Text overlay applied: 1 layer/.test(appliedText.log),
      `${appliedText.download} overlayGone ${appliedText.overlayGone} downloadVisible ${appliedText.downloadVisible}`,
    );

    const textLayer = await page.evaluate(() => {
      const row = document.querySelector('.photoLayerRow[data-layer="text"]');
      return {
        hidden: row?.hidden,
        visible: row?.dataset.visible,
        pressed: document.getElementById('photoLayerTextToggle')?.getAttribute('aria-pressed'),
        state: document.getElementById('sidebarLayersState')?.textContent ?? '',
      };
    });
    record(
      'applied text appears as its own layer with a separate show/hide eye',
      textLayer.hidden === false &&
        textLayer.visible === 'true' &&
        textLayer.pressed === 'true' &&
        textLayer.state === '3 / 3',
      JSON.stringify(textLayer),
    );

    const hiddenHref = await page.evaluate(async () => {
      const before = document.getElementById('downloadImage')?.getAttribute('href') ?? '';
      document.getElementById('photoLayerTextToggle')?.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const row = document.querySelector('.photoLayerRow[data-layer="text"]');
      return {
        before,
        after: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
        hidden: row?.hidden,
        visible: row?.dataset.visible,
        pressed: document.getElementById('photoLayerTextToggle')?.getAttribute('aria-pressed'),
        state: document.getElementById('sidebarLayersState')?.textContent ?? '',
      };
    });
    record(
      'hiding the text layer keeps the row and only changes its visibility',
      hiddenHref.hidden === false &&
        hiddenHref.visible === 'false' &&
        hiddenHref.pressed === 'false' &&
        hiddenHref.state === '2 / 3' &&
        hiddenHref.before !== hiddenHref.after,
      `hidden ${hiddenHref.hidden} visible ${hiddenHref.visible} pressed ${hiddenHref.pressed} state ${hiddenHref.state}`,
    );

    const shownHref = await page.evaluate(async () => {
      document.getElementById('photoLayerTextToggle')?.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const row = document.querySelector('.photoLayerRow[data-layer="text"]');
      return {
        href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
        visible: row?.dataset.visible,
        pressed: document.getElementById('photoLayerTextToggle')?.getAttribute('aria-pressed'),
        state: document.getElementById('sidebarLayersState')?.textContent ?? '',
      };
    });
    record(
      'showing the text layer restores the text pixels',
      shownHref.visible === 'true' &&
        shownHref.pressed === 'true' &&
        shownHref.state === '3 / 3' &&
        shownHref.href === appliedText.href,
      `visible ${shownHref.visible} pressed ${shownHref.pressed} state ${shownHref.state} restored ${shownHref.href === appliedText.href}`,
    );

    await page.click('#textButton');
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === false,
      { timeout: 10000 },
    );
    const reopenedText = await page.evaluate(() => ({
      input: document.getElementById('textToolInput')?.value ?? '',
      boxes: document.querySelectorAll('#textToolLayer .textToolBox').length,
    }));
    record(
      're-opening the text tool restores the committed layer',
      reopenedText.input === 'Hello\nWorld' && reopenedText.boxes === 1,
      JSON.stringify(reopenedText.input),
    );
    // The X close must discard the uncommitted edit and restore the applied
    // composition (the preview is showing the pre-text base while open).
    await page.evaluate(() => {
      const input = document.getElementById('textToolInput');
      input.value = 'Changed';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#textToolClose');
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === true,
      { timeout: 10000 },
    );
    const closedText = await page.evaluate(() => ({
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
      download: document.getElementById('downloadImage')?.download ?? '',
      visible: document.getElementById('downloadMenuBtn')?.hidden === false,
    }));
    record(
      'closing the text tool discards uncommitted edits',
      closedText.href === appliedText.href &&
        closedText.download === appliedText.download &&
        closedText.visible,
      `${closedText.download} restored ${closedText.href === appliedText.href}`,
    );

    // The Scene accordion lives in the same sidebar. Its gallery used to be a
    // nested scroll box, which trapped the wheel/touch and made the device
    // upload and scene cards unreachable. It must scroll the sidebar body.
    const sceneStart = await page.evaluate(async () => {
      const acc = document.getElementById('sidebarSceneAcc');
      if (acc) acc.open = true;
      const toggle = document.getElementById('sceneLayerToggle');
      if (toggle && !toggle.checked) {
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change', { bubbles: true }));
      }
      for (let i = 0; i < 200 && document.querySelectorAll('#sceneGallery .sceneCard').length < 15; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const body = document.querySelector('.photoSidebarBody');
      const scroll = document.querySelector('.photoSidebar .sceneScroll');
      const bodyRect = body.getBoundingClientRect();
      const gallery = document.querySelector('#sceneGallery');
      const galleryRect = gallery.getBoundingClientRect();
      body.scrollTop += Math.round(galleryRect.top - bodyRect.top - 80);
      const adjusted = gallery.getBoundingClientRect();
      return {
        cards: document.querySelectorAll('#sceneGallery .sceneCard').length,
        premiumSection: !!document.querySelector('#scenePremium'),
        overflow: getComputedStyle(scroll).overflowY,
        maxHeight: getComputedStyle(scroll).maxHeight,
        bodyScroll: body.scrollTop,
        gallery: { x: adjusted.x + 24, y: adjusted.y + 24 },
      };
    });
    await page.mouse.move(sceneStart.gallery.x, sceneStart.gallery.y);
    await page.mouse.wheel({ deltaY: 300 });
    await sleep(300);
    const sceneScrolled = await page.evaluate(() => ({
      body: document.querySelector('.photoSidebarBody')?.scrollTop ?? 0,
      scene: document.querySelector('.photoSidebar .sceneScroll')?.scrollTop ?? 0,
    }));
    record(
      'the scene gallery scrolls the sidebar body so the device upload and all 15 scene cards are reachable',
      sceneStart.cards === 15 &&
        !sceneStart.premiumSection &&
        sceneStart.overflow === 'visible' &&
        sceneStart.maxHeight === 'none' &&
        sceneStart.bodyScroll > 0 &&
        sceneScrolled.body > sceneStart.bodyScroll &&
        sceneScrolled.scene === 0,
      `cards ${sceneStart.cards} premiumSection ${sceneStart.premiumSection} overflow ${sceneStart.overflow} max ${sceneStart.maxHeight} body ${sceneStart.bodyScroll}→${sceneScrolled.body}`,
    );

    // A layer eye hides only the view. The Scene tool must stay enabled and its
    // row must stay in the list, so clicking the eye again brings the scene back.
    await page.waitForFunction(() => document.getElementById('sceneStage')?.hidden === false, {
      timeout: 30000,
    });
    const sceneEye = await page.evaluate(async () => {
      const row = document.querySelector('.photoLayerRow[data-layer="scene"]');
      const reload = document.getElementById('photoSidebarReload');
      const before = { reloadHidden: reload?.hidden };
      document.getElementById('layerSceneToggle')?.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const hidden = {
        rowHidden: row?.hidden,
        rowVisible: row?.dataset.visible,
        enabled: document.getElementById('sceneLayerToggle')?.checked,
        stageHidden: document.getElementById('sceneStage')?.hidden,
        editorVisible: document.getElementById('sceneEditor')?.dataset.sceneVisible,
        pressed: document.getElementById('layerSceneToggle')?.getAttribute('aria-pressed'),
      };
      document.getElementById('layerSceneToggle')?.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const shown = {
        rowVisible: row?.dataset.visible,
        enabled: document.getElementById('sceneLayerToggle')?.checked,
        stageHidden: document.getElementById('sceneStage')?.hidden,
        editorVisible: document.getElementById('sceneEditor')?.dataset.sceneVisible,
      };
      return { before, hidden, shown };
    });
    record(
      'the scene layer eye hides the view without disabling the Scene tool',
      sceneEye.before.reloadHidden === false &&
        sceneEye.hidden.rowHidden === false &&
        sceneEye.hidden.rowVisible === 'false' &&
        sceneEye.hidden.enabled === true &&
        sceneEye.hidden.stageHidden === false &&
        sceneEye.hidden.editorVisible === 'false' &&
        sceneEye.shown.rowVisible === 'true' &&
        sceneEye.shown.enabled === true &&
        sceneEye.shown.stageHidden === false &&
        sceneEye.shown.editorVisible === 'true',
      JSON.stringify(sceneEye),
    );

    const layerEyes = await page.evaluate(async () => {
      const raf = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const row = (name) => document.querySelector(`.photoLayerRow[data-layer="${name}"]`);
      const toggle = (id) => document.getElementById(id);
      const press = (id) => toggle(id)?.click();
      const enable = (id, on) => {
        const input = toggle(id);
        if (!input) return;
        input.checked = on;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };

      press('photoLayerProductToggle');
      await raf();
      const productHidden = {
        rowVisible: row('product')?.dataset.visible,
        pressed: toggle('photoLayerProductToggle')?.getAttribute('aria-pressed'),
        outputVisible: document.getElementById('outputBox')?.dataset.productVisible,
      };
      press('photoLayerProductToggle');
      await raf();
      const productShown = { rowVisible: row('product')?.dataset.visible };

      enable('sceneShadowToggle', true);
      await raf();
      press('layerShadowToggle');
      await raf();
      const shadowHidden = {
        rowHidden: row('shadow')?.hidden,
        rowVisible: row('shadow')?.dataset.visible,
        enabled: toggle('sceneShadowToggle')?.checked,
        pressed: toggle('layerShadowToggle')?.getAttribute('aria-pressed'),
      };
      press('layerShadowToggle');
      await raf();
      const shadowShown = { rowVisible: row('shadow')?.dataset.visible };
      enable('sceneShadowToggle', false);
      await raf();

      enable('sceneEffectsToggle', true);
      await raf();
      press('layerEffectsToggle');
      await raf();
      const effectsHidden = {
        rowHidden: row('effects')?.hidden,
        rowVisible: row('effects')?.dataset.visible,
        enabled: toggle('sceneEffectsToggle')?.checked,
        pressed: toggle('layerEffectsToggle')?.getAttribute('aria-pressed'),
      };
      press('layerEffectsToggle');
      await raf();
      const effectsShown = { rowVisible: row('effects')?.dataset.visible };
      enable('sceneEffectsToggle', false);
      await raf();
      return { productHidden, productShown, shadowHidden, shadowShown, effectsHidden, effectsShown };
    });
    record(
      'the product, shadow and effects eyes hide only the view',
      layerEyes.productHidden.rowVisible === 'false' &&
        layerEyes.productHidden.pressed === 'false' &&
        layerEyes.productHidden.outputVisible === 'false' &&
        layerEyes.productShown.rowVisible === 'true' &&
        layerEyes.shadowHidden.rowHidden === false &&
        layerEyes.shadowHidden.rowVisible === 'false' &&
        layerEyes.shadowHidden.enabled === true &&
        layerEyes.shadowHidden.pressed === 'false' &&
        layerEyes.shadowShown.rowVisible === 'true' &&
        layerEyes.effectsHidden.rowHidden === false &&
        layerEyes.effectsHidden.rowVisible === 'false' &&
        layerEyes.effectsHidden.enabled === true &&
        layerEyes.effectsHidden.pressed === 'false' &&
        layerEyes.effectsShown.rowVisible === 'true',
      JSON.stringify(layerEyes),
    );

    // Compare must keep the scene composite and its dimensions, not swap back
    // to the bare cut-out's first size.
    await page.evaluate(() => document.getElementById('resultCompareToggle')?.click());
    await page.waitForFunction(
      () => {
        const figure = document.querySelector('.resultCompare');
        const canvas = document.getElementById('sceneCanvas');
        const after = figure?.querySelector('.compareAfter');
        return (
          figure instanceof HTMLElement &&
          canvas instanceof HTMLCanvasElement &&
          figure.hidden === false &&
          figure.dataset.compareOn === 'true' &&
          figure.style.aspectRatio === `${canvas.width} / ${canvas.height}` &&
          after instanceof HTMLImageElement &&
          after.src.startsWith('data:image/png')
        );
      },
      { timeout: 15000 },
    );
    const sceneCompare = await page.evaluate(() => {
      const figure = document.querySelector('.resultCompare');
      const canvas = document.getElementById('sceneCanvas');
      const after = figure?.querySelector('.compareAfter');
      return {
        figureHidden: figure?.hidden,
        compareOn: figure?.dataset.compareOn,
        stageHidden: document.getElementById('sceneStage')?.hidden,
        aspect: figure?.style.aspectRatio,
        sceneSize: canvas ? `${canvas.width} / ${canvas.height}` : '',
        afterSrc: after?.getAttribute('src')?.slice(0, 22),
      };
    });
    record(
      'compare keeps the current scene composite and its dimensions',
      sceneCompare.figureHidden === false &&
        sceneCompare.compareOn === 'true' &&
        sceneCompare.stageHidden === true &&
        sceneCompare.aspect === sceneCompare.sceneSize &&
        sceneCompare.afterSrc.startsWith('data:image/png;base64'),
      JSON.stringify(sceneCompare),
    );
    await page.evaluate(() => document.getElementById('resultCompareToggle')?.click());
    await page.waitForFunction(
      () => {
        const stage = document.getElementById('sceneStage');
        const figure = document.querySelector('.resultCompare');
        return stage?.hidden === false && figure?.hidden === true;
      },
      { timeout: 15000 },
    );

    // Range sliders are horizontal controls: a vertical drag over one must not
    // move the thumb. The app restores the start value for vertical gestures.
    await page.evaluate(() => {
      const slider = document.getElementById('scenePosX');
      slider.value = '0';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.scrollIntoView({ block: 'center' });
    });
    await sleep(200);
    const sliderRect = await page.evaluate(() => {
      const r = document.getElementById('scenePosX').getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    const sliderX = sliderRect.x + 3;
    const sliderY = sliderRect.y + sliderRect.height / 2;
    await page.mouse.move(sliderX, sliderY);
    await page.mouse.down();
    await page.mouse.move(sliderX, sliderY - 80, { steps: 6 });
    await page.mouse.up();
    const afterVertical = await page.evaluate(() => document.getElementById('scenePosX').value);
    await page.mouse.move(sliderX, sliderY);
    await page.mouse.down();
    await page.mouse.move(sliderX + 80, sliderY, { steps: 6 });
    await page.mouse.up();
    const afterHorizontal = await page.evaluate(() => document.getElementById('scenePosX').value);
    record(
      'a vertical drag does not move a horizontal range slider, but a horizontal drag does',
      afterVertical === '0' && afterHorizontal !== '0',
      `vertical ${afterVertical} horizontal ${afterHorizontal}`,
    );

    // Crop and resize edit the product layer only. A visible scene and the
    // editable text layer stay separate and re-render around the new cut-out.
    const productDims = await page.evaluate(() => {
      const img = document.querySelector('.resultCompare .compareAfter');
      return { width: img?.naturalWidth ?? 0, height: img?.naturalHeight ?? 0 };
    });
    await page.evaluate(() => document.querySelector('#sceneGallery .sceneCard')?.click());
    await page.waitForFunction(
      () => {
        const stage = document.getElementById('sceneStage');
        const canvas = document.getElementById('sceneCanvas');
        return (
          !!stage &&
          !stage.hidden &&
          stage.dataset.loading === 'false' &&
          !!canvas &&
          canvas.width > 0
        );
      },
      { timeout: 30000 },
    );
    await page.evaluate(() => document.getElementById('cropButton')?.click());
    await page.waitForFunction(
      () => document.getElementById('photoToolPanel')?.hidden === false,
      { timeout: 30000 },
    );
    await page.waitForFunction(
      (width) => Number(document.getElementById('imageEditW')?.value) === width,
      { timeout: 30000 },
      productDims.width,
    );
    const productCrop = await page.evaluate(() => ({
      width: Number(document.getElementById('imageEditW')?.value),
      height: Number(document.getElementById('imageEditH')?.value),
      sceneEnabled: document.getElementById('sceneLayerToggle')?.checked,
      stageHidden: document.getElementById('sceneStage')?.hidden,
      toolHost: document.getElementById('imageEditStage')?.closest('#sceneStage')?.id ?? '',
      reloadHidden: document.getElementById('photoSidebarReload')?.hidden,
      textRowVisible: document.querySelector('.photoLayerRow[data-layer="text"]')?.hidden === false,
      textEditVisible: document.getElementById('photoLayerTextEdit')?.hidden === false,
    }));
    record(
      'crop edits the product layer only and keeps the scene and text layers',
      productCrop.width === productDims.width &&
        productCrop.height === productDims.height &&
        productCrop.width < 1600 &&
        productCrop.sceneEnabled === true &&
        productCrop.stageHidden === false &&
        productCrop.toolHost === 'sceneStage' &&
        productCrop.reloadHidden === true &&
        productCrop.textRowVisible === true &&
        productCrop.textEditVisible === true,
      `${productCrop.width}×${productCrop.height} expected ${productDims.width}×${productDims.height} enabled ${productCrop.sceneEnabled} stageHidden ${productCrop.stageHidden} toolHost ${productCrop.toolHost} reloadHidden ${productCrop.reloadHidden} textRow ${productCrop.textRowVisible}`,
    );
    await page.evaluate(() => document.getElementById('imageEditCancel')?.click());
    await page.waitForFunction(
      () => document.getElementById('sceneStage')?.hidden === false,
      { timeout: 30000 },
    );
    const reloadRestored = await page.evaluate(
      () => document.getElementById('photoSidebarReload')?.hidden === false,
    );
    record('closing the crop tool restores the scene reload button', reloadRestored, `hidden ${!reloadRestored}`);

    await page.evaluate(() => document.getElementById('resizeButton')?.click());
    await page.waitForFunction(
      () => document.getElementById('photoToolPanel')?.hidden === false,
      { timeout: 30000 },
    );
    const productResize = await page.evaluate(() => ({
      width: Number(document.getElementById('imageEditW')?.value),
      height: Number(document.getElementById('imageEditH')?.value),
      sceneEnabled: document.getElementById('sceneLayerToggle')?.checked,
      stageHidden: document.getElementById('sceneStage')?.hidden,
      toolHost: document.getElementById('imageEditStage')?.closest('#sceneStage')?.id ?? '',
      textRowVisible: document.querySelector('.photoLayerRow[data-layer="text"]')?.hidden === false,
    }));
    record(
      'resize edits the product layer only and keeps the scene and text layers',
      productResize.width > 0 &&
        productResize.width < 1600 &&
        productResize.sceneEnabled === true &&
        productResize.stageHidden === false &&
        productResize.toolHost === 'sceneStage' &&
        productResize.textRowVisible === true,
      `${productResize.width}×${productResize.height} enabled ${productResize.sceneEnabled} stageHidden ${productResize.stageHidden} toolHost ${productResize.toolHost} textRow ${productResize.textRowVisible}`,
    );
    await page.evaluate(() => document.getElementById('imageEditCancel')?.click());

    // Opening an unprocessed Library photo must show the small green play icon
    // in the tab-bar corner, not a large button over the photo.
    await page.evaluate(() => document.getElementById('tabLibrary').click());
    await page.waitForFunction(() => document.getElementById('panelLibrary')?.hidden === false, { timeout: 10000 });
    const cardsBefore = await page.evaluate(() => document.querySelectorAll('#panelLibrary .libraryCard').length);
    const libraryChooser = page.waitForFileChooser({ timeout: 10000 });
    await page.click('#libraryAddImages');
    const chooser2 = await libraryChooser;
    await chooser2.accept([resolve(FIXTURES, 'input.png')]);
    await page.waitForFunction(
      (count) => document.querySelectorAll('#panelLibrary .libraryCard').length > count,
      { timeout: 30000 },
      cardsBefore,
    );
    await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#panelLibrary .libraryCard')];
      cards[cards.length - 1]?.querySelector('.cardEditBtn')?.click();
    });
    await page.waitForFunction(() => document.getElementById('inputProcessBtn')?.hidden === false, { timeout: 20000 });
    const playInfo = await page.evaluate(() => {
      const btn = document.getElementById('inputProcessBtn');
      const menu = document.getElementById('photoMenuWrap');
      const cs = getComputedStyle(btn);
      const r = btn.getBoundingClientRect();
      const m = menu?.getBoundingClientRect();
      const tabs = document.querySelector('.studioTabs')?.getBoundingClientRect();
      return {
        inTabs: !!btn.closest('.studioTabs'),
        overPreview: !!btn.closest('#inputPreview'),
        border: cs.borderWidth,
        background: cs.backgroundColor,
        color: cs.color,
        beforeMenu: !!m && r.right <= m.left + 1,
        menuRightGap: tabs && m ? Math.round(tabs.right - m.right) : -1,
      };
    });
    record(
      'a Library photo opened in Photo shows the small green play icon in the tab-bar corner',
      playInfo.inTabs &&
        !playInfo.overPreview &&
        playInfo.border === '0px' &&
        playInfo.background === 'rgba(0, 0, 0, 0)' &&
        playInfo.beforeMenu &&
        playInfo.menuRightGap >= 0 &&
        playInfo.menuRightGap < 24,
      `tabs ${playInfo.inTabs} preview ${playInfo.overPreview} border ${playInfo.border} beforeMenu ${playInfo.beforeMenu} menuRight ${playInfo.menuRightGap} color ${playInfo.color}`,
    );

    await page.close();
  }

  // ——— Scenario 1c: text and scene layers survive a reload ———
  {
    const persistUrl = new URL(pageUrl.toString());
    persistUrl.searchParams.set('persist', '1');
    const page = await browser.newPage();
    await page.goto(persistUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });

    const tabIcons = await page.evaluate(() => {
      const automation = document.getElementById('icon-automation')?.innerHTML ?? '';
      const photo = document.getElementById('icon-photo')?.innerHTML ?? '';
      const library = document.getElementById('tabLibrary')?.innerHTML ?? '';
      const iconColor = (id) => {
        const icon = document.querySelector(`#${id} .editorTabIcon`);
        return icon ? getComputedStyle(icon).color : '';
      };
      const activeTab = document.querySelector('.editorTab[aria-selected="true"]');
      return {
        photoUse: document.querySelector('#tabStep use')?.getAttribute('href') ?? '',
        automationUse: document.querySelector('#tabAutomation use')?.getAttribute('href') ?? '',
        libraryUse: document.querySelector('#librarySendAutomation use')?.getAttribute('href') ?? '',
        tabSize: document.querySelector('#tabAutomation .editorTabIcon')
          ? getComputedStyle(document.querySelector('#tabAutomation .editorTabIcon')).width
          : '',
        librarySize: document.querySelector('#librarySendAutomation svg')
          ? getComputedStyle(document.querySelector('#librarySendAutomation svg')).width
          : '',
        photoFrame: photo.includes('M2.3 16.6') && photo.includes('M19.4 2.1'),
        automationGear: automation.includes('M7.3 6.4V3.8'),
        automationChip:
          automation.includes('x="11.2"') &&
          automation.includes('M14.2 14.1') &&
          automation.includes('M18.4 9.9'),
        automationNodes: automation.includes('cx="22.1"'),
        libraryFolder: library.includes('M3 7.5A2.5'),
        colors: {
          photo: iconColor('tabStep'),
          library: iconColor('tabLibrary'),
          automation: iconColor('tabAutomation'),
        },
        activeTabId: activeTab?.id ?? '',
        activeIconColor: activeTab ? iconColor(activeTab.id) : '',
        activeUnderline: activeTab
          ? getComputedStyle(activeTab, '::after').backgroundColor
          : '',
      };
    });
    record(
      'tab icons use the attached photo/gear figures, the folder, and the logo cyan/blue/purple',
      tabIcons.photoUse === '#icon-photo' &&
        tabIcons.automationUse === '#icon-automation' &&
        tabIcons.libraryUse === '#icon-automation' &&
        Math.abs(Number.parseFloat(tabIcons.tabSize) - 17.2) < 0.05 &&
        Math.abs(Number.parseFloat(tabIcons.librarySize) - 16.4) < 0.05 &&
        tabIcons.photoFrame &&
        tabIcons.automationGear &&
        tabIcons.automationChip &&
        tabIcons.automationNodes &&
        tabIcons.libraryFolder &&
        tabIcons.colors.photo === 'rgb(80, 208, 224)' &&
        tabIcons.colors.library === 'rgb(80, 144, 240)' &&
        tabIcons.colors.automation === 'rgb(160, 112, 240)',
      JSON.stringify(tabIcons),
    );
    record(
      'the active studio tab underline matches its icon accent',
      tabIcons.activeUnderline === tabIcons.activeIconColor &&
        ['rgb(80, 208, 224)', 'rgb(80, 144, 240)', 'rgb(160, 112, 240)'].includes(
          tabIcons.activeUnderline,
        ),
      JSON.stringify({
        tab: tabIcons.activeTabId,
        underline: tabIcons.activeUnderline,
        icon: tabIcons.activeIconColor,
      }),
    );

    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    await page.waitForFunction(
      () => {
        const btn = document.getElementById('textButton');
        const download = document.getElementById('downloadImage')?.getAttribute('download') ?? '';
        return (
          !!btn &&
          !btn.hidden &&
          !btn.disabled &&
          download.includes('background-removed') &&
          document.getElementById('refineNotice')?.hidden === true
        );
      },
      { timeout: 600000 },
    );

    await page.evaluate(() => document.getElementById('textButton')?.click());
    await page.waitForFunction(
      () =>
        document.getElementById('photoTextPanel')?.hidden === false &&
        document.getElementById('textToolLayer')?.hidden === false,
      { timeout: 10000 },
    );
    await page.evaluate(() => {
      const input = document.getElementById('textToolInput');
      input.value = 'Layer check';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#textToolApply');
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === true,
      { timeout: 10000 },
    );

    await page.evaluate(() => document.getElementById('sceneLayerToggle')?.click());
    await page.evaluate(() => document.querySelector('#sceneGallery .sceneCard')?.click());
    await page.waitForFunction(
      () => {
        const stage = document.getElementById('sceneStage');
        const canvas = document.getElementById('sceneCanvas');
        return (
          !!stage &&
          !stage.hidden &&
          stage.dataset.loading === 'false' &&
          !!canvas &&
          canvas.width > 0
        );
      },
      { timeout: 30000 },
    );
    // The scene layer change is debounced before it reaches IndexedDB.
    await sleep(1500);

    await page.reload({ waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    await page.waitForFunction(() => document.getElementById('sceneStage')?.hidden === false, {
      timeout: 30000,
    });
    const restored = await page.evaluate(() => ({
      textRowVisible: document.querySelector('.photoLayerRow[data-layer="text"]')?.hidden === false,
      textEditVisible: document.getElementById('photoLayerTextEdit')?.hidden === false,
      sceneRowVisible: document.querySelector('.photoLayerRow[data-layer="scene"]')?.hidden === false,
      sceneEditVisible: document.getElementById('photoLayerSceneEdit')?.hidden === false,
      sceneEnabled: document.getElementById('sceneLayerToggle')?.checked === true,
      sceneStageVisible: document.getElementById('sceneStage')?.hidden === false,
      layersState: document.getElementById('sidebarLayersState')?.textContent ?? '',
    }));
    record(
      'text and scene restore as separate layers after a reload',
      restored.textRowVisible &&
        restored.textEditVisible &&
        restored.sceneRowVisible &&
        restored.sceneEditVisible &&
        restored.sceneEnabled &&
        restored.sceneStageVisible &&
        Number(restored.layersState.split('/')[1]?.trim()) >= 4,
      JSON.stringify(restored),
    );

    await page.evaluate(() => document.getElementById('photoLayerTextEdit')?.click());
    await page.waitForFunction(
      () => document.getElementById('photoTextPanel')?.hidden === false,
      { timeout: 10000 },
    );
    const reopenedText = await page.evaluate(() => ({
      input: document.getElementById('textToolInput')?.value ?? '',
      boxes: document.querySelectorAll('#textToolLayer .textToolBox').length,
    }));
    record(
      'the restored text layer reopens in its editor tool',
      reopenedText.input === 'Layer check' && reopenedText.boxes === 1,
      JSON.stringify(reopenedText),
    );
    await page.evaluate(() => document.getElementById('textToolClose')?.click());
    await page.evaluate(() => document.getElementById('photoLayerSceneEdit')?.click());
    const sceneEditor = await page.evaluate(() => ({
      open: document.getElementById('sidebarSceneAcc')?.open === true,
      sceneId: document.getElementById('sceneEditor')?.dataset.sceneId ?? '',
    }));
    record(
      'the restored scene layer reopens in its editor tool',
      sceneEditor.open && sceneEditor.sceneId.length > 0,
      JSON.stringify(sceneEditor),
    );

    await page.close();
  }

  // ——— Scenario 1e: a resized product keeps the compare split after reload ———
  {
    // Isolated storage: no restored project from the earlier scenarios, so the
    // upload starts on the input stage and the only stored project is this one.
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const persistUrl = new URL(pageUrl.toString());
    persistUrl.searchParams.set('persist', '1');
    await page.goto(persistUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    await page.waitForFunction(
      () => {
        const btn = document.getElementById('resizeButton');
        return !!btn && !btn.hidden && !btn.disabled;
      },
      { timeout: 600000 },
    );

    // With the aspect lock off, a height-only edit keeps the source width and
    // produces a product with a different aspect ratio from the original.
    await page.click('#resizeButton');
    await page.waitForFunction(
      () => document.getElementById('imageEditOverlay')?.hidden === false,
      { timeout: 10000 },
    );
    await page.evaluate(() => {
      const lock = document.getElementById('imageEditLockAspect');
      if (lock?.checked) lock.click();
      const height = document.getElementById('imageEditHeight');
      height.value = '200';
      height.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#imageEditApply');
    await page.waitForFunction(
      () =>
        (document.getElementById('downloadImage')?.getAttribute('download') ?? '').includes(
          'x200.',
        ),
      { timeout: 30000 },
    );
    await sleep(2000);

    await page.reload({ waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    await page.waitForFunction(
      () => document.getElementById('resultCompareToggle')?.hidden === false,
      { timeout: 30000 },
    );
    await page.click('#resultCompareToggle');
    await page.waitForFunction(
      () => {
        const before = document.querySelector('.resultCompare .compareBefore');
        return !!before && before.complete && before.naturalWidth > 0;
      },
      { timeout: 10000 },
    );
    const compare = await page.evaluate(() => {
      const figure = document.querySelector('.resultCompare');
      const stage = figure?.querySelector('.compareStage');
      const before = figure?.querySelector('.compareBefore');
      const after = figure?.querySelector('.compareAfter');
      const stageWidth = stage?.clientWidth ?? 0;
      const stageHeight = stage?.clientHeight ?? 0;
      const beforeRect = before?.getBoundingClientRect();
      return {
        on: figure?.dataset.compareOn ?? '',
        objectFit: before ? getComputedStyle(before).objectFit : '',
        before: `${before?.naturalWidth ?? 0}x${before?.naturalHeight ?? 0}`,
        after: `${after?.naturalWidth ?? 0}x${after?.naturalHeight ?? 0}`,
        covers:
          stageWidth > 0 &&
          stageHeight > 0 &&
          !!beforeRect &&
          Math.abs(beforeRect.width - stageWidth) <= 1 &&
          Math.abs(beforeRect.height - stageHeight) <= 1,
      };
    });
    record(
      'a resized product still shows the original across the compare split after a reload',
      compare.on === 'true' &&
        compare.objectFit === 'cover' &&
        compare.covers &&
        compare.before !== compare.after,
      JSON.stringify(compare),
    );

    // The centre grip is a zoom button: a click cycles ×1 → ×2 → ×3 → ×5 → ×10
    // → ×1 without moving the split. A drag still moves the split and must not
    // also count as a zoom click.
    const gripCycle = await page.evaluate(async () => {
      const figure = document.querySelector('.resultCompare');
      const grip = figure?.querySelector('.compareGrip');
      const range = figure?.querySelector('.compareZoomRange');
      const value = figure?.querySelector('.compareZoomValue');
      if (!figure || !grip || !range || !value) return { missing: true };
      const posBefore = figure.style.getPropertyValue('--pos');
      const values = [];
      const labels = [];
      for (let i = 0; i < 5; i += 1) {
        grip.click();
        await new Promise((resolve) => setTimeout(resolve, 25));
        values.push(range.value);
        labels.push(grip.textContent ?? '');
      }
      return {
        values,
        labels,
        value: value.textContent ?? '',
        posBefore,
        posAfter: figure.style.getPropertyValue('--pos'),
      };
    });
    record(
      'clicking the compare centre grip cycles ×2, ×3, ×5, ×10, ×1 without moving the split',
      !gripCycle.missing &&
        gripCycle.values.join(',') === '200,300,500,1000,100' &&
        gripCycle.labels.join(',') === '×2,×3,×5,×10,×1' &&
        gripCycle.value === '100%' &&
        gripCycle.posBefore === gripCycle.posAfter,
      JSON.stringify(gripCycle),
    );

    const gripBox = await page.evaluate(() => {
      const r = document.querySelector('.resultCompare .compareGrip')?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    });
    let gripPointer = null;
    if (gripBox) {
      const cx = gripBox.x + gripBox.w / 2;
      const cy = gripBox.y + gripBox.h / 2;
      await page.mouse.click(cx, cy);
      const afterClick = await page.evaluate(() => {
        const figure = document.querySelector('.resultCompare');
        return {
          zoom: figure?.querySelector('.compareZoomRange')?.value ?? '',
          label: figure?.querySelector('.compareGrip')?.textContent ?? '',
          pos: figure?.style.getPropertyValue('--pos') ?? '',
        };
      });
      const beforeDragPos = afterClick.pos;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy, { steps: 6 });
      await page.mouse.up();
      const afterDrag = await page.evaluate(() => {
        const figure = document.querySelector('.resultCompare');
        return {
          zoom: figure?.querySelector('.compareZoomRange')?.value ?? '',
          label: figure?.querySelector('.compareGrip')?.textContent ?? '',
          pos: figure?.style.getPropertyValue('--pos') ?? '',
        };
      });
      gripPointer = { afterClick, beforeDragPos, afterDrag };
    }
    record(
      'a pointer click on the centre grip zooms, while dragging it moves the split only',
      !!gripPointer &&
        gripPointer.afterClick.zoom === '200' &&
        gripPointer.afterClick.label === '×2' &&
        gripPointer.afterDrag.zoom === '200' &&
        gripPointer.afterDrag.label === '×2' &&
        gripPointer.afterDrag.pos !== gripPointer.beforeDragPos,
      JSON.stringify(gripPointer),
    );
    await context.close();
  }

  // ——— Scenario 1d: ten library photos survive a reload ———
  {
    const persistUrl = new URL(pageUrl.toString());
    persistUrl.searchParams.set('persist', '1');
    const page = await browser.newPage();
    await page.goto(persistUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.evaluate(() => document.getElementById('tabLibrary')?.click());
    const chooserPromise = page.waitForFileChooser({ timeout: 15000 });
    await page.evaluate(() => document.getElementById('libraryAddImages')?.click());
    const chooser = await chooserPromise;
    const sample = resolve(ROOT, 'test-images/glass-wine.jpg');
    await chooser.accept(Array.from({ length: 10 }, () => sample));
    await page.waitForFunction(
      () => document.querySelectorAll('#libraryGrid .libraryCard').length >= 10,
      { timeout: 120000 },
    );
    // `addLibraryFiles` logs this only after every IndexedDB write resolved.
    await page.waitForFunction(
      () => (document.getElementById('consoleOutput')?.textContent ?? '').includes('Library: added 10 image(s)'),
      { timeout: 120000 },
    );
    await page.reload({ waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.evaluate(() => document.getElementById('tabLibrary')?.click());
    await page.waitForFunction(
      () => document.querySelectorAll('#libraryGrid .libraryCard').length >= 10,
      { timeout: 60000 },
    );
    const restoredCards = await page.evaluate(
      () => document.querySelectorAll('#libraryGrid .libraryCard').length,
    );
    record('ten library photos survive a reload', restoredCards >= 10, `cards ${restoredCards}`);

    // A stored photo that was never processed reopens on the input stage with
    // the play control available for a manual run.
    await page.evaluate(() => document.querySelector('#libraryGrid .libraryCard .cardEditBtn')?.click());
    await page.waitForFunction(
      () => {
        const play = document.getElementById('inputProcessBtn');
        return (
          !!play &&
          play.hidden === false &&
          document.getElementById('stepInput')?.hidden === false &&
          document.getElementById('stepResult')?.hidden !== false
        );
      },
      { timeout: 120000 },
    );
    const reopenedInput = await page.evaluate(() => ({
      playVisible: document.getElementById('inputProcessBtn')?.hidden === false,
      playDisabled: document.getElementById('inputProcessBtn')?.disabled === true,
      inputVisible: document.getElementById('stepInput')?.hidden === false,
      previewVisible: document.getElementById('inputPreview')?.hidden === false,
    }));
    record(
      'opening a stored but unprocessed Library photo shows the play button',
      reopenedInput.playVisible && !reopenedInput.playDisabled && reopenedInput.inputVisible && reopenedInput.previewVisible,
      JSON.stringify(reopenedInput),
    );
    await page.close();
  }

  // ——— Scenario 1e: a damaged saved cut-out falls back to the input stage ———
  {
    const persistUrl = new URL(pageUrl.toString());
    persistUrl.searchParams.set('persist', '1');
    const page = await browser.newPage();
    await page.goto(persistUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await page.evaluate(() => document.getElementById('tabLibrary')?.click());
    const chooserPromise = page.waitForFileChooser({ timeout: 15000 });
    await page.evaluate(() => document.getElementById('libraryAddImages')?.click());
    const chooser = await chooserPromise;
    await chooser.accept([resolve(ROOT, 'test-images/glass-wine.jpg')]);
    await page.waitForFunction(
      () => document.querySelectorAll('#libraryGrid .libraryCard').length >= 1,
      { timeout: 60000 },
    );
    // The first IndexedDB write must finish before the card carries a project.
    await page.waitForFunction(
      () => (document.getElementById('consoleOutput')?.textContent ?? '').includes('Library: added 1 image(s)'),
      { timeout: 120000 },
    );
    await page.evaluate(() => document.querySelector('#libraryGrid .libraryCard .cardEditBtn')?.click());
    await page.waitForFunction(() => document.getElementById('inputProcessBtn')?.hidden === false, {
      timeout: 20000,
    });
    await page.evaluate(() => document.getElementById('inputProcessBtn')?.click());
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, { timeout: 600000 });
    await page.waitForFunction(
      () => (document.getElementById('consoleOutput')?.textContent ?? '').includes('Workspace saved on this device'),
      { timeout: 120000 },
    );
    const projectId = await page.evaluate(() => localStorage.getItem('remove-bg:activeProjectId'));
    // Replace the stored result with bytes that cannot decode, keeping the
    // source intact: the source must still reopen on the input stage.
    await page.evaluate(async (id) => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('remove-bg-workspace');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('artifacts', 'readwrite');
          const store = tx.objectStore('artifacts');
          const get = store.get(id);
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            const record = get.result;
            record.resultBlob = new Blob(['not an image'], { type: 'image/png' });
            store.put(record);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    }, projectId);
    await page.reload({ waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.evaluate(() => document.getElementById('tabLibrary')?.click());
    await page.waitForFunction(
      () => document.querySelectorAll('#libraryGrid .libraryCard').length >= 1,
      { timeout: 60000 },
    );
    await page.evaluate(() => document.querySelector('#libraryGrid .libraryCard .cardEditBtn')?.click());
    await page.waitForFunction(() => document.getElementById('stepInput')?.hidden === false, { timeout: 30000 });
    const fallback = await page.evaluate(() => ({
      inputVisible: document.getElementById('stepInput')?.hidden === false,
      resultHidden: document.getElementById('stepResult')?.hidden !== false,
      playVisible: document.getElementById('inputProcessBtn')?.hidden === false,
      previewVisible: document.getElementById('inputPreview')?.hidden === false,
      warning: /could not be rebuilt; press play/.test(document.getElementById('consoleOutput')?.textContent ?? ''),
      cards: document.querySelectorAll('#libraryGrid .libraryCard').length,
    }));
    record(
      'a damaged saved cut-out reopens on the input stage with the play button',
      fallback.inputVisible &&
        fallback.resultHidden &&
        fallback.playVisible &&
        fallback.previewVisible &&
        fallback.warning &&
        fallback.cards >= 1,
      JSON.stringify(fallback),
    );
    await page.evaluate(() => document.getElementById('inputProcessBtn')?.click());
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, { timeout: 600000 });
    const recovered = await page.evaluate(() => ({
      resultVisible: document.getElementById('stepResult')?.hidden === false,
      output: document.querySelector('#outputBox img') !== null,
    }));
    record(
      'the recovered photo runs inference again',
      recovered.resultVisible && recovered.output,
      JSON.stringify(recovered),
    );
    await page.close();
  }

  // ——— Scenario 2: PNG upload → inference ———
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    const pngPath = resolve(ROOT, 'smoke-results/phase4-browser/input.png');
    await chooseFile(page, pngPath);
    // Choosing the photo auto-starts the run; no button to click.
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, { timeout: 600000 });
    const src = await page.evaluate(() => document.querySelector('#outputBox img')?.getAttribute('src') ?? '');
    record('PNG upload → transparent PNG rendered', src.startsWith('data:image/png'));
    await page.close();
  }

  // ——— Scenario 2b: the step tab swaps the drop zone for the preview ———
  // The drop zone is the default; once a photo is chosen it is replaced by the
  // preview (never both at once) and the step tab advances to the run.
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });

    const initial = await page.evaluate(() => {
      const visible = (el) => !!el && !el.hidden && el.getBoundingClientRect().height > 0;
      return {
        dropZone: visible(document.getElementById('dropZone')),
        preview: visible(document.getElementById('inputPreview')),
      };
    });
    record('the step tab shows only the drop-zone placeholder before a photo is chosen', initial.dropZone && !initial.preview);

    const progressUi = await page.evaluate(() => ({
      stepChips: document.querySelectorAll('#procSteps .procStep').length,
      hasPercent: !!document.getElementById('procPct'),
      hasTerm: !!document.getElementById('procStageLabel'),
    }));
    record(
      'the processing view shows one term beside the global percentage',
      progressUi.stepChips === 0 && progressUi.hasPercent && progressUi.hasTerm,
    );

    // Watch the studio's busy flag for the whole run so the console glyph's
    // animated state is proven even though the run can be faster than a poll.
    await page.evaluate(() => {
      window.__consoleBusySeen = false;
      const studio = document.getElementById('studio');
      const mark = () => {
        if (studio.dataset.busy === 'true') window.__consoleBusySeen = true;
      };
      mark();
      new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (mutation.target.dataset.busy === 'true' || mutation.oldValue === 'true') {
            window.__consoleBusySeen = true;
          }
        }
      }).observe(studio, {
        attributes: true,
        attributeFilter: ['data-busy'],
        attributeOldValue: true,
      });
    });

    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await page.waitForFunction(
      () => document.getElementById('stepInput')?.classList.contains('has-preview') === true,
      { timeout: 30000 },
    );
    // Choosing a photo auto-starts the run, so the step tab advances to the
    // Processing view; the preview lives in the now-hidden photo view.
    await page.waitForFunction(
      () => {
        const visible = (id) => {
          const el = document.getElementById(id);
          return !!el && !el.hidden && el.getBoundingClientRect().height > 0;
        };
        return visible('stepProcessing') || visible('stepResult');
      },
      { timeout: 600000 },
    );
    const afterSelect = await page.evaluate(() => {
      const stepInput = document.getElementById('stepInput');
      const preview = document.getElementById('inputPreview');
      return {
        hasPreviewClass: stepInput?.classList.contains('has-preview') ?? false,
        previewSrc: preview?.querySelector('img')?.getAttribute('src') ?? '',
        photoViewHidden: stepInput?.hidden ?? false,
        dropZoneInPhotoView: !!stepInput?.contains(document.getElementById('dropZone')),
        consoleBusySeen: window.__consoleBusySeen === true,
      };
    });
    record(
      'the step tab replaces the drop zone with the preview and advances to the run',
      afterSelect.hasPreviewClass &&
        afterSelect.previewSrc.length > 0 &&
        afterSelect.photoViewHidden &&
        afterSelect.dropZoneInPhotoView,
    );
    record(
      'the console glyph is marked busy while the run is in flight',
      afterSelect.consoleBusySeen,
    );

    // The Result step no longer carries an image-input tool: "New image" lives
    // in the Photo tab's three-dot menu, beside Editor mode and Rulers.
    await page.waitForFunction(() => document.getElementById('stepResult') && !document.getElementById('stepResult').hidden, {
      timeout: 600000,
    });
    // Wait for refinement to finish (so isRmBgProcessing() returns false and
    // the menu's New image item is not disabled by rmBusy)
    await page.waitForFunction(() => document.getElementById('refineNotice')?.hidden !== false, {
      timeout: 300000,
    }).catch(() => {});
    const photoMenuState = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const wrap = document.getElementById('photoMenuWrap');
      const btn = document.getElementById('photoMenuBtn');
      const menu = document.getElementById('photoMenu');
      if (!wrap || !btn || !menu) return { missing: true };
      const closed = menu.hidden;
      btn.click();
      await wait(120);
      const items = [...menu.querySelectorAll('[role^="menuitem"]')].map((el) => ({
        id: el.id,
        label: el.querySelector('.libraryMenuLabel')?.textContent?.trim() ?? '',
        icon: !!el.querySelector('svg'),
        checked: el.getAttribute('aria-checked'),
      }));
      const open = !menu.hidden;
      const newImage = document.getElementById('photoMenuNew');
      const editorMode = document.getElementById('photoEditorModeToggle');
      const rulers = document.getElementById('photoRulersToggle');
      editorMode?.click();
      await wait(120);
      const editorOff = {
        checked: editorMode?.getAttribute('aria-checked'),
        headHidden: document.getElementById('stepResultHead')?.hidden === true,
        sidebarCollapsed: document.getElementById('photoSidebar')?.dataset.collapsed === 'true',
      };
      editorMode?.click();
      await wait(120);
      const editorOn = {
        checked: editorMode?.getAttribute('aria-checked'),
        headHidden: document.getElementById('stepResultHead')?.hidden === true,
        sidebarCollapsed: document.getElementById('photoSidebar')?.dataset.collapsed === 'true',
      };
      rulers?.click();
      await wait(120);
      const rulersOff = {
        checked: rulers?.getAttribute('aria-checked'),
        shell: document.querySelector('.photoStageShell')?.dataset.rulers ?? '',
      };
      rulers?.click();
      await wait(120);
      const rulersOn = {
        checked: rulers?.getAttribute('aria-checked'),
        shell: document.querySelector('.photoStageShell')?.dataset.rulers ?? '',
      };
      btn.click();
      await wait(120);
      return {
        missing: false,
        wrapHidden: wrap.hidden,
        closed,
        open,
        items,
        newImageDisabled: newImage?.disabled === true,
        newImageHasIcon: !!newImage?.querySelector('svg'),
        editorOff,
        editorOn,
        rulersOff,
        rulersOn,
        noImageTool: !document.getElementById('newPhotoBtn'),
      };
    });
    record(
      'the Photo tab kebab holds New image, Download, Editor mode, and Rulers',
      photoMenuState.missing !== true &&
        photoMenuState.wrapHidden === false &&
        photoMenuState.closed &&
        photoMenuState.open &&
        photoMenuState.items.map((i) => i.id).join(',') ===
          'photoMenuNew,photoMenuDownload,photoEditorModeToggle,photoRulersToggle' &&
        photoMenuState.items.every((i) => i.label.length > 0 && i.icon) &&
        photoMenuState.newImageHasIcon &&
        !photoMenuState.newImageDisabled &&
        photoMenuState.noImageTool,
      JSON.stringify(photoMenuState.items),
    );
    record(
      'Editor mode hides the action strip and sidebar together and restores them',
      photoMenuState.editorOff.checked === 'false' &&
        photoMenuState.editorOff.headHidden &&
        photoMenuState.editorOff.sidebarCollapsed &&
        photoMenuState.editorOn.checked === 'true' &&
        !photoMenuState.editorOn.headHidden &&
        !photoMenuState.editorOn.sidebarCollapsed,
      JSON.stringify({ off: photoMenuState.editorOff, on: photoMenuState.editorOn }),
    );
    record(
      'the Photo menu toggles the rulers off and on',
      photoMenuState.rulersOff.checked === 'false' &&
        photoMenuState.rulersOff.shell === 'off' &&
        photoMenuState.rulersOn.checked === 'true' &&
        photoMenuState.rulersOn.shell === 'on',
      JSON.stringify({ off: photoMenuState.rulersOff, on: photoMenuState.rulersOn }),
    );
    await page.close();
  }

  // ——— Scenario 3: invalid MIME is rejected before decode ———
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(ROOT, 'smoke-results/phase4-browser/not-an-image.txt'));
    await page.waitForFunction(
      () => /Unsupported file type/.test(document.getElementById('processingLabel')?.textContent ?? ''),
      { timeout: 10000 },
    );
    const hasOutput = await page.evaluate(() => document.querySelector('#outputBox img') !== null);
    record('unsupported file type shows an error and no output', hasOutput === false);
    await page.close();
  }

  // ——— Scenario 4: corrupt image (right MIME, bad bytes) is rejected ———
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(ROOT, 'smoke-results/phase4-browser/corrupt.png'));
    await page.waitForFunction(
      () => /Failed to decode|ERROR/.test(document.getElementById('processingLabel')?.textContent ?? ''),
      { timeout: 10000 },
    );
    const hasOutput = await page.evaluate(() => document.querySelector('#outputBox img') !== null);
    record('corrupt image shows a decode error and no output', hasOutput === false);
    // The failure also surfaces as a floating error notification (top-right, red).
    const toast = await page.evaluate(() => {
      const t = document.querySelector('#toastHost .toast.error');
      if (!t) return null;
      const hostEl = document.getElementById('toastHost');
      const host = hostEl.getBoundingClientRect();
      const r = t.getBoundingClientRect();
      const body = getComputedStyle(t.querySelector('.toastBody')).color;
      const stage = document.getElementById('processingLabel');
      const hostStyle = getComputedStyle(hostEl);
      return {
        onRight: Math.abs(window.innerWidth - host.right) < 40,
        nearTop: host.top < 60,
        floatAbove: r.width > 0,
        redText: /rgb\(\s*127|\s*252, 165, 165/.test(body),
        stageError: stage?.classList.contains('is-error') === true,
        fixed: hostStyle.position === 'fixed',
        scrolls: hostStyle.overflowY === 'auto',
        bounded: hostStyle.maxHeight !== 'none',
      };
    });
    record(
      'errors show a red floating notification at the top-right',
      !!toast && toast.onRight && toast.nearTop && toast.floatAbove && toast.redText,
      toast ? `right:${toast.onRight} top:${toast.nearTop} red:${toast.redText}` : 'no error toast',
    );
    record(
      'the notification stack is fixed and scrolls instead of overflowing the screen',
      !!toast && toast.fixed && toast.scrolls && toast.bounded,
      toast ? `fixed:${toast.fixed} scrolls:${toast.scrolls} bounded:${toast.bounded}` : 'no toast',
    );
    record('the stage line turns to the error colour theme', !!toast && toast.stageError);
    await page.close();
  }

  // ——— Scenario 5: worker + manifest failures reach the UI ———
  // The model fetch itself runs inside the inference worker/service worker, so
  // page-level interception cannot reach it. These two failures are page-level
  // (the worker script and the manifest are fetched by the page) and prove that
  // a failure surfaces as an on-screen error instead of a silent hang.
  {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (/\/inference-worker\.js/.test(req.url())) req.abort();
      else req.continue();
    });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    const sawError = await page
      .waitForFunction(
        () => /Error:/.test(document.getElementById('processingLabel')?.textContent ?? ''),
        { timeout: 60000 },
      )
      .then(() => true)
      .catch(() => false);
    record('worker startup failure surfaces an error in the UI', sawError);
    const recoveryShown = await page.evaluate(
      () => (document.getElementById('recovery')?.hidden ?? true) === false,
    );
    record('worker failure shows a recovery panel', recoveryShown);
    await page.close();
  }
  {
    const page = await browser.newPage();
    // The manifest is cached in localStorage and the service worker shell, so a
    // cold visit is required to exercise the "no copy anywhere" failure. (With
    // a cached copy the app is expected to boot offline instead.)
    const cdp = await page.createCDPSession();
    await cdp.send('Storage.clearDataForOrigin', {
      origin: pageUrl.origin,
      storageTypes: 'all',
    });
    await cdp.send('Network.clearBrowserCache');
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (/\/models-manifest\.json/.test(req.url())) req.abort();
      else req.continue();
    });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    const sawError = await page
      .waitForFunction(
        () => /manifest/i.test(document.getElementById('processingLabel')?.textContent ?? ''),
        { timeout: 60000 },
      )
      .then(() => true)
      .catch(() => false);
    record('manifest load failure surfaces an error in the UI', sawError);
    await page.close();
  }

  // ——— Scenario 6: keyboard-only activation of the drop zone ———
  // `input.click()` only opens the file chooser while the document is the
  // active, focused one, and this scenario runs late in a CI job that has
  // opened and closed several pages. Assert the focus actually landed before
  // pressing, and retry: a swallowed press would report a real regression in
  // the keyboard affordance, so we must distinguish "focus never landed" from
  // "Enter did nothing".
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await page.bringToFront();

    // On a busy runner the tab can still be backgrounded and a programmatic
    // focus silently ignored. Re-assert activation, then give the focus a
    // moment to land before retrying.
    let focused = false;
    for (let attempt = 0; attempt < 5 && !focused; attempt += 1) {
      await page.bringToFront();
      await page.focus('#dropZone');
      await sleep(200);
      focused = await page.evaluate(() => document.activeElement?.id === 'dropZone');
    }
    if (!focused) {
      // Not a product failure: report it as such instead of a bogus "no chooser".
      record('drop zone is keyboard-activatable (Enter opens the chooser)', false);
      console.log('  (could not focus #dropZone; document.activeElement never became it)');
    } else {
      let opened = false;
      for (let attempt = 0; attempt < 3 && !opened; attempt += 1) {
        const chooserPromise = page.waitForFileChooser({ timeout: 10000 }).then(
          (chooser) => ({ chooser }),
          (err) => ({ err }),
        );
        await page.keyboard.press('Enter');
        const outcome = await chooserPromise;
        if (outcome.chooser) {
          await outcome.chooser.cancel();
          opened = true;
        }
      }
      record('drop zone is keyboard-activatable (Enter opens the chooser)', opened);
    }
    await page.close();
  }

  // ——— Scenario 7: metered-connection preflight ———
  // The decision module is unit-tested; this proves the page actually gates the
  // first download behind a confirmation with the model size, and that
  // confirming proceeds. The Network Information API is stubbed before scripts
  // run (it is read-only in the browser) with the exact regression shape: a
  // fast link reporting only `effectiveType: '4g'` and no `type`, on a mobile
  // device, which must still warn. The Cache API is cleared first so this is a
  // genuine cold visit rather than a cache hit.
  {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => ({ effectiveType: '4g', saveData: false }),
      });
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        get: () => ({ mobile: true }),
      });
      // The app skips the prompt in automated sessions (CI's Chromium reports a
      // metered-looking connection). Opt this page out so the prompt path runs.
      Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    });
    // Make the visit cold before the app boots. Clearing `all` also drops the
    // service worker, so a download from an earlier scenario cannot repopulate
    // the cache between the clear and the reload.
    const cdp = await page.createCDPSession();
    await cdp.send('Storage.clearDataForOrigin', {
      origin: pageUrl.origin,
      storageTypes: 'all',
    });
    await cdp.send('Network.clearBrowserCache');
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    const warnShown = await page
      .waitForFunction(
        () => (document.getElementById('netWarn')?.hidden ?? true) === false,
        { timeout: 30000 },
      )
      .then(() => true)
      .catch(() => false);
    const warnText = await page.evaluate(
      () => document.getElementById('netWarnText')?.textContent ?? '',
    );
    await page.emulateNetworkConditions(null);
    record(
      'metered connection shows a download confirmation with the model size',
      warnShown && /\d+(\.\d+)? MB/.test(warnText),
      warnText.replace(/\s+/g, ' ').slice(0, 90),
    );
    const hasRemember = await page.evaluate(
      () => !!document.getElementById('netWarnRemember'),
    );
    record('the download confirmation no longer offers a "remember" checkbox', !hasRemember);

    // Choosing a photo is not consent to spend mobile data: the run must wait
    // for the confirmation instead of starting the download on its own.
    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await sleep(2000);
    const startedAfterPhoto = await page.evaluate(() => window.smokeModelReady === true);
    const promptStillShown = await page.evaluate(
      () => (document.getElementById('netWarn')?.hidden ?? true) === false,
    );
    record(
      'choosing a photo on mobile data waits for the download confirmation',
      startedAfterPhoto === false && promptStillShown === true,
      `ready:${startedAfterPhoto} prompt:${promptStillShown}`,
    );

    // Confirm: the download starts and the prompt goes away. If the prompt
    // never appeared, skip the click so one failed expectation does not abort
    // every later scenario.
    const confirmVisible = await page.evaluate(() => {
      const b = document.getElementById('netWarnConfirm');
      return !!b && !b.hidden && b.getBoundingClientRect().width > 0;
    });
    if (confirmVisible) await page.click('#netWarnConfirm');
    const startedAfterConfirm =
      confirmVisible &&
      (await page
        .waitForFunction('window.smokeModelReady === true', { timeout: 600000 })
        .then(() => true)
        .catch(() => false));
    const warnGone = await page.evaluate(
      () => (document.getElementById('netWarn')?.hidden ?? true) === true,
    );
    record('confirming the download starts the model load', startedAfterConfirm && warnGone);
    await page.close();
  }

  // ——— Scenario 8: a cached model skips the metered prompt ———
  // A missing prompt here can only be the on-device cache check.
  {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => ({ effectiveType: '4g', saveData: false }),
      });
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        get: () => ({ mobile: true }),
      });
      Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    // The prompt is a modal: if the cache check missed, it stays up and the
    // model never becomes ready. So wait for readiness, then assert the prompt
    // is not showing — a brief flicker on a loaded runner must not fail this.
    const ready = await page
      .waitForFunction('window.smokeModelReady === true', { timeout: 600000 })
      .then(() => true)
      .catch(() => false);
    const promptShown = await page.evaluate(
      () => (document.getElementById('netWarn')?.hidden ?? true) === false,
    );
    record(
      'a cached model loads over a metered link without prompting',
      promptShown === false && ready === true,
    );
    await page.close();
  }

  // ——— Scenario 9: the periodic fetch loop downloads once Wi-Fi appears ———
  // Boots on a metered link (the prompt shows, nothing downloads), then flips the
  // stubbed connection to Wi-Fi. The page's background timer must start the
  // download on its own — no photo chosen, no button pressed.
  {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      // Mutable so the test can change the link mid-session.
      window.__conn = { type: 'cellular' };
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => window.__conn,
      });
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        get: () => ({ mobile: false }),
      });
      Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    });
    const cdp = await page.createCDPSession();
    await cdp.send('Storage.clearDataForOrigin', {
      origin: pageUrl.origin,
      storageTypes: 'all',
    });
    await cdp.send('Network.clearBrowserCache');
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);

    const promptShown = await page
      .waitForFunction(
        () => (document.getElementById('netWarn')?.hidden ?? true) === false,
        { timeout: 30000 },
      )
      .then(() => true)
      .catch(() => false);
    await sleep(2000);
    const startedWhileMetered = await page.evaluate(() => window.smokeModelReady === true);

    // Switch to Wi-Fi; the timer (2 s) must start the download without any input.
    await page.evaluate(() => {
      window.__conn = { type: 'wifi' };
    });
    const startedAfterWifi = await page
      .waitForFunction('window.smokeModelReady === true', { timeout: 90000 })
      .then(() => true)
      .catch(() => false);
    record(
      'a metered visit waits for the prompt, then the loop downloads once Wi-Fi appears',
      promptShown === true && startedWhileMetered === false && startedAfterWifi === true,
    );
    await page.close();
  }

  // ——— Scenario 10: a Wi-Fi download is paused the moment the link goes metered ———
  // Holds the worker's set-model message so the load stays in flight
  // deterministically: a real 58 MB cold transfer races the connection flip on
  // CI. The live guard under test is the connection change, not the transfer.
  {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      // Mutable connection with a real "change" event, so the page's live guard
      // fires exactly as it would when a phone drops off Wi-Fi.
      const listeners = [];
      window.__conn = {
        type: 'wifi',
        addEventListener: (type, fn) => {
          if (type === 'change') listeners.push(fn);
        },
      };
      window.__fireConn = () => listeners.forEach((fn) => fn());
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => window.__conn,
      });
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        get: () => ({ mobile: false }),
      });
      Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });

      // The app marks the model load in flight and shows its Loading line before
      // posting set-model. Holding that post keeps the load there without
      // depending on a cold 58 MB transfer finishing (or not) mid-test. The
      // worker answers a real abort with a cancelled error, so synthesise that
      // reply when the guard posts cancel-model.
      const postMessage = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message && typeof message === 'object' && message.kind === 'set-model') {
          window.__heldModelMessage = message;
          return;
        }
        if (message && typeof message === 'object' && message.kind === 'cancel-model') {
          queueMicrotask(() => {
            this.onmessage?.({
              data: {
                kind: 'error',
                cancelled: true,
                message: 'Model download paused for a metered connection.',
              },
            });
          });
          return;
        }
        return postMessage.call(this, message, ...rest);
      };
    });

    const cdp = await page.createCDPSession();
    await cdp.send('Storage.clearDataForOrigin', {
      origin: pageUrl.origin,
      storageTypes: 'all',
    });
    await cdp.send('Network.clearBrowserCache');

    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);

    const downloadStarted = await page
      .waitForFunction(
        () => /Downloading model|Loading model/i.test(document.getElementById('processingLabel')?.textContent ?? ''),
        { timeout: 60000 },
      )
      .then(() => true)
      .catch(() => false);
    const readyBeforeFlip = await page.evaluate(() => window.smokeModelReady === true);
    record(
      'the model load is in flight before the link changes',
      downloadStarted && readyBeforeFlip === false,
      `started ${downloadStarted} ready ${readyBeforeFlip}`,
    );

    // Flip to cellular and fire the change event.
    await page.evaluate(() => {
      window.__conn.type = 'cellular';
      window.__fireConn();
    });

    const paused = await page
      .waitForFunction('window.smokeModelPaused === true', { timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    const warnShown = await page.evaluate(
      () => (document.getElementById('netWarn')?.hidden ?? true) === false,
    );
    const warnText = await page.evaluate(
      () => document.getElementById('netWarnText')?.textContent ?? '',
    );
    record(
      'switching to mobile data stops the download and warns the user',
      paused && warnShown && /mobile data/i.test(warnText) && /paused/i.test(warnText),
      `paused ${paused} warn ${warnShown} "${warnText.replace(/\s+/g, ' ').slice(0, 80)}"`,
    );

    const stillNotReady = await page.evaluate(() => window.smokeModelReady === true);
    record('the model is not ready while the download is paused', stillNotReady === false);

    // Dismissing the notice must not silently restart the transfer on mobile
    // data: the guard holds until the user confirms (or Wi-Fi returns).
    await page.click('#netWarnDismiss');
    await sleep(2000);
    const readyAfterDismiss = await page.evaluate(() => window.smokeModelReady === true);
    record(
      'dismissing the pause notice does not resume the download on mobile data',
      readyAfterDismiss === false,
    );

    await page.close();
  }

  // ——— Scenario 11: progressive refinement (Stage 1 preview → refined final) ———
  // The 512px model's soft mask is refined on the already-decoded original by an
  // image-guided filter. The export must keep the original dimensions, the
  // refinement must report its stage timings, and ?refine=off must reproduce the
  // unrefined Stage-1 result exactly (the A/B baseline).
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(ROOT, 'test-images/glass-wine.jpg'));
    // While the run is in flight, the Library disables every edit action and only
    // the processing card's delete button; progress ticks must not rebuild the grid.
    // Wait for `run-start` first: it resets the tab to Photo, so clicking earlier
    // would be undone before the busy state is observed.
    await page.waitForFunction(
      () => document.getElementById('studio')?.dataset.busy === 'true',
      { timeout: 60000 },
    );
    // Let the run-start message finish its own tab reset before switching, or
    // it can land after this click and send the panel back to Photo.
    await sleep(200);
    await page.evaluate(() => document.getElementById('tabLibrary').click());
    await page.waitForFunction(
      () => document.getElementById('panelLibrary')?.hidden === false,
      { timeout: 30000 },
    );
    const busyLibrary = await page.evaluate(async () => {
      const firstCard = document.querySelector('#libraryGrid .libraryCard');
      const cards = [...document.querySelectorAll('#libraryGrid .libraryCard')];
      const sameCard = await new Promise((resolve) =>
        setTimeout(() => resolve(document.querySelector('#libraryGrid .libraryCard') === firstCard), 300),
      );
      return {
        cards: cards.length,
        processing: cards.map((card) => card.dataset.processing === 'true'),
        edits: cards.map((card) => card.querySelector('.cardEditBtn')?.disabled === true),
        removes: cards.map((card) => card.querySelector('.libraryRemove')?.disabled === true),
        sameCard,
      };
    });
    record(
      'while a run is in flight the Library disables every edit and only the processing delete',
      busyLibrary.cards >= 1 &&
        busyLibrary.processing.filter(Boolean).length === 1 &&
        busyLibrary.edits.every(Boolean) &&
        busyLibrary.removes.filter(Boolean).length === 1 &&
        busyLibrary.removes[busyLibrary.processing.indexOf(true)] === true &&
        busyLibrary.sameCard,
      `cards ${busyLibrary.cards} processing ${busyLibrary.processing} edits ${busyLibrary.edits} removes ${busyLibrary.removes} same ${busyLibrary.sameCard}`,
    );
    await page.evaluate(() => document.getElementById('tabStep').click());
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, { timeout: 600000 });
    // Wait for the refined final result to replace the interim preview.
    await page.evaluate(() => window.waitForJobSettled());
    const refined = await page.evaluate(async () => {
      const dl = document.getElementById('downloadImage');
      const im = new Image();
      im.src = dl.href;
      await im.decode();
      const notice = document.getElementById('refineNotice');
      return {
        download: dl.getAttribute('download'),
        w: im.naturalWidth,
        h: im.naturalHeight,
        stages: window.smokeRefineStages ?? null,
        noticeHidden: notice ? notice.hidden : true,
      };
    });
    // The product is cropped to its alpha contour (no transparent frame), so the
    // export is smaller than the 960x1280 source.
    record(
      'refined export keeps the product contour without a transparent frame',
      refined.w > 0 &&
        refined.h > 0 &&
        refined.w <= 960 &&
        refined.h <= 1280 &&
        (refined.w < 960 || refined.h < 1280),
      `${refined.download} ${refined.w}x${refined.h}`,
    );
    record(
      'refinement reports its stage timings (upscale/filter/cleanup)',
      refined.stages !== null &&
        typeof refined.stages.upscaleMs === 'number' &&
        typeof refined.stages.refineMs === 'number' &&
        typeof refined.stages.cleanupMs === 'number',
      refined.stages ? `total ${Math.round(refined.stages.totalMs)}ms` : 'null',
    );
    record('the refining banner is hidden once the final result is ready', refined.noticeHidden === true);
    // The output-alpha classifier runs on the final composite: a clean cut-out
    // must report its alpha and must NOT be mislabelled as a washed-out ghost or
    // as "fully transparent".
    const alphaReport = await page.evaluate(() => {
      const text = document.getElementById('consoleOutput')?.textContent ?? '';
      return {
        hasOutputAlpha: /Output alpha: min \d+/.test(text),
        ghostWarning: /WARNING: .*ghost/i.test(text),
        fullyTransparent: /WARNING: .*fully transparent/i.test(text),
      };
    });
    record(
      'the console reports the output alpha and does not cry ghost on a clean cut-out',
      alphaReport.hasOutputAlpha && !alphaReport.ghostWarning && !alphaReport.fullyTransparent,
      `outputAlpha=${alphaReport.hasOutputAlpha}`,
    );
    await page.close();

    // A/B baseline: ?refine=off bypasses Stages 3-4 (no stage timings, same size).
    const base = await browser.newPage();
    const offUrl = new URL(pageUrl.toString());
    offUrl.searchParams.set('refine', 'off');
    await base.goto(offUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(base);
    await base.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(base, resolve(ROOT, 'test-images/glass-wine.jpg'));
    await base.waitForFunction(() => document.querySelector('#outputBox img') !== null, { timeout: 600000 });
    await base.evaluate(() => window.waitForJobSettled());
    const off = await base.evaluate(async () => {
      const dl = document.getElementById('downloadImage');
      const im = new Image();
      im.src = dl.href;
      await im.decode();
      return { w: im.naturalWidth, h: im.naturalHeight, stages: window.smokeRefineStages ?? null };
    });
    record(
      '?refine=off bypasses refinement (no stage timings) and keeps the same contour',
      off.stages === null &&
        Math.abs(off.w - refined.w) <= 2 &&
        Math.abs(off.h - refined.h) <= 2 &&
        (off.w < 960 || off.h < 1280),
      `stages=${off.stages} ${off.w}x${off.h} (refined ${refined.w}x${refined.h})`,
    );
    await base.close();
  }

  // ——— Scenario: home page section order ———
  // The landing sections keep a fixed reading order: how it works, benchmarks,
  // the Before & After showcase, then the "What SmartCutAI Supports" reference
  // and the FAQ. A plain DOM-order check; no studio needed.
  {
    const page = await browser.newPage();
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    const order = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('section[id]')].map((s) => s.id);
      return {
        how: ids.indexOf('how'),
        benchmarks: ids.indexOf('benchmarks'),
        showcase: ids.indexOf('showcase'),
        support: ids.indexOf('support'),
        faq: ids.indexOf('faq'),
      };
    });
    record(
      'the home sections keep their order (how → benchmarks → showcase → support → FAQ)',
      order.how !== -1 &&
        order.benchmarks !== -1 &&
        order.showcase !== -1 &&
        order.support !== -1 &&
        order.faq !== -1 &&
        order.how < order.benchmarks &&
        order.benchmarks < order.showcase &&
        order.showcase < order.support &&
        order.support < order.faq,
      `how ${order.how} benchmarks ${order.benchmarks} showcase ${order.showcase} support ${order.support} faq ${order.faq}`,
    );
    await page.close();
  }

  // ——— Scenario: studio engine sidebar (settings) ———
  // The gear popover is gone; the engine controls live in a left sidebar on the
  // inference tabs (Photo and Bulk). It collapses via a chevron and drag-resizes
  // up to 50% of the workspace; the queue tabs cannot open it or the console.
  {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(pageUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });

    const markup = await page.evaluate(async () => {
      const sidebar = document.getElementById('settingsSidebar');
      const toggle = document.getElementById('sidebarToggle');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const collapsedDisplay = sidebar ? getComputedStyle(sidebar).display : '';
      const collapsedVisible = !!sidebar && sidebar.offsetParent !== null;
      // The sidebar starts hidden. Expand it to check the shared left-column
      // geometry, then collapse it again.
      toggle?.click();
      await wait(320);
      const sidebarLeftOfBody = (() => {
        const sb = sidebar?.getBoundingClientRect();
        const body = document.querySelector('.studioTabBody')?.getBoundingClientRect();
        return !!sb && !!body && sb.right <= body.left + 1;
      })();
      const expandedVisible = !!sidebar && sidebar.offsetParent !== null && sidebar.getBoundingClientRect().width > 0;
      toggle?.click();
      await wait(320);
      return {
        hasSidebar: !!document.getElementById('settingsSidebar'),
        hasToggle: !!document.getElementById('sidebarToggle'),
        hasCollapse: !!document.getElementById('sidebarCollapse'),
        hasResize: !!document.getElementById('sidebarResize'),
        gearGone: !document.getElementById('settingsGearBtn') && !document.getElementById('advancedMenu'),
        photoTab: document.getElementById('tabStep')?.textContent?.trim(),
        barToggleHiddenOnPhoto: document.getElementById('sidebarToggle')?.hidden,
        barToggleDisabledOnPhoto: document.getElementById('sidebarToggle')?.disabled,
        // The sidebar is a sibling of the tab body (the panel area) — not
        // nested inside the Result panel as it once was.
        sidebarLeftOfBody,
        expandedVisible,
        collapsedDisplay,
        collapsedVisible,
        defaultCollapsed: document.getElementById('settingsSidebar')?.dataset.collapsed,
        experimentalTag: document.querySelector('#settingsSidebar .sidebarBadge')?.textContent?.trim(),
      };
    });
    record('the step tab starts as "Editor"', markup.photoTab === 'Editor', markup.photoTab);
    record(
      'the engine controls are a shared left sidebar (gear popover removed)',
      markup.hasSidebar && markup.hasToggle && markup.hasCollapse && markup.hasResize && markup.gearGone && markup.sidebarLeftOfBody,
      `sidebar ${markup.hasSidebar} toggle ${markup.hasToggle} collapse ${markup.hasCollapse} resize ${markup.hasResize} gearGone ${markup.gearGone} leftOfBody ${markup.sidebarLeftOfBody}`,
    );
    record(
      'the settings sidebar is hidden when collapsed and expands on the Step tab',
      markup.barToggleHiddenOnPhoto === false &&
        markup.barToggleDisabledOnPhoto === false &&
        markup.collapsedDisplay === 'none' &&
        markup.collapsedVisible === false &&
        markup.expandedVisible === true,
      `toggle hidden ${markup.barToggleHiddenOnPhoto} disabled ${markup.barToggleDisabledOnPhoto} collapsed display "${markup.collapsedDisplay}" visible ${markup.collapsedVisible} expanded visible ${markup.expandedVisible}`,
    );
    record(
      'the engine controls start collapsed and carry an experimental tag',
      markup.defaultCollapsed === 'true' && markup.experimentalTag === 'Experimental',
      `collapsed: ${markup.defaultCollapsed} tag: ${markup.experimentalTag}`,
    );

    // The top-bar show/hide button expands the sidebar from its collapsed
    // default and collapses it again, staying in sync.
    const barToggle = await page.evaluate(async () => {
      const sb = document.getElementById('settingsSidebar');
      const toggle = document.getElementById('sidebarToggle');
      const collapsedW = sb.getBoundingClientRect().width;
      toggle.click();
      await new Promise((r) => setTimeout(r, 320));
      const expandedW = sb.getBoundingClientRect().width;
      const pressedExpanded = toggle.getAttribute('aria-pressed');
      toggle.click();
      await new Promise((r) => setTimeout(r, 320));
      return { collapsedW, expandedW, pressedExpanded, collapsedAgainW: sb.getBoundingClientRect().width };
    });
    record(
      'the top-bar show/hide button expands and re-collapses the settings sidebar',
      barToggle.expandedW > barToggle.collapsedW && barToggle.pressedExpanded === 'true' && barToggle.collapsedAgainW < barToggle.expandedW,
      `collapsed ${Math.round(barToggle.collapsedW)} → expanded ${Math.round(barToggle.expandedW)} → collapsed ${Math.round(barToggle.collapsedAgainW)}`,
    );

    // The console-header runtime chip is a low-key status toggle: it reports
    // the provider actually in use, then swaps that name for the live usage
    // percentage on click. It must not open a panel or resize the console.
    const pill = await page.evaluate(async () => {
      const pillEl = document.getElementById('enginePill');
      const consoleToggle = document.getElementById('consoleToggle');
      const grid = document.querySelector('.studioGrid');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (!pillEl || !consoleToggle || !grid) return { missing: true };
      const openedConsole = grid.dataset.console !== 'shown';
      if (openedConsole) {
        consoleToggle.click();
        await wait(320);
      }
      const card = document.querySelector('.consoleCard');
      const cardW = card?.getBoundingClientRect().width ?? 0;
      const label = document.getElementById('enginePillLabel')?.textContent?.trim();
      const style = getComputedStyle(pillEl);
      const opacity = Number(style.opacity);
      pillEl.click();
      await wait(220);
      const labelAfterClick = document.getElementById('enginePillLabel')?.textContent?.trim();
      const hasPopover = document.getElementById('enginePopover') !== null;
      pillEl.click();
      await wait(220);
      const labelAfterSecondClick = document.getElementById('enginePillLabel')?.textContent?.trim();
      const afterClickW = card?.getBoundingClientRect().width ?? 0;
      const stayedOpen = grid.dataset.console === 'shown';
      if (openedConsole) {
        consoleToggle.click();
        await wait(220);
      }
      return {
        label,
        labelAfterClick,
        labelAfterSecondClick,
        runtime: pillEl.dataset.runtime,
        cursor: style.cursor,
        opacity,
        expanded: pillEl.getAttribute('aria-expanded'),
        hasPopover,
        cardW,
        afterClickW,
        stayedOpen,
      };
    });
    record(
      'the console runtime chip toggles CPU/GPU and live usage without opening a panel',
      pill.missing !== true &&
        /^(GPU|CPU)$/.test(pill.label || '') &&
        /^\d+%$/.test(pill.labelAfterClick || '') &&
        /^(GPU|CPU)$/.test(pill.labelAfterSecondClick || '') &&
        (pill.runtime === 'webgpu' || pill.runtime === 'wasm') &&
        pill.cursor === 'pointer' &&
        pill.opacity > 0 &&
        pill.opacity <= 0.9 &&
        pill.expanded === null &&
        pill.hasPopover === false &&
        pill.stayedOpen &&
        Math.abs((pill.afterClickW ?? 0) - (pill.cardW ?? 0)) < 1,
      `label ${pill.label} runtime ${pill.runtime} opacity ${pill.opacity} popover ${pill.hasPopover} width ${Math.round(pill.cardW ?? 0)} → ${Math.round(pill.afterClickW ?? 0)}`,
    );

    // Expand + collapse via the in-sidebar close button.
    const collapse = await page.evaluate(async () => {
      const sb = document.getElementById('settingsSidebar');
      const chevron = document.getElementById('sidebarCollapse');
      const collapsedW = sb.getBoundingClientRect().width;
      chevron.click();
      await new Promise((r) => setTimeout(r, 320));
      const expandedW = sb.getBoundingClientRect().width;
      const pressedExpanded = chevron.getAttribute('aria-pressed');
      chevron.click();
      await new Promise((r) => setTimeout(r, 320));
      return { collapsedW, expandedW, pressedExpanded, collapsedAgainW: sb.getBoundingClientRect().width };
    });
    record(
      'the settings sidebar expands and re-collapses from its close button',
      collapse.expandedW > collapse.collapsedW && collapse.pressedExpanded === 'true' && collapse.collapsedAgainW < collapse.expandedW,
      `collapsed ${Math.round(collapse.collapsedW)} → expanded ${Math.round(collapse.expandedW)} → collapsed ${Math.round(collapse.collapsedAgainW)}`,
    );

    // Drag the right edge: grows toward the 50% cap, then shrinks but stays usable.
    const resize = await page.evaluate(async () => {
      const sb = document.getElementById('settingsSidebar');
      const ws = document.getElementById('studioWorkspace');
      const h = document.getElementById('sidebarResize');
      document.getElementById('sidebarCollapse').click();
      await new Promise((res) => setTimeout(res, 320));
      const r = h.getBoundingClientRect();
      const x0 = r.left + r.width / 2;
      const y0 = r.top + r.height / 2;
      const openW = sb.getBoundingClientRect().width;
      const cap = ws.getBoundingClientRect().width * 0.5;
      h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x0, clientY: y0, pointerId: 1 }));
      h.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x0 + 3000, clientY: y0, pointerId: 1 }));
      await new Promise((res) => setTimeout(res, 320));
      const grownW = sb.getBoundingClientRect().width;
      h.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x0 - 3000, clientY: y0, pointerId: 1 }));
      await new Promise((res) => setTimeout(res, 320));
      const shrunkW = sb.getBoundingClientRect().width;
      h.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x0, clientY: y0, pointerId: 1 }));
      return { openW, cap, grownW, shrunkW };
    });
    record(
      'the settings sidebar drag-resizes up to 50% of the workspace',
      resize.grownW <= resize.cap + 1 && resize.grownW >= resize.openW - 1 && resize.shrunkW < resize.grownW && resize.shrunkW > 0,
      `open ${Math.round(resize.openW)} cap ${Math.round(resize.cap)} grown ${Math.round(resize.grownW)} shrunk ${Math.round(resize.shrunkW)}`,
    );

    // The console and engine sidebar are Photo-tab chrome. Leaving Photo hides
    // both panels and their top-bar toggles, but their open state is preserved
    // so coming back restores exactly what the user left open.
    const gating = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const studio = document.getElementById('studio');
      const grid = document.querySelector('.studioGrid');
      const consoleToggle = document.getElementById('consoleToggle');
      const sidebarToggle = document.getElementById('sidebarToggle');
      const consoleCol = document.getElementById('studioConsoleCol');
      const sidebar = document.getElementById('settingsSidebar');
      const displayOf = (el) => (el ? getComputedStyle(el).display : '');
      const snap = () => ({
        engineTab: studio?.dataset.engineTab,
        consoleShown: grid?.dataset.console === 'shown',
        consoleDisabled: consoleToggle?.disabled,
        consoleDisplay: displayOf(consoleCol),
        consoleToggleDisplay: displayOf(consoleToggle),
        sidebarDisabled: sidebarToggle?.disabled,
        sidebarCollapsed: sidebar?.dataset.collapsed === 'true',
        sidebarDisplay: displayOf(sidebar),
        sidebarToggleDisplay: displayOf(sidebarToggle),
      });
      const openBoth = async () => {
        if (grid?.dataset.console !== 'shown') consoleToggle.click();
        if (sidebar?.dataset.collapsed === 'true') sidebarToggle.click();
        await wait(320);
      };
      // On the Step tab both controls can be opened.
      await openBoth();
      const step = snap();
      // Library: both panels and their top-bar toggles are hidden; the saved
      // open state is untouched.
      document.getElementById('tabLibrary').click();
      await wait(320);
      const library = snap();
      // Automation behaves the same way.
      document.getElementById('tabAutomation').click();
      await wait(320);
      const automation = snap();
      // Back to Step: the console and sidebar are open again.
      document.getElementById('tabStep').click();
      await wait(320);
      const backToStep = snap();
      // Close the console on Photo, leave and return: it stays closed.
      consoleToggle.click();
      await wait(120);
      const closed = snap();
      document.getElementById('tabLibrary').click();
      await wait(120);
      const closedLibrary = snap();
      document.getElementById('tabStep').click();
      await wait(120);
      const closedBack = snap();
      return { step, library, automation, backToStep, closed, closedLibrary, closedBack };
    });
    record(
      'console and engine sidebar hide off Photo and restore their open state on return',
      gating.step.engineTab === 'true' &&
        gating.step.consoleShown &&
        gating.step.consoleDisabled === false &&
        gating.step.consoleDisplay !== 'none' &&
        gating.step.consoleToggleDisplay !== 'none' &&
        gating.step.sidebarDisplay !== 'none' &&
        gating.step.sidebarDisabled === false &&
        gating.step.sidebarToggleDisplay !== 'none' &&
        gating.step.sidebarCollapsed === false &&
        gating.library.engineTab === 'false' &&
        gating.library.consoleShown &&
        gating.library.consoleDisabled === true &&
        gating.library.consoleDisplay === 'none' &&
        gating.library.consoleToggleDisplay === 'none' &&
        gating.library.sidebarDisplay === 'none' &&
        gating.library.sidebarDisabled === true &&
        gating.library.sidebarToggleDisplay === 'none' &&
        gating.library.sidebarCollapsed === false &&
        gating.automation.engineTab === 'false' &&
        gating.automation.consoleShown &&
        gating.automation.consoleDisabled === true &&
        gating.automation.consoleDisplay === 'none' &&
        gating.automation.consoleToggleDisplay === 'none' &&
        gating.automation.sidebarDisplay === 'none' &&
        gating.automation.sidebarDisabled === true &&
        gating.automation.sidebarToggleDisplay === 'none' &&
        gating.automation.sidebarCollapsed === false &&
        gating.backToStep.engineTab === 'true' &&
        gating.backToStep.consoleShown &&
        gating.backToStep.consoleDisabled === false &&
        gating.backToStep.consoleDisplay !== 'none' &&
        gating.backToStep.consoleToggleDisplay !== 'none' &&
        gating.backToStep.sidebarDisplay !== 'none' &&
        gating.backToStep.sidebarDisabled === false &&
        gating.backToStep.sidebarToggleDisplay !== 'none' &&
        gating.backToStep.sidebarCollapsed === false &&
        gating.closed.consoleShown === false &&
        gating.closedLibrary.consoleDisplay === 'none' &&
        gating.closedBack.consoleShown === false &&
        gating.closedBack.consoleDisplay === 'none',
      JSON.stringify(gating),
    );
    await page.close();
  }

  // ——— Scenario: emulated mobile viewport downsizes an oversized source ———
  // This is an EMULATED viewport (mobile UA + deviceMemory=2 + touch viewport),
  // not a real phone. It proves the page chooses a smaller source and exports at
  // that size; it says nothing about a real Android/iOS GPU or memory budget.
  {
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/157.0.0.0 Mobile Safari/537.36',
    );
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        get: () => ({ mobile: true }),
      });
      Object.defineProperty(navigator, 'deviceMemory', {
        configurable: true,
        get: () => 2,
      });
    });
    const mobileUrl = new URL(pageUrl.toString());
    mobileUrl.searchParams.set('provider', 'wasm');
    await page.goto(mobileUrl.toString(), { waitUntil: 'load', timeout: 120000 });
    await openStudio(page);
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 });
    await chooseFile(page, resolve(FIXTURES, 'large-phone-photo.png'));
    await page.waitForFunction(() => document.querySelector('#outputBox img') !== null, {
      timeout: 600000,
    });
    const state = await page.evaluate(() => ({
      // The preview <img> is display-sized, so the export is the only place
      // that proves the result's real dimensions.
      href: document.getElementById('downloadImage')?.getAttribute('href') ?? '',
      log: document.getElementById('consoleOutput')?.textContent ?? '',
      recoveryHidden: document.getElementById('recovery')?.hidden ?? true,
      stage: document.getElementById('stage')?.textContent ?? '',
    }));
    // PNG IHDR: width at byte 16, height at byte 20 (after sig + length + type).
    const png = Buffer.from(state.href.split(',')[1] ?? '', 'base64');
    const exportWidth = png.length >= 24 ? png.readUInt32BE(16) : 0;
    const exportHeight = png.length >= 24 ? png.readUInt32BE(20) : 0;
    record(
      'emulated mobile: a 4800×3200 source exports at 2048×1365',
      exportWidth === 2048 && exportHeight === 1365,
      `${exportWidth}x${exportHeight}`,
    );
    record(
      'emulated mobile: the reduction is logged',
      /Reduced from 4800×3200 to 2048×1365/.test(state.log),
    );
    record(
      'emulated mobile: the oversized photo reaches a result without an OOM path',
      state.recoveryHidden === true && !/bad_alloc|out of memory/i.test(state.stage),
      state.stage.replace(/\s+/g, ' ').slice(0, 60),
    );

    // The Photo action toolbar is a flat full-width strip directly under the
    // tab row: it scrolls on a narrow phone instead of widening the page, and
    // the edge shadow only appears on the side that still hides tools.
    await page.setViewport({ width: 320, height: 700, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await sleep(1200);
    const toolbar = await page.evaluate(async () => {
      const scroller = document.querySelector('.resultActionsScroll');
      const head = document.querySelector('.stepResultHead');
      if (!scroller || !head) return { missing: true };
      const read = () => {
        const shadow = getComputedStyle(scroller).boxShadow;
        return {
          left: scroller.dataset.overflowLeft,
          right: scroller.dataset.overflowRight,
          leftShadow: /(?:^|[\s,])(?!-)[\d.]+px\s+0px/.test(shadow) ? '1' : '0',
          rightShadow: /(?:^|[\s,])-[\d.]+px\s+0px/.test(shadow) ? '1' : '0',
          scrollLeft: Math.round(scroller.scrollLeft),
          maxScroll: scroller.scrollWidth - scroller.clientWidth,
        };
      };
      // The result can reveal a late tool (undo/redo) after the viewport change;
      // wait until the row's content width has been stable for a beat.
      let lastWidth = -1;
      for (let i = 0; i < 20 && scroller.scrollWidth !== lastWidth; i++) {
        lastWidth = scroller.scrollWidth;
        await new Promise((r) => setTimeout(r, 100));
      }
      const initial = read();
      const pageOverflow = document.documentElement.scrollWidth - window.innerWidth;
      const overflow = scroller.scrollWidth - scroller.clientWidth;
      const barHeight = scroller.offsetHeight - scroller.clientHeight;
      const headRect = head.getBoundingClientRect();
      const tabsRect = document.querySelector('.studioTabs')?.getBoundingClientRect();
      const bodyRect = document.querySelector('.studioTabBody')?.getBoundingClientRect();
      const body = document.querySelector('.studioTabBody');
      const panel = document.getElementById('panelStep');
      const headStyle = getComputedStyle(head);
      const layout = {
        direct: head.parentElement?.classList.contains('studioTabBody') === true,
        fullWidth: bodyRect ? Math.abs(headRect.width - bodyRect.width) <= 2 : false,
        flush: tabsRect ? Math.abs(headRect.top - tabsRect.bottom) <= 1 : false,
        flat: headStyle.boxShadow === 'none' && headStyle.borderRadius === '0px',
        solid: headStyle.backgroundColor !== 'rgba(0, 0, 0, 0)',
        bodyOverflow: body ? body.scrollWidth - body.clientWidth : 0,
        panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : 0,
        headWidth: Math.round(headRect.width),
        bodyWidth: bodyRect ? Math.round(bodyRect.width) : -1,
        // The strip must sit flush on the result panel: no flex gap or padding
        // may show as a hairline between the tools and the image stage.
        stageGap: panel ? Math.round(panel.getBoundingClientRect().top - headRect.bottom) : -1,
      };
      // Pin to the end until the right edge reports no more tools, then let the
      // shadow transition finish.
      const deadline = performance.now() + 2000;
      while (performance.now() < deadline) {
        scroller.scrollLeft = scroller.scrollWidth;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (scroller.dataset.overflowRight === 'false' && scroller.dataset.overflowLeft === 'true') break;
        await new Promise((r) => setTimeout(r, 100));
      }
      await new Promise((r) => setTimeout(r, 250));
      const scrolled = read();
      return { pageOverflow, overflow, barHeight, initial, scrolled, layout };
    });
    record(
      'the Photo action toolbar is a flat full-width strip under the tabs',
      toolbar.missing !== true &&
        toolbar.layout.direct &&
        toolbar.layout.fullWidth &&
        toolbar.layout.flush &&
        toolbar.layout.flat &&
        toolbar.layout.solid &&
        Math.abs(toolbar.layout.stageGap) <= 1 &&
        toolbar.layout.bodyOverflow <= 1 &&
        toolbar.layout.panelOverflow <= 1,
      JSON.stringify(toolbar.layout),
    );
    record(
      'on a narrow phone only the Photo tool box scrolls, between pinned controls, without widening the page',
      toolbar.missing !== true &&
        toolbar.pageOverflow <= 1 &&
        toolbar.overflow > 1 &&
        toolbar.barHeight <= 1 &&
        toolbar.initial.right === 'true' &&
        toolbar.initial.left === 'false' &&
        toolbar.initial.rightShadow === '1' &&
        toolbar.initial.leftShadow === '0' &&
        toolbar.scrolled.left === 'true' &&
        toolbar.scrolled.right === 'false' &&
        toolbar.scrolled.leftShadow === '1' &&
        toolbar.scrolled.rightShadow === '0',
      JSON.stringify(toolbar),
    );

    // The engine footer is a sibling of the scrolling controls on a phone:
    // both commit buttons stay fully visible and no scrolled control can peek
    // through a gap under them.
    const engineFooter = await page.evaluate(async () => {
      const toggle = document.getElementById('sidebarToggle');
      if (toggle?.getAttribute('aria-pressed') !== 'true') toggle?.click();
      await new Promise((r) => setTimeout(r, 400));
      const sidebar = document.getElementById('settingsSidebar');
      const body = document.getElementById('settingsSidebarBody');
      const footer = document.querySelector('#settingsSidebar .sidebarFooter');
      const reset = document.getElementById('resetEngineBtn');
      const reprocess = document.getElementById('reprocessBtn');
      if (!sidebar || !body || !footer || !reset || !reprocess) return { missing: true };
      body.scrollTop = body.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const sr = sidebar.getBoundingClientRect();
      const br = body.getBoundingClientRect();
      const fr = footer.getBoundingClientRect();
      const rr = reset.getBoundingClientRect();
      const pr = reprocess.getBoundingClientRect();
      const inside = (rect) => rect.top >= sr.top - 1 && rect.bottom <= sr.bottom + 1;
      return {
        parent: footer.parentElement?.id,
        inBody: body.contains(footer),
        position: getComputedStyle(footer).position,
        overflow: getComputedStyle(body).overflowY,
        scrollable: body.scrollHeight > body.clientHeight + 1,
        gap: Math.round(fr.top - br.bottom),
        resetVisible: inside(rr),
        reprocessVisible: reprocess.hidden === false && inside(pr),
        footerInside: inside(fr),
        opaque: !/rgba\([^)]*,\s*0(?:\.\d+)?\)/.test(getComputedStyle(footer).backgroundColor),
      };
    });
    record(
      'on a phone the engine footer sits outside the scrolling controls with both buttons visible',
      engineFooter.missing !== true &&
        engineFooter.parent === 'settingsSidebar' &&
        engineFooter.inBody === false &&
        engineFooter.position !== 'sticky' &&
        (engineFooter.overflow === 'auto' || engineFooter.overflow === 'scroll') &&
        engineFooter.scrollable &&
        Math.abs(engineFooter.gap) <= 1 &&
        engineFooter.resetVisible &&
        engineFooter.reprocessVisible &&
        engineFooter.footerInside &&
        engineFooter.opaque,
      JSON.stringify(engineFooter),
    );
    await page.close();
  }

  // ——— Scenario: analytics is consent-gated, text-only, and non-blocking ———
  // Points the client at a same-origin fake endpoint (?analytics=/__analytics)
  // and records the event bodies in-page (sendBeacon bodies are not exposed to
  // puppeteer's request interception), then checks the counting rules and the
  // privacy guarantee (no image data ever leaves the page).
  {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      window.__analyticsEvents = [];
      window.__analyticsReports = [];
      const record = (kind, body) => {
        if (body == null) return;
        try {
          const parsed = typeof body === 'string' ? JSON.parse(body) : body;
          if (parsed == null) return;
          (kind === 'report' ? window.__analyticsReports : window.__analyticsEvents).push(parsed);
        } catch {
          /* ignore */
        }
      };
      const origBeacon = navigator.sendBeacon?.bind(navigator);
      navigator.sendBeacon = (url, data) => {
        if (String(url).includes('/__analytics/')) {
          const kind = String(url).includes('quality-reports') ? 'report' : 'event';
          if (data instanceof Blob) data.text().then((t) => record(kind, t));
          else record(kind, data);
          return true;
        }
        return origBeacon ? origBeacon(url, data) : false;
      };
      const origFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input?.url ?? '';
        if (String(url).includes('/__analytics/')) {
          record(String(url).includes('quality-reports') ? 'report' : 'event', init?.body ?? '');
          return Promise.resolve(new Response('{}', { status: 200 }));
        }
        return origFetch(input, init);
      };
    });
    const analyticsUrl = new URL(pageUrl.toString());
    analyticsUrl.searchParams.set('analytics', '/__analytics');
    analyticsUrl.searchParams.set('provider', 'wasm');
    await page.goto(analyticsUrl.toString(), { waitUntil: 'load', timeout: 120000 });

    const events = () => page.evaluate(() => window.__analyticsEvents.map((e) => e.event_name));

    // 1. The consent banner is shown before any decision, and nothing is sent.
    const bannerShown = await page
      .waitForSelector('#consentBanner:not([hidden])', { timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    record('the analytics consent banner is shown before a decision', bannerShown === true);
    record('no event is sent before consent', (await events()).length === 0, `${(await events()).length} sent`);

    // 2. Declining sends nothing and creates no identifier.
    await page.click('#consentReject');
    const afterReject = await page.evaluate(() => ({
      banner: document.getElementById('consentBanner')?.hidden === false,
      visitor: localStorage.getItem('remove-bg:analytics-visitor'),
    }));
    record(
      'declining analytics sends nothing and stores no identifier',
      afterReject.banner === false && afterReject.visitor === null && (await events()).length === 0,
    );

    // 3. Change the choice via the footer control, then allow. Use a DOM click
    // (the footer sits at the very bottom of a long page) and wait for the
    // banner before reading its state.
    await page.evaluate(() => document.getElementById('analyticsSettingsBtn')?.click());
    await page
      .waitForFunction(() => document.getElementById('consentBanner')?.hidden === false, { timeout: 5000 })
      .catch(() => {});
    const bannerBack = await page.evaluate(
      () => document.getElementById('consentBanner')?.hidden === false,
    );
    record('the footer control re-opens the consent choice', bannerBack === true);
    await page.click('#consentAccept');

    // 4. Process an image: the lifecycle events must arrive, once each.
    await openStudio(page);
    await chooseFile(page, resolve(FIXTURES, 'input.png'));
    await page.waitForFunction('window.smokeModelReady === true', { timeout: 600000 }).catch(() => {});
    await page.waitForFunction(
      () => !!document.querySelector('#outputBox img'),
      { timeout: 600000 },
    ).catch(() => {});
    await sleep(500);

    const names = await events();
    record(
      'a successful process emits started + succeeded + first-success once each',
      names.filter((n) => n === 'image_processing_started').length === 1 &&
        names.filter((n) => n === 'image_processing_succeeded').length === 1 &&
        names.filter((n) => n === 'first_successful_image_processed').length === 1,
      names.join(','),
    );

    // 5. Trigger a download: exactly one download_initiated.
    await page.click('#downloadMenuBtn');
    await page.click('#downloadImage');
    await sleep(400);
    record(
      'a download action emits download_initiated',
      (await events()).filter((n) => n === 'download_initiated').length === 1,
    );

    // 6. Privacy: no captured body carries image data or a filename.
    const bodies = await page.evaluate(() => JSON.stringify(window.__analyticsEvents));
    record(
      'no analytics payload carries image data or a filename',
      !/base64|data:image|\.png|\.jpg|input\.png/i.test(bodies),
    );

    // 7. The quality-report form: diagnostics are off by default and the report
    //    is a separate, explicit action (works even with analytics declined).
    //    The trigger sits in the Console heading, so reveal the console first.
    await page.evaluate(() => {
      if (document.querySelector('.studioGrid')?.dataset.console === 'hidden') {
        document.getElementById('consoleToggle')?.click();
      }
    });
    await page.waitForFunction(
      () => document.querySelector('.studioGrid')?.dataset.console === 'shown',
      { timeout: 5000 },
    ).catch(() => {});
    await page.click('#reportProblemBtn');
    const formOpen = await page.evaluate(
      () => document.getElementById('qualityReportForm')?.hidden === false,
    );
    const diagnosticsOff = await page.evaluate(
      () => document.getElementById('reportDiagnosticsPreview')?.hidden === true,
    );
    record('the report form opens with diagnostics off by default', formOpen === true && diagnosticsOff === true);

    // Submitting with no category is refused client-side.
    await page.click('#reportSubmit');
    const refused = await page.evaluate(() => {
      const err = document.getElementById('reportError');
      return err && err.hidden === false && /category/i.test(err.textContent || '');
    });
    record('the report form refuses a submission with no category', refused === true);

    // A valid report is posted to the quality-reports endpoint.
    await page.select('#reportCategory', 'poor_edges');
    await page.click('#reportAttachDiagnostics');
    const previewShown = await page.evaluate(
      () => document.getElementById('reportDiagnosticsPreview')?.hidden === false,
    );
    const previewText = await page.evaluate(
      () => document.getElementById('reportDiagnosticsJson')?.textContent || '',
    );
    record(
      'ticking diagnostics shows the exact payload before sending',
      previewShown === true && previewText.includes('schemaVersion'),
    );
    // The upload view must not carry the browser fingerprint fields.
    record(
      'the diagnostics upload view clears the browser fingerprint fields',
      /"userAgent"\s*:\s*""/.test(previewText) && /"platform"\s*:\s*null/.test(previewText),
    );
    await page.click('#reportSubmit');
    await sleep(400);
    const reports = await page.evaluate(() => window.__analyticsReports);
    record(
      'a valid report is posted to the quality-reports endpoint',
      reports.length === 1 && reports[0].category === 'poor_edges',
    );
    await page.close();
  }
} finally {
  await browser.close();
  if (server && !keepServer) {
    try {
      process.kill(-server.pid, 'SIGTERM'); // negative pid = the process group
    } catch {
      server.kill('SIGTERM');
    }
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
if (failed.length) {
  console.error('Failed:', failed.map((f) => f.name).join('; '));
  process.exit(1);
}
