"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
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
const CACHE_MS = 60000;
const FAILURE_CACHE_MS = 30000; // don't retry a failing status URL on every request
const DEFAULT_MESSAGE = "The service is temporarily unavailable. Please try again later.";
const ON = { off: false, message: null };
let cached = null;
let inflight = null;
const fetchStatus = (url) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const response = yield fetch(url, {
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok)
            return { status: ON, ttl: FAILURE_CACHE_MS };
        const body = yield response.json();
        const data = body === null || body === void 0 ? void 0 : body.data;
        // Only an explicit `false` turns the API off
        const off = (data === null || data === void 0 ? void 0 : data.serverEnabled) === false;
        const message = typeof (data === null || data === void 0 ? void 0 : data.message) === "string" && data.message.trim()
            ? data.message.trim().slice(0, 300)
            : null;
        return { status: { off, message }, ttl: CACHE_MS };
    }
    catch (_a) {
        return { status: ON, ttl: FAILURE_CACHE_MS };
    }
});
const getStatus = (url) => {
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
const projectControl = (req, res, next) => __awaiter(void 0, void 0, void 0, function* () {
    if (!STATUS_URL)
        return next();
    let status = ON;
    try {
        status = yield getStatus(STATUS_URL);
    }
    catch (_b) {
        status = ON;
    }
    if (!status.off)
        return next();
    res.set({ "Retry-After": "300", "Cache-Control": "no-store" });
    return res.status(503).json({
        success: false,
        message: status.message || DEFAULT_MESSAGE,
        errorSources: [{ path: "", message: status.message || DEFAULT_MESSAGE }],
    });
});
exports.default = projectControl;
