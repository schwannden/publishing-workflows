import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);

async function read(file) {
  try {
    return await readFile(new URL(file, dist), 'utf8');
  } catch {
    assert.fail(`expected build output ${file}`);
  }
}

function canonicalOf(html) {
  const link = html.match(/<link\b[^>]*\brel="canonical"[^>]*>/);
  assert.ok(link, 'missing canonical link');
  const href = link[0].match(/\bhref="([^"]+)"/);
  assert.ok(href, 'canonical link missing href');
  return href[1];
}

function assertPage(html, label, canonicalUrl) {
  assert.match(html, /<h1\b[^>]*>/, `${label} missing h1`);
  assert.match(html, /<(?:img|link)\b[^>]*\/logo\.svg[^>]*>/, `${label} missing /logo.svg`);
  assert.equal(canonicalOf(html), canonicalUrl, `${label} canonical`);
}

const home = await read('index.html');
assertPage(home, '/', 'https://astro.example.org/');

const about = await read('about/index.html');
assertPage(about, '/about/', 'https://astro.example.org/about/');

const notFound = await read('404.html');
assert.match(notFound, /<h1\b[^>]*>/, '404.html missing h1');
assert.match(notFound, /\/logo\.svg/, '404.html missing /logo.svg');

const logo = await read('logo.svg');
assert.ok(logo.includes('<svg') && logo.trim().length > 0, 'logo.svg is empty');

console.log('validated astro output: /, /about/, /404.html, /logo.svg');
