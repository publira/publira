import 'package:flutter_test/flutter_test.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/purchase/payment_provider_choice.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_offline_library.dart';

/// What the device keeps of a reader once they sign out, once their session
/// ends without their word, and once their account is deleted.
void main() {
  final reader = fakeSession.userPublicId;
  final episodes = fixtureEpisodes().values.toList(growable: false);
  final paid = episodes[0];
  final free = episodes[1];

  late FakeAuthRepository repository;
  late AuthController auth;
  late InMemoryOfflineLibrary library;
  late FakeShareSheet share;
  late MemoryPaymentProviderChoiceStore paymentProviderChoice;

  setUp(() async {
    repository = FakeAuthRepository();
    auth = fakeAuthController(session: fakeSession, repository: repository);
    share = FakeShareSheet();
    paymentProviderChoice = MemoryPaymentProviderChoiceStore(
      providerId: 'stripe',
    );
    library = InMemoryOfflineLibrary();
    for (final (episode, ownerId) in [(paid, reader), (free, '')]) {
      await library.writeEpisode(
        SavedEpisode(
          detail: episode,
          ownerId: ownerId,
          checkedAt: DateTime.utc(2026, 12),
        ),
      );
      await library.writeReadingPosition(
        episode.seriesId,
        episode.episode.id,
        readerId: reader,
        pageIndex: 1,
      );
    }
  });

  Future<void> pumpApp(WidgetTester tester) async {
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: auth,
        offline: library,
        share: share,
        paymentProviderChoice: paymentProviderChoice,
      ),
    );
    await tester.pump();
  }

  Future<int?> position(EpisodeDetail episode) => library.readReadingPosition(
    episode.seriesId,
    episode.episode.id,
    readerId: reader,
  );

  testWidgets('the launch sweeps the files the last run shared', (
    tester,
  ) async {
    await pumpApp(tester);

    expect(share.forgotten, 1);
  });

  testWidgets(
    'signing out keeps what was saved for the reader and drops the rest',
    (tester) async {
      await pumpApp(tester);
      final swept = share.forgotten;

      await auth.signOut();
      await tester.pump();

      expect(share.forgotten, swept + 1);
      expect(await paymentProviderChoice.read(), isEmpty);
      expect(library.episodes.keys, containsAll([paid.key, free.key]));
      expect(await position(paid), 1);
    },
  );

  testWidgets('a session the API refused keeps the payment provider', (
    tester,
  ) async {
    await pumpApp(tester);
    final swept = share.forgotten;

    auth.reportRefusedToken(fakeSession.accessToken);
    await tester.pump();

    expect(auth.isSignedIn, isFalse);
    expect(share.forgotten, swept + 1);
    expect(await paymentProviderChoice.read(), 'stripe');
    expect(library.episodes.keys, containsAll([paid.key, free.key]));
  });

  testWidgets('deleting the account takes off what was saved for the reader', (
    tester,
  ) async {
    await pumpApp(tester);
    final swept = share.forgotten;

    await auth.deleteAccount(password: repository.password);
    await tester.pump();

    expect(repository.deleted, isTrue);
    expect(share.forgotten, swept + 1);
    expect(await paymentProviderChoice.read(), isEmpty);
    expect(library.episodes.keys, [free.key]);
    expect(await position(paid), isNull);
    expect(await position(free), isNull);
  });

  testWidgets('signing in as another reader sweeps the shared files', (
    tester,
  ) async {
    auth = fakeAuthController(repository: repository);
    await pumpApp(tester);
    final swept = share.forgotten;

    await auth.signIn(email: 'member@example.com', password: 'password');
    await tester.pump();

    expect(share.forgotten, swept + 1);
  });
}

extension on EpisodeDetail {
  String get key => savedEpisodeKey(seriesId, episode.id);
}
