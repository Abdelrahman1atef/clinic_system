import { describe, it, expect, afterEach } from 'vitest';
import { SAME_ORIGIN, baseOf, rebaseApp, rebaseAppLinks } from '../src/islands/base';

/** D3 P5: the public site names no API address and (optionally) takes the clinic app's address from /site-config.js at run time. */
const setConfig = (appUrl: unknown) => {
  (globalThis as { __SITE_CONFIG__?: unknown }).__SITE_CONFIG__ = { appUrl };
};

afterEach(() => {
  delete (globalThis as { __SITE_CONFIG__?: unknown }).__SITE_CONFIG__;
  document.body.innerHTML = '';
});

describe('baseOf', () => {
  it('is empty for the page’s own origin and trims a trailing slash otherwise', () => {
    expect(baseOf(SAME_ORIGIN)).toBe('');
    expect(baseOf('https://api.test/')).toBe('https://api.test');
    expect(baseOf('https://api.test')).toBe('https://api.test');
  });
});

describe('rebaseApp', () => {
  const build = 'https://build.test';

  it('keeps the build-time address without a runtime one', () => {
    expect(rebaseApp(`${build}/signup?lang=ar`, build)).toBe(`${build}/signup?lang=ar`);
  });

  it('moves a link into the clinic app to the runtime address', () => {
    setConfig('https://app.example.com/');
    expect(rebaseApp(`${build}/signup?lang=ar&s=dentistry`, build)).toBe('https://app.example.com/signup?lang=ar&s=dentistry');
  });

  it('leaves every other link alone', () => {
    setConfig('https://app.example.com');
    expect(rebaseApp('/en/pricing/', build)).toBe('/en/pricing/');
    expect(rebaseApp('https://elsewhere.test/signup', build)).toBe('https://elsewhere.test/signup');
    expect(rebaseApp('https://build.test.evil.test/signup', build)).toBe('https://build.test.evil.test/signup');
  });

  it.each(['', 'javascript:alert(1)', '//evil.test', 'ftp://x.test', 42, null])('ignores a runtime address that is not a plain http(s) URL (%s)', (bad) => {
    setConfig(bad);
    expect(rebaseApp(`${build}/login`, build)).toBe(`${build}/login`);
  });
});

describe('rebaseAppLinks', () => {
  it('rewrites the links of the page that point into the clinic app', () => {
    setConfig('https://app.example.com');
    document.body.innerHTML = '<a id="a" href="https://build.test/login">in</a><a id="b" href="/en/">out</a>';
    rebaseAppLinks('https://build.test');
    expect(document.getElementById('a')?.getAttribute('href')).toBe('https://app.example.com/login');
    expect(document.getElementById('b')?.getAttribute('href')).toBe('/en/');
  });

  it('does nothing without a runtime address', () => {
    document.body.innerHTML = '<a id="a" href="https://build.test/login">in</a>';
    rebaseAppLinks('https://build.test');
    expect(document.getElementById('a')?.getAttribute('href')).toBe('https://build.test/login');
  });
});
