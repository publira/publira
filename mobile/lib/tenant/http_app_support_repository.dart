import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/tenant/app_support.dart';

/// [AppSupportRepository] backed by `publira.v1.TenantService`.
class HttpAppSupportRepository implements AppSupportRepository {
  const HttpAppSupportRepository({
    required this._client,
    required this._tenants,
    required this.store,
    required this.applicationId,
  });

  final ConnectClient _client;
  final TenantResolver _tenants;

  /// The store this device installs the app from, `null` on a platform with
  /// none.
  final InAppPurchaseStore? store;

  /// The app's own ID in its store, which a Google Play listing is opened
  /// for where the tenant saved none.
  final Future<String> Function() applicationId;

  @override
  Future<ServedReleases> servedReleases() async {
    final tenantId = await _tenants.resolve();
    final body = await pb.TenantServiceApi(_client).getTenantAppSupport(
      ConnectCallContext(tenantId: tenantId),
      pb.GetTenantAppSupportRequest(
        tenant: pb.TenantContext(tenantId: tenantId),
      ),
    );
    return ServedReleases(
      installRelease: body.installRelease,
      oldestAppRelease: body.oldestAppRelease,
    );
  }

  /// The listing the tenant saved for the device's store. Google Play opens a
  /// listing by the app's ID alone, so an Android device falls back to that;
  /// the App Store's address carries a number only App Store Connect knows.
  @override
  Future<Uri?> storeListing() async {
    final store = this.store;
    if (store == null) {
      return null;
    }
    final tenantId = await _tenants.resolve();
    final tenant = await pb.TenantServiceApi(_client).getTenant(
      ConnectCallContext(tenantId: tenantId),
      pb.GetTenantRequest(tenant: pb.TenantContext(tenantId: tenantId)),
    );
    final saved = _https(switch (store) {
      InAppPurchaseStore.appStore => tenant.appStoreUrl,
      InAppPurchaseStore.googlePlay => tenant.googlePlayUrl,
    });
    if (saved != null || store != InAppPurchaseStore.googlePlay) {
      return saved;
    }
    final id = (await applicationId()).trim();
    return id.isEmpty
        ? null
        : Uri.https('play.google.com', '/store/apps/details', {'id': id});
  }

  static Uri? _https(String value) {
    final uri = Uri.tryParse(value.trim());
    return uri != null && uri.isScheme('https') && uri.host.isNotEmpty
        ? uri
        : null;
  }
}
