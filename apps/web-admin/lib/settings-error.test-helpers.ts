import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";

const serverMessage = "Untranslated server refusal";

export const settingsFieldViolation = (
  field: string,
  reason = "",
  code = Code.InvalidArgument
): ConnectError =>
  new ConnectError(serverMessage, code, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field, reason }] },
    },
  ]);

export const settingsErrorInfo = (
  reason: string,
  code = Code.FailedPrecondition
): ConnectError =>
  new ConnectError(serverMessage, code, undefined, [
    {
      desc: ErrorInfoSchema,
      value: { domain: "publira", reason },
    },
  ]);

export const unstructuredSettingsError = (code: Code): ConnectError =>
  new ConnectError(serverMessage, code);
