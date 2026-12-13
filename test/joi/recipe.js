// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// The Joi recipe shown in the README (use case 18). The tests check that the
// README contains this code verbatim, so the two cannot drift apart.

// recipe:start
const {
  codes,
  defaults,
  regexTimeout,
  regexTimeoutAsync,
  RegexValidationError,
} = require('express-validator-regex-timeout-sm');

// The reason never contains the value. Joi prints it as
// '"label" failed custom validation because <reason>'.
function reason(err, maxLength) {
  if (err.code === codes.VALUE_TOO_LONG) return `it is longer than ${maxLength} characters`;
  if (err.code === codes.VALUE_TIMEOUT || err.code === codes.VALUE_UNAVAILABLE) {
    return 'it could not be checked in time';
  }
  return 'it does not have the expected format';
}

// Sync (node:vm), for Joi's .custom(). Never pass an async validator to .custom():
// Joi does not wait for promises there, so every value would be accepted.
function joiPattern(pattern, options = {}) {
  const validate = regexTimeout(pattern, options);
  const maxLength = options.maxLength ?? defaults.maxLength;
  return (value, helpers) => {
    try {
      validate(value, { location: 'joi', path: helpers.state.path.join('.') });
      return value;
    } catch (err) {
      if (!(err instanceof RegexValidationError)) throw err;
      return helpers.error('any.custom', { error: new Error(reason(err, maxLength)) });
    }
  };
}

// Async (worker pool), for Joi's .external(). The schema must then be checked with
// validateAsync(), and external rules only run after every other rule has passed.
function joiPatternAsync(pattern, options = {}) {
  const validate = regexTimeoutAsync(pattern, options);
  const maxLength = options.maxLength ?? defaults.maxLength;
  return async (value, helpers) => {
    if (value === undefined) return undefined; // .external() also runs for missing keys
    try {
      await validate(value, { location: 'joi', path: helpers.state.path.join('.') });
      return undefined; // keep the value
    } catch (err) {
      if (!(err instanceof RegexValidationError)) throw err;
      return helpers.error('any.custom', { error: new Error(reason(err, maxLength)) });
    }
  };
}
// recipe:end

module.exports = { joiPattern, joiPatternAsync };
