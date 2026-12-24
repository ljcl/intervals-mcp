import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Per-call state for the code below a tool handler. This module is its only
 * home. Facts a handler needs to see stay in `ToolCallContext`.
 *
 * `dispatchToolCall` opens it once per call; `FetchClient` reads it and
 * stops work for a call that has been cancelled, and the error translators
 * write the call's failure into it. Work meant to outlive a call must not
 * start inside one.
 */
export interface CallScope {
  /**
   * Aborts when the client cancels the call, the call times out or the
   * client disconnects, an SSE stream is cancelled, or the server shuts down.
   * It aborts again once the response is written. Absent means the call
   * cannot be cancelled.
   */
  readonly signal?: AbortSignal;
  /**
   * What a tool translated into error text most recently for this call. The
   * last note wins. Read by `dispatchToolCall` for the call's log line.
   */
  failure?: CallFailure;
  /**
   * intervals.icu request attempts this call put on the wire, retries
   * included. A shared read counts for the call that started it, so a call
   * served from the cache or a joined read counts 0.
   */
  upstreamRequests?: number;
}

/** Why a call failed. The field names match `ToolCallRecord`'s. */
export interface CallFailure {
  error_class: string;
  http_status?: number;
}

const storage = new AsyncLocalStorage<CallScope>();

let live = 0;

/** Runs `fn` with `scope` as the current call's scope, across every await in it. */
export function runInCallScope<T>(scope: CallScope, fn: () => T): T {
  live += 1;
  const done = () => {
    live -= 1;
  };
  let result: T;
  try {
    result = storage.run(scope, fn);
  } catch (error) {
    done();
    throw error;
  }
  if (result instanceof Promise) void result.then(done, done);
  else done();
  return result;
}

/** Tool calls running now. Background work (`trackIndexFill.ts`) waits while there is one. */
export function liveCalls(): number {
  return live;
}

/** The current call's cancel signal, or `undefined` outside a call or for an uncancellable one. */
export function currentCallSignal(): AbortSignal | undefined {
  return storage.getStore()?.signal;
}

/**
 * Notes why the current call failed, for its log line. Does nothing outside a
 * call.
 */
export function noteCallFailure(failure: CallFailure): void {
  const store = storage.getStore();
  if (store) store.failure = failure;
}

/** Counts one upstream request attempt for the current call. Does nothing outside a call. */
export function noteUpstreamAttempt(): void {
  const store = storage.getStore();
  if (store) store.upstreamRequests = (store.upstreamRequests ?? 0) + 1;
}

/** Thrown when work stops because its tool call was cancelled. */
export class CallCancelledError extends Error {
  constructor(what: string, options?: ErrorOptions) {
    super(`${what} stopped: the tool call was cancelled.`, options);
    this.name = "CallCancelledError";
  }
}

/** Throws a {@link CallCancelledError} when `signal` has aborted. `what` names the work that stops. */
export function throwIfCancelled(
  signal: AbortSignal | undefined,
  what: string,
): void {
  if (signal?.aborted) {
    throw new CallCancelledError(what, { cause: signal.reason });
  }
}
