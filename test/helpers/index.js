// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

/**
 * A pattern with catastrophic backtracking: against "aaaa…a!" the number of
 * steps doubles with every extra "a". 40 characters would take hours.
 */
const EVIL_PATTERN = /(a+)+/;

function evilInput(length = 40) {
  return `${'a'.repeat(length)}!`;
}

/** Milliseconds elapsed while awaiting `fn()`. */
async function elapsed(fn) {
  const start = process.hrtime.bigint();
  let result;
  let error;
  try {
    result = await fn();
  } catch (err) {
    error = err;
  }
  return { ms: Number(process.hrtime.bigint() - start) / 1e6, result, error };
}

/**
 * Counts how many times a short interval fires while `promise` is pending.
 * If the event loop is blocked the count stays at (or close to) zero.
 */
async function ticksWhile(promise, intervalMs = 5) {
  let ticks = 0;
  const interval = setInterval(() => {
    ticks += 1;
  }, intervalMs);
  try {
    await promise.catch(() => {});
  } finally {
    clearInterval(interval);
  }
  return ticks;
}

/** Deterministic pseudo-random generator (mulberry32), for reproducible tests. */
function prng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Minimal HTTP client (node:http) so the integration tests do not depend on
 * fetch or on proxy settings. Resolves to { status, headers, body, json }.
 */
function request(port, method, path, payload, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const body = payload === undefined ? undefined : JSON.stringify(payload);
    const headers = { ...extraHeaders };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(body);
    }
    const req = http.request(
      { host: '127.0.0.1', port, method, path, agent: false, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: text, json });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

/** Starts `server` on an ephemeral port on 127.0.0.1 and resolves to the port. */
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

module.exports = {
  EVIL_PATTERN,
  evilInput,
  elapsed,
  ticksWhile,
  prng,
  request,
  listen,
  close,
  delay,
};
