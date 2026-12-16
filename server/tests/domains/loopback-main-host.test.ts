import { env } from '../../src/config/env';
import { hostnameOf, mainHostnames } from '../../src/shared/tenant-hosts';
import * as tenantService from '../../src/modules/tenant-host/tenant-host.service';

/**
 * #95: in development the app is served at `http://localhost:5173`, and the same server opened as `http://127.0.0.1:5173`
 * was answered `unknown_address` - a full-page "Address not in use" notice, with the right address sitting in the error's
 * own `main_url`. The dev walk found it on a fresh clone, where it is an easy first impression that the app is broken.
 *
 * The service is called directly rather than over HTTP so the case needs no database: the main-address answer is decided
 * before any lookup, which is the property under test.
 */
const mutableEnv = env as unknown as Record<string, unknown>;
const saved = { CLIENT_URL: env.CLIENT_URL, CORS_ORIGINS: env.CORS_ORIGINS, TENANT_SUBDOMAINS: env.TENANT_SUBDOMAINS, APP_BASE_DOMAIN: env.APP_BASE_DOMAIN };

const withMainAddress = (clientUrl: string, cors = '') => Object.assign(mutableEnv, { CLIENT_URL: clientUrl, CORS_ORIGINS: cors, TENANT_SUBDOMAINS: false, APP_BASE_DOMAIN: 'localhost' });

afterEach(() => Object.assign(mutableEnv, saved));

describe('the main address on a loopback dev server (#95)', () => {
  it('answers main for every name of the loopback interface when the main address is one of them', async () => {
    withMainAddress('http://localhost:5173');
    expect(hostnameOf('http://[::1]:5173')).toBe('[::1]');
    for (const host of ['localhost:5173', '127.0.0.1:5173', '[::1]:5173']) {
      expect(mainHostnames()).toContain(hostnameOf(host));
      // Without the fix the two address forms reach the directory lookup, which answers "no clinic here" and becomes a 404.
      await expect(tenantService.describe(host)).resolves.toEqual({ main: true });
    }
  });

  it('leaves a deployment whose main address is a real hostname exactly as it was', async () => {
    withMainAddress('https://app.clinic.example', 'https://console.clinic.example');
    expect(mainHostnames().sort()).toEqual(['app.clinic.example', 'console.clinic.example']);
    for (const loopback of ['localhost', '127.0.0.1', '[::1]']) expect(mainHostnames()).not.toContain(loopback);
  });
});
