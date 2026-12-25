import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const PAGES = [
  "index.html",
  "about.html",
  "candigo.html",
  "nutrisight.html",
  "seriesflix.html",
  "yelp-analytics.html"
];

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 375, height: 812 }
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".ico": "image/x-icon"
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, "http://127.0.0.1");
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === "/") relPath = "/index.html";
      const filePath = path.resolve(ROOT_DIR, "." + relPath);

      if (!filePath.startsWith(ROOT_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function launchBrowser() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (executablePath && fs.existsSync(executablePath)) {
    return chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
  }
  try {
    return await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  } catch (err) {
    if (fs.existsSync("/usr/bin/google-chrome")) {
      return chromium.launch({
        executablePath: "/usr/bin/google-chrome",
        headless: true,
        args: ["--no-sandbox"]
      });
    }
    throw err;
  }
}

async function runTests() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await launchBrowser();
  const failures = [];

  try {
    for (const pageFile of PAGES) {
      // Static HTML check for lang="en" before JS runs
      const rawHtml = fs.readFileSync(path.join(ROOT_DIR, pageFile), "utf8");
      assert.match(rawHtml, /<html\b[^>]*\blang="en"/i, `${pageFile}: static <html> must declare lang="en"`);

      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          locale: "en-US"
        });
        const page = await context.newPage();

        await page.goto(`${baseUrl}/${pageFile}`, { waitUntil: "load" });
        await page.waitForTimeout(1200);
        if (pageFile === "index.html") {
          await page.waitForFunction(() => {
            const el = document.querySelector('[data-i18n="hero_insights"]');
            return !el || parseFloat(getComputedStyle(el).opacity) >= 0.99;
          }, { timeout: 5000 }).catch(() => {});
        }

        // 1. Run axe-core WCAG 2.2 Level A & AA scan
        const axeResults = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
          .analyze();

        if (axeResults.violations.length > 0) {
          const summary = axeResults.violations
            .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
            .join("\n  ");
          failures.push(`${pageFile} [${vp.name}] axe-core violations:\n  ${summary}`);
        }

        // 2. Semantic landmarks, single <h1>, heading order, skip link, and menu button checks
        const checks = await page.evaluate(() => {
          const htmlLang = document.documentElement.getAttribute("lang");
          const headers = document.querySelectorAll("header").length;
          const navs = document.querySelectorAll('nav#site-nav-menu[aria-label]').length;
          const mains = document.querySelectorAll('main#main-content[tabindex="-1"]').length;
          const allMains = document.querySelectorAll("main").length;
          const footers = document.querySelectorAll("footer#contact").length;
          const h1s = document.querySelectorAll("h1").length;

          const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((el) =>
            Number(el.tagName.slice(1))
          );
          let skippedLevel = false;
          for (let i = 1; i < headings.length; i++) {
            if (headings[i] - headings[i - 1] > 1) {
              skippedLevel = true;
              break;
            }
          }

          const skipLink = document.querySelector('a.skip-link[href="#main-content"]');
          const firstFocusable = document.body.querySelector(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          );
          const skipLinkIsFirst = !!(skipLink && firstFocusable === skipLink);

          const menuBtn = document.querySelector("button.menu-button");
          const menuBtnOk = !!(
            menuBtn &&
            menuBtn.getAttribute("type") === "button" &&
            menuBtn.getAttribute("aria-label") &&
            menuBtn.getAttribute("aria-expanded") === "false" &&
            menuBtn.getAttribute("aria-controls") === "site-nav-menu"
          );

          const grainHidden = document.getElementById("grain-overlay")?.getAttribute("aria-hidden") === "true";
          const appEl = document.getElementById("app");
          const canvasHidden = !appEl || Array.from(appEl.querySelectorAll("canvas")).every(
            (c) => c.getAttribute("aria-hidden") === "true"
          );

          return {
            htmlLang,
            headers,
            navs,
            mains,
            allMains,
            footers,
            h1s,
            headings,
            skippedLevel,
            skipLinkIsFirst,
            menuBtnOk,
            grainHidden,
            canvasHidden
          };
        });

        assert.equal(checks.htmlLang, "en", `${pageFile} [${vp.name}]: html lang must be "en"`);
        assert.equal(checks.headers, 1, `${pageFile} [${vp.name}]: expected 1 <header>`);
        assert.equal(checks.navs, 1, `${pageFile} [${vp.name}]: expected 1 <nav id="site-nav-menu" aria-label>`);
        assert.equal(checks.mains, 1, `${pageFile} [${vp.name}]: expected 1 <main id="main-content" tabindex="-1">`);
        assert.equal(checks.allMains, 1, `${pageFile} [${vp.name}]: expected exactly 1 <main>`);
        assert.equal(checks.footers, 1, `${pageFile} [${vp.name}]: expected 1 <footer id="contact">`);
        assert.equal(checks.h1s, 1, `${pageFile} [${vp.name}]: expected exactly 1 <h1>`);
        assert.equal(checks.skippedLevel, false, `${pageFile} [${vp.name}]: heading levels must not skip (${checks.headings.join(",")})`);
        assert.equal(checks.skipLinkIsFirst, true, `${pageFile} [${vp.name}]: skip link must be first focusable element`);
        assert.equal(checks.menuBtnOk, true, `${pageFile} [${vp.name}]: .menu-button must be native button with ARIA`);
        assert.equal(checks.grainHidden, true, `${pageFile} [${vp.name}]: #grain-overlay must have aria-hidden="true"`);
        assert.equal(checks.canvasHidden, true, `${pageFile} [${vp.name}]: WebGL canvas must have aria-hidden="true"`);

        // 3. Skip link keyboard activation moves focus to #main-content
        await page.keyboard.press("Tab");
        const focusedClass = await page.evaluate(() => document.activeElement?.className || "");
        assert.ok(focusedClass.includes("skip-link"), `${pageFile} [${vp.name}]: first Tab must focus .skip-link`);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
        const activeIdAfterSkip = await page.evaluate(() => document.activeElement?.id || "");
        assert.equal(activeIdAfterSkip, "main-content", `${pageFile} [${vp.name}]: activating skip link must focus #main-content`);

        // 4. Page-specific checks on index.html
        if (pageFile === "index.html") {
          const indexChecks = await page.evaluate(() => {
            const smallImgs = Array.from(document.querySelectorAll("#itemsWrapper .thumb-img__small img"));
            const largeImgs = Array.from(document.querySelectorAll("#itemsWrapper .thumb-img__large img"));
            const svgs = Array.from(document.querySelectorAll("header svg"));
            const deadTextLinks = document.querySelectorAll('a.text-span[href="#"], a.text-span-load[href="#"]').length;
            const workHref = document.querySelector(".nav-link._1")?.getAttribute("href");
            const langFr = document.querySelectorAll('[lang="fr"]').length;
            const langEs = document.querySelectorAll('[lang="es"]').length;
            const langAr = document.querySelectorAll('[lang="ar"][dir="rtl"]').length;

            return {
              smallImgCount: smallImgs.length,
              smallImgsHaveAlt: smallImgs.every((img) => (img.getAttribute("alt") || "").trim().length > 0),
              largeImgCount: largeImgs.length,
              largeImgsEmptyAlt: largeImgs.every((img) => img.getAttribute("alt") === ""),
              svgCount: svgs.length,
              svgsHidden: svgs.every(
                (svg) => svg.getAttribute("aria-hidden") === "true" && svg.getAttribute("focusable") === "false"
              ),
              deadTextLinks,
              workHref,
              langFr,
              langEs,
              langAr
            };
          });

          assert.equal(indexChecks.smallImgCount, 4, "index.html: expected 4 small project thumbnails");
          assert.equal(indexChecks.smallImgsHaveAlt, true, "index.html: small project thumbnails must have descriptive alt");
          assert.equal(indexChecks.largeImgCount, 4, "index.html: expected 4 large project thumbnails");
          assert.equal(indexChecks.largeImgsEmptyAlt, true, "index.html: large duplicate thumbnails must have alt=''");
          assert.equal(indexChecks.svgCount, 2, "index.html: expected 2 decorative header SVGs");
          assert.equal(indexChecks.svgsHidden, true, "index.html: decorative SVGs must have aria-hidden and focusable=false");
          assert.equal(indexChecks.deadTextLinks, 0, "index.html: must have 0 dead <a href='#'> static text wrappers");
          assert.equal(indexChecks.workHref, "#case", "index.html: Work link must point to #case");
          assert.ok(indexChecks.langFr >= 3, "index.html: expected lang='fr' on multilingual elements");
          assert.ok(indexChecks.langEs >= 3, "index.html: expected lang='es' on multilingual elements");
          assert.ok(indexChecks.langAr >= 3, "index.html: expected lang='ar' dir='rtl' on Arabic elements");
        }

        // 5. Mobile menu keyboard & Escape behavior
        if (vp.name === "mobile") {
          const menuBtn = page.locator("button.menu-button");
          await menuBtn.click();
          await page.waitForTimeout(150);

          const openState = await page.evaluate(() => {
            const btn = document.querySelector("button.menu-button");
            const nav = document.getElementById("site-nav-menu");
            return {
              expanded: btn?.getAttribute("aria-expanded"),
              label: btn?.getAttribute("aria-label"),
              focusInNav: !!(nav && nav.contains(document.activeElement))
            };
          });

          assert.equal(openState.expanded, "true", `${pageFile} [mobile]: aria-expanded must be true when open`);
          assert.equal(openState.label, "Close menu", `${pageFile} [mobile]: aria-label must update to Close menu`);
          assert.equal(openState.focusInNav, true, `${pageFile} [mobile]: opening menu must move focus into nav`);

          await page.keyboard.press("Escape");
          await page.waitForTimeout(150);

          const closedState = await page.evaluate(() => {
            const btn = document.querySelector("button.menu-button");
            return {
              expanded: btn?.getAttribute("aria-expanded"),
              label: btn?.getAttribute("aria-label"),
              focusOnBtn: document.activeElement === btn
            };
          });

          assert.equal(closedState.expanded, "false", `${pageFile} [mobile]: aria-expanded must be false after Escape`);
          assert.equal(closedState.label, "Open menu", `${pageFile} [mobile]: aria-label must restore to Open menu`);
          assert.equal(closedState.focusOnBtn, true, `${pageFile} [mobile]: Escape must restore focus to .menu-button`);
        }

        if (axeResults.violations.length === 0) {
          console.log(`PASS: ${pageFile} [${vp.name}] — 0 WCAG 2.2 A/AA violations & all semantic checks passed`);
        } else {
          console.error(`FAIL: ${pageFile} [${vp.name}] — ${axeResults.violations.length} axe-core violation(s)`);
        }
        await context.close();
      }
    }

    // 6. Verify i18n attribute localization for fr and es
    for (const [lang, expected] of [
      ["fr", { skip: "Aller au contenu principal", nav: "Navigation principale", open: "Ouvrir le menu", close: "Fermer le menu" }],
      ["es", { skip: "Saltar al contenido principal", nav: "Navegación principal", open: "Abrir menú", close: "Cerrar menú" }]
    ]) {
      const context = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: "en-US" });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/index.html?lang=${lang}`, { waitUntil: "load" });
      await page.waitForTimeout(300);

      const i18nState = await page.evaluate(() => ({
        htmlLang: document.documentElement.getAttribute("lang"),
        skipText: document.querySelector(".skip-link")?.textContent?.trim(),
        navLabel: document.getElementById("site-nav-menu")?.getAttribute("aria-label"),
        menuLabel: document.querySelector("button.menu-button")?.getAttribute("aria-label")
      }));

      assert.equal(i18nState.htmlLang, lang, `i18n [${lang}]: html lang mismatch`);
      assert.equal(i18nState.skipText, expected.skip, `i18n [${lang}]: skip link text mismatch`);
      assert.equal(i18nState.navLabel, expected.nav, `i18n [${lang}]: nav aria-label mismatch`);
      assert.equal(i18nState.menuLabel, expected.open, `i18n [${lang}]: menu button open aria-label mismatch`);

      await page.locator("button.menu-button").click();
      await page.waitForTimeout(100);
      const openLabel = await page.locator("button.menu-button").getAttribute("aria-label");
      assert.equal(openLabel, expected.close, `i18n [${lang}]: menu button close aria-label mismatch`);

      console.log(`PASS: i18n [${lang}] — localized navigation ARIA and skip-link labels verified`);
      await context.close();
    }

    if (failures.length > 0) {
      console.error("\nAccessibility failures detected:\n" + failures.join("\n\n"));
      process.exitCode = 1;
    } else {
      console.log("\nAll 6 pages passed WCAG 2.2 Level A & AA checks across desktop and mobile viewports!");
    }
  } finally {
    await browser.close();
    server.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
