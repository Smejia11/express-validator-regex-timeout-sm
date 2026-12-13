// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// A dedicated worker pool for an exposed endpoint, with monitoring hooks,
// 503 responses when validation could not run, and graceful shutdown.
//   node examples/worker-pool.js
//   curl -s -XPOST localhost:3000/redeem -H 'content-type: application/json' \
//     -d '{"code":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!"}'

const express = require('express');
const { body, validationResult } = require('express-validator');
const {
  createRegexWorkerPool,
  regexTimeoutAsync,
  closeDefaultPool,
} = require('express-validator-regex-timeout-sm');

const pool = createRegexWorkerPool({ size: 2, maxQueue: 50, maxWaitMs: 500 });

// A deliberately vulnerable pattern (nested quantifier): safe here.
const isCode = regexTimeoutAsync(/(a+)+/, {
  pool,
  timeoutMs: 100,
  onTimeout(info) {
    // Log the field and the input length, never the input itself.
    console.warn('Possible ReDoS attempt', {
      path: info.path,
      location: info.location,
      inputLength: info.inputLength,
    });
  },
  onUnavailable(info, meta) {
    meta.req.validationUnavailable = true;
  },
});

const app = express();
app.use(express.json({ limit: '10kb' }));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', regexPool: pool.stats });
});

app.post('/redeem', body('code').custom(isCode), (req, res) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    res.status(req.validationUnavailable ? 503 : 400).json({ errors: result.array().map(({ msg, path, location }) => ({ msg, path, location })) });
    return;
  }
  res.json({ redeemed: true });
});

async function main() {
  await pool.warmup();
  const server = app.listen(3000, () => {
    console.log('Listening on http://localhost:3000');
  });
  process.on('SIGTERM', () => {
    server.close(async () => {
      await Promise.all([pool.close(), closeDefaultPool()]);
      console.log('Stopped');
    });
  });
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
