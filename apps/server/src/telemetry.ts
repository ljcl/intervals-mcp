/**
 * Per-tool-call telemetry.
 *
 * The server ran for months emitting only free-text `console.error`, so there
 * was no way to answer which tool burns the intervals.icu quota, how slow
 * `get-best-efforts` actually is, or how often calls fail. One structured
 * record per call to stderr answers all three, and a rolling in-memory counter
 * backs the authed `/health` view.
 *
 * Deliberately not a metrics library: a single JSON line per call is greppable
 * in `docker compose logs`, which is where this server's operator already is.
 */

import { intervalsApi, type RateLimitSnapshot } from "./fetchClient";

export type ToolOutcome =
  | "ok"
  | "error"
  | "not_connected"
  | "invalid_args"
  | "cancelled"
  /** A write asked the host to confirm it; the client calls again (#417). */
  | "input_required";

/** The `error_class` of an `isError` answer that no exception explains, such as a refused argument. */
export const ERROR_RESULT_CLASS = "ToolErrorResult";

/** Longest `tool`, `client_name` or `client_version` the log line keeps. */
const MAX_FIELD_CHARS = 64;

/** Most extension names a line keeps. */
const MAX_EXTENSIONS = 8;

/** Most clients the `/health` counters name. The rest share {@link OTHER_CLIENT}. */
const MAX_CLIENTS = 20;

/** The counter key for a client past {@link MAX_CLIENTS}. */
const OTHER_CLIENT = "other";

/** The counter key for a client that sent no name, as a 2025-era one does. */
const UNNAMED_CLIENT = "unnamed";

/** Longest `reason` an `mcp_rejected` line keeps. */
const MAX_REASON_CHARS = 200;

/** Longest `stack` an `mcp_rejected` line keeps. */
const MAX_STACK_CHARS = 4_000;

/** The `tool` logged when a name is empty after bounding. */
const UNKNOWN_TOOL = "unknown";

/**
 * What a client can put in a logged string that breaks a log line or hides
 * text from a reader: control characters, format characters such as the
 * bidi override U+202E, and line or paragraph separators.
 */
const LOG_UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * A client-sent string made safe for one log line: well-formed, stripped of
 * {@link LOG_UNSAFE} characters, trimmed and cut to `max` code points (with
 * an ellipsis). Undefined for a non-string or an empty result.
 */
function boundedLogField(
  value: unknown,
  max = MAX_FIELD_CHARS,
): string | undefined {
  if (typeof value !== "string") return undefined;
  // The pre-slice keeps a huge name cheap. It may cut a surrogate pair, so
  // the high surrogate it leaves behind goes before toWellFormed.
  const cleaned = value
    .slice(0, max * 4)
    .replace(/[\uD800-\uDBFF]$/, "")
    .toWellFormed()
    .replace(LOG_UNSAFE, "")
    .trim();
  if (cleaned === "") return undefined;
  const chars = Array.from(cleaned);
  return chars.length <= max
    ? cleaned
    : `${chars.slice(0, max - 1).join("")}\u2026`;
}

/**
 * The extension names a client declared, made safe for one log line: at most
 * {@link MAX_EXTENSIONS}, each bounded like the other client strings.
 */
function boundedExtensions(names: readonly string[]): string[] {
  return names
    .slice(0, MAX_EXTENSIONS)
    .map((name) => boundedLogField(name))
    .filter((name) => name !== undefined);
}

/**
 * The protocol era a request came in on: `legacy` is the 2025 path, which has
 * no write tools and no skills.
 */
export type RequestEra = "modern" | "legacy";

/** The W3C trace context ids a client sent. */
export interface TraceIds {
  trace_id: string;
  parent_id: string;
}

const TRACEPARENT =
  /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(-.*)?$/;
const MAX_TRACEPARENT_CHARS = 256;

/**
 * The ids in a W3C `traceparent` value, or undefined when it is not one. A
 * version 00 value has exactly four fields; a later version may add more.
 */
export function parseTraceparent(value: unknown): TraceIds | undefined {
  if (typeof value !== "string" || value.length > MAX_TRACEPARENT_CHARS) {
    return undefined;
  }
  const match = TRACEPARENT.exec(value);
  if (!match) return undefined;
  const [, version, traceId, parentId, , rest] = match;
  if (version === "ff" || (version === "00" && rest !== undefined)) {
    return undefined;
  }
  if (/^0+$/.test(traceId!) || /^0+$/.test(parentId!)) return undefined;
  return { trace_id: traceId!, parent_id: parentId! };
}

export interface ToolCallRecord {
  event: "tool_call";
  /** When the call finished, as an ISO timestamp. The call started at `ts` minus `duration_ms`. */
  ts: string;
  tool: string;
  /** Wall-clock duration including token resolution, not just the handler. */
  duration_ms: number;
  outcome: ToolOutcome;
  /**
   * Class of the thrown or translated error, or {@link ERROR_RESULT_CLASS}
   * for an `isError` answer that no exception explains (an argument refusal).
   */
  error_class?: string;
  /** The intervals.icu status behind the failure, when it was an HTTP error. */
  http_status?: number;
  /**
   * intervals.icu request attempts the call made, retries included. 0 for a
   * call served from the cache or from another call's in-flight read.
   * Always on the line; 0 when the caller leaves it out.
   */
  upstream_requests?: number;
  /** intervals.icu quota as of the most recent response that carried it.
   * Null until intervals.icu sends rate-limit headers (it sends none). */
  rate_limit?: RateLimitSnapshot | null;
  /** The protocol era the call came in on (#607). */
  era?: RequestEra;
  /** Whether the request's client advertised MCP Apps (#77). */
  client_apps?: boolean;
  /**
   * Whether the request's client advertised form-mode elicitation (#417):
   * whether hosts could confirm a replace-mode write themselves.
   */
  client_elicitation?: boolean;
  /** Names of the extensions the client declared. Bounded when logged. */
  client_extensions?: readonly string[];
  /** clientInfo.name from the request envelope, when sent. Bounded when logged. */
  client_name?: string;
  /** clientInfo.version from the request envelope, when sent. Bounded when logged. */
  client_version?: string;
  /** From a valid W3C `traceparent` in the request's `_meta`. */
  trace_id?: string;
  /** The `traceparent`'s parent-id. */
  parent_id?: string;
}

/** The methods that hand a host something to read, one line for each served. */
export type ReadMethod = "skills/get" | "prompts/get" | "resources/read";

/**
 * One served skill, prompt or resource read (#607): which hosts use them.
 * Never the arguments of a prompt.
 */
export interface SurfaceReadRecord {
  event: "mcp_read";
  /** When the read was served, as an ISO timestamp. */
  ts: string;
  method: ReadMethod;
  /** The skill file's URI, or the prompt's or app's name: always the server's own text. */
  name: string;
  era: RequestEra;
  client_name?: string;
  client_version?: string;
}

/** What one client did since the process started, as `/health` shows it. */
export interface ClientCounters {
  tool_calls: number;
  skill_reads: number;
  prompt_reads: number;
  resource_reads: number;
  /** How many of the above came in on the 2025 path. */
  legacy_requests: number;
  last_seen_at: string;
}

/** One refused /mcp request. */
export interface RejectedRequestRecord {
  event: "mcp_rejected";
  /** When the request was refused, as an ISO timestamp. */
  ts: string;
  /** The HTTP status of the answer. */
  status: number;
  /** The JSON-RPC error code in the answer's body, when it has one. */
  code?: number;
  /** Why the request was refused. Bounded when logged. */
  reason?: string;
  /** The stack of a 5xx's error. Bounded when logged. */
  stack?: string;
  http_method: string;
  /** The `Mcp-Method` header. */
  mcp_method?: string;
  /** The `method` in the request body. */
  rpc_method?: string;
  protocol_version?: string;
  client_name?: string;
  client_version?: string;
  trace_id?: string;
  parent_id?: string;
}

/** Rolling per-tool counters, the shape `/health` exposes. */
export interface ToolCounters {
  calls: number;
  errors: number;
  /** Calls whose client cancelled or disconnected before the answer. Not counted in `errors`. */
  cancelled: number;
  /** Total duration across calls, for a mean without keeping samples. */
  total_ms: number;
  /** intervals.icu request attempts across calls: which tool spends the quota. */
  upstream_requests: number;
  last_called_at: string;
}

/**
 * Cardinality is bounded by the tool surface: only names the server actually
 * dispatched get their own key. Every unknown-tool call shares the one
 * `unknown` key, so a client cannot grow the map without limit.
 */
const counters = new Map<string, ToolCounters>();

/**
 * Per-client counters. The key is the client's own text, so it is bounded and
 * only the first {@link MAX_CLIENTS} names get one.
 */
const clients = new Map<string, ClientCounters>();

function countClient(
  clientName: string | undefined,
  field: "tool_calls" | "skill_reads" | "prompt_reads" | "resource_reads",
  era: RequestEra | undefined,
  ts: string,
): void {
  const name = clientName ?? UNNAMED_CLIENT;
  const key =
    clients.has(name) || clients.size < MAX_CLIENTS ? name : OTHER_CLIENT;
  const stats = clients.get(key) ?? {
    tool_calls: 0,
    skill_reads: 0,
    prompt_reads: 0,
    resource_reads: 0,
    legacy_requests: 0,
    last_seen_at: "",
  };
  stats[field] += 1;
  if (era === "legacy") stats.legacy_requests += 1;
  stats.last_seen_at = ts;
  clients.set(key, stats);
}

/** The quota as of the last intervals.icu response, or null if it cannot be
 * read. */
function rateLimitSnapshot(): RateLimitSnapshot | null {
  try {
    return intervalsApi.getRateLimitSnapshot();
  } catch {
    return null;
  }
}

/**
 * The log line for `record`, keys in a fixed order and unset fields left out.
 * `tool` is the already bounded name.
 */
function buildLine(
  record: Omit<ToolCallRecord, "event" | "ts">,
  tool: string,
  ts: string,
): ToolCallRecord {
  const clientName = boundedLogField(record.client_name);
  const clientVersion = boundedLogField(record.client_version);
  const extensions = boundedExtensions(record.client_extensions ?? []);
  return {
    event: "tool_call",
    ts,
    tool,
    duration_ms: record.duration_ms,
    outcome: record.outcome,
    ...(record.error_class ? { error_class: record.error_class } : {}),
    ...(record.http_status !== undefined
      ? { http_status: record.http_status }
      : {}),
    upstream_requests: record.upstream_requests ?? 0,
    rate_limit: record.rate_limit ?? rateLimitSnapshot(),
    ...(record.era ? { era: record.era } : {}),
    ...(record.client_apps !== undefined
      ? { client_apps: record.client_apps }
      : {}),
    ...(record.client_elicitation !== undefined
      ? { client_elicitation: record.client_elicitation }
      : {}),
    ...(extensions.length > 0 ? { client_extensions: extensions } : {}),
    ...(clientName ? { client_name: clientName } : {}),
    ...(clientVersion ? { client_version: clientVersion } : {}),
    ...(record.trace_id ? { trace_id: record.trace_id } : {}),
    ...(record.parent_id ? { parent_id: record.parent_id } : {}),
  };
}

/**
 * Emit one structured line, fold the call into the rolling counters, and
 * return the record so a caller can forward the same object to a client.
 */
export function recordToolCall(
  record: Omit<ToolCallRecord, "event" | "ts">,
  { dispatched = true }: { dispatched?: boolean } = {},
): ToolCallRecord {
  const ts = new Date().toISOString();
  // An unknown tool's name is the client's text, so it is bounded like the
  // client strings before it reaches the line.
  const tool = boundedLogField(record.tool) ?? UNKNOWN_TOOL;
  const line = buildLine(record, tool, ts);
  // Telemetry must never be able to fail the call it describes: a throw here
  // would turn a successful tool call into an error for the sake of a log line.
  try {
    console.error(JSON.stringify(line));
  } catch {
    // A record that cannot be serialised is not worth losing the call over.
  }

  const key = dispatched ? tool : UNKNOWN_TOOL;
  const existing = counters.get(key) ?? {
    calls: 0,
    errors: 0,
    cancelled: 0,
    total_ms: 0,
    upstream_requests: 0,
    last_called_at: "",
  };
  counters.set(key, {
    calls: existing.calls + 1,
    errors:
      existing.errors +
      (record.outcome === "ok" ||
      record.outcome === "cancelled" ||
      record.outcome === "input_required"
        ? 0
        : 1),
    cancelled: existing.cancelled + (record.outcome === "cancelled" ? 1 : 0),
    total_ms: existing.total_ms + record.duration_ms,
    upstream_requests:
      existing.upstream_requests + (record.upstream_requests ?? 0),
    last_called_at: ts,
  });
  countClient(line.client_name, "tool_calls", record.era, ts);

  return line;
}

const READ_COUNTERS = {
  "skills/get": "skill_reads",
  "prompts/get": "prompt_reads",
  "resources/read": "resource_reads",
} as const satisfies Record<ReadMethod, keyof ClientCounters>;

/**
 * Emit one `mcp_read` line for a served skill, prompt or resource read, and
 * count it for its client. It never fails the read it describes.
 */
export function recordSurfaceRead(
  record: Omit<SurfaceReadRecord, "event" | "ts">,
): void {
  try {
    const ts = new Date().toISOString();
    const clientName = boundedLogField(record.client_name);
    const clientVersion = boundedLogField(record.client_version);
    countClient(clientName, READ_COUNTERS[record.method], record.era, ts);
    const line: SurfaceReadRecord = {
      event: "mcp_read",
      ts,
      method: record.method,
      name: record.name,
      era: record.era,
      ...(clientName ? { client_name: clientName } : {}),
      ...(clientVersion ? { client_version: clientVersion } : {}),
    };
    console.error(JSON.stringify(line));
  } catch {
    // The read is worth more than its log line.
  }
}

/**
 * An error stack made safe for one log line: cut to {@link MAX_STACK_CHARS},
 * well-formed and stripped of control and format characters. Newlines and
 * tabs stay; `JSON.stringify` escapes them, so the line stays one line.
 */
function boundedStack(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .slice(0, MAX_STACK_CHARS)
    .replace(/[\uD800-\uDBFF]$/, "")
    .toWellFormed()
    .replace(/[\p{Cf}\p{Zl}\p{Zp}]|(?![\n\t])\p{Cc}/gu, "");
  return cleaned === "" ? undefined : cleaned;
}

/**
 * Emit one `mcp_rejected` line for a refused /mcp request. Unset fields are
 * left out. The line never fails the request it describes, and it does not
 * touch the per-tool counters.
 */
export function recordRejectedRequest(
  record: Omit<RejectedRequestRecord, "event" | "ts">,
): void {
  try {
    const reason = boundedLogField(record.reason, MAX_REASON_CHARS);
    const stack = boundedStack(record.stack);
    const mcpMethod = boundedLogField(record.mcp_method);
    const rpcMethod = boundedLogField(record.rpc_method);
    const protocolVersion = boundedLogField(record.protocol_version);
    const clientName = boundedLogField(record.client_name);
    const clientVersion = boundedLogField(record.client_version);
    const traceId = boundedLogField(record.trace_id);
    const parentId = boundedLogField(record.parent_id);
    const line: RejectedRequestRecord = {
      event: "mcp_rejected",
      ts: new Date().toISOString(),
      status: record.status,
      ...(record.code !== undefined ? { code: record.code } : {}),
      ...(reason ? { reason } : {}),
      ...(stack ? { stack } : {}),
      http_method: boundedLogField(record.http_method) ?? "unknown",
      ...(mcpMethod ? { mcp_method: mcpMethod } : {}),
      ...(rpcMethod ? { rpc_method: rpcMethod } : {}),
      ...(protocolVersion ? { protocol_version: protocolVersion } : {}),
      ...(clientName ? { client_name: clientName } : {}),
      ...(clientVersion ? { client_version: clientVersion } : {}),
      ...(traceId ? { trace_id: traceId } : {}),
      ...(parentId ? { parent_id: parentId } : {}),
    };
    console.error(JSON.stringify(line));
  } catch {
    // A refused request is already answered; a log line cannot change that.
  }
}

/** Snapshot of the counters, busiest tool first, for `/health`. */
export function toolCallStats(): Record<
  string,
  ToolCounters & { mean_ms: number }
> {
  const entries = [...counters.entries()]
    .sort((a, b) => b[1].calls - a[1].calls)
    .map(([tool, stats]) => [
      tool,
      {
        ...stats,
        mean_ms: stats.calls > 0 ? Math.round(stats.total_ms / stats.calls) : 0,
      },
    ]);
  return Object.fromEntries(entries);
}

/** Snapshot of the per-client counters, last seen first, for `/health`. */
export function clientStats(): Record<string, ClientCounters> {
  return Object.fromEntries(
    [...clients.entries()]
      .sort((a, b) => b[1].last_seen_at.localeCompare(a[1].last_seen_at))
      .map(([name, stats]) => [name, { ...stats }]),
  );
}

/** Test seam: forget every counter. */
export function resetToolCallStats(): void {
  counters.clear();
  clients.clear();
}
