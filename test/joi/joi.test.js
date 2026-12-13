// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

'use strict';

// Integration tests with the real `joi` package (devDependency) for the recipe
// in README use case 18. Run with: npm install && npm run test:joi

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Joi = require('joi');
const { regexTimeoutAsync, closeDefaultPool } = require('express-validator-regex-timeout-sm');
const { joiPattern, joiPatternAsync } = require('./recipe');
const { evilInput } = require('../helpers');

after(() => closeDefaultPool());

const SECRET = 'Secret-Value-123';

/** The messages of a Joi error, which must never contain the value. */
function messagesOf(error, value) {
  assert.ok(error, 'expected a validation error');
  for (const detail of error.details) {
    assert.ok(!detail.message.includes(value), 'the message must not repeat the value');
  }
  return error.details.map((d) => d.message);
}

describe('Joi recipe: sync rule with .custom()', () => {
  const schema = Joi.object({
    username: Joi.string().required().custom(joiPattern(/[a-z0-9_]{3,16}/, { maxLength: 16 })),
  });

  it('accepts a matching value and keeps it', () => {
    assert.deepEqual(schema.validate({ username: 'ada_99' }), { value: { username: 'ada_99' } });
  });

  it('rejects a value that does not match, without repeating it', () => {
    const { error } = schema.validate({ username: SECRET });
    assert.deepEqual(messagesOf(error, SECRET), [
      '"username" failed custom validation because it does not have the expected format',
    ]);
    assert.equal(error.details[0].type, 'any.custom');
  });

  it('matches the whole value (a matching prefix is not enough)', () => {
    assert.ok(schema.validate({ username: 'ada; DROP TABLE' }).error);
  });

  it('checks the length before the regex runs', () => {
    const { error } = schema.validate({ username: 'a'.repeat(17) });
    assert.deepEqual(messagesOf(error, 'a'.repeat(17)), [
      '"username" failed custom validation because it is longer than 16 characters',
    ]);
  });

  it('rejects non-strings even under Joi.any() (no coercion)', () => {
    const anyValue = Joi.any().custom(joiPattern(/[0-9]+/));
    for (const value of [123, ['1', '2'], { $ne: '' }, true]) {
      assert.ok(anyValue.validate(value).error, `expected ${JSON.stringify(value)} to be rejected`);
    }
  });

  it('rejects a catastrophic value in time and reports the Joi path, never the value', () => {
    const events = [];
    const rule = joiPattern(/(a+)+/, { timeoutMs: 20, onTimeout: (info) => events.push(info) });
    const items = Joi.object({ items: Joi.array().items(Joi.string().custom(rule)) });
    const input = evilInput(40);

    const started = process.hrtime.bigint();
    const { error } = items.validate({ items: ['aaa', input] });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

    assert.deepEqual(messagesOf(error, input), [
      '"items[1]" failed custom validation because it could not be checked in time',
    ]);
    assert.ok(elapsedMs < 1000, `took ${elapsedMs} ms`);
    assert.equal(events.length, 1);
    assert.equal(events[0].path, 'items.1');
    assert.equal(events[0].location, 'joi');
    assert.equal(events[0].inputLength, input.length);
    assert.ok(!JSON.stringify(events[0]).includes(input), 'the hook must not get the value');
  });

  it('documents the trap: Joi does not wait for an async validator in .custom()', async () => {
    // This is why the recipe uses regexTimeout() in .custom(). If Joi starts
    // awaiting promises here, this test fails and the README must be updated.
    const validate = regexTimeoutAsync(/[a-z]+/);
    const { error, value } = Joi.string().custom((v) => validate(v)).validate('NOT VALID 1');
    assert.equal(error, undefined, 'Joi accepted the value without waiting');
    assert.ok(value instanceof Promise);
    await assert.rejects(value);
  });

  it('documents that Joi itself keeps the value in error.details[].context', () => {
    // Log `error.message`, not `error.details`: Joi puts the original value there.
    const { error } = schema.validate({ username: SECRET });
    assert.equal(error.details[0].context.value, SECRET);
  });
});

describe('Joi recipe: async rule with .external()', () => {
  const schema = Joi.object({
    name: Joi.string().max(40),
    sku: Joi.string().external(joiPatternAsync(/[A-Z]{3}-\d{4}/, { maxLength: 8 })),
  });

  it('accepts a matching value and keeps it', async () => {
    assert.deepEqual(await schema.validateAsync({ sku: 'ABC-1234' }), { sku: 'ABC-1234' });
  });

  it('rejects a value that does not match, without repeating it', async () => {
    await assert.rejects(schema.validateAsync({ sku: SECRET }), (err) => {
      assert.equal(err.name, 'ValidationError');
      assert.deepEqual(messagesOf(err, SECRET), [
        '"sku" failed custom validation because it is longer than 8 characters',
      ]);
      return true;
    });
    await assert.rejects(schema.validateAsync({ sku: 'abc-1234' }), {
      message: '"sku" failed custom validation because it does not have the expected format',
    });
  });

  it('lets a missing optional key through (.external() runs with undefined)', async () => {
    assert.deepEqual(await schema.validateAsync({}), {});
  });

  it('still rejects undefined when the key is required', async () => {
    const required = Joi.object({ sku: Joi.string().required().external(joiPatternAsync(/x/)) });
    await assert.rejects(required.validateAsync({}), { message: '"sku" is required' });
  });

  it('needs validateAsync(): validate() refuses schemas with external rules', () => {
    assert.throws(() => schema.validate({ sku: 'ABC-1234' }), /must use validateAsync/);
  });

  it('runs only after every other rule has passed', async () => {
    let ran = false;
    const order = Joi.object({
      name: Joi.string().max(3),
      sku: Joi.string().external(async () => {
        ran = true;
      }),
    });
    await assert.rejects(order.validateAsync({ name: 'too long', sku: 'ABC-1234' }));
    assert.equal(ran, false);
  });

  it('rejects a catastrophic value in a worker, without blocking the event loop', async () => {
    const events = [];
    const rule = joiPatternAsync(/(a+)+/, { timeoutMs: 20, onTimeout: (info) => events.push(info) });
    const items = Joi.object({ items: Joi.array().items(Joi.string().external(rule)) });
    const input = evilInput(40);

    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 1);
    try {
      await assert.rejects(items.validateAsync({ items: ['aaa', input] }), (err) => {
        assert.deepEqual(messagesOf(err, input), [
          '"items[1]" failed custom validation because it could not be checked in time',
        ]);
        return true;
      });
    } finally {
      clearInterval(timer);
    }
    assert.ok(ticks > 0, 'the event loop must keep running');
    assert.equal(events.length, 1);
    assert.equal(events[0].path, 'items.1');
    assert.ok(!JSON.stringify(events[0]).includes(input), 'the hook must not get the value');
  });
});

describe('README use case 18', () => {
  it('shows the tested recipe verbatim', () => {
    const recipe = fs.readFileSync(path.join(__dirname, 'recipe.js'), 'utf8');
    const code = recipe.split('// recipe:start\n')[1].split('// recipe:end')[0];
    const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
    assert.ok(readme.includes(code), 'README.md must contain the code of test/joi/recipe.js');
  });

});
