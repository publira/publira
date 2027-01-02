import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart' show LicensePage;
import 'package:publira/auth/legal_page_agreements.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/screens/account_screen.dart';
import 'package:publira/screens/announcement_screen.dart';
import 'package:publira/screens/announcements_screen.dart';
import 'package:publira/screens/catalog_screen.dart';
import 'package:publira/screens/change_email_screen.dart';
import 'package:publira/screens/change_password_screen.dart';
import 'package:publira/screens/checkout_return_screen.dart';
import 'package:publira/screens/coins_screen.dart';
import 'package:publira/screens/confirm_email_screen.dart';
import 'package:publira/screens/confirm_password_screen.dart';
import 'package:publira/screens/contact_screen.dart';
import 'package:publira/screens/continue_sign_up_screen.dart';
import 'package:publira/screens/creator_comments_screen.dart';
import 'package:publira/screens/creator_pages_screen.dart';
import 'package:publira/screens/creator_screen.dart';
import 'package:publira/screens/creator_statement_screen.dart';
import 'package:publira/screens/creators_screen.dart';
import 'package:publira/screens/delete_account_screen.dart';
import 'package:publira/screens/edit_name_screen.dart';
import 'package:publira/screens/episode_comments_screen.dart';
import 'package:publira/screens/episode_viewer_screen.dart';
import 'package:publira/screens/follow_updates_screen.dart';
import 'package:publira/screens/genre_screen.dart';
import 'package:publira/screens/genres_screen.dart';
import 'package:publira/screens/label_screen.dart';
import 'package:publira/screens/labels_screen.dart';
import 'package:publira/screens/legal_page_agreement_screen.dart';
import 'package:publira/screens/library_screen.dart';
import 'package:publira/screens/linked_accounts_screen.dart';
import 'package:publira/screens/passkeys_screen.dart';
import 'package:publira/screens/not_found_screen.dart';
import 'package:publira/screens/notifications_screen.dart';
import 'package:publira/screens/published_page_screen.dart';
import 'package:publira/screens/published_pages_screen.dart';
import 'package:publira/screens/purchases_screen.dart';
import 'package:publira/screens/ranking_screen.dart';
import 'package:publira/screens/recommended_screen.dart';
import 'package:publira/screens/reading_history_screen.dart';
import 'package:publira/screens/resend_verification_screen.dart';
import 'package:publira/screens/reset_password_screen.dart';
import 'package:publira/screens/search_screen.dart';
import 'package:publira/screens/series_detail_screen.dart';
import 'package:publira/screens/sign_in_screen.dart';
import 'package:publira/screens/sign_up_screen.dart';
import 'package:publira/screens/tag_screen.dart';
import 'package:publira/screens/two_step_sign_in_screen.dart';
import 'package:publira/screens/two_step_verification_screen.dart';
import 'package:publira/screens/verify_email_screen.dart';

/// Route path helpers for type-safe navigation.
abstract final class AppRoutes {
  static const catalog = '/';
  static const search = '/search';
  static const library = '/library';
  static const notifications = '/notifications';
  static const signIn = '/sign-in';
  static const signUp = '/sign-up';

  /// Where a first Apple, Google, or Microsoft sign-in asks the consent the
  /// tenant requires before the account is created, handed the token as
  /// `extra`.
  static const continueSignUp = '/sign-up/continue';

  /// Where a sign-in to an account that holds an authenticator asks for its
  /// code, handed the challenge the sign-in answered as `extra`.
  static const twoStepSignIn = '/sign-in/two-step';

  /// The path the site's confirmation mail links to, which this app claims
  /// as an App Link, so the token is spent here rather than in a browser.
  static const verifyEmail = '/verify';
  static const resendVerification = '/resend-verification';

  /// The site's own paths for asking for a password reset link and for the
  /// link itself, both claimed as App Links so neither opens a browser.
  static const resetPassword = '/reset-password';
  static const confirmPassword = '/confirm-password';

  /// Where a signed-in reader who owes an agreement to a revised terms of
  /// service or privacy policy is sent before the rest of the app. It stands
  /// outside every tab, and the pages it asks about and the account deletion
  /// it offers instead are under it, so nothing it leads to leaves it.
  static const agreement = '/agreement';
  static const agreementDelete = '$agreement/$delete';

  /// The page published at [slug], opened from the agreement screen.
  static String agreementPagePath(String slug) =>
      '$agreement${publishedPagePath(slug)}';

  /// [agreement], landing on [returnTo] once the reader has agreed.
  static String agreementPath({required String returnTo}) =>
      Uri(path: agreement, queryParameters: {'return_to': returnTo}).toString();

  /// The site's path for either link of an email change, claimed as an App
  /// Link like the other account mails.
  static const confirmEmail = '/confirm-email';
  static const account = '/account';
  static const name = 'name';
  static const accountName = '$account/$name';
  static const email = 'email';
  static const accountEmail = '$account/$email';
  static const password = 'password';
  static const accountPassword = '$account/$password';
  static const linkedAccounts = 'linked-accounts';
  static const accountLinkedAccounts = '$account/$linkedAccounts';
  static const passkeys = 'passkeys';
  static const accountPasskeys = '$account/$passkeys';
  static const twoStepVerification = 'multi-factor-authentication';
  static const accountTwoStepVerification = '$account/$twoStepVerification';
  static const delete = 'delete';
  static const accountDelete = '$account/$delete';
  static const contact = 'contact';
  static const accountContact = '$account/$contact';
  static const purchases = 'purchases';
  static const accountPurchases = '$account/$purchases';
  static const readingHistory = 'reading-history';
  static const accountReadingHistory = '$account/$readingHistory';
  static const followUpdates = 'follow-updates';
  static const accountFollowUpdates = '$account/$followUpdates';
  static const pages = 'pages';
  static const accountPages = '$account/$pages';
  static const licenses = 'licenses';
  static const accountLicenses = '$account/$licenses';

  /// The pages of the Authors the reader's account is linked to: the first
  /// Author's, one Author's, one closed month of theirs, and the comments on
  /// their episodes. Not under [creators], which every tab holds for the
  /// catalog's own Author pages.
  static const creatorPages = 'creator-pages';
  static const accountCreatorPages = '$account/$creatorPages';
  static const creatorPage = ':creatorId';
  static const creatorStatement = 'statements/:period';
  static const creatorComments = 'comments';

  /// [accountCreatorPages] opened on the Author whose `MyCreator.id` is
  /// [creatorId].
  static String accountCreatorPagePath(String creatorId) =>
      '$accountCreatorPages/$creatorId';

  /// That Author's part of the closed month [period] (`YYYY-MM`).
  static String accountCreatorStatementPath(String creatorId, String period) =>
      '${accountCreatorPagePath(creatorId)}/statements/$period';

  /// The comments on the episodes crediting that Author.
  static String accountCreatorCommentsPath(String creatorId) =>
      '${accountCreatorPagePath(creatorId)}/$creatorComments';

  /// The tenant's coins, which the account screen and a locked episode's gate
  /// open on their own tab.
  static const coins = 'coins';
  static const coinsPath = '/$coins';

  /// The catalog's routes, which every tab holds under its own root.
  static const seriesDetail = 'series/:seriesId';
  static const creators = 'creators';
  static const creatorDetail = '$creators/:creatorId';
  static const labels = 'labels';
  static const labelDetail = '$labels/:labelId';
  static const genres = 'genres';
  static const genreDetail = 'genres/:genreId';
  static const tagDetail = 'tags/:tagSlug';
  static const ranking = 'ranking';
  static const recommended = 'recommended';
  static const episodeViewer = 'episodes/:episodeId';
  static const episodeComments = 'comments';
  static const checkoutReturn = '/checkout/return';

  /// The site's own path for the announcements, claimed as an App Link, and
  /// one announcement under it, which the site shows inline instead.
  static const announcements = '/announcements';
  static const announcementDetail = ':announcementId';

  static String announcementPath(String announcementId) =>
      '$announcements/${Uri.encodeComponent(announcementId)}';

  /// A page the tenant published, which the site serves at its slug and this
  /// app keeps under one prefix of its own, so no slug can shadow a screen.
  static const publishedPage = 'page/:pageSlug';

  /// The page published at [slug], in storage form (`/legal/terms`). The slug
  /// is one encoded segment, since go_router matches no more than one.
  static String publishedPagePath(String slug) =>
      '/page/${Uri.encodeComponent(slug.startsWith('/') ? slug.substring(1) : slug)}';

  /// The resend form, with [email] already in its field for a reader sent
  /// from a form that knows the address.
  static String resendVerificationPath({String? email}) =>
      email == null || email.isEmpty
      ? resendVerification
      : Uri(
          path: resendVerification,
          queryParameters: {'email': email},
        ).toString();

  /// The reset request form, with [email] already in its field for a reader
  /// sent from a form that knows the address.
  static String resetPasswordPath({String? email}) =>
      email == null || email.isEmpty
      ? resetPassword
      : Uri(path: resetPassword, queryParameters: {'email': email}).toString();

  /// The sign-in form, landing on [returnTo] once the reader is in rather
  /// than on the screen that sent them.
  static String signInPath({String? returnTo}) => returnTo == null
      ? signIn
      : Uri(path: signIn, queryParameters: {'return_to': returnTo}).toString();

  /// The sign-up form, handing [returnTo] to the sign-in that follows it as
  /// [signInPath] does.
  static String signUpPath({String? returnTo}) => returnTo == null
      ? signUp
      : Uri(path: signUp, queryParameters: {'return_to': returnTo}).toString();

  /// [twoStepSignIn], landing on [returnTo] once the code has signed the
  /// reader in.
  static String twoStepSignInPath({String? returnTo}) => returnTo == null
      ? twoStepSignIn
      : Uri(
          path: twoStepSignIn,
          queryParameters: {'return_to': returnTo},
        ).toString();

  /// [continueSignUp], landing on [returnTo] once the account is created.
  static String continueSignUpPath({String? returnTo}) => returnTo == null
      ? continueSignUp
      : Uri(
          path: continueSignUp,
          queryParameters: {'return_to': returnTo},
        ).toString();

  /// The series, told how a checkout of one of its volumes or of the rest of
  /// it ended when the browser has just handed one back. [checkoutVolumeId] is
  /// the public id of the volume, empty for the rest of the series.
  static String seriesDetailPath(
    String seriesId, {
    CheckoutOutcome? checkout,
    String checkoutVolumeId = '',
  }) {
    final path = '/series/$seriesId';
    return checkout == null
        ? path
        : Uri(
            path: path,
            queryParameters: {
              'checkout': checkout.wireName,
              if (checkoutVolumeId.isNotEmpty) 'volume': checkoutVolumeId,
            },
          ).toString();
  }

  static const creatorsPath = '/$creators';

  static String creatorDetailPath(String creatorId) => '/$creators/$creatorId';

  static const labelsPath = '/$labels';

  static String labelDetailPath(String labelId) => '/$labels/$labelId';

  static const genresPath = '/$genres';

  static String genreDetailPath(String genreId) => '/$genres/$genreId';

  /// The full ranking on [period], narrowed to the genre whose public id is
  /// [genreId] unless it is empty. The daily chart and the tenant-wide one are
  /// what the path names on its own, and the query is spelled the way the
  /// storefront's `/ranking` spells it, so a link to any chart opens on the
  /// same one here.
  static String rankingPath({
    RankingPeriod period = RankingPeriod.daily,
    String genreId = '',
  }) {
    final query = {
      if (genreId.isNotEmpty) 'genre': genreId,
      if (period == RankingPeriod.weekly) 'period': 'weekly',
    };
    return query.isEmpty
        ? '/$ranking'
        : Uri(path: '/$ranking', queryParameters: query).toString();
  }

  static const recommendedPath = '/$recommended';

  /// A tag's slug is whatever an editor typed, so it is one encoded segment.
  static String tagDetailPath(String slug) =>
      '/tags/${Uri.encodeComponent(slug)}';

  /// The viewer, told how a checkout of the episode, or of a tip to its
  /// Authors, ended when the browser has just handed one back.
  static String episodeViewerPath(
    String seriesId,
    String episodeId, {
    CheckoutOutcome? checkout,
    CheckoutOutcome? tip,
  }) {
    final path = '/series/$seriesId/episodes/$episodeId';
    final query = {
      if (checkout != null) 'checkout': checkout.wireName,
      if (tip != null) 'tip': tip.wireName,
    };
    return query.isEmpty
        ? path
        : Uri(path: path, queryParameters: query).toString();
  }

  static String episodeCommentsPath(String seriesId, String episodeId) =>
      '${episodeViewerPath(seriesId, episodeId)}/comments';
}

/// The metadata key that says whether a route shows the bottom navigation
/// bar. A route inherits its parent's answer unless it gives its own.
const _showsTabBar = 'showsTabBar';

/// [path] as a child of a tab's root, which go_router writes without the
/// leading slash.
String _child(String path) => path.substring(1);

/// The routes every tab holds under its own root, so a series, an author, a
/// label, or an announcement opened from a tab is pushed onto that tab's
/// stack, and so are the sign-in forms any screen can send a guest to.
///
/// Built afresh for each tab: a route belongs to one place in the tree.
///
/// A screen that takes an id is keyed by it. A link or a notification opens
/// its screen with `go`, whose page key is the route's pattern, so a second
/// link over the same route would otherwise hand the new id to the screen the
/// first one built, which loads its content once.
List<RouteBase> _tabRoutes() => [
  GoRoute(
    path: _child(AppRoutes.signIn),
    builder: (context, state) => SignInScreen(
      returnTo: inAppLocation(state.uri.queryParameters['return_to']),
    ),
  ),
  GoRoute(
    path: _child(AppRoutes.signUp),
    builder: (context, state) => SignUpScreen(
      returnTo: inAppLocation(state.uri.queryParameters['return_to']),
    ),
  ),
  GoRoute(
    path: _child(AppRoutes.continueSignUp),
    builder: (context, state) => ContinueSignUpScreen(
      credential: switch (state.extra) {
        final ProviderCredential credential => credential,
        _ => null,
      },
      returnTo: inAppLocation(state.uri.queryParameters['return_to']),
    ),
  ),
  GoRoute(
    path: _child(AppRoutes.twoStepSignIn),
    builder: (context, state) => TwoStepSignInScreen(
      challenge: switch (state.extra) {
        final MfaChallenge challenge => challenge,
        _ => null,
      },
      returnTo: inAppLocation(state.uri.queryParameters['return_to']),
    ),
  ),
  GoRoute(
    path: _child(AppRoutes.resendVerification),
    builder: (context, state) =>
        ResendVerificationScreen(email: state.uri.queryParameters['email']),
  ),
  GoRoute(
    path: _child(AppRoutes.resetPassword),
    builder: (context, state) =>
        ResetPasswordScreen(email: state.uri.queryParameters['email']),
  ),
  GoRoute(
    path: _child(AppRoutes.announcements),
    builder: (context, state) => const AnnouncementsScreen(),
    // Nested so going back from an announcement lands on the list, even
    // when the banner or a notification opened it.
    routes: [
      GoRoute(
        path: AppRoutes.announcementDetail,
        builder: (context, state) {
          final announcementId = state.pathParameters['announcementId']!;
          return AnnouncementScreen(
            key: ValueKey(announcementId),
            announcementId: announcementId,
          );
        },
      ),
    ],
  ),
  GoRoute(
    path: AppRoutes.publishedPage,
    builder: (context, state) {
      final slug = '/${state.pathParameters['pageSlug']!}';
      return PublishedPageScreen(key: ValueKey(slug), slug: slug);
    },
  ),
  GoRoute(
    path: AppRoutes.coins,
    builder: (context, state) => const CoinsScreen(),
  ),
  GoRoute(
    path: AppRoutes.creators,
    builder: (context, state) => const CreatorsScreen(),
  ),
  GoRoute(
    path: AppRoutes.creatorDetail,
    builder: (context, state) {
      final creatorId = state.pathParameters['creatorId']!;
      return CreatorScreen(key: ValueKey(creatorId), creatorId: creatorId);
    },
  ),
  GoRoute(
    path: AppRoutes.labels,
    builder: (context, state) => const LabelsScreen(),
  ),
  GoRoute(
    path: AppRoutes.labelDetail,
    builder: (context, state) {
      final labelId = state.pathParameters['labelId']!;
      return LabelScreen(key: ValueKey(labelId), labelId: labelId);
    },
  ),
  GoRoute(
    path: AppRoutes.genres,
    builder: (context, state) => const GenresScreen(),
  ),
  GoRoute(
    path: AppRoutes.genreDetail,
    builder: (context, state) {
      final genreId = state.pathParameters['genreId']!;
      return GenreScreen(key: ValueKey(genreId), genreId: genreId);
    },
  ),
  GoRoute(
    path: AppRoutes.tagDetail,
    builder: (context, state) {
      final tagSlug = state.pathParameters['tagSlug']!;
      return TagScreen(key: ValueKey(tagSlug), tagSlug: tagSlug);
    },
  ),
  GoRoute(
    path: AppRoutes.ranking,
    builder: (context, state) => RankingScreen(
      // The storefront reads any other value as the daily chart too.
      period: state.uri.queryParameters['period'] == 'weekly'
          ? RankingPeriod.weekly
          : RankingPeriod.daily,
      genreId: _rankingGenreId(state.uri),
    ),
  ),
  GoRoute(
    path: AppRoutes.recommended,
    builder: (context, state) => const RecommendedScreen(),
  ),
  GoRoute(
    path: AppRoutes.seriesDetail,
    builder: (context, state) {
      final seriesId = state.pathParameters['seriesId']!;
      // The query is the whole location's, so an episode's checkout opened
      // over the series is the viewer's to tell, not this screen's.
      final query = state.uri.path == state.matchedLocation
          ? state.uri.queryParameters
          : const <String, String>{};
      return SeriesDetailScreen(
        // By the id alone, so a return link that differs only in its query
        // keeps the screen it lands on.
        key: ValueKey(seriesId),
        seriesId: seriesId,
        checkout: CheckoutOutcome.fromWire(query['checkout']),
        checkoutVolumeId: query['volume'] ?? '',
      );
    },
    // Nested so a deep link to a page opens on top of its series and the
    // back gesture lands there rather than leaving the app.
    routes: [
      GoRoute(
        path: AppRoutes.episodeViewer,
        // The page takes the whole screen.
        metadata: const {_showsTabBar: false},
        builder: (context, state) {
          final seriesId = state.pathParameters['seriesId']!;
          final episodeId = state.pathParameters['episodeId']!;
          return EpisodeViewerScreen(
            key: ValueKey((seriesId, episodeId)),
            seriesId: seriesId,
            episodeId: episodeId,
            checkout: CheckoutOutcome.fromWire(
              state.uri.queryParameters['checkout'],
            ),
            tip: CheckoutOutcome.fromWire(state.uri.queryParameters['tip']),
          );
        },
        // Nested for the same reason the viewer is nested under its
        // series: the comments are read once the episode has been, and
        // going back from them lands on the episode rather than out.
        routes: [
          GoRoute(
            path: AppRoutes.episodeComments,
            metadata: const {_showsTabBar: true},
            builder: (context, state) {
              final seriesId = state.pathParameters['seriesId']!;
              final episodeId = state.pathParameters['episodeId']!;
              return EpisodeCommentsScreen(
                key: ValueKey((seriesId, episodeId)),
                seriesId: seriesId,
                episodeId: episodeId,
              );
            },
          ),
        ],
      ),
    ],
  ),
];

/// The genre a `/ranking` link names, kept as written, as the storefront keeps
/// it: a value that names none of the tenant's genres is a chart that does not
/// exist, which only the genre list can tell, so it must not be read as the
/// tenant-wide chart. Only an absent or empty value is that chart.
///
/// A key repeated with different values is joined into one string that no
/// public id can equal, rather than settling on one of them.
String _rankingGenreId(Uri uri) {
  final values = uri.queryParametersAll['genre'] ?? const <String>[];
  return values.every((value) => value == values.first)
      ? values.firstOrNull ?? ''
      : values.join(',');
}

/// The first path segment of every route [_tabRoutes] puts under a root.
final _tabRouteSegments = {
  for (final route in _tabRoutes()) (route as GoRoute).path.split('/').first,
};

/// Whether every tab holds [location] under its own root, which is what lets
/// a screen push it onto the tab it is on.
bool isHeldByEveryTab(String location) =>
    _tabRouteSegments.contains(Uri.parse(location).pathSegments.firstOrNull);

/// Application router. Kept as a factory so widget tests can inject a fresh
/// [GoRouter] without sharing navigation state across tests.
///
/// With no [initialLocation], the app opens on the route it was launched
/// with, as [launchLocation] reads it: the `route` extra of an Android
/// intent, or the fragment of a web URL.
///
/// Each [AppTab] is a branch rooted at [AppTab.root], and every tab holds
/// these paths under its own root:
///
/// | Path under a tab's root | Screen |
/// | --- | --- |
/// | `/sign-in` | Sign-in form |
/// | `/sign-up` | Sign-up form, and the state that waits for the address to be confirmed |
/// | `/sign-up/continue` | Asks the consent and birth date a first Apple, Google, or Microsoft sign-in creates an account with |
/// | `/sign-in/two-step` | Asks for the multi-factor authentication code, or a recovery code, after the password or an Apple, Google, or Microsoft sign-in (`AuthService/VerifyMfa`) |
/// | `/resend-verification` | Asks for a fresh confirmation link |
/// | `/reset-password` | Asks for a password reset link; the site's own path, claimed as an App Link |
/// | `/announcements` | The tenant's announcements; the site's own path, claimed as an App Link |
/// | `/announcements/:announcementId` | One announcement |
/// | `/page/:pageSlug` | A page the tenant published, its slug one encoded segment (`/page/legal%2Fterms`) |
/// | `/series/:seriesId` | Series details |
/// | `/coins` | The reader's coin balance and history, and the packs the device's store sells, on a tenant whose app sells coins (`TenantService/GetTenant`, `CoinService/GetCoinSettings`, `CoinService/GetCoinBalance`, `CoinService/ListCoinTransactions`, `PurchaseService/StartStorePurchase`, `PurchaseService/ConfirmStorePurchase`) |
/// | `/creators` | Every author credited on a published series, by name (`CatalogService/ListPublishedCreators`) |
/// | `/creators/:creatorId` | An author and the published series credited to them |
/// | `/labels` | Every label, the most recently registered first (`CatalogService/ListPublishedLabels`) |
/// | `/labels/:labelId` | A label and its published series |
/// | `/genres` | Every genre, in the tenant's order (`CatalogService/ListPublishedGenres`) |
/// | `/genres/:genreId` | A genre, the leaders of its week, and its published series (`CatalogService/ListPublishedGenres`, `CatalogService/ListRankedSeries`, `CatalogService/ListPublishedSeries`) |
/// | `/tags/:tagSlug` | A tag and its published series (`CatalogService/ListPublishedTags`, `CatalogService/ListPublishedSeries`) |
/// | `/ranking` | The whole daily or weekly ranking, the tenant's or one genre's, chosen by the `period` and `genre` queries (`CatalogService/ListRankedSeries`, and `CatalogService/ListPublishedGenres` to name the genre) |
/// | `/recommended` | The whole of the order recommended to the reader, which the catalog's popularity shelf leads to while the tenant has no chart |
/// | `/series/:seriesId/episodes/:episodeId` | Episode viewer, which hides the bar |
/// | `/series/:seriesId/episodes/:episodeId/comments` | Episode comments |
///
/// The routes only one tab holds:
///
/// | Path | Tab | Screen |
/// | --- | --- | --- |
/// | `/` | Home | The catalog |
/// | `/search` | Search | Published series, authors, and labels by keyword |
/// | `/library` | Library | Continue reading, follows, downloads, and recommendations |
/// | `/notifications` | Notifications | The reader's notification inbox |
/// | `/account` | Account | The signed-in reader, the way to each account setting, and sign-out |
/// | `/checkout/return` | Home | A checkout the browser hands back; it opens the episode it was started for |
/// | `/account/name` | Account | Renames the account (`AuthService/UpdateMe`) |
/// | `/account/email` | Account | Asks to move the account to another address (`AuthService/RequestEmailChange`) |
/// | `/account/password` | Account | Replaces the password and keeps this device signed in on the token handed back (`AuthService/ChangePassword`) |
/// | `/account/linked-accounts` | Account | The Apple, Google, and Microsoft accounts linked to the reader's, each unlinked on its own, and a link for each provider the device offers that the account has none of (`AuthService/ListMyIdentities`, `AuthService/UnlinkIdentity`, `AuthService/LinkIdentity`) |
/// | `/account/passkeys` | Account | The reader's passkeys, each renamed or removed on its own, and a way to add one where the device uses the site's (`AuthService/ListMyPasskeys`, `AuthService/RenamePasskey`, `AuthService/DeletePasskey`, `AuthService/BeginPasskeyRegistration`, `AuthService/FinishPasskeyRegistration`) |
/// | `/account/multi-factor-authentication` | Account | Turns multi-factor authentication on with an authenticator and shows the recovery codes once, regenerates them, and turns it off with the password, or a fresh provider sign-in or a passkey for an account without one, and a code (`AuthService/GetMfaStatus`, `AuthService/StartMfaEnrollment`, `AuthService/ConfirmMfaEnrollment`, `AuthService/RegenerateMfaRecoveryCodes`, `AuthService/DisableMfa`) |
/// | `/account/delete` | Account | Says what the reader loses with the account (`SubscriptionService/GetMySubscription`, `CoinService/GetCoinBalance`), then deletes it after the password, or a fresh provider sign-in for an account without one, and a second confirmation, then signs out (`AuthService/DeleteMe`) |
/// | `/account/contact` | Account | A message to the tenant's staff |
/// | `/account/purchases` | Account | Everything the reader has bought, exported as CSV, with the tenant's invoice details on a taxed purchase (`PurchaseService/ListMyPurchases`, `TenantService/GetTenant`) |
/// | `/account/reading-history` | Account | The episodes left partway, then every episode finished, each removed on its own or all at once (`EpisodeReadService/ListMyRecentSeries`, `EpisodeReadService/ListMyEpisodeReads`, `EpisodeReadService/DeleteMyReadingHistoryEntry`, `EpisodeReadService/ClearMyReadingHistory`) |
/// | `/account/follow-updates` | Account | The episodes published in the series and by the authors the reader follows (`FollowService/ListMyFollowUpdates`) |
/// | `/account/pages` | Account | The pages the storefront's footer lists, each opening `/page/:pageSlug` (`PublicPagesService/ListPublishedPages`) |
/// | `/account/licenses` | Account | The licenses of Publira and of the packages the app is built from, as `flutter build` collects them |
/// | `/account/creator-pages` | Account | The pages of the Authors the reader's account is linked to, opened on the first one (`CreatorService/ListMyCreators`, `CreatorService/GetMyCreatorStats`, `CreatorService/ListMyCreatorStatements`) |
/// | `/account/creator-pages/:creatorId` | Account | The same screen, opened on that Author |
/// | `/account/creator-pages/:creatorId/statements/:period` | Account | The Author's part of one closed month, exported as CSV (`CreatorService/ListMyCreators`, `CreatorService/GetMyCreatorStatement`) |
/// | `/account/creator-pages/:creatorId/comments` | Account | What readers say about the Author's episodes (`CreatorService/ListMyCreators`, `CreatorService/ListMyCreatorEpisodeComments`) |
/// | `/verify` | Account | Where a confirmation link is spent; the site's own path, claimed as an App Link |
/// | `/confirm-password` | Account | Where a password reset link sets the new password; the site's own path, claimed as an App Link |
/// | `/confirm-email` | Account | Where either link of an email change is confirmed; the site's own path, claimed as an App Link |
///
/// An incoming App Link, a push-notification tap, and a checkout return open
/// on the tab their path belongs to — the home tab for a site path under none
/// of the other roots — and leave the other tabs as they were.
///
/// The agreement screen stands outside every tab, and
/// [legalPageAgreementRedirect] holds a reader who owes an agreement there:
///
/// | Path | Screen |
/// | --- | --- |
/// | `/agreement` | Asks a signed-in reader to agree to a revised terms of service or privacy policy (`AuthService/GetMyLegalPageAgreements`, `AuthService/AgreeToLegalPages`), and returns them to its `return_to` once they owe nothing |
/// | `/agreement/page/:pageSlug` | A page it asks about |
/// | `/agreement/delete` | The account deletion it offers instead of agreeing |
GoRouter createAppRouter({String? initialLocation}) {
  return GoRouter(
    initialLocation:
        initialLocation ??
        launchLocation(
          WidgetsBinding.instance.platformDispatcher.defaultRouteName,
        ),
    // Incoming tenant URLs are parsed by `app_links` and handed over as
    // in-app paths, so the platform's raw `https://…` location is never
    // matched against these routes.
    overridePlatformDefaultLocation: true,
    // The app calls `refresh` whenever what the reader owes changes, so the
    // context is read without depending on it.
    redirect: (context, state) => legalPageAgreementRedirect(
      state.uri,
      owesAgreement:
          LegalPageAgreementScope.read(context)?.owed.isNotEmpty ?? false,
    ),
    routes: [
      GoRoute(
        path: AppRoutes.agreement,
        builder: (context, state) => const LegalPageAgreementScreen(),
        routes: [
          GoRoute(
            path: AppRoutes.publishedPage,
            builder: (context, state) {
              final slug = '/${state.pathParameters['pageSlug']!}';
              return PublishedPageScreen(key: ValueKey(slug), slug: slug);
            },
          ),
          GoRoute(
            path: AppRoutes.delete,
            builder: (context, state) =>
                const ReaderKeyed(child: DeleteAccountScreen()),
          ),
        ],
      ),
      StatefulShellRoute(
        builder: (context, state, navigationShell) => navigationShell,
        navigatorContainerBuilder: (context, navigationShell, children) =>
            AppTabShell(
              navigationShell: navigationShell,
              showsBar:
                  GoRouter.of(context).state.metadata[_showsTabBar] != false,
              children: children,
            ),
        // In the order of [AppTab].
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.catalog,
                builder: (context, state) => const CatalogScreen(),
                // The home tab's routes are the paths the tenant's site links
                // to, which is why a link to a work lands here.
                routes: [
                  ..._tabRoutes(),
                  GoRoute(
                    path: _child(AppRoutes.checkoutReturn),
                    // An episode's return names the episode, which this
                    // screen finds the series of. A volume's and the rest of
                    // a series' name the series, which is where either was
                    // bought, so they land there. A link naming neither has
                    // nothing to open.
                    redirect: (_, state) {
                      final query = state.uri.queryParameters;
                      if ((query['episode'] ?? '').isNotEmpty) {
                        return null;
                      }
                      final seriesId = query['series'] ?? '';
                      return seriesId.isEmpty
                          ? AppRoutes.catalog
                          : AppRoutes.seriesDetailPath(
                              seriesId,
                              checkout: CheckoutOutcome.fromWire(
                                query['status'],
                              ),
                              checkoutVolumeId: query['volume'] ?? '',
                            );
                    },
                    // A tip's return names the amount given as `tip`.
                    builder: (context, state) => CheckoutReturnScreen(
                      episodeId: state.uri.queryParameters['episode']!,
                      outcome: CheckoutOutcome.fromWire(
                        state.uri.queryParameters['status'],
                      ),
                      tip: (state.uri.queryParameters['tip'] ?? '').isNotEmpty,
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.search,
                builder: (context, state) => const SearchScreen(),
                routes: _tabRoutes(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.library,
                builder: (context, state) => const LibraryScreen(),
                routes: _tabRoutes(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.notifications,
                builder: (context, state) => const NotificationsScreen(),
                routes: _tabRoutes(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.account,
                builder: (context, state) => const AccountScreen(),
                routes: [
                  GoRoute(
                    path: AppRoutes.name,
                    builder: (context, state) =>
                        const ReaderKeyed(child: EditNameScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.email,
                    builder: (context, state) =>
                        const ReaderKeyed(child: ChangeEmailScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.password,
                    builder: (context, state) =>
                        const ReaderKeyed(child: ChangePasswordScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.linkedAccounts,
                    builder: (context, state) =>
                        const ReaderKeyed(child: LinkedAccountsScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.passkeys,
                    builder: (context, state) =>
                        const ReaderKeyed(child: PasskeysScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.twoStepVerification,
                    builder: (context, state) =>
                        const ReaderKeyed(child: TwoStepVerificationScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.delete,
                    builder: (context, state) =>
                        const ReaderKeyed(child: DeleteAccountScreen()),
                  ),
                  GoRoute(
                    path: AppRoutes.contact,
                    builder: (context, state) => const ContactScreen(),
                  ),
                  GoRoute(
                    path: AppRoutes.purchases,
                    builder: (context, state) => const PurchasesScreen(),
                  ),
                  GoRoute(
                    path: AppRoutes.readingHistory,
                    builder: (context, state) => const ReadingHistoryScreen(),
                  ),
                  GoRoute(
                    path: AppRoutes.followUpdates,
                    builder: (context, state) => const FollowUpdatesScreen(),
                  ),
                  GoRoute(
                    path: AppRoutes.pages,
                    builder: (context, state) => const PublishedPagesScreen(),
                  ),
                  GoRoute(
                    path: AppRoutes.licenses,
                    builder: (context, state) => const LicensePage(),
                  ),
                  GoRoute(
                    path: AppRoutes.creatorPages,
                    builder: (context, state) =>
                        const ReaderKeyed(child: CreatorPagesScreen()),
                    routes: [
                      GoRoute(
                        path: AppRoutes.creatorPage,
                        builder: (context, state) {
                          final creatorId = state.pathParameters['creatorId']!;
                          return ReaderKeyed(
                            child: CreatorPagesScreen(
                              key: ValueKey(creatorId),
                              creatorId: creatorId,
                            ),
                          );
                        },
                        routes: [
                          GoRoute(
                            path: AppRoutes.creatorStatement,
                            builder: (context, state) {
                              final creatorId =
                                  state.pathParameters['creatorId']!;
                              final period = state.pathParameters['period']!;
                              return ReaderKeyed(
                                child: CreatorStatementScreen(
                                  key: ValueKey((creatorId, period)),
                                  creatorId: creatorId,
                                  period: period,
                                ),
                              );
                            },
                          ),
                          GoRoute(
                            path: AppRoutes.creatorComments,
                            builder: (context, state) {
                              final creatorId =
                                  state.pathParameters['creatorId']!;
                              return ReaderKeyed(
                                child: CreatorCommentsScreen(
                                  key: ValueKey(creatorId),
                                  creatorId: creatorId,
                                ),
                              );
                            },
                          ),
                        ],
                      ),
                    ],
                  ),
                  ..._tabRoutes(),
                ],
              ),
              // Where the account mails land. They are the account tab's, so
              // leaving one for the account screen drops the spent link from
              // the stack rather than leaving it on another tab's.
              GoRoute(
                path: AppRoutes.verifyEmail,
                builder: (context, state) => VerifyEmailScreen(
                  token: state.uri.queryParameters['token'] ?? '',
                ),
              ),
              GoRoute(
                path: AppRoutes.confirmPassword,
                builder: (context, state) => ConfirmPasswordScreen(
                  token: state.uri.queryParameters['token'] ?? '',
                ),
              ),
              GoRoute(
                path: AppRoutes.confirmEmail,
                builder: (context, state) => ConfirmEmailScreen(
                  token: state.uri.queryParameters['token'] ?? '',
                ),
              ),
            ],
          ),
        ],
      ),
    ],
    errorBuilder: (context, state) => NotFoundScreen(uri: state.uri),
  );
}

/// Where the router sends [uri] instead, or `null` to open it as it is.
///
/// A reader who [owesAgreement] is held under [AppRoutes.agreement], and
/// returns from it to where they were going once they no longer owe one: an
/// agreement, a sign-out, or a deletion all settle it. Returning to the
/// agreement screen itself would only send them on again, so a `return_to`
/// naming it lands on the catalog.
String? legalPageAgreementRedirect(Uri uri, {required bool owesAgreement}) {
  final onAgreement = _isAgreementPath(uri.path);
  if (owesAgreement) {
    return onAgreement
        ? null
        : AppRoutes.agreementPath(returnTo: uri.toString());
  }
  if (!onAgreement) {
    return null;
  }
  final returnTo = inAppLocation(uri.queryParameters['return_to']);
  return returnTo == null || _isAgreementPath(Uri.parse(returnTo).path)
      ? AppRoutes.catalog
      : returnTo;
}

bool _isAgreementPath(String path) =>
    path == AppRoutes.agreement || path.startsWith('${AppRoutes.agreement}/');

/// [location] when it is a path inside this app, and `null` otherwise, so a
/// query parameter cannot send the reader to another origin.
String? inAppLocation(String? location) {
  if (location == null ||
      !location.startsWith('/') ||
      location.startsWith('//')) {
    return null;
  }
  return location;
}

/// Where a launch on [defaultRouteName] opens: that route when the app opens
/// it from outside, and the catalog otherwise, such as for a tenant link's
/// raw URL.
///
/// On Android the route is the `route` extra of the intent that started the
/// app, which reaches it from outside as a link does, so it is held to
/// [openablePaths] as well. [anyInAppPath] lets it name any screen instead,
/// which is what a development build is launched on by
/// `pnpm screenshot:mobile`, and what the fragment of the web build's own
/// address names.
String launchLocation(
  String defaultRouteName, {
  bool anyInAppPath = kIsWeb || !kReleaseMode,
}) =>
    (anyInAppPath
        ? inAppLocation(defaultRouteName)
        : openableLocation(defaultRouteName)) ??
    AppRoutes.catalog;
