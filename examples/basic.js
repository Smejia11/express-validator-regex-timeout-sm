// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Sync and async validators with express-validator.
//   node examples/basic.js
//   curl -s -XPOST localhost:3000/users -H 'content-type: application/json' -d '{"username":"john_doe"}'
//   curl -s -XPOST localhost:3000/users -H 'content-type: application/json' -d '{"username":"John!"}'
//   curl -s 'localhost:3000/search?q=hola%20mundo'

const express = require('express');
const { body, query, validationResult, matchedData } = require('express-validator');
const { regexTimeout, regexTimeoutAsync } = require('express-validator-regex-timeout-sm');

const app = express();
app.use(express.json({ limit: '10kb' }));

function handleErrors(req, res, next) {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    res.status(400).json({ errors: result.array().map(({ msg, path, location }) => ({ msg, path, location })) });
    return;
  }
  next();
}

// Create validators once and reuse them.
const isUsername = regexTimeoutAsync(/[a-z0-9_]{3,16}/, { maxLength: 16 });
const isSearchText = regexTimeout(/[\p{L}\p{N} ]{1,50}/u, { maxLength: 50 });

app.post('/users', body('username').custom(isUsername), handleErrors, (req, res) => {
  res.status(201).json(matchedData(req));
});

app.get('/search', query('q').custom(isSearchText), handleErrors, (req, res) => {
  res.json(matchedData(req));
});

app.listen(3000, () => {
  console.log('Listening on http://localhost:3000');
});
