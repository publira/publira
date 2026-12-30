import { create } from "@bufbuild/protobuf";
import type {
  Interceptor,
  UnaryRequest,
  UnaryResponse,
} from "@connectrpc/connect";
import { Code, ConnectError, createContextValues } from "@connectrpc/connect";
import type { TextMapPropagator } from "@opentelemetry/api";
import {
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AdminSeriesService,
  ListSeriesRequestSchema,
  ListSeriesResponseSchema,
} from "./gen/publira/admin/v1/series_pb.js";
import { createTracingInterceptor, rpcSpanName } from "./tracing.js";

const TRACEPARENT = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

/**
 * Stands in for W3CTraceContextPropagator: the interceptor has to reach the
 * carrier through the setter, because Connect hands it a `Headers` rather than
 * the plain object the default setter writes to.
 */
const stubPropagator: TextMapPropagator = {
  extract: (context) => context,
  fields: () => ["traceparent"],
  inject: (_context, carrier, setter) => {
    setter.set(carrier, "traceparent", TRACEPARENT);
  },
};

const request = (): UnaryRequest => ({
  contextValues: createContextValues(),
  header: new Headers(),
  message: create(ListSeriesRequestSchema),
  method: AdminSeriesService.method.listSeries,
  requestMethod: "POST",
  service: AdminSeriesService,
  signal: new AbortController().signal,
  stream: false,
  url: "http://127.0.0.1:8000/rpc/publira.admin.v1.AdminSeriesService/ListSeries",
});

const listSeriesResponse = (): UnaryResponse => ({
  header: new Headers(),
  message: create(ListSeriesResponseSchema),
  method: AdminSeriesService.method.listSeries,
  service: AdminSeriesService,
  stream: false,
  trailer: new Headers(),
});

const invoke = async (
  interceptor: Interceptor,
  next: Parameters<Interceptor>[0]
) => {
  const req = request();
  const response = await interceptor(next)(req);

  return { req, response };
};

const registerSpanExporter = (): InMemorySpanExporter => {
  const exporter = new InMemorySpanExporter();
  trace.setGlobalTracerProvider(
    new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    })
  );

  return exporter;
};

afterEach(() => {
  propagation.disable();
  trace.disable();
});

describe("rpcSpanName", () => {
  it("drops the proto package", () => {
    expect(
      rpcSpanName("publira.admin.v1.AdminSeriesService", "ListSeries")
    ).toBe("AdminSeriesService/ListSeries");
  });

  it("keeps a service name that has no package", () => {
    expect(rpcSpanName("AdminSeriesService", "ListSeries")).toBe(
      "AdminSeriesService/ListSeries"
    );
  });
});

describe("createTracingInterceptor", () => {
  it("writes the trace context into the request headers", async () => {
    propagation.setGlobalPropagator(stubPropagator);
    const next = vi.fn(() => Promise.resolve(listSeriesResponse()));

    const { req } = await invoke(createTracingInterceptor("grpc"), next);

    expect(req.header.get("traceparent")).toBe(TRACEPARENT);
    expect(next).toHaveBeenCalledOnce();
  });

  it("leaves the headers alone when no propagator is registered", async () => {
    const next = vi.fn(() => Promise.resolve(listSeriesResponse()));

    const { req } = await invoke(createTracingInterceptor("grpc"), next);

    expect(req.header.get("traceparent")).toBeNull();
  });

  it("rethrows the original error", async () => {
    propagation.setGlobalPropagator(stubPropagator);
    const failure = new ConnectError("gone", Code.NotFound);
    const next = vi.fn(() => Promise.reject(failure));

    await expect(invoke(createTracingInterceptor("grpc"), next)).rejects.toBe(
      failure
    );
  });

  describe.each([
    { failureAttributes: {}, system: "connect_rpc", transport: "connect" },
    {
      failureAttributes: { "rpc.grpc.status_code": Code.NotFound },
      system: "grpc",
      transport: "grpc",
    },
  ] as const)("over $transport", ({ failureAttributes, system, transport }) => {
    const requestAttributes = {
      "rpc.method": "ListSeries",
      "rpc.service": "publira.admin.v1.AdminSeriesService",
      "rpc.system": system,
      "server.address": "127.0.0.1",
      "server.port": 8000,
    };

    // The exporter only receives spans that have ended, so a span in it is
    // also the proof that the interceptor ended it.
    it("ends a client span that describes a successful RPC", async () => {
      const exporter = registerSpanExporter();

      await invoke(createTracingInterceptor(transport), () =>
        Promise.resolve(listSeriesResponse())
      );

      const spans = exporter.getFinishedSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        events: [],
        kind: SpanKind.CLIENT,
        name: "AdminSeriesService/ListSeries",
        status: { code: SpanStatusCode.UNSET },
      });
      expect(spans[0]?.attributes).toStrictEqual(requestAttributes);
    });

    it("ends the span of a failed RPC with the error on it", async () => {
      const exporter = registerSpanExporter();
      const failure = new ConnectError("gone", Code.NotFound);

      await expect(
        invoke(createTracingInterceptor(transport), () =>
          Promise.reject(failure)
        )
      ).rejects.toBe(failure);

      const spans = exporter.getFinishedSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0]).toMatchObject({
        events: [
          {
            attributes: { "exception.message": "[not_found] gone" },
            name: "exception",
          },
        ],
        kind: SpanKind.CLIENT,
        name: "AdminSeriesService/ListSeries",
        status: { code: SpanStatusCode.ERROR, message: "[not_found] gone" },
      });
      expect(spans[0]?.attributes).toStrictEqual({
        ...requestAttributes,
        ...failureAttributes,
      });
    });
  });
});
