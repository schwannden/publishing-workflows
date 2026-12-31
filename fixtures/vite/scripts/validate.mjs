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

const home = await read('index.html');
assert.match(home, /<h1\b[^>]*>/, '/ missing h1');
assert.match(home, /<(?:img|link)\b[^>]*\/logo\.svg[^>]*>/, '/ missing /logo.svg');
assert.equal(canonicalOf(home), 'https://vite.example.org/', '/ canonical');

const script = home.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/);
assert.ok(script, 'index.html missing built script');
const bundle = await read(script[1].replace(/^\//, ''));
assert.ok(bundle.trim().length > 0, 'built script is empty');

const notFound = await read('404.html');
assert.match(notFound, /<h1\b[^>]*>/, '404.html missing h1');
assert.match(notFound, /\/logo\.svg/, '404.html missing /logo.svg');

const logo = await read('logo.svg');
assert.ok(logo.includes('<svg') && logo.trim().length > 0, 'logo.svg is empty');

console.log('validated vite output: /, /404.html, /logo.svg');
