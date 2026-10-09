/**
 * 026 (D7, FR-020, contracts/endpoints.md *Client error reports*): limits on a reported client-side crash.
 */
export const MESSAGE_MAX = 500;
export const STACK_MAX = 8000;
export const ROUTE_MAX = 200;
export const REFERENCE_MAX = 16;
export const USER_AGENT_MAX = 300;

/** 20 reports per minute per user (not configurable — contracts/endpoints.md). */
export const CLIENT_ERROR_RATE_LIMIT = 20;
export const CLIENT_ERROR_RATE_WINDOW_SECONDS = 60;
