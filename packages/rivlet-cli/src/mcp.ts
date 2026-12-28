/**
 * An MCP server on stdin and stdout: JSON-RPC 2.0 with one message per line. Messages that come with
 * a Content-Length header, as in the Language Server Protocol, are answered in the same way.
 */
import { version } from "../package.json";
import { messageOf } from "./problem.js";
import { FORMAT, INSTRUCTIONS, tools } from "./tools.js";

/** The newest first. A client that asks for none of these is offered the first. */
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

type Id = string | number | null;
type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
type Reply = { jsonrpc: "2.0"; id: Id } & ({ result: unknown } | { error: { code: number; message: string } });

class RpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
const [PARSE_ERROR, INVALID_REQUEST, METHOD_NOT_FOUND, INVALID_PARAMS, INTERNAL_ERROR, NO_SUCH_RESOURCE] = [-32700, -32600, -32601, -32602, -32603, -32002];

const RESOURCE = {
  uri: "rivlet://format",
  name: "format",
  title: "The .rivlet.json format",
  description: "The whole reference: every field, its default, and what it does.",
  mimeType: "text/markdown",
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const methods: Record<string, (params: Record<string, unknown>) => unknown> = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: PROTOCOLS.find((known) => known === protocolVersion) ?? PROTOCOLS[0],
    capabilities: { tools: {}, resources: {} },
    serverInfo: { name: "rivlet", title: "Rivlet", version },
    instructions: INSTRUCTIONS,
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools: tools.map(({ run: _, ...tool }) => tool) }),
  "tools/call": ({ name, arguments: args = {} }) => {
    const tool = tools.find((it) => it.name === name);
    if (!tool) throw new RpcError(INVALID_PARAMS, `there is no tool ${JSON.stringify(name)}`);
    if (!isObject(args)) throw new RpcError(INVALID_PARAMS, "arguments must be an object");
    try {
      return { content: tool.run(args) };
    } catch (error) {
      // For the model to read and put right, so it is an answer and not a protocol error.
      return { content: [{ type: "text", text: messageOf(error) }], isError: true };
    }
  },
  "resources/list": () => ({ resources: [RESOURCE] }),
  "resources/templates/list": () => ({ resourceTemplates: [] }),
  "resources/read": ({ uri }) => {
    if (uri !== RESOURCE.uri) throw new RpcError(NO_SUCH_RESOURCE, `there is no resource ${JSON.stringify(uri)}`);
    return { contents: [{ uri: RESOURCE.uri, mimeType: RESOURCE.mimeType, text: FORMAT }] };
  },
};

function answer(message: unknown): Reply | undefined {
  const { id: given, method, params = {} } = isObject(message) ? (message as Message) : {};
  const id: Id = typeof given === "string" || typeof given === "number" ? given : null;
  if (typeof method !== "string") {
    // A reply to something this server never asked for needs no answer.
    if (isObject(message) && ("result" in message || "error" in message)) return undefined;
    return { jsonrpc: "2.0", id, error: { code: INVALID_REQUEST, message: "not a JSON-RPC request" } };
  }
  // Without an id it is a notification, and those are never answered.
  if (given === undefined) return undefined;
  try {
    const run = Object.hasOwn(methods, method) ? methods[method] : undefined;
    if (!run) throw new RpcError(METHOD_NOT_FOUND, `there is no method ${method}`);
    if (!isObject(params)) throw new RpcError(INVALID_PARAMS, "params must be an object");
    return { jsonrpc: "2.0", id, result: run(params) };
  } catch (error) {
    return { jsonrpc: "2.0", id, error: { code: error instanceof RpcError ? error.code : INTERNAL_ERROR, message: messageOf(error) } };
  }
}

/** Answers one message, or a list of them as version 2025-03-26 allows. */
function reply(text: string): string | undefined {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "not valid JSON" } } satisfies Reply);
  }
  if (!Array.isArray(message) || message.length === 0) {
    const one = answer(message);
    return one && JSON.stringify(one);
  }
  const all = message.map(answer).filter((it) => it !== undefined);
  return all.length ? JSON.stringify(all) : undefined;
}

/** Takes the next message off the front of `buffer`, when all of it has come. */
export function nextMessage(buffer: Buffer): { text: string; isFramed: boolean; rest: Buffer } | undefined {
  const start = buffer.findIndex((byte) => byte > 32);
  if (start < 0) return undefined;
  if (/^content-/i.test(buffer.toString("latin1", start, start + 8))) {
    const head = /^[^]*?\r?\n\r?\n/.exec(buffer.toString("latin1", start, start + 1024))?.[0];
    if (!head) return undefined;
    const from = start + head.length;
    const end = from + Number(/^content-length: *(\d+)/im.exec(head)?.[1] ?? 0);
    return buffer.length < end ? undefined : { text: buffer.toString("utf8", from, end), isFramed: true, rest: buffer.subarray(end) };
  }
  const end = buffer.indexOf(10, start);
  return end < 0 ? undefined : { text: buffer.toString("utf8", start, end), isFramed: false, rest: buffer.subarray(end + 1) };
}

/** Runs until stdin closes. Nothing else may write to stdout meanwhile. */
export function serve(): void {
  let waiting: Buffer = Buffer.alloc(0);
  const work = (): void => {
    for (let next = nextMessage(waiting); next; next = nextMessage(waiting)) {
      waiting = next.rest;
      const text = reply(next.text);
      if (text !== undefined) process.stdout.write(next.isFramed ? `Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}` : `${text}\n`);
    }
  };
  process.stdin.on("data", (chunk: Buffer) => {
    waiting = Buffer.concat([waiting, chunk]);
    work();
  });
  process.stdin.on("end", () => {
    // The last line may lack its end.
    waiting = Buffer.concat([waiting, Buffer.from("\n")]);
    work();
  });
}
