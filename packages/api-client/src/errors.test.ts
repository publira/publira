import { ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import {
  BadRequestSchema,
  Code,
  ErrorInfoSchema,
  exportTooLargeMaxRows,
  isAccountSuspendedRpcError,
  isExpectedNullableRpcError,
  isMissingResourceRpcError,
  isRejectedRequestRpcError,
  isRpcError,
  isLegalPageAgreementRequiredRpcError,
  isSignUpClosedRpcError,
  isTenantSuspendedRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorCode,
  rpcErrorDisposition,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
  rpcErrorRawMessage,
  rpcErrorReasonMetadata,
  rpcErrorReasonMetadataNumber,
} from "./errors";

const creatorRoleInUseError = (metadata: Record<string, string>) =>
  new ConnectError("in use", Code.FailedPrecondition, undefined, [
    {
      desc: ErrorInfoSchema,
      value: {
        metadata,
        domain: "publira",
        reason: "CREATOR_ROLE_IN_USE",
      },
    },
  ]);

const tenantRefusal = (reason: string, code = Code.FailedPrecondition) =>
  new ConnectError("tenant is suspended", code, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

/**
 * Stands in for an error that crossed a `"use cache"` boundary in development:
 * React Flight re-creates it from `name` and `message`, so `code` /
 * `rawMessage` are gone and only Connect's `[code]` prefix is left.
 */
const rehydratedConnectError = (message: string): Error => {
  const error = new Error(message);
  error.name = "ConnectError";

  return error;
};

describe("rpcErrorCode", () => {
  it("a ConnectError exposes its code directly", () => {
    expect(rpcErrorCode(new ConnectError("gone", Code.NotFound))).toBe(
      Code.NotFound
    );
  });

  // Classified the same as the production shape below, so a catch outside the
  // cache scope fails in development as well, where it is found.
  it("an error re-created at a cache boundary in development is null", () => {
    expect(
      rpcErrorCode(rehydratedConnectError("[permission_denied] not published"))
    ).toBeNull();
    expect(
      rpcErrorDisposition(
        rehydratedConnectError("[permission_denied] not published")
      )
    ).toBe("unexpected");
  });

  // React Flight's production client re-creates a thrown error as this generic
  // `Error`, carrying only the digest the server assigned.
  it("an error re-created at a cache boundary in production is null", () => {
    const rehydrated = Object.assign(
      new Error(
        "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details. A digest property is included on this error instance which may provide additional details about the nature of the error."
      ),
      { digest: "1234567890" }
    );

    expect(rpcErrorCode(rehydrated)).toBeNull();
  });

  it("an error that did not come from an RPC is null", () => {
    expect(rpcErrorCode(new Error("boom"))).toBeNull();
    expect(rpcErrorCode("boom")).toBeNull();
    expect(rpcErrorCode(null)).toBeNull();
  });

  it("a code name inside the message body alone is not classified", () => {
    expect(rpcErrorCode(new Error("tenant not found"))).toBeNull();
    expect(rpcErrorCode(new Error("failed: not_found"))).toBeNull();
  });

  it("anything but a ConnectError stays unclassified even with the prefix", () => {
    // Otherwise any Error could disguise itself as an RPC failure and slip
    // past rethrowUnclassifiedRpcError().
    expect(
      rpcErrorCode(new Error("[not_found] looks like connect"))
    ).toBeNull();
    expect(
      rpcErrorDisposition(new Error("[not_found] looks like connect"))
    ).toBe("unexpected");
  });

  it("an unknown prefix is null", () => {
    expect(rpcErrorCode(new Error("[teapot] nope"))).toBeNull();
  });
});

describe("rpcErrorRawMessage", () => {
  it("a ConnectError gives its message without the code prefix", () => {
    expect(
      rpcErrorRawMessage(new ConnectError("port is closed", Code.Unavailable))
    ).toBe("port is closed");
  });

  it("an error re-created at a cache boundary in development is null", () => {
    expect(
      rpcErrorRawMessage(rehydratedConnectError("[unavailable] port is closed"))
    ).toBeNull();
  });
});

describe("isRpcError", () => {
  it("matches any of the given codes", () => {
    const error = new ConnectError("nope", Code.PermissionDenied);
    expect(isRpcError(error, Code.NotFound, Code.PermissionDenied)).toBe(true);
    expect(isRpcError(error, Code.NotFound)).toBe(false);
  });
});

describe("rpcErrorDisposition", () => {
  const dispositions = [
    [Code.NotFound, "not-found"],
    [Code.PermissionDenied, "forbidden"],
    [Code.Unauthenticated, "unauthenticated"],
    [Code.InvalidArgument, "invalid-argument"],
    [Code.OutOfRange, "invalid-argument"],
    [Code.AlreadyExists, "conflict"],
    [Code.Aborted, "conflict"],
    [Code.FailedPrecondition, "precondition"],
    [Code.ResourceExhausted, "rate-limited"],
    [Code.Unavailable, "unavailable"],
    [Code.Canceled, "unavailable"],
    [Code.DeadlineExceeded, "unavailable"],
    [Code.Internal, "unexpected"],
    [Code.DataLoss, "unexpected"],
    [Code.Unimplemented, "unexpected"],
    [Code.Unknown, "unexpected"],
  ] as const;

  it.each(dispositions)("Code %s is %s", (code, expected) => {
    expect(rpcErrorDisposition(new ConnectError("x", code))).toBe(expected);
  });

  it("the table above lists every Code", () => {
    // A numeric enum also holds its names as values.
    const codes = Object.values(Code).filter((value) =>
      Number.isInteger(value)
    );

    expect(new Set(dispositions.map(([code]) => code))).toEqual(new Set(codes));
  });

  it("an error that did not come from an RPC is unexpected", () => {
    expect(rpcErrorDisposition(new TypeError("boom"))).toBe("unexpected");
  });
});

describe("shared policy", () => {
  it("not_found and permission_denied are both treated as missing", () => {
    expect(
      isMissingResourceRpcError(new ConnectError("x", Code.NotFound))
    ).toBe(true);
    expect(
      isMissingResourceRpcError(new ConnectError("x", Code.PermissionDenied))
    ).toBe(true);
    expect(
      isMissingResourceRpcError(new ConnectError("x", Code.Unauthenticated))
    ).toBe(false);
  });

  it("unauthenticated is separated out for the re-authentication path", () => {
    expect(
      isUnauthenticatedRpcError(new ConnectError("x", Code.Unauthenticated))
    ).toBe(true);
    expect(
      isUnauthenticatedRpcError(new ConnectError("x", Code.PermissionDenied))
    ).toBe(false);
  });

  it("a nullable read accepts only not_found, permission_denied, and unauthenticated", () => {
    expect(
      isExpectedNullableRpcError(new ConnectError("x", Code.Unauthenticated))
    ).toBe(true);
    expect(
      isExpectedNullableRpcError(new ConnectError("x", Code.InvalidArgument))
    ).toBe(false);
    expect(
      isExpectedNullableRpcError(new ConnectError("x", Code.AlreadyExists))
    ).toBe(false);
    expect(isExpectedNullableRpcError(new Error("boom"))).toBe(false);
  });
});

describe("isRejectedRequestRpcError", () => {
  it.each([
    Code.NotFound,
    Code.PermissionDenied,
    Code.Unauthenticated,
    Code.InvalidArgument,
    Code.OutOfRange,
    Code.AlreadyExists,
    Code.Aborted,
    Code.FailedPrecondition,
    Code.ResourceExhausted,
  ])("Code %s is a rejected request", (code) => {
    expect(isRejectedRequestRpcError(new ConnectError("x", code))).toBe(true);
  });

  it.each([
    Code.Unavailable,
    Code.Canceled,
    Code.DeadlineExceeded,
    Code.Internal,
    Code.DataLoss,
    Code.Unimplemented,
    Code.Unknown,
  ])("Code %s is not a rejected request", (code) => {
    expect(isRejectedRequestRpcError(new ConnectError("x", code))).toBe(false);
  });

  it("an error that did not come from an RPC is not a rejected request", () => {
    expect(isRejectedRequestRpcError(new TypeError("boom"))).toBe(false);
    expect(
      isRejectedRequestRpcError(new Error("[not_found] looks like connect"))
    ).toBe(false);
  });
});

describe("Connect error details", () => {
  it("reads a BadRequest field violation with its type", () => {
    const error = new ConnectError(
      "invalid slug",
      Code.InvalidArgument,
      undefined,
      [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "slug" }] },
        },
      ]
    );

    expect(rpcErrorHasFieldViolation(error, "slug")).toBe(true);
    expect(rpcErrorHasFieldViolation(error, "title")).toBe(false);
    expect(
      rpcErrorHasFieldViolation(
        error,
        "slug",
        RPC_FIELD_VIOLATION_REASON.pageSlugReserved
      )
    ).toBe(false);
  });

  it("reads the reason a BadRequest field violation carries", () => {
    const error = new ConnectError(
      "reserved slug",
      Code.InvalidArgument,
      undefined,
      [
        {
          desc: BadRequestSchema,
          value: {
            fieldViolations: [{ field: "slug", reason: "PAGE_SLUG_RESERVED" }],
          },
        },
      ]
    );

    expect(
      rpcErrorHasFieldViolation(
        error,
        "slug",
        RPC_FIELD_VIOLATION_REASON.pageSlugReserved
      )
    ).toBe(true);
    expect(rpcErrorHasFieldViolation(error, "slug")).toBe(true);
  });

  it("reads a Publira reason from ErrorInfo with its type", () => {
    const error = new ConnectError(
      "invitation canceled",
      Code.FailedPrecondition,
      undefined,
      [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "publira",
            reason: "INVITATION_CANCELED",
          },
        },
      ]
    );

    expect(rpcErrorHasReason(error, "INVITATION_CANCELED")).toBe(true);
    expect(rpcErrorHasReason(error, "ARCHIVE_INVALID_PATH")).toBe(false);

    const foreignError = new ConnectError(
      "invitation canceled",
      Code.FailedPrecondition,
      undefined,
      [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "other-service",
            reason: "INVITATION_CANCELED",
          },
        },
      ]
    );

    expect(rpcErrorHasReason(foreignError, "INVITATION_CANCELED")).toBe(false);
  });

  it("tells a suspended tenant from any other failed precondition", () => {
    expect(isTenantSuspendedRpcError(tenantRefusal("TENANT_SUSPENDED"))).toBe(
      true
    );
    expect(
      isTenantSuspendedRpcError(tenantRefusal("INVITATION_CANCELED"))
    ).toBe(false);
    expect(
      isTenantSuspendedRpcError(
        tenantRefusal("TENANT_SUSPENDED", Code.NotFound)
      )
    ).toBe(false);
    expect(isMissingResourceRpcError(tenantRefusal("TENANT_SUSPENDED"))).toBe(
      false
    );
  });

  it("tells a suspended account from any other failed precondition", () => {
    expect(isAccountSuspendedRpcError(tenantRefusal("ACCOUNT_SUSPENDED"))).toBe(
      true
    );
    expect(isAccountSuspendedRpcError(tenantRefusal("TENANT_SUSPENDED"))).toBe(
      false
    );
    expect(
      isAccountSuspendedRpcError(
        tenantRefusal("ACCOUNT_SUSPENDED", Code.PermissionDenied)
      )
    ).toBe(false);
  });

  it("tells closed sign-up from any other failed precondition", () => {
    expect(isSignUpClosedRpcError(tenantRefusal("SIGN_UP_CLOSED"))).toBe(true);
    expect(isSignUpClosedRpcError(tenantRefusal("TENANT_SUSPENDED"))).toBe(
      false
    );
    expect(
      isSignUpClosedRpcError(tenantRefusal("SIGN_UP_CLOSED", Code.NotFound))
    ).toBe(false);
  });

  it("tells a reader owing an agreement from any other failed precondition", () => {
    expect(
      isLegalPageAgreementRequiredRpcError(
        tenantRefusal("LEGAL_PAGE_AGREEMENT_REQUIRED")
      )
    ).toBe(true);
    expect(
      isLegalPageAgreementRequiredRpcError(tenantRefusal("TENANT_SUSPENDED"))
    ).toBe(false);
    expect(
      isLegalPageAgreementRequiredRpcError(
        tenantRefusal("LEGAL_PAGE_AGREEMENT_REQUIRED", Code.PermissionDenied)
      )
    ).toBe(false);
  });

  it("a value that did not come from an RPC has no details", () => {
    expect(rpcErrorHasFieldViolation(new Error("bad"), "slug")).toBe(false);
    expect(
      rpcErrorHasReason(new Error("canceled"), "INVITATION_CANCELED")
    ).toBe(false);
    expect(
      rpcErrorReasonMetadataNumber(
        new Error("in use"),
        "CREATOR_ROLE_IN_USE",
        "credit_count"
      )
    ).toBeNull();
  });

  it("reads a metadata value as it is written", () => {
    const error = creatorRoleInUseError({ filename: "page 01.png" });

    expect(
      rpcErrorReasonMetadata(error, "CREATOR_ROLE_IN_USE", "filename")
    ).toBe("page 01.png");
    expect(
      rpcErrorReasonMetadata(error, "CREATOR_ROLE_IN_USE", "other")
    ).toBeNull();
    expect(
      rpcErrorReasonMetadata(error, "INVITATION_CANCELED", "filename")
    ).toBeNull();
    expect(
      rpcErrorReasonMetadata(
        new Error("in use"),
        "CREATOR_ROLE_IN_USE",
        "filename"
      )
    ).toBeNull();
  });

  it("reads a decimal metadata integer from a Publira ErrorInfo", () => {
    const error = new ConnectError(
      "creator role is used by 3 credits and cannot be deleted",
      Code.FailedPrecondition,
      undefined,
      [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "publira",
            metadata: { credit_count: "3" },
            reason: "CREATOR_ROLE_IN_USE",
          },
        },
      ]
    );

    expect(
      rpcErrorReasonMetadataNumber(error, "CREATOR_ROLE_IN_USE", "credit_count")
    ).toBe(3);
    expect(
      rpcErrorReasonMetadataNumber(error, "CREATOR_ROLE_IN_USE", "other")
    ).toBeNull();
    expect(
      rpcErrorReasonMetadataNumber(error, "INVITATION_CANCELED", "credit_count")
    ).toBeNull();
  });

  it("rejects metadata that is not a whole decimal", () => {
    expect(
      rpcErrorReasonMetadataNumber(
        creatorRoleInUseError({ credit_count: "3.2" }),
        "CREATOR_ROLE_IN_USE",
        "credit_count"
      )
    ).toBeNull();
    expect(
      rpcErrorReasonMetadataNumber(
        creatorRoleInUseError({ credit_count: "1e2" }),
        "CREATOR_ROLE_IN_USE",
        "credit_count"
      )
    ).toBeNull();
    expect(
      rpcErrorReasonMetadataNumber(
        creatorRoleInUseError({ credit_count: "-1" }),
        "CREATOR_ROLE_IN_USE",
        "credit_count"
      )
    ).toBeNull();
    expect(
      rpcErrorReasonMetadataNumber(
        creatorRoleInUseError({ credit_count: "3 credits" }),
        "CREATOR_ROLE_IN_USE",
        "credit_count"
      )
    ).toBeNull();
  });
});

const exportTooLarge = (
  metadata: Record<string, string>,
  code = Code.FailedPrecondition
) =>
  new ConnectError("the export is too large", code, undefined, [
    {
      desc: ErrorInfoSchema,
      value: { metadata, domain: "publira", reason: "EXPORT_TOO_LARGE" },
    },
  ]);

describe("exportTooLargeMaxRows", () => {
  it("reads the bound of an export the API refused as too large", () => {
    expect(exportTooLargeMaxRows(exportTooLarge({ max_rows: "100000" }))).toBe(
      100_000
    );
  });

  it("is null for a refusal without the bound", () => {
    expect(exportTooLargeMaxRows(exportTooLarge({}))).toBeNull();
  });

  it("is null for the reason under another code", () => {
    expect(
      exportTooLargeMaxRows(
        exportTooLarge({ max_rows: "100000" }, Code.InvalidArgument)
      )
    ).toBeNull();
  });

  it("is null for another failed precondition", () => {
    expect(exportTooLargeMaxRows(tenantRefusal("TENANT_SUSPENDED"))).toBeNull();
  });
});

describe("rethrowUnauthenticatedRpcError", () => {
  it("throws a rejected session and leaves every other failure", () => {
    const rejected = new ConnectError("invalid token", Code.Unauthenticated);

    expect(() => rethrowUnauthenticatedRpcError(rejected)).toThrow(rejected);
    expect(() =>
      rethrowUnauthenticatedRpcError(
        new ConnectError("bad input", Code.InvalidArgument)
      )
    ).not.toThrow();
    expect(() =>
      rethrowUnauthenticatedRpcError(new Error("boom"))
    ).not.toThrow();
  });
});

describe("rethrowUnclassifiedRpcError", () => {
  it.each([
    ["Internal", new ConnectError("x", Code.Internal)],
    ["DataLoss", new ConnectError("x", Code.DataLoss)],
    ["Unimplemented", new ConnectError("x", Code.Unimplemented)],
    ["Unknown", new ConnectError("x", Code.Unknown)],
    ["an error that did not come from an RPC", new TypeError("boom")],
    [
      "an error that only imitates the prefix",
      new Error("[not_found] looks like connect"),
    ],
    [
      "an error re-created at a cache boundary in development",
      rehydratedConnectError("[not_found] no such series"),
    ],
  ])("rethrows %s as it was caught", (_name, cause) => {
    let thrown: unknown;

    try {
      rethrowUnclassifiedRpcError(cause);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBe(cause);
  });

  it.each([
    Code.NotFound,
    Code.PermissionDenied,
    Code.Unauthenticated,
    Code.InvalidArgument,
    Code.OutOfRange,
    Code.AlreadyExists,
    Code.Aborted,
    Code.FailedPrecondition,
    Code.ResourceExhausted,
    Code.Unavailable,
    Code.Canceled,
    Code.DeadlineExceeded,
  ])("leaves Code %s to the caller", (code) => {
    expect(() =>
      rethrowUnclassifiedRpcError(new ConnectError("x", code))
    ).not.toThrow();
  });
});
