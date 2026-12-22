// Draws the app icons from the knight in js/pieces.js. Needs Playwright.
import { createRequire } from 'node:module';
import { pieceSvg } from '../js/pieces.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0;background:linear-gradient(90deg,#36439f 50%,#f8c8d4 50%)}svg{position:absolute;inset:13%;width:74%;stroke:#1b1d3a;stroke-width:4;stroke-linejoin:round;stroke-linecap:round;fill:#fff}.line{fill:none}.dot{fill:#1b1d3a;stroke:none}</style>${pieceSvg('n', 'w')}`);
  await page.screenshot({ path: new URL(`../icons/icon-${size}.png`, import.meta.url).pathname });
  await page.close();
}
await browser.close();
