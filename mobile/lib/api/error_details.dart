import 'dart:convert';
import 'dart:typed_data';

/// The type name connect-go gives a `google.rpc.BadRequest` detail.
const _badRequestType = 'google.rpc.BadRequest';

/// The type name connect-go gives a `google.rpc.ErrorInfo` detail.
const _errorInfoType = 'google.rpc.ErrorInfo';

/// The `ErrorInfo.domain` the API sets on the reasons it owns. A reason under
/// any other domain is not one of the values below.
const _errorInfoDomain = 'publira';

/// The ErrorInfo reason the API refuses every request for a suspended tenant
/// with, its domain lookup included, under `failed_precondition`.
const tenantSuspendedReason = 'TENANT_SUSPENDED';

/// The ErrorInfo reason `Login` and `FinishPasskeyLogin` refuse an account an
/// administrator suspended with, under `failed_precondition`, once the
/// password or the passkey verified.
const accountSuspendedReason = 'ACCOUNT_SUSPENDED';

/// The ErrorInfo reason the API refuses a rating, a checkout, or a store
/// purchase with when the reader is credited on the episode.
const readerCreditedOnEpisodeReason = 'READER_CREDITED_ON_EPISODE';

/// The ErrorInfo reason the API refuses a rating with, under
/// `permission_denied`, when the reader holds a staff role in the tenant.
const readerIsTenantStaffReason = 'READER_IS_TENANT_STAFF';

/// The ErrorInfo reason the API refuses to delete an account with when it is
/// the tenant's last active tenant admin.
const lastTenantAdminReason = 'LAST_TENANT_ADMIN';

/// The ErrorInfo reason `LinkIdentity` refuses a provider account with that
/// signs in to another reader already, under `failed_precondition`.
const identityLinkedToAnotherAccountReason =
    'IDENTITY_LINKED_TO_ANOTHER_ACCOUNT';

/// The ErrorInfo reason `LinkIdentity` refuses with where the caller has an
/// account of that provider linked already, under `failed_precondition`.
const providerAlreadyLinkedReason = 'PROVIDER_ALREADY_LINKED';

/// The ErrorInfo reason the API refuses most of what a signed-in reader does
/// with, under `failed_precondition`, while they have not agreed to a version
/// of the tenant's terms of service or privacy policy that asks every reader.
const legalPageAgreementRequiredReason = 'LEGAL_PAGE_AGREEMENT_REQUIRED';

/// The ErrorInfo reason the API refuses an upload with, under
/// `failed_precondition`, while the platform has no object store.
const storageNotConfiguredReason = 'STORAGE_NOT_CONFIGURED';

/// The ErrorInfo reason the API refuses a request for the reader's archive
/// with, under `failed_precondition`, while one of theirs is still pending.
const dataExportInProgressReason = 'DATA_EXPORT_IN_PROGRESS';

/// The ErrorInfo reason the API refuses an icon change with, under
/// `failed_precondition`, that the tenant's reader icon policy does not allow.
const readerIconNotAllowedReason = 'READER_ICON_NOT_ALLOWED';

/// The ErrorInfo reason the API turns a multi-factor authentication code away
/// with, under `unauthenticated`, which only the reason tells apart from a
/// session or a sign-in challenge it no longer takes.
const mfaInvalidCodeReason = 'MFA_INVALID_CODE';

/// The ErrorInfo reason the API refuses every multi-factor authentication code with,
/// under `resource_exhausted`, while too many wrong ones have locked the
/// account.
const mfaLockedReason = 'MFA_LOCKED';

/// The ErrorInfo reason the API refuses to set an authenticator up from the
/// site or the app with, under `failed_precondition`, for staff who sign in to
/// the tenant's console with a passkey.
const mfaSetUpInConsoleReason = 'MFA_SET_UP_IN_CONSOLE';

/// The ErrorInfo reason `WaitFreeService` refuses a series with when its
/// wait-for-free rule is off.
const waitFreeNotOfferedReason = 'WAIT_FREE_NOT_OFFERED';

/// The ErrorInfo reason `UseTicket` refuses with while the reader's next
/// ticket is not ready.
const waitFreeNotRechargedReason = 'WAIT_FREE_NOT_RECHARGED';

/// The ErrorInfo reason `UseTicket` refuses one of the latest episodes with,
/// which the rule keeps a ticket off.
const waitFreeEpisodeExcludedReason = 'WAIT_FREE_EPISODE_EXCLUDED';

/// The ErrorInfo reason `UseTicket` refuses an episode with that is free to
/// everyone right now.
const waitFreeEpisodeFreeReason = 'WAIT_FREE_EPISODE_FREE';

/// The ErrorInfo reason `CoinService` and a store purchase of a pack refuse
/// with, under `failed_precondition`, while the platform does not allow tenant
/// coins or the tenant has not turned its coins on.
const coinsUnavailableReason = 'COINS_UNAVAILABLE';

/// The ErrorInfo reason `PayEpisodeWithCoins` refuses with when the episode's
/// coin price is no longer the one the reader was shown.
const coinPriceChangedReason = 'COIN_PRICE_CHANGED';

/// The ErrorInfo reason `PayEpisodeWithCoins` refuses with when the reader's
/// balance falls short of the price.
const coinBalanceInsufficientReason = 'COIN_BALANCE_INSUFFICIENT';

/// The ErrorInfo reason `ConfirmStoreSubscription` refuses with, under
/// `failed_precondition`, a transaction whose intent another subscription has
/// already consumed. Without it the same code is a tenant whose key for the
/// store is missing or refused, which staff can fix.
const storeSubscriptionIntentConsumedReason =
    'STORE_SUBSCRIPTION_INTENT_CONSUMED';

/// The ErrorInfo reasons a promotion code is refused with, under
/// `failed_precondition`. `PreviewPromotionCode` fails a call with the first
/// four, and a checkout or a store purchase started with a code with any of
/// them.
const promotionCodeInvalidReason = 'PROMOTION_CODE_INVALID';
const promotionCodeExpiredReason = 'PROMOTION_CODE_EXPIRED';
const promotionCodeExhaustedReason = 'PROMOTION_CODE_EXHAUSTED';
const promotionCodeAlreadyRedeemedReason = 'PROMOTION_CODE_ALREADY_REDEEMED';
const promotionCodeNotApplicableReason = 'PROMOTION_CODE_NOT_APPLICABLE';
const promotionCodeNoStoreProductReason = 'PROMOTION_CODE_NO_STORE_PRODUCT';

/// The field-violation reasons the API refuses a new password with, on the
/// request field that carried it: fewer characters than it takes, more bytes,
/// or a password that is among the most common ones or is the account's own
/// email address. They are `BadRequest` reasons, not `ErrorInfo` ones.
const passwordTooShortReason = 'PASSWORD_TOO_SHORT';
const passwordTooLongReason = 'PASSWORD_TOO_LONG';
const passwordTooCommonReason = 'PASSWORD_TOO_COMMON';

/// The field-violation reasons the API refuses an address with, on the
/// request field that carried it, when the tenant's email rejection settings
/// catch it: an address or a domain the tenant lists, or a domain of a
/// disposable email service. Another address is the only way past either.
const emailRefusedReason = 'EMAIL_REFUSED';
const emailDisposableDomainReason = 'EMAIL_DISPOSABLE_DOMAIN';

/// One violation of a `google.rpc.BadRequest` detail: the request field it
/// names, spelled as the proto spells it, and the reason it carries, empty
/// for a violation that carries none.
typedef FieldViolation = ({String field, String reason});

/// The violations the `google.rpc.BadRequest` details of a Connect error
/// body's `details` carry, each with its field and its reason.
///
/// A detail's `value` is the message in protobuf binary, base64 without
/// padding. Only `BadRequest.field_violations` (1) and each violation's
/// `field` (1) and `reason` (3) are read; a detail that does not decode is
/// skipped.
///
/// The wire format is walked by hand because there is no generated
/// `google.rpc` message to parse it with: those types come from googleapis,
/// which the `proto/` module does not depend on, and `pnpm generate` generates them
/// for the web apps' TypeScript alone. The fields read here are all the app
/// needs of them.
List<FieldViolation> fieldViolationDetailsOf(Object? details) {
  if (details is! List) {
    return const [];
  }
  final violations = <FieldViolation>[];
  for (final detail in details) {
    if (detail is! Map || detail['type'] != _badRequestType) {
      continue;
    }
    final value = detail['value'];
    if (value is! String) {
      continue;
    }
    try {
      final message = base64.decode(base64.normalize(value));
      final decoded = <FieldViolation>[];
      for (final violation in _lengthDelimited(message, 1)) {
        final reason =
            _lengthDelimited(violation, 3).map(utf8.decode).lastOrNull ?? '';
        for (final field in _lengthDelimited(violation, 1)) {
          decoded.add((field: utf8.decode(field), reason: reason));
        }
      }
      violations.addAll(decoded);
    } on FormatException {
      continue;
    }
  }
  return violations;
}

/// The reasons the API's own `google.rpc.ErrorInfo` details in a Connect
/// error body's `details` name.
///
/// Read the way [fieldViolationDetailsOf] reads its detail:
/// `ErrorInfo.reason` (1) and `ErrorInfo.domain` (2), and a detail that does
/// not decode is skipped.
List<String> errorReasonsOf(Object? details) {
  if (details is! List) {
    return const [];
  }
  final reasons = <String>[];
  for (final detail in details) {
    if (detail is! Map || detail['type'] != _errorInfoType) {
      continue;
    }
    final value = detail['value'];
    if (value is! String) {
      continue;
    }
    try {
      final message = base64.decode(base64.normalize(value));
      final domains = _lengthDelimited(message, 2).map(utf8.decode);
      if (!domains.contains(_errorInfoDomain)) {
        continue;
      }
      reasons.addAll(_lengthDelimited(message, 1).map(utf8.decode));
    } on FormatException {
      continue;
    }
  }
  return reasons;
}

/// Every length-delimited value of field [number] in the protobuf [message].
///
/// Throws [FormatException] for a message that ends inside a field.
Iterable<Uint8List> _lengthDelimited(Uint8List message, int number) sync* {
  var offset = 0;
  int readVarint() {
    var result = 0;
    for (var shift = 0; shift < 64; shift += 7) {
      if (offset >= message.length) {
        throw const FormatException('truncated varint');
      }
      final byte = message[offset++];
      result |= (byte & 0x7f) << shift;
      if (byte & 0x80 == 0) {
        return result;
      }
    }
    throw const FormatException('varint too long');
  }

  void skip(int length) {
    if (length < 0 || offset + length > message.length) {
      throw const FormatException('truncated field');
    }
    offset += length;
  }

  while (offset < message.length) {
    final key = readVarint();
    switch (key & 7) {
      case 0:
        readVarint();
      case 1:
        skip(8);
      case 2:
        final length = readVarint();
        final start = offset;
        skip(length);
        if (key >> 3 == number) {
          yield Uint8List.sublistView(message, start, offset);
        }
      case 5:
        skip(4);
      default:
        throw FormatException('unsupported wire type ${key & 7}');
    }
  }
}
