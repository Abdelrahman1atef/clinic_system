import express from 'express';
import request from 'supertest';
import { textResponse } from '../../src/utils/response';

/** 023 research R13: the WhatsApp verification handshake answers its challenge as plain text, through the helper. */
describe('textResponse', () => {
  const app = express();
  app.get('/challenge', (_req, res) => textResponse(res, '1158201444'));
  app.get('/refused', (_req, res) => textResponse(res, 'Forbidden', 403));

  it('replies plain text with status 200 by default, never sniffed as HTML', async () => {
    const res = await request(app).get('/challenge');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.text).toBe('1158201444');
  });

  it('takes another status', async () => {
    const res = await request(app).get('/refused');
    expect(res.status).toBe(403);
    expect(res.text).toBe('Forbidden');
  });
});
