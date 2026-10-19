import type { SandboxPage } from './billing-webhook.service';

/**
 * 032 (research R4): the sandbox gateway's hosted page — bilingual, no card field and no script: one button per test
 * card, and a cancel button, posting back to the same address. Every inserted value is escaped.
 */
type Translate = (key: string, options?: Record<string, unknown>) => string;

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const renderSandboxPage = (page: SandboxPage, t: Translate, language: 'en' | 'ar', action: string): string => {
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const body = page.expired
    ? `<p class="notice">${escape(t('sandbox_pay.expired'))}</p>`
    : `<p class="notice">${escape(t('sandbox_pay.notice'))}</p>
    ${page.kind === 'card_setup' ? `<p><strong>${escape(t('sandbox_pay.card_setup'))}</strong></p>` : `<p><strong>${escape(t('sandbox_pay.amount', { amount: page.amount }))}</strong></p>`}
    ${page.description ? `<p>${escape(t('sandbox_pay.for', { description: page.description }))}</p>` : ''}
    <form method="post" action="${escape(action)}">
      <fieldset><legend>${escape(t('sandbox_pay.choose'))}</legend>
        ${page.cards.map((card) => `<button type="submit" name="card" value="${escape(card.id)}">${escape(language === 'ar' ? card.label_ar : card.label)}</button>`).join('\n        ')}
      </fieldset>
      <button type="submit" name="card" value="cancel" class="cancel">${escape(t('sandbox_pay.cancel'))}</button>
    </form>`;
  return `<!doctype html>
<html lang="${language}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(t('sandbox_pay.title'))}</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f4f6f8; color: #1d2733; margin: 0; padding: 24px 16px; }
  main { max-width: 480px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 24px; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  h1 { font-size: 1.25rem; margin: 0 0 12px; }
  .notice { background: #fff6e0; border-radius: 8px; padding: 12px; }
  fieldset { border: 0; padding: 0; margin: 16px 0; display: grid; gap: 8px; }
  legend { font-weight: 600; margin-bottom: 8px; }
  button { font: inherit; padding: 12px; border-radius: 8px; border: 1px solid #c5ced8; background: #fff; cursor: pointer; text-align: start; }
  button:hover, button:focus-visible { border-color: #1f6feb; outline: 2px solid #1f6feb; outline-offset: 1px; }
  .cancel { width: 100%; text-align: center; background: #eef1f4; }
  @media (prefers-color-scheme: dark) {
    body { background: #11161c; color: #e6edf3; } main { background: #1b222b; box-shadow: none; }
    .notice { background: #3a3020; } button { background: #1b222b; color: inherit; border-color: #3b4652; } .cancel { background: #252e38; }
  }
</style>
</head>
<body>
<main>
  <h1>${escape(t('sandbox_pay.heading'))}</h1>
  ${body}
</main>
</body>
</html>`;
};
