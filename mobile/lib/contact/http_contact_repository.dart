import 'package:publira/api/connect_client.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/connect_failure.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/contact.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/contact/contact_failure.dart';
import 'package:publira/contact/contact_repository.dart';

/// [ContactRepository] backed by `publira.v1.ContactService`.
class HttpContactRepository implements ContactRepository {
  const HttpContactRepository({required this._client, required this._tenants});

  final ConnectClient _client;
  final TenantResolver _tenants;

  @override
  Future<String> submit({
    required String replyToEmail,
    required String subject,
    required String body,
  }) async {
    try {
      final tenantId = await _tenants.resolve();
      // The client attaches whatever session it holds. A token the API no
      // longer accepts sends the message as a guest's rather than refusing it.
      final response = await pb.ContactServiceApi(_client).submitContactMessage(
        ConnectCallContext(tenantId: tenantId),
        pb.SubmitContactMessageRequest(
          tenant: pb.TenantContext(tenantId: tenantId),
          replyToEmail: replyToEmail,
          subject: subject.isEmpty ? null : subject,
          body: body,
        ),
      );
      return response.reference;
    } on ConnectException catch (error) {
      throw _toFailure(error);
    }
  }

  ContactFailure _toFailure(ConnectException error) => connectFailure(
    error,
    ContactFailure.new,
    network: ContactFailureKind.network,
    rateLimited: ContactFailureKind.rateLimited,
    // A guest may send a message too, so the form has no answer of its own
    // for a session that ended.
    sessionExpired: ContactFailureKind.unexpected,
    unexpected: ContactFailureKind.unexpected,
    other: (error) => switch (error.code) {
      'invalid_argument' => ContactFailureKind.invalid,
      'already_exists' => ContactFailureKind.duplicate,
      _ => null,
    },
  );
}
