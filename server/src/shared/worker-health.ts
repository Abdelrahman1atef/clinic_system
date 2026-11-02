import http from 'http';

/**
 * D3 P3: a `worker` process has no HTTP API, but many container platforms only probe a port. When `WORKER_HEALTH_PORT` is set this answers
 * `GET /health` with 200 (the process is up and its event loop answers) - readiness stays the job of the queue metrics in the heartbeat.
 */
export const startWorkerHealthServer = (port: number, role = 'worker'): Promise<http.Server> =>
  new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', role }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error' }));
    });
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
