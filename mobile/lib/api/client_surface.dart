import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;

/// The `ClientSurface` the app names on every catalog read and on every call
/// of the reader's own that acts on a work — follows, reading positions and
/// history, ratings, and comments — so the API answers with the works the
/// tenant shows in the app rather than on the storefront. The notification
/// inbox names it too, so it lists, counts, and marks read the notifications
/// the app may show. The provider checkouts and the promotion code preview
/// name it beside the deprecated `CLIENT_MOBILE` `client`, which is what a
/// server of the release before reads.
const appClientSurface = pb.ClientSurface.CLIENT_SURFACE_APP;
