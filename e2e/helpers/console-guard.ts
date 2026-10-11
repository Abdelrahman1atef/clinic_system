// 026 (US6, R24, FR-036): every spec fails on a CSP violation, an uncaught page error, or an i18next
// `missingKey` log — not just on the assertion it happened to be checking. Attach once per page with
// `installConsoleGuard(page)`; `assertNoViolations()` throws (with every message collected) if anything was seen.
import type { Page } from '@playwright/test';

const MISSING_KEY_RE = /i18next::translator:\s*missingKey/i;
const CSP_RE = /Content Security Policy|Refused to (load|execute|connect)/i;

export interface ConsoleGuard {
  assertNoViolations: () => void;
}

export function installConsoleGuard(page: Page): ConsoleGuard {
  const violations: string[] = [];

  page.on('console', (msg) => {
    const text = msg.text();
    // Deliberately narrow (R24: "CSP violations, uncaught errors and i18next missingKey") — Chromium also logs
    // a console "error" for every failed network response (e.g. an expected 401 before sign-in, or a 404 a
    // component handles), which is normal REST behaviour, not a bug, and would otherwise fail every spec.
    if (CSP_RE.test(text)) {
      violations.push(`CSP violation: ${text}`);
    } else if (MISSING_KEY_RE.test(text)) {
      violations.push(`i18next missingKey: ${text}`);
    }
  });

  page.on('pageerror', (err) => {
    violations.push(`uncaught error: ${err.message}`);
  });

  return {
    assertNoViolations: () => {
      if (violations.length > 0) {
        throw new Error(`console guard caught ${violations.length} violation(s):\n${violations.join('\n')}`);
      }
    },
  };
}
