/**
 * Audit OPS-09 (finish plan D22): the arithmetic of the load test (`scripts/load-test.ts`), kept apart from the network so it is tested without a server -
 * percentiles, the per-endpoint and overall summary of the samples, the weighted choice of the next request, and the SLO check (the D14 budgets under
 * load and a ceiling on the error rate).
 */
export interface Sample {
  endpoint: string;
  ms: number;
  /** The HTTP status, or 0 when the request never got an answer (connection refused, reset, timed out). */
  status: number;
}

export interface EndpointStats {
  endpoint: string;
  count: number;
  /** 5xx answers and requests with no answer at all: the server failed. */
  failed: number;
  /** 429 answers: the API's own rate limit answered - the test is throttled there, not the server broken (see the runbook). */
  throttled: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface Summary {
  seconds: number;
  requests: number;
  perSecond: number;
  failed: number;
  throttled: number;
  /** failed / requests (0 when there were none). */
  errorRate: number;
  endpoints: EndpointStats[];
}

/** The `p`th percentile (0-100) of an ascending list, nearest-rank (the method perf-timing.ts uses). */
export const percentile = (sorted: number[], p: number): number => {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
};

export const isFailure = (status: number): boolean => status === 0 || status >= 500;

/**
 * Per-endpoint figures and the overall ones. A throttled (429) answer is neither a success nor a server failure: it is counted on its own and its time
 * is left out of the percentiles (a refusal is fast and would flatter the endpoint), as are failed requests (a refused connection is not a latency).
 */
export const summarise = (samples: Sample[], seconds: number): Summary => {
  const names = [...new Set(samples.map((s) => s.endpoint))].sort();
  const endpoints = names.map((endpoint): EndpointStats => {
    const own = samples.filter((s) => s.endpoint === endpoint);
    const answered = own.filter((s) => !isFailure(s.status) && s.status !== 429).map((s) => s.ms).sort((a, b) => a - b);
    return {
      endpoint,
      count: own.length,
      failed: own.filter((s) => isFailure(s.status)).length,
      throttled: own.filter((s) => s.status === 429).length,
      p50: Math.round(percentile(answered, 50)),
      p95: Math.round(percentile(answered, 95)),
      p99: Math.round(percentile(answered, 99)),
      max: Math.round(answered[answered.length - 1] ?? 0),
    };
  });
  const failed = samples.filter((s) => isFailure(s.status)).length;
  return {
    seconds,
    requests: samples.length,
    perSecond: seconds > 0 ? Math.round((samples.length / seconds) * 10) / 10 : 0,
    failed,
    throttled: samples.filter((s) => s.status === 429).length,
    errorRate: samples.length > 0 ? failed / samples.length : 0,
    endpoints,
  };
};

export interface Slo {
  /** The p95 each endpoint must stay within under load (the D14 budgets). */
  p95BudgetMs: Record<string, number>;
  /** The highest share of failed requests the run may have (D22: 99.5 % availability = 0.5 %). */
  maxErrorRate: number;
  /** An endpoint with fewer answered requests than this has no meaningful p95 and fails the run (a test that never really ran). */
  minSamples: number;
}

/** What the run got wrong against the SLO - empty when it passed. Every message names the endpoint and the numbers. */
export const evaluate = (summary: Summary, slo: Slo): string[] => {
  const problems: string[] = [];
  if (summary.requests === 0) return ['no request was made'];
  if (summary.errorRate > slo.maxErrorRate) {
    problems.push(`error rate ${(summary.errorRate * 100).toFixed(2)} % is over ${(slo.maxErrorRate * 100).toFixed(2)} % (${summary.failed} of ${summary.requests} requests failed)`);
  }
  for (const stats of summary.endpoints) {
    const budget = slo.p95BudgetMs[stats.endpoint];
    const answered = stats.count - stats.failed - stats.throttled;
    if (answered < slo.minSamples) {
      problems.push(`${stats.endpoint}: only ${answered} answered request(s) (${stats.throttled} throttled, ${stats.failed} failed) - needs ${slo.minSamples} for a p95`);
    } else if (budget !== undefined && stats.p95 > budget) {
      problems.push(`${stats.endpoint}: p95 ${stats.p95} ms is over its ${budget} ms budget`);
    }
  }
  return problems;
};

/** A weighted pick: `roll` in [0, 1) chooses among the items in proportion to their weights (a pure function; the caller passes Math.random()). */
export const pickWeighted = <T extends { weight: number }>(items: readonly T[], roll: number): T => {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let at = roll * total;
  for (const item of items) {
    if (at < item.weight) return item;
    at -= item.weight;
  }
  return items[items.length - 1];
};
