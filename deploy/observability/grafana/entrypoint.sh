#!/bin/sh
# 029 (FR-021, FR-025, R16): Grafana's start-up wrapper (deploy/compose.observability.yaml `entrypoint`).
#
# 1. Refuses to start without a real administrator password (no default `admin`, nothing short).
# 2. Copies the provisioning files and dashboards (mounted read-only at /etc/clinic/grafana) to a writable folder and
#    leaves out the contact point and its policy when GRAFANA_ALERT_EMAILS is empty, so an unconfigured channel never
#    breaks start-up; the API overview dashboard states plainly whether a channel is configured.
# 3. Hands over to the image's own /run.sh.
set -eu

SRC=/etc/clinic/grafana
OUT=/tmp/clinic-grafana
SECRET=/run/secrets/grafana_admin_password

refuse() {
  printf '{"level":"error","service":"grafana","message":"%s"}\n' "$1" >&2
  exit 1
}

[ -s "$SECRET" ] || refuse "the administrator password file (GRAFANA_ADMIN_PASSWORD_FILE) is missing or empty - refusing to start"
password="$(tr -d '\r\n' < "$SECRET")"
[ "${#password}" -ge 12 ] || refuse "the administrator password must be at least 12 characters - refusing to start"
[ "$password" != "admin" ] || refuse "the administrator password must not be the default - refusing to start"
unset password

rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$SRC/provisioning" "$OUT/provisioning"
cp -R "$SRC/dashboards" "$OUT/dashboards"
mkdir -p "$OUT/provisioning/plugins"

# Alert-rule files are not expanded by Grafana: fill in this deployment's environment and volume budget.
case "${APP_ENV:-}" in production|staging|development) ;; *) refuse "APP_ENV must be production, staging or development" ;; esac
case "${LOG_DAILY_BUDGET_MB:-}" in ''|*[!0-9]*) refuse "LOG_DAILY_BUDGET_MB must be a whole number of megabytes" ;; esac
sed -i -e "s|\${APP_ENV}|$APP_ENV|g" -e "s|\${LOG_DAILY_BUDGET_MB}|$LOG_DAILY_BUDGET_MB|g" "$OUT/provisioning/alerting/rules.yaml"

if [ -n "${GRAFANA_ALERT_EMAILS:-}" ]; then
  channel="e-mail to the addresses in GRAFANA_ALERT_EMAILS."
else
  rm -f "$OUT/provisioning/alerting/contact-points.yaml" "$OUT/provisioning/alerting/policies.yaml"
  channel="NOT CONFIGURED - no alert is delivered. Set GRAFANA_ALERT_EMAILS (and SMTP_*) and restart Grafana; until then alerts are visible only under Alerting > Alert rules."
fi
sed -i "s|__ALERT_CHANNEL__|$channel|g" "$OUT/dashboards/api-overview.json"

export GF_PATHS_PROVISIONING="$OUT/provisioning"
exec /run.sh "$@"
