import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../scripts/app_manifest/flutter_build.dart';
import '../scripts/app_manifest/manifest.dart';

const _manifest = AppManifest(
  appName: 'Example Reader',
  tenantHost: 'reader.example.com',
  androidApplicationId: 'com.example.reader',
  iosBundleIdentifier: 'com.example.reader',
);

const _addresses = {'PUBLIRA_BASE_URL': 'https://reader.example.com'};

/// The release the checkout a build runs in carries.
const _release = '1.2.0';

/// The define files a build may name, by path.
const _defineFiles = {
  'firebase.json': '{"PUBLIRA_FIREBASE_PROJECT_ID": "reader"}',
  'firebase.env': 'PUBLIRA_FIREBASE_PROJECT_ID=reader\n',
};

List<String> _build(
  List<String> arguments, [
  Map<String, String> environment = _addresses,
  Map<String, String> defineFiles = _defineFiles,
]) => flutterBuildArguments(
  BuildRequest.parse(arguments.sublist(1), {
    'PUBLIRA_MOBILE_MANIFEST': 'app.yaml',
    'PUBLIRA_MOBILE_BUILD_TARGET': arguments.first,
  }),
  _manifest,
  environment,
  release: _release,
  readDefineFile: (path) =>
      defineFiles[path] ??
      (throw FileSystemException('Cannot open file', path)),
);

/// The problems [arguments] are refused with.
List<String> _problemsOf(
  List<String> arguments, [
  Map<String, String> environment = _addresses,
  Map<String, String> defineFiles = _defineFiles,
]) {
  try {
    _build(arguments, environment, defineFiles);
  } on BuildException catch (error) {
    return error.problems;
  }
  fail('the build was accepted');
}

void main() {
  group('build inputs', () {
    test('reads named inputs and preserves Flutter arguments', () {
      final request = BuildRequest.parse(
        ['--build-number=7'],
        {
          'PUBLIRA_MOBILE_MANIFEST': 'tenant app/app.yaml',
          'PUBLIRA_MOBILE_BUILD_TARGET': 'appbundle',
        },
      );
      expect(request.manifestPath, 'tenant app/app.yaml');
      expect(request.target, 'appbundle');
      expect(request.flutterArguments, ['--build-number=7']);
    });

    test('requires a manifest path', () {
      expect(
        () => BuildRequest.parse([], {'PUBLIRA_MOBILE_BUILD_TARGET': 'apk'}),
        throwsA(
          isA<BuildException>().having(
            (error) => error.problems.single,
            'problem',
            contains('PUBLIRA_MOBILE_MANIFEST'),
          ),
        ),
      );
    });

    test('refuses a missing or unsupported target', () {
      for (final target in ['', 'web']) {
        expect(
          () => BuildRequest.parse([], {
            'PUBLIRA_MOBILE_MANIFEST': 'app.yaml',
            'PUBLIRA_MOBILE_BUILD_TARGET': target,
          }),
          throwsA(
            isA<BuildException>().having(
              (error) => error.problems.single,
              'problem',
              contains('PUBLIRA_MOBILE_BUILD_TARGET'),
            ),
          ),
        );
      }
    });
  });

  group('a production build', () {
    test('is what a build naming no flavor makes', () {
      expect(_build(['appbundle']), [
        'build',
        'appbundle',
        '--flavor',
        'production',
        '--dart-define=PUBLIRA_TENANT_HOST=reader.example.com',
        '--dart-define=PUBLIRA_RELEASE=1.2.0',
        '--dart-define=PUBLIRA_BASE_URL=https://reader.example.com',
      ]);
    });

    test('passes the other arguments on after its own', () {
      expect(
        _build([
          'ipa',
          '--flavor=production',
          '--dart-define=PUBLIRA_FIREBASE_PROJECT_ID=reader',
        ]),
        [
          'build',
          'ipa',
          '--dart-define=PUBLIRA_TENANT_HOST=reader.example.com',
          '--dart-define=PUBLIRA_RELEASE=1.2.0',
          '--dart-define=PUBLIRA_BASE_URL=https://reader.example.com',
          '--flavor=production',
          '--dart-define=PUBLIRA_FIREBASE_PROJECT_ID=reader',
        ],
      );
    });

    test('requires the address', () {
      expect(_problemsOf(['apk'], const {}), [
        startsWith('PUBLIRA_BASE_URL is required for a production build'),
      ]);
    });

    for (final url in [
      'http://reader.example.com',
      'reader.example.com',
      'https://',
      'https://reader.example.com/api',
      'https://user@reader.example.com',
      'https://reader.example.com?tenant=1',
      'https://reader.example.com#top',
    ]) {
      test('refuses the address $url', () {
        expect(_problemsOf(['apk'], {..._addresses, 'PUBLIRA_BASE_URL': url}), [
          'PUBLIRA_BASE_URL must be an https:// origin for a production '
              'build, not $url',
        ]);
      });
    }
  });

  group('a development build', () {
    test('keeps the app defaults for addresses it is not given', () {
      expect(_build(['apk', '--flavor', 'dev', '--debug'], const {}), [
        'build',
        'apk',
        '--dart-define=PUBLIRA_TENANT_HOST=reader.example.com',
        '--dart-define=PUBLIRA_RELEASE=1.2.0',
        '--flavor',
        'dev',
        '--debug',
      ]);
    });

    test('may reach a local stack over http://', () {
      expect(
        _build(
          ['apk', '--flavor=dev'],
          const {'PUBLIRA_BASE_URL': 'http://10.0.2.2:8000'},
        ),
        contains('--dart-define=PUBLIRA_BASE_URL=http://10.0.2.2:8000'),
      );
    });
  });

  group('a manifest naming a Google iOS client', () {
    test('hands it to the app as a define', () {
      expect(
        flutterBuildArguments(
          const BuildRequest(
            manifestPath: 'app.yaml',
            target: 'ipa',
            flutterArguments: [],
          ),
          const AppManifest(
            appName: 'Example Reader',
            tenantHost: 'reader.example.com',
            androidApplicationId: 'com.example.reader',
            iosBundleIdentifier: 'com.example.reader',
            iosGoogleSignInClientId: '1234-abc.apps.googleusercontent.com',
          ),
          _addresses,
          release: _release,
          readDefineFile: (path) => fail('read $path'),
        ),
        contains(
          '--dart-define=PUBLIRA_GOOGLE_IOS_CLIENT_ID='
          '1234-abc.apps.googleusercontent.com',
        ),
      );
    });
  });

  group('the defines the command sets', () {
    test('cannot be given as arguments too', () {
      expect(
        _problemsOf([
          'apk',
          '--dart-define=PUBLIRA_TENANT_HOST=other.example',
          '--dart-define',
          'PUBLIRA_BASE_URL=https://other.example',
          '--dart-define=PUBLIRA_GOOGLE_IOS_CLIENT_ID=1-a.apps.googleusercontent.com',
          '--dart-define=PUBLIRA_RELEASE=9.9.9',
        ]),
        [
          "--dart-define=PUBLIRA_TENANT_HOST is the manifest's tenant.host; "
              'leave it out',
          '--dart-define=PUBLIRA_BASE_URL is read from the environment; '
              'export PUBLIRA_BASE_URL instead',
          "--dart-define=PUBLIRA_GOOGLE_IOS_CLIENT_ID is the manifest's "
              'ios.googleSignInClientId; leave it out',
          "--dart-define=PUBLIRA_RELEASE is the checkout's release; leave it "
              'out',
        ],
      );
    });
  });

  group("the checkout's release", () {
    late Directory checkout;

    setUp(() {
      checkout = Directory.systemTemp.createTempSync('checkout');
    });

    tearDown(() {
      checkout.deleteSync(recursive: true);
    });

    test('is the version of the root package.json', () {
      File(
        '${checkout.path}/package.json',
      ).writeAsStringSync('{"name": "publira", "version": "1.0.0-rc.1"}');

      expect(checkoutRelease(checkout), '1.0.0-rc.1');
    });

    test('is empty where there is no version to read', () {
      expect(checkoutRelease(checkout), isEmpty);

      File(
        '${checkout.path}/package.json',
      ).writeAsStringSync('{"name": "publira"}');
      expect(checkoutRelease(checkout), isEmpty);
    });

    test('is left out of a build that has none', () {
      expect(
        flutterBuildArguments(
          const BuildRequest(
            manifestPath: 'app.yaml',
            target: 'apk',
            flutterArguments: [],
          ),
          _manifest,
          _addresses,
          release: '',
          readDefineFile: (path) => fail('read $path'),
        ),
        isNot(contains(startsWith('--dart-define=PUBLIRA_RELEASE'))),
      );
    });
  });

  group('a define file', () {
    test('is passed on as it was given', () {
      expect(
        _build(['apk', '--dart-define-from-file', 'firebase.json']),
        containsAllInOrder(['--dart-define-from-file', 'firebase.json']),
      );
      expect(
        _build(['apk', '--dart-define-from-file=firebase.env']),
        contains('--dart-define-from-file=firebase.env'),
      );
    });

    test('cannot give the defines the command sets', () {
      expect(
        _problemsOf(
          ['apk', '--dart-define-from-file=tenant.json'],
          _addresses,
          const {
            'tenant.json':
                '{"PUBLIRA_TENANT_HOST": "other.example", '
                '"PUBLIRA_BASE_URL": "https://other.example", '
                '"PUBLIRA_GOOGLE_IOS_CLIENT_ID": '
                '"1-a.apps.googleusercontent.com"}',
          },
        ),
        [
          "PUBLIRA_TENANT_HOST in tenant.json is the manifest's tenant.host; "
              'leave it out',
          'PUBLIRA_BASE_URL in tenant.json is read from the environment; '
              'export PUBLIRA_BASE_URL instead',
          'PUBLIRA_GOOGLE_IOS_CLIENT_ID in tenant.json is the manifest\'s '
              'ios.googleSignInClientId; leave it out',
        ],
      );
    });

    test('is read the way Flutter reads a .env file', () {
      expect(
        defineFileNames(
          '# PUBLIRA_SESSION_TOKEN=commented out\n'
          '\n'
          'PUBLIRA_FIREBASE_PROJECT_ID=reader\r\n'
          '  PUBLIRA_TENANT_HOST = "other.example" # a comment\n'
          'not a property\n',
        ),
        ['PUBLIRA_FIREBASE_PROJECT_ID', 'PUBLIRA_TENANT_HOST'],
      );
    });

    test('that cannot be read is refused', () {
      expect(
        _problemsOf(
          [
            'apk',
            '--dart-define-from-file=missing.json',
            '--dart-define-from-file=broken.json',
          ],
          _addresses,
          const {'broken.json': '{"a": 1'},
        ),
        [
          startsWith('--dart-define-from-file=missing.json cannot be read: '),
          startsWith('--dart-define-from-file=broken.json cannot be parsed: '),
        ],
      );
    });
  });

  group('a tenant build', () {
    test('never carries a session', () {
      expect(
        _problemsOf([
          'apk',
          '--flavor=dev',
          '--dart-define=PUBLIRA_SESSION_TOKEN=token',
        ]),
        [
          '--dart-define=PUBLIRA_SESSION_TOKEN signs every reader in as one '
              'account; leave it out',
        ],
      );
    });

    test('never carries a session from a define file', () {
      for (final (path, contents) in [
        ('session.json', '{"PUBLIRA_SESSION_TOKEN": "token"}'),
        ('session.env', 'PUBLIRA_SESSION_TOKEN=token\n'),
        ('empty.env', 'PUBLIRA_SESSION_TOKEN=\n'),
      ]) {
        expect(
          _problemsOf(
            ['apk', '--dart-define-from-file=$path'],
            _addresses,
            {path: contents},
          ),
          [
            'PUBLIRA_SESSION_TOKEN in $path signs every reader in as one '
                'account; leave it out',
          ],
          reason: path,
        );
      }
    });
  });
}
