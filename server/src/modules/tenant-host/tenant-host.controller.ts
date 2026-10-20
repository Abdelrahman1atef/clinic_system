import type { Request, Response } from 'express';
import { fileResponse, successResponse } from '../../utils/response';
import * as service from './tenant-host.service';

/** Public data, the same for everyone — browsers and the reverse proxy may keep it a few minutes. */
const PUBLIC_CACHE = 'public, max-age=300';

/** `GET /api/public/tenant-host?host=` — the clinic behind an address (names, logo flag, redirect for a former name). */
export const describe = async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  return successResponse(res, await service.describe(String(req.query.host)));
};

/** `GET /api/public/tenant-logo/:slug` — the clinic's logo for its sign-in page. */
export const logo = async (req: Request, res: Response) => {
  const image = await service.logo(String(req.params.slug));
  return fileResponse(res, { ...image, inline: true, cacheControl: PUBLIC_CACHE });
};
