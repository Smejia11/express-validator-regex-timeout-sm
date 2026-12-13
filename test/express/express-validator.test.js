// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Integration tests with the real `express` and `express-validator` packages
// (devDependencies). Run with: npm install && npm run test:express

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const {
  body,
  query,
  param,
  header,
  checkSchema,
  validationResult,
  matchedData,
} = require('express-validator');
const {
  regexTimeout,
  regexTimeoutAsync,
  createRegexWorkerPool,
  codes,
} = require('express-validator-regex-timeout-sm');
const { evilInput, request, listen, close, delay } = require('../helpers');

/** Sends 400 (or 503 when a validation could not run) with the errors. */
function report(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) {
    next();
    return;
  }
  // express-validator includes the submitted `value` in each error: never send it back.
  const errors = result.array().map(({ msg, path, location }) => ({ msg, path, location }));
  res.status(req.regexUnavailable === true ? 503 : 400).json({ errors });
}

function buildApp({ pool, codesPool, timeouts }) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  // Body field, asynchronous validator (event loop never blocked).
  app.post(
    '/users',
    body('username').custom(regexTimeoutAsync(/[a-z0-9_]{3,16}/, { pool, maxLength: 16 })),
    report,
    (req, res) => {
      res.status(201).json(matchedData(req));
    },
  );

  // Query string, synchronous validator, Unicode pattern.
  app.get(
    '/search',
    query('q').custom(regexTimeout(/[\p{L}\p{N} ]{1,50}/u, { maxLength: 50 })),
    report,
    (req, res) => {
      res.json(matchedData(req));
    },
  );

  // Route parameter.
  app.get(
    '/products/:sku',
    param('sku').custom(regexTimeout(/[A-Z]{3}-\d{4}/)),
    report,
    (req, res) => {
      res.json(matchedData(req));
    },
  );

  // Header.
  app.get(
    '/whoami',
    header('x-request-id').custom(
      regexTimeout(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i),
    ),
    report,
    (req, res) => {
      res.json({ ok: true });
    },
  );

  // Every element of an array (wildcard) plus a custom message.
  app.post(
    '/tags',
    body('tags').isArray({ min: 1, max: 10 }),
    body('tags.*')
      .custom(regexTimeoutAsync(/[a-z]{2,20}/, { pool }))
      .withMessage('Invalid tag'),
    report,
    (req, res) => {
      res.status(201).json(matchedData(req));
    },
  );

  // checkSchema() with an optional field.
  app.post(
    '/signup',
    checkSchema(
      {
        email: {
          custom: { options: regexTimeoutAsync(/[^@\s]+@[^@\s]+\.[a-z]{2,}/i, { pool, maxLength: 254 }) },
        },
        nickname: {
          optional: true,
          custom: { options: regexTimeout(/[a-zA-Z]{2,12}/) },
        },
      },
      ['body'],
    ),
    report,
    (req, res) => {
      res.status(201).json(matchedData(req));
    },
  );

  // Cheap validators first, then bail() before the regex.
  app.post(
    '/bail',
    body('name').isLength({ max: 5 }).withMessage('Too long').bail().custom(regexTimeout(/[a-z]+/)),
    report,
    (req, res) => {
      res.status(201).json(matchedData(req));
    },
  );

  // A deliberately vulnerable pattern, with monitoring hooks and a 503 when
  // the worker pool is saturated.
  app.post(
    '/codes',
    body('code').custom(
      regexTimeoutAsync(/(a+)+/, {
        pool: codesPool,
        timeoutMs: 200,
        onTimeout: (info) => timeouts.push(info),
        onUnavailable: (info, meta) => {
          meta.req.regexUnavailable = true;
        },
      }),
    ),
    report,
    (req, res) => {
      res.status(201).json(matchedData(req));
    },
  );

  return app;
}

describe('express + express-validator integration', () => {
  const pool = createRegexWorkerPool({ size: 2 });
  const codesPool = createRegexWorkerPool({ size: 1, maxQueue: 0 });
  const timeouts = [];
  const server = http.createServer(buildApp({ pool, codesPool, timeouts }));
  let port;

  before(async () => {
    port = await listen(server);
    await Promise.all([pool.warmup(), codesPool.warmup()]);
  });

  after(async () => {
    await close(server);
    await Promise.all([pool.close(), codesPool.close()]);
  });

  describe('body', () => {
    it('accepts a valid value', async () => {
      const res = await request(port, 'POST', '/users', { username: 'john_doe' });
      assert.equal(res.status, 201);
      assert.deepEqual(res.json, { username: 'john_doe' });
    });

    it('reports an invalid value through validationResult()', async () => {
      const res = await request(port, 'POST', '/users', { username: 'John Doe!' });
      assert.equal(res.status, 400);
      assert.equal(res.json.errors.length, 1);
      const [error] = res.json.errors;
      assert.equal(error.msg, 'Value has an invalid format');
      assert.equal(error.path, 'username');
      assert.equal(error.location, 'body');
    });

    it('rejects a missing field and non-string values', async () => {
      for (const payload of [{}, { username: 42 }, { username: ['a', 'b'] }, { username: { $ne: '' } }]) {
        const res = await request(port, 'POST', '/users', payload);
        assert.equal(res.status, 400, JSON.stringify(payload));
        assert.equal(res.json.errors[0].msg, 'Value must be a string');
      }
    });

    it('rejects oversized values', async () => {
      const res = await request(port, 'POST', '/users', { username: 'a'.repeat(17) });
      assert.equal(res.status, 400);
      assert.equal(res.json.errors[0].msg, 'Value must be at most 16 characters long');
    });
  });

  describe('other request locations', () => {
    it('validates the query string and rejects repeated parameters (arrays)', async () => {
      assert.equal((await request(port, 'GET', '/search?q=hola%20mundo')).status, 200);
      assert.equal((await request(port, 'GET', '/search?q=%C3%91and%C3%BA')).status, 200);
      const repeated = await request(port, 'GET', '/search?q=a&q=b');
      assert.equal(repeated.status, 400);
      assert.equal(repeated.json.errors[0].msg, 'Value must be a string');
    });

    it('validates route parameters', async () => {
      assert.equal((await request(port, 'GET', '/products/ABC-1234')).status, 200);
      assert.equal((await request(port, 'GET', '/products/abc-1234')).status, 400);
    });

    it('validates headers', async () => {
      const ok = await request(port, 'GET', '/whoami', undefined, {
        'x-request-id': '123e4567-e89b-12d3-a456-426614174000',
      });
      assert.equal(ok.status, 200);
      const bad = await request(port, 'GET', '/whoami', undefined, { 'x-request-id': 'nope' });
      assert.equal(bad.status, 400);
    });
  });

  describe('composition', () => {
    it('validates every element of an array with a wildcard and withMessage()', async () => {
      assert.equal((await request(port, 'POST', '/tags', { tags: ['node', 'express'] })).status, 201);
      const res = await request(port, 'POST', '/tags', { tags: ['node', 'Bad Tag', 42] });
      assert.equal(res.status, 400);
      // Array elements are validated in parallel, so errors can arrive in any order.
      assert.deepEqual(
        res.json.errors.map((e) => [e.path, e.msg]).sort(),
        [
          ['tags[1]', 'Invalid tag'],
          ['tags[2]', 'Invalid tag'],
        ],
      );
    });

    it('works inside checkSchema(), including optional fields', async () => {
      const ok = await request(port, 'POST', '/signup', { email: 'ana@example.com' });
      assert.equal(ok.status, 201);
      const withNickname = await request(port, 'POST', '/signup', {
        email: 'ana@example.com',
        nickname: 'Ana',
      });
      assert.equal(withNickname.status, 201);
      const bad = await request(port, 'POST', '/signup', { email: 'ana@', nickname: 'A!' });
      assert.equal(bad.status, 400);
      assert.deepEqual(bad.json.errors.map((e) => e.path).sort(), ['email', 'nickname']);
    });

    it('does not run the regex after bail() when a cheaper check failed', async () => {
      const tooLong = await request(port, 'POST', '/bail', { name: 'abcdefgh' });
      assert.equal(tooLong.status, 400);
      assert.deepEqual(tooLong.json.errors.map((e) => e.msg), ['Too long']);
      const badFormat = await request(port, 'POST', '/bail', { name: 'ABC' });
      assert.deepEqual(badFormat.json.errors.map((e) => e.msg), ['Value has an invalid format']);
    });
  });

  describe('ReDoS protection', () => {
    it('rejects a malicious input, reports it, and keeps serving other requests', async () => {
      const events = [];
      const attack = request(port, 'POST', '/codes', { code: evilInput() }).then((res) => {
        events.push('attack');
        return res;
      });
      await delay(30);
      const health = await request(port, 'GET', '/health');
      events.push('health');
      assert.equal(health.status, 200);

      const res = await attack;
      assert.equal(res.status, 400);
      assert.equal(res.json.errors[0].msg, 'Value could not be validated in time');
      assert.ok(!res.body.includes(evilInput()), 'the input must not be echoed in the message');
      assert.deepEqual(events, ['health', 'attack']);

      const info = timeouts.at(-1);
      assert.equal(info.code, codes.VALUE_TIMEOUT);
      assert.equal(info.path, 'code');
      assert.equal(info.location, 'body');
      assert.equal(info.inputLength, evilInput().length);
    });

    it('answers 503 when the worker pool is saturated (fail closed)', async () => {
      const attack = request(port, 'POST', '/codes', { code: evilInput() });
      await delay(30);
      const res = await request(port, 'POST', '/codes', { code: 'aaa' });
      assert.equal(res.status, 503);
      assert.equal(res.json.errors[0].msg, 'Value could not be validated');
      assert.equal((await attack).status, 400);
    });

    it('accepts legitimate values once the attack is over', async () => {
      const res = await request(port, 'POST', '/codes', { code: 'aaaa' });
      assert.equal(res.status, 201);
    });
  });
});
