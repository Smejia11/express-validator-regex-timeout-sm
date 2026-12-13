// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// End-to-end test with a real HTTP server (node:http, no frameworks): a
// request goes through JSON parsing, validation and an HTTP response.

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
// Imported by package name, exactly like an application would.
const {
  regexTimeout,
  regexTimeoutAsync,
  createRegexWorkerPool,
  codes,
  RegexValidationError,
} = require('express-validator-regex-timeout-sm');
const { evilInput, request, listen, close, delay } = require('../helpers');

const MAX_BODY_BYTES = 10 * 1024;

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body);
}

function createApp(pool) {
  const routes = {
    'POST /users': {
      field: 'username',
      validate: regexTimeoutAsync(/[a-z0-9_]{3,16}/, { pool, maxLength: 16, timeoutMs: 200 }),
    },
    // A deliberately vulnerable pattern: the library must keep it safe.
    'POST /codes/async': {
      field: 'code',
      validate: regexTimeoutAsync(/(a+)+/, { pool, timeoutMs: 200 }),
    },
    'POST /codes/sync': { field: 'code', validate: regexTimeout(/(a+)+/, { timeoutMs: 100 }) },
  };

  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      send(res, 200, { status: 'ok' });
      return;
    }
    const route = routes[`${req.method} ${req.url}`];
    if (route === undefined) {
      send(res, 404, { error: 'Not found' });
      return;
    }
    let body;
    try {
      body = await readJson(req);
    } catch (err) {
      send(res, err.status ?? 400, { error: err.message });
      return;
    }
    try {
      await route.validate(body?.[route.field], { location: 'body', path: route.field });
    } catch (err) {
      if (!(err instanceof RegexValidationError)) throw err;
      const status = err.code === codes.VALUE_UNAVAILABLE ? 503 : 400;
      send(res, status, { errors: [{ path: route.field, code: err.code, msg: err.message }] });
      return;
    }
    send(res, 201, { ok: true });
  });
}

describe('HTTP server integration', () => {
  const pool = createRegexWorkerPool({ size: 1, maxQueue: 10 });
  const server = createApp(pool);
  let port;

  before(async () => {
    port = await listen(server);
    await pool.warmup();
  });

  after(async () => {
    await close(server);
    await pool.close();
  });

  it('accepts a valid value', async () => {
    const res = await request(port, 'POST', '/users', { username: 'john_doe' });
    assert.equal(res.status, 201);
  });

  it('rejects an invalid format with 400', async () => {
    const res = await request(port, 'POST', '/users', { username: 'John Doe!' });
    assert.equal(res.status, 400);
    assert.equal(res.json.errors[0].code, codes.VALUE_NO_MATCH);
  });

  it('rejects type confusion (array instead of string) with 400', async () => {
    const res = await request(port, 'POST', '/users', { username: ['john', 'doe'] });
    assert.equal(res.status, 400);
    assert.equal(res.json.errors[0].code, codes.VALUE_NOT_STRING);
  });

  it('rejects oversized values before running the regex', async () => {
    const res = await request(port, 'POST', '/users', { username: 'a'.repeat(17) });
    assert.equal(res.status, 400);
    assert.equal(res.json.errors[0].code, codes.VALUE_TOO_LONG);
  });

  it('survives a ReDoS payload (async) and keeps serving other requests meanwhile', async () => {
    const events = [];
    const attack = request(port, 'POST', '/codes/async', { code: evilInput() }).then((res) => {
      events.push('attack');
      return res;
    });
    // While the worker is stuck on the malicious input, the server must answer.
    await delay(30);
    const health = await request(port, 'GET', '/health');
    events.push('health');
    assert.equal(health.status, 200);

    const res = await attack;
    assert.equal(res.status, 400);
    assert.equal(res.json.errors[0].code, codes.VALUE_TIMEOUT);
    assert.deepEqual(events, ['health', 'attack']);
  });

  it('survives a ReDoS payload (sync) with a bounded delay', async () => {
    const start = Date.now();
    const res = await request(port, 'POST', '/codes/sync', { code: evilInput() });
    const ms = Date.now() - start;
    assert.equal(res.status, 400);
    assert.equal(res.json.errors[0].code, codes.VALUE_TIMEOUT);
    assert.ok(ms < 2000, `took ${ms} ms`);
  });

  it('never echoes the malicious input back to the client', async () => {
    const payload = evilInput();
    const res = await request(port, 'POST', '/codes/async', { code: payload });
    assert.ok(!res.body.includes(payload));
  });

  it('keeps working normally after the attacks', async () => {
    const res = await request(port, 'POST', '/users', { username: 'still_ok' });
    assert.equal(res.status, 201);
  });
});
