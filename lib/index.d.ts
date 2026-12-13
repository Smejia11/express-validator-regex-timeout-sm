// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo
// SPDX-License-Identifier: MIT

// Type definitions for express-validator-regex-timeout-sm.
// They do not depend on @types/node or on express-validator's own types.

/** A pattern written by the developer: a RegExp, or a string plus the `flags` option. */
export type PatternLike = RegExp | string;

/**
 * The `meta` argument that express-validator passes to `.custom()` validators.
 * Only `path` and `location` are read (to enrich the hook information).
 */
export interface ValidatorMeta {
  /** The Express request (typed loosely so hooks can flag it, e.g. `meta.req.validationUnavailable = true`). */
  req?: any;
  location?: string;
  path?: string;
}

export declare const codes: {
  readonly REGEX_TIMEOUT: 'ERR_REGEX_TIMEOUT';
  readonly REGEX_QUEUE_FULL: 'ERR_REGEX_QUEUE_FULL';
  readonly REGEX_QUEUE_TIMEOUT: 'ERR_REGEX_QUEUE_TIMEOUT';
  readonly REGEX_POOL_CLOSED: 'ERR_REGEX_POOL_CLOSED';
  readonly REGEX_WORKER_FAILED: 'ERR_REGEX_WORKER_FAILED';
  readonly REGEX_EXECUTION_FAILED: 'ERR_REGEX_EXECUTION_FAILED';
  readonly VALUE_NOT_STRING: 'ERR_VALUE_NOT_STRING';
  readonly VALUE_TOO_LONG: 'ERR_VALUE_TOO_LONG';
  readonly VALUE_NO_MATCH: 'ERR_VALUE_NO_MATCH';
  readonly VALUE_TIMEOUT: 'ERR_VALUE_TIMEOUT';
  readonly VALUE_UNAVAILABLE: 'ERR_VALUE_UNAVAILABLE';
};

export type RegexPoolErrorCode =
  | 'ERR_REGEX_QUEUE_FULL'
  | 'ERR_REGEX_QUEUE_TIMEOUT'
  | 'ERR_REGEX_POOL_CLOSED'
  | 'ERR_REGEX_WORKER_FAILED'
  | 'ERR_REGEX_EXECUTION_FAILED';

export type RegexValidationErrorCode =
  | 'ERR_VALUE_NOT_STRING'
  | 'ERR_VALUE_TOO_LONG'
  | 'ERR_VALUE_NO_MATCH'
  | 'ERR_VALUE_TIMEOUT'
  | 'ERR_VALUE_UNAVAILABLE';

export type ErrorCode = (typeof codes)[keyof typeof codes];

/** The regular expression did not finish within the time limit. */
export declare class RegexTimeoutError extends Error {
  constructor(timeoutMs: number, inputLength: number, options?: { cause?: unknown });
  readonly code: 'ERR_REGEX_TIMEOUT';
  readonly timeoutMs: number;
  readonly inputLength: number;
}

/** The worker pool could not evaluate the expression. */
export declare class RegexPoolError extends Error {
  constructor(code: RegexPoolErrorCode, message: string, options?: { cause?: unknown });
  readonly code: RegexPoolErrorCode;
}

/** Thrown (or used to reject) by the validators when a value is rejected. */
export declare class RegexValidationError extends Error {
  constructor(code: RegexValidationErrorCode, message: string, options?: { cause?: unknown });
  readonly code: RegexValidationErrorCode;
}

/** Messages reported to the client. Use generic texts: never echo the input. */
export interface RegexTimeoutMessages {
  /** The value is not a string (arrays, objects, numbers...). */
  notString?: string;
  /** The value is longer than `maxLength`. */
  tooLong?: string;
  /** The value does not match the pattern. */
  noMatch?: string;
  /** The evaluation exceeded `timeoutMs`. */
  timeout?: string;
  /** The value could not be evaluated (queue full, pool closed, worker failure...). */
  unavailable?: string;
}

/** Information passed to `onTimeout` / `onUnavailable`. It never contains the input. */
export interface RegexEventInfo {
  readonly code: 'ERR_VALUE_TIMEOUT' | 'ERR_VALUE_UNAVAILABLE';
  readonly mode: 'sync' | 'async';
  /** The effective pattern source (wrapped as `^(?:...)$` when `fullMatch` is true). */
  readonly pattern: string;
  readonly flags: string;
  readonly timeoutMs: number;
  /** Length of the rejected value in UTF-16 code units. */
  readonly inputLength: number;
  /**
   * Field path, when called by express-validator. It can contain text chosen by
   * the client (with wildcards such as `body('items.*')` it includes the keys
   * the client sent), so it is made safe to log: control, format (bidirectional
   * and invisible) and line-separator characters and lone surrogates are escaped
   * as `\uXXXX` (backslashes as `\\`), and it is cut to 200 characters plus a
   * `...[truncated, N chars]` marker.
   */
  readonly path?: string;
  /** Request location (body, query, params...), when called by express-validator. Escaped like `path`. */
  readonly location?: string;
  /** The underlying error (RegexTimeoutError, RegexPoolError...). */
  readonly cause: unknown;
}

/**
 * A monitoring hook. Errors it throws (or rejections) never affect validation.
 * `meta` is passed unchanged so the hook can flag the request; do not log it:
 * `meta.req` contains the input and `meta.path` is not escaped (log `info.path`).
 */
export type RegexEventHook = (info: RegexEventInfo, meta: ValidatorMeta | undefined) => unknown;

export interface RegexTimeoutOptions {
  /** Maximum evaluation time in milliseconds (1-60000). Default: 50. */
  timeoutMs?: number;
  /** Maximum value length in UTF-16 code units, checked before the regex runs. Default: 1000. */
  maxLength?: number;
  /** Flags for string patterns (not allowed with a RegExp). `g` and `y` are rejected. */
  flags?: string;
  /** Require the whole value to match (wraps the pattern as `^(?:...)$`). Default: true. */
  fullMatch?: boolean;
  /** Custom (generic) error messages. */
  messages?: RegexTimeoutMessages;
  /** Called when an evaluation times out (possible ReDoS attempt). */
  onTimeout?: RegexEventHook;
  /** Called when a value could not be evaluated for another reason. */
  onUnavailable?: RegexEventHook;
}

export interface RegexTimeoutAsyncOptions extends RegexTimeoutOptions {
  /** Pool to run the evaluation in. Default: the shared pool (`getDefaultPool()`). */
  pool?: RegexWorkerPool;
}

/** A validator for express-validator's `.custom()`. Returns true or throws RegexValidationError. */
export type RegexTimeoutValidator = (value: unknown, meta?: ValidatorMeta) => true;

/** An async validator for express-validator's `.custom()`. Resolves to true or rejects with RegexValidationError. */
export type RegexTimeoutAsyncValidator = (value: unknown, meta?: ValidatorMeta) => Promise<true>;

/**
 * Creates a synchronous validator (node:vm with a timeout). A malicious input
 * blocks the event loop for at most `timeoutMs`.
 */
export declare function regexTimeout(
  pattern: PatternLike,
  options?: RegexTimeoutOptions,
): RegexTimeoutValidator;

/**
 * Creates an asynchronous validator (worker thread with a timeout). The event
 * loop is never blocked by the regular expression.
 */
export declare function regexTimeoutAsync(
  pattern: PatternLike,
  options?: RegexTimeoutAsyncOptions,
): RegexTimeoutAsyncValidator;

export interface TestWithTimeoutOptions {
  /** Maximum evaluation time in milliseconds (1-60000). Default: 50. */
  timeoutMs?: number;
  /** Flags for string patterns. `g` and `y` are rejected. */
  flags?: string;
  /** Require the whole input to match. Default: true. */
  fullMatch?: boolean;
}

export interface TestWithTimeoutAsyncOptions extends TestWithTimeoutOptions {
  pool?: RegexWorkerPool;
}

/** Evaluates a pattern synchronously with a timeout. Throws RegexTimeoutError on timeout. */
export declare function testWithTimeout(
  pattern: PatternLike,
  input: string,
  options?: TestWithTimeoutOptions,
): boolean;

/** Evaluates a pattern in a worker thread. Rejects with RegexTimeoutError or RegexPoolError. */
export declare function testWithTimeoutAsync(
  pattern: PatternLike,
  input: string,
  options?: TestWithTimeoutAsyncOptions,
): Promise<boolean>;

/**
 * Resource limits for each worker thread (see Node's `Worker` `resourceLimits`).
 * Each value must be between 1 and 65536 (`stackSizeMb`: 1 to 1024); very small values are
 * rejected because they can crash Node.js.
 */
export interface RegexWorkerResourceLimits {
  maxOldGenerationSizeMb?: number;
  maxYoungGenerationSizeMb?: number;
  codeRangeSizeMb?: number;
  stackSizeMb?: number;
}

export interface RegexWorkerPoolOptions {
  /** Number of worker threads (1-64). Default: 1. */
  size?: number;
  /** Maximum number of tasks waiting for a free worker (0-1000000). Default: 100. */
  maxQueue?: number;
  /** Maximum time a task may wait in the queue, in milliseconds. Default: 1000. */
  maxWaitMs?: number;
  /** Memory/stack limits for each worker. */
  resourceLimits?: RegexWorkerResourceLimits;
}

export interface RegexWorkerPoolStats {
  size: number;
  workers: number;
  busy: number;
  queued: number;
}

/** A pool of worker threads that evaluate regular expressions with a timeout. */
export declare class RegexWorkerPool {
  constructor(options?: RegexWorkerPoolOptions);
  readonly size: number;
  readonly closed: boolean;
  readonly stats: RegexWorkerPoolStats;
  test(pattern: PatternLike, input: string, options?: TestWithTimeoutOptions): Promise<boolean>;
  warmup(): Promise<void>;
  close(): Promise<void>;
}

export declare function createRegexWorkerPool(options?: RegexWorkerPoolOptions): RegexWorkerPool;

/** The shared pool used when no `pool` option is given (created lazily). */
export declare function getDefaultPool(): RegexWorkerPool;

/** Closes the shared pool. A later use creates a new one. */
export declare function closeDefaultPool(): Promise<void>;

export declare const defaults: {
  readonly timeoutMs: number;
  readonly maxLength: number;
  readonly fullMatch: boolean;
  readonly pool: {
    readonly size: number;
    readonly maxQueue: number;
    readonly maxWaitMs: number;
    readonly resourceLimits: Readonly<Required<RegexWorkerResourceLimits>>;
  };
};
