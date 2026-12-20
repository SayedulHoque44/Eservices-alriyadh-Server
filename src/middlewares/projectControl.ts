import { NextFunction, Request, Response } from "express";

/*
 * Server on/off switch (agency "Project Control").
 *
 * Reads the status URL from the agency admin (env PROJECT_CONTROL_URL). While
 * the "Server" switch is off, every API request gets a 503 in the normal error
 * envelope. The answer is cached in memory (60 s), so a request only waits for
 * the agency about once a minute per running instance.
 *
 * FAILS OPEN: no URL, a timeout (1.5 s), an error or an unexpected answer all
 * keep the API working. A problem on the agency side never takes this API down.
 */

const STATUS_URL = process.env.PROJECT_CONTROL_URL;
const TIMEOUT_MS = 1500;
const CACHE_MS = 60_000;
const FAILURE_CACHE_MS = 30_000; // don't retry a failing status URL on every request
const DEFAULT_MESSAGE =
  "The service is temporarily unavailable. Please try again later.";

type TStatus = { off: boolean; message: string | null };

const ON: TStatus = { off: false, message: null };
let cached: { status: TStatus; expires: number } | null = null;
let inflight: Promise<TStatus> | null = null;

const fetchStatus = async (
  url: string,
): Promise<{ status: TStatus; ttl: number }> => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { status: ON, ttl: FAILURE_CACHE_MS };
    const body = await response.json();
    const data = body?.data;
    // Only an explicit `false` turns the API off
    const off = data?.serverEnabled === false;
    const message =
      typeof data?.message === "string" && data.message.trim()
        ? data.message.trim().slice(0, 300)
        : null;
    return { status: { off, message }, ttl: CACHE_MS };
  } catch {
    return { status: ON, ttl: FAILURE_CACHE_MS };
  }
};

const getStatus = (url: string): Promise<TStatus> => {
  if (cached && cached.expires > Date.now())
    return Promise.resolve(cached.status);
  // One shared request when many requests arrive at once
  if (!inflight) {
    inflight = fetchStatus(url)
      .then(({ status, ttl }) => {
        cached = { status, expires: Date.now() + ttl };
        return status;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
};

const projectControl = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!STATUS_URL) return next();

  let status: TStatus = ON;
  try {
    status = await getStatus(STATUS_URL);
  } catch {
    status = ON;
  }
  if (!status.off) return next();

  res.set({ "Retry-After": "300", "Cache-Control": "no-store" });
  return res.status(503).json({
    success: false,
    message: status.message || DEFAULT_MESSAGE,
    errorSources: [{ path: "", message: status.message || DEFAULT_MESSAGE }],
  });
};

export default projectControl;
