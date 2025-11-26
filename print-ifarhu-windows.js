#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const puppeteer = require('puppeteer');
const yargs = require('yargs/yargs');

async function run({ url, user, pass, cedula, outPath, sumatraPath }) {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 1000 });

    await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });

    // Login
    if (await page.$('#txtusuario')) await page.type('#txtusuario', user, { delay: 30 });
    if (await page.$('#txtpass')) await page.type('#txtpass', pass, { delay: 30 });

    if (await page.$('#cmdAceptar')) {
      await Promise.all([
        page.click('#cmdAceptar'),
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
      ]);
    } else {
      await page.evaluate(() => { const f = document.querySelector('form'); if (f) f.submit(); }).catch(()=>{});
      await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(()=>{});
    }

    // Buscar registro
    const searchImg = await page.$('input[name="ImageButton1"], input#ImageButton1');
    if (searchImg) {
      await Promise.all([
        searchImg.click(),
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
      ]);
    } else {
      await page.waitForTimeout(800);
    }

    // Activar checkbox opcedula (puede postback)
    if (await page.$('#opcedula')) {
      await page.click('#opcedula').catch(()=>{});
      await page.waitForTimeout(800);
    } else if (await page.$('input[name="opcedula"]')) {
      await page.click('input[name="opcedula"]').catch(()=>{});
      await page.waitForTimeout(800);
    }

    // Rellenar cédula
    const cedSelector = '#txtcedula';
    if (await page.$(cedSelector)) {
      await page.evaluate((sel, val) => {
        const el = document.querySelector(sel);
        if (el) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
      }, cedSelector, cedula);
    } else if (await page.$('input[name="txtcedula"]')) {
      await page.evaluate((val) => {
        const el = document.querySelector('input[name="txtcedula"]');
        if (el) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
      }, cedula);
    } else {
      throw new Error('No encontré el input de cédula (#txtcedula).');
    }

    // Click en Buscar (btnBuscCedula)
    if (await page.$('#btnBuscCedula')) {
      await Promise.all([
        page.click('#btnBuscCedula'),
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
      ]);
    } else {
      await page.waitForTimeout(800);
    }

    // Click en Ver (buscar imagen con alt="Ver" o similar)
    const viewImg = await page.$("img[alt='Ver']");
    if (viewImg) {
      await Promise.all([
        viewImg.click(),
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
      ]).catch(()=>{});
    } else {
      // intentar onclick que haga postback
      const viewByOnclick = await page.$x("//img[contains(@onclick, \"ver\") or contains(@onclick, \"GridView1')\")]");
      if (viewByOnclick.length > 0) {
        await Promise.all([
          viewByOnclick[0].click(),
          page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
        ]).catch(()=>{});
      } else {
        await page.waitForTimeout(1200);
      }
    }

    // Manejar posible popup: si hay una nueva pestaña con contenido distinto, usarla
    let finalPage = page;
    const pages = await browser.pages();
    if (pages.length > 1) {
      // escoger la última que no sea la original
      finalPage = pages[pages.length - 1];
      await finalPage.bringToFront();
      await finalPage.waitForTimeout(500);
    }

    await finalPage.waitForTimeout(800);

    // Generar PDF
    const pdfBuffer = await finalPage.pdf({ format: 'A4', printBackground: true });
    const out = outPath || path.join(os.tmpdir(), `ifarhu_${cedula.replace(/\W+/g,'')}.pdf`);
    fs.writeFileSync(out, pdfBuffer);
    console.log('PDF generado en:', out);

    // Imprimir en Windows
    // Preferencia: SumatraPDF (silencioso). Fallback: PowerShell Start-Process -Verb Print (usa el visor por defecto).
    let sumatraExe = sumatraPath;
    if (!sumatraExe) {
      const progFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
      const progFilesx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
      const candidates = [
        path.join(progFiles, 'SumatraPDF', 'SumatraPDF.exe'),
        path.join(progFilesx86, 'SumatraPDF', 'SumatraPDF.exe')
      ];
      sumatraExe = candidates.find(p => fs.existsSync(p));
    }

    if (sumatraExe && fs.existsSync(sumatraExe)) {
      console.log('SumatraPDF encontrado en:', sumatraExe);
      // -print-to-default imprime en impresora por defecto; -silent evita UI
      const args = ['-print-to-default', out];
      const r = spawnSync(sumatraExe, args, { stdio: 'inherit' });
      if (r.error) {
        console.warn('Error ejecutando SumatraPDF:', r.error);
      } else {
        console.log('Comando SumatraPDF ejecutado, salida:', r.status);
      }
    } else {
      console.log('SumatraPDF no encontrado, usando PowerShell Start-Process -Verb Print (abrirá el visor por defecto).');
      // Instrucción PowerShell
      const psCmd = `Start-Process -FilePath "${out}" -Verb Print`;
      spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd], { stdio: 'inherit' });
      console.log('Comando PowerShell enviado (se abrirá el visor por defecto para imprimir).');
    }

    return out;
  } finally {
    await browser.close();
  }
}

const argv = yargs(process.argv.slice(2))
  .option('url', { type: 'string', default: 'http://apps.ifarhu.gob.pa/buniversal/login.aspx' })
  .option('user', { type: 'string', demandOption: true })
  .option('pass', { type: 'string', demandOption: true })
  .option('cedula', { type: 'string', demandOption: true })
  .option('out', { type: 'string' })
  .option('sumatra', { type: 'string', describe: 'Ruta completa a SumatraPDF.exe (opcional).' })
  .help().argv;

run({ url: argv.url, user: argv.user, pass: argv.pass, cedula: argv.cedula, outPath: argv.out, sumatraPath: argv.sumatra })
  .then(o => { console.log('Hecho. Archivo:', o); process.exit(0); })
  .catch(err => { console.error('Error:', err); process.exit(1); });
