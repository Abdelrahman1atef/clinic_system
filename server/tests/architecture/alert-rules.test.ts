import fs from 'fs';
import path from 'path';

/**
 * 029 (FR-024, FR-025, T052): the provisioned day-one alert rules match contracts/alerts.md — seven rules, their
 * thresholds, windows and severities; every query except the heartbeat's leaves out synthetic lines; every rule links a
 * runbook section that exists in docs/operations/logging.md and a provisioned dashboard; no literal `$` that Grafana's
 * environment expansion would swallow.
 *
 * js-yaml ships with Jest (istanbul's config loader); it is read here only to parse the provisioning file.
 */
const yaml = require('js-yaml') as { safeLoad: (text: string) => unknown };

const repoRoot = path.resolve(__dirname, '../../..');
const alertingDir = path.join(repoRoot, 'deploy/observability/grafana/provisioning/alerting');
const rulesText = fs.readFileSync(path.join(alertingDir, 'rules.yaml'), 'utf8');

type Query = { refId: string; datasourceUid: string; relativeTimeRange?: { from: number; to: number }; model: { expr?: string; expression?: string; type?: string; queryType?: string } };
type Rule = {
  uid: string;
  title: string;
  condition: string;
  for: string;
  noDataState: string;
  execErrState: string;
  dashboardUid: string;
  panelId: number;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  data: Query[];
};
const file = yaml.safeLoad(rulesText) as { groups: { name: string; folder: string; interval: string; rules: Rule[] }[] };
const rules = file.groups.flatMap((g) => g.rules);
const byUid = new Map(rules.map((r) => [r.uid, r]));

const lokiQueries = (rule: Rule) => rule.data.filter((q) => q.datasourceUid === 'loki').map((q) => q.model.expr ?? '');
const condition = (rule: Rule) => rule.data.find((q) => q.refId === rule.condition)?.model.expression ?? '';

/** contracts/alerts.md, one row per rule: window(s) in the Loki queries, threshold in the condition, severity. */
const CONTRACT: Record<string, { windows: string[]; condition: string; severity: string; also?: string[] }> = {
  'obs-error-spike': { windows: ['[5m]', '[1h] offset 5m'], condition: '$A > 5 * $B && $A >= 10', severity: 'critical', also: ['level="error"', ') / 12'] },
  'obs-5xx-ratio': { windows: ['[5m]'], condition: '$B >= 50 && $A / $B > 0.02', severity: 'critical', also: ['event="http.request"', 'status>=500'] },
  'obs-signin-burst': { windows: ['[5m]'], condition: '$A > 10', severity: 'security', also: ['sum by (ip)', 'event="auth.login.failed"'] },
  'obs-logs-stopped': { windows: ['[10m]'], condition: '$A > 0', severity: 'critical', also: ['absent_over_time(', 'event="app.heartbeat"'] },
  'obs-dependency-failing': {
    windows: ['[5m]'],
    condition: '$A >= 5',
    severity: 'warning',
    also: ['event=~"outbound.call|queue.unavailable|message.dispatch.failed"', 'outcome!="ok"', 'sum by (target'],
  },
  'obs-process-crash': { windows: ['[5m]'], condition: '$A >= 1', severity: 'critical', also: ['event="process.crashed"'] },
  'obs-volume-budget': { windows: ['[24h]'], condition: '$A > ${LOG_DAILY_BUDGET_MB} * 1048576', severity: 'warning', also: ['sum by (service) (bytes_over_time('] },
  // 043 (audit 2026-10-25 OPS-01): the backups, the disk and readiness — none of them alerted before.
  'obs-backup-failed': { windows: ['[65m]'], condition: '$A >= 1', severity: 'critical', also: ['service="backup"', 'event="backup_failed"'] },
  'obs-backup-missing': { windows: ['[2h]'], condition: '$A > 0', severity: 'critical', also: ['absent_over_time(', 'service="backup"', '|= "backup: ok"'] },
  'obs-disk-low': { windows: ['[10m]'], condition: '$A < 10', severity: 'critical', also: ['event="app.heartbeat"', 'unwrap disk_free_pct'] },
  'obs-not-ready': { windows: ['[5m]'], condition: '$A >= 3', severity: 'critical', also: ['event="health.not_ready"'] },
  // 044 (audit OPS-01 full, Wave 1 1.8): certificates the proxy could not obtain or renew, and a job queue that stays backed up.
  'obs-tls-failing': { windows: ['[1h]'], condition: '$A >= 1', severity: 'critical', also: ['service="web"', 'logger=~"tls.*"', 'level="error"'] },
  'obs-queue-backlog': { windows: ['[15m]'], condition: '$A > 500', severity: 'warning', also: ['event="app.heartbeat"', 'unwrap queue_waiting_max'] },
  // 2026-11-10 (audit AUDT-01): an audit entry that could not be saved, or that stays unsaved after the queue's retries.
  'obs-audit-lost': { windows: ['[5m]'], condition: '$A >= 1', severity: 'critical', also: ['event=~"audit.entry_lost|audit.write_failed"'] },
  // C7-26 (2026-11-10): the platform's own e-mails dropped because production has no SMTP_HOST.
  'obs-mail-not-configured': { windows: ['[1h]'], condition: '$A >= 1', severity: 'warning', also: ['event="mail.not_configured"'] },
};

/** Rules that read the heartbeat (synthetic by design) or a non-API container that writes no synthetic lines. */
const READS_SYNTHETIC_OR_BACKUP = new Set(['obs-logs-stopped', 'obs-disk-low', 'obs-backup-failed', 'obs-backup-missing', 'obs-queue-backlog']);

describe('day-one alert rules (029 T052, contracts/alerts.md)', () => {
  it('provisions exactly the contract rules (seven of 029, four of 043, two of 044, one of the 2026-11-10 audit check), evaluated every minute', () => {
    expect(rules.map((r) => r.uid).sort()).toEqual(Object.keys(CONTRACT).sort());
    expect(file.groups.every((g) => g.interval === '1m')).toBe(true);
  });

  it.each(Object.entries(CONTRACT))('%s matches its contract row (window, threshold, severity, for 0)', (uid, row) => {
    const rule = byUid.get(uid)!;
    expect(rule.for).toBe('0s');
    expect(rule.labels.severity).toBe(row.severity);
    expect(condition(rule)).toBe(row.condition);
    const exprs = lokiQueries(rule).join('\n');
    for (const window of row.windows) expect(exprs).toContain(window);
    for (const part of row.also ?? []) expect(exprs).toContain(part);
    // Every query is scoped to this deployment's environment.
    for (const expr of lokiQueries(rule)) expect(expr).toContain('env="${APP_ENV}"');
  });

  it('leaves synthetic lines (heartbeat, drill) out of every query except the heartbeat rule', () => {
    for (const rule of rules) {
      for (const expr of lokiQueries(rule)) {
        if (READS_SYNTHETIC_OR_BACKUP.has(rule.uid)) {
          expect(expr).not.toContain('synthetic');
          continue;
        }
        expect(expr).toMatch(/synthetic!="true"|!= `"synthetic":true`/);
      }
    }
  });

  it('keeps "logs stopped" quiet while the heartbeat arrives and loud when the store cannot be queried', () => {
    const rule = byUid.get('obs-logs-stopped')!;
    expect(rule.noDataState).toBe('OK');
    expect(rule.execErrState).toBe('Alerting');
  });

  it('keeps "backup missing" quiet while backups succeed and loud when the store cannot be queried (043)', () => {
    const rule = byUid.get('obs-backup-missing')!;
    expect(rule.noDataState).toBe('OK');
    expect(rule.execErrState).toBe('Alerting');
  });

  it('uses only the two placeholders the entrypoint fills (Grafana 12 does not expand variables in rule files)', () => {
    const placeholders = [...rulesText.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]);
    expect(new Set(placeholders)).toEqual(new Set(['APP_ENV', 'LOG_DAILY_BUDGET_MB']));
    expect(rulesText).not.toContain('$$');
    const entry = fs.readFileSync(path.join(repoRoot, 'deploy/observability/grafana/entrypoint.sh'), 'utf8');
    expect(entry).toContain('-e "s|\\${APP_ENV}|$APP_ENV|g" -e "s|\\${LOG_DAILY_BUDGET_MB}|$LOG_DAILY_BUDGET_MB|g"');
  });

  it('gives every rule an English summary without personal data, a runbook link and a dashboard link', () => {
    const runbookPath = path.join(repoRoot, 'docs/operations/logging.md');
    expect(fs.existsSync(runbookPath)).toBe(true);
    const runbook = fs.readFileSync(runbookPath, 'utf8');
    const dashboards = new Set(fs.readdirSync(path.join(repoRoot, 'deploy/observability/grafana/dashboards')).map((f) => f.replace(/\.json$/, '')));
    for (const rule of rules) {
      expect(rule.annotations.summary).toBeTruthy();
      expect(rule.annotations.summary).not.toMatch(/user_id|organization_id|email|phone|name\b|patient/i);
      expect(rule.annotations.runbook_url).toBe(`docs/operations/logging.md#alert-${rule.uid}`);
      const anchor = new RegExp(`<a id="alert-${rule.uid}"></a>|^#+ .*alert-${rule.uid}`, 'm');
      expect(runbook).toMatch(anchor);
      expect(dashboards.has(rule.dashboardUid)).toBe(true);
    }
  });

  it('can also page a second channel: critical and security alerts to GRAFANA_ALERT_WEBHOOK_URL (044, audit OPS-01)', () => {
    const contact = fs.readFileSync(path.join(alertingDir, 'contact-points.yaml'), 'utf8');
    const policies = yaml.safeLoad(fs.readFileSync(path.join(alertingDir, 'policies.yaml'), 'utf8')) as {
      policies: { receiver: string; routes?: { receiver: string; continue?: boolean; object_matchers?: string[][] }[] }[];
    };
    expect(contact).toMatch(/name: owner-webhook/);
    expect(contact).toMatch(/type: webhook/);
    expect(contact).toMatch(/url: \$\{GRAFANA_ALERT_WEBHOOK_URL\}/);
    const [root] = policies.policies;
    expect(root.receiver).toBe('owner-email');
    // Every alert still reaches the e-mail; critical and security ones also the webhook (both routes continue).
    expect(root.routes).toEqual([
      expect.objectContaining({ receiver: 'owner-email', continue: true }),
      expect.objectContaining({ receiver: 'owner-webhook', continue: true, object_matchers: [['severity', '=~', 'critical|security']] }),
    ]);
    const entry = fs.readFileSync(path.join(repoRoot, 'deploy/observability/grafana/entrypoint.sh'), 'utf8');
    // The entrypoint drops whichever channel is not configured, so an empty one never breaks start-up.
    expect(entry).toContain("sed -i '/# @webhook-start/,/# @webhook-end/d'");
    expect(entry).toContain("sed -i '/# @email-start/,/# @email-end/d'");
    const compose = fs.readFileSync(path.join(repoRoot, 'deploy/compose.observability.yaml'), 'utf8');
    expect(compose).toMatch(/GRAFANA_ALERT_WEBHOOK_URL: \$\{GRAFANA_ALERT_WEBHOOK_URL:-\}/);
  });

  it('sends alerts to the owner-email contact point built from GRAFANA_ALERT_EMAILS', () => {
    const contact = fs.readFileSync(path.join(alertingDir, 'contact-points.yaml'), 'utf8');
    const policies = fs.readFileSync(path.join(alertingDir, 'policies.yaml'), 'utf8');
    expect(contact).toMatch(/name: owner-email/);
    expect(contact).toMatch(/type: email/);
    expect(contact).toMatch(/addresses: \$\{GRAFANA_ALERT_EMAILS\}/);
    expect(policies).toMatch(/receiver: owner-email/);
    // Left out when no recipient is configured, so Grafana still starts (entrypoint.sh).
    const entry = fs.readFileSync(path.join(repoRoot, 'deploy/observability/grafana/entrypoint.sh'), 'utf8');
    expect(entry).toContain('rm -f "$OUT/provisioning/alerting/contact-points.yaml" "$OUT/provisioning/alerting/policies.yaml"');
  });
});
