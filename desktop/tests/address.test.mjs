import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAddress } from '../scripts/address.mjs';

// T021 (079 WP-27): the address is baked into a shipped binary, so the rules that make a build shippable are checked here rather than on a
// clinic's machine. Each refusal names the problem, because the person building it needs to know which rule they broke.
test('accepts the two shapes a customer can have', () => {
  assert.deepEqual(checkAddress('https://clinic.local'), { ok: true, address: 'https://clinic.local' });
  assert.deepEqual(checkAddress('https://smile.kelancare.app'), { ok: true, address: 'https://smile.kelancare.app' });
  assert.deepEqual(checkAddress('https://clinic.local:8443'), { ok: true, address: 'https://clinic.local:8443' });
});

test('refuses plain http, which the API guards would refuse at run time', () => {
  assert.equal(checkAddress('http://clinic.local').problem, 'not-https');
});

test('refuses a path, a trailing slash and credentials', () => {
  assert.equal(checkAddress('https://clinic.local/').problem, 'trailing-slash');
  assert.equal(checkAddress('https://clinic.local/app').problem, 'has-path');
  assert.equal(checkAddress('https://user:pw@clinic.local').problem, 'has-credentials');
  assert.equal(checkAddress('https://clinic.local/?a=1').problem, 'has-path');
});

test('refuses nothing at all, with its own problem rather than a generic one', () => {
  assert.equal(checkAddress(undefined).problem, 'missing');
  assert.equal(checkAddress('   ').problem, 'missing');
  assert.equal(checkAddress('clinic.local').problem, 'not-a-url');
});
