import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../scripts/app_manifest/android.dart';
import '../scripts/app_manifest/generate.dart';
import '../scripts/app_manifest/generated_files.dart';
import '../scripts/app_manifest/ios.dart';
import '../scripts/app_manifest/manifest.dart';
import '../scripts/app_manifest/signing.dart';

const _valid = '''
schemaVersion: 1
app:
  name: Example Reader
tenant:
  host: reader.example.com
android:
  applicationId: com.example.reader
ios:
  bundleIdentifier: com.example.reader
''';

/// [_valid] with the one [field] (`section.key`) set to [value], written as
/// YAML source.
String _with(String field, String value) {
  final line = RegExp('  ${field.split('.').last}: .*');
  assert(line.hasMatch(_valid), 'no field $field');
  return _valid.replaceFirst(line, '  ${field.split('.').last}: $value');
}

/// The problems [text] is reported with, as a reader sees them.
List<String> _issuesOf(String text) {
  try {
    AppManifest.parse(text, source: 'app.yaml');
  } on AppManifestException catch (error) {
    return error.issues.map((issue) => issue.toString()).toList();
  }
  fail('the manifest was accepted');
}

/// The settings an xcconfig [text] assigns, each evaluated as a string, as
/// Xcode's build system (swift-build's `MacroConfigFileParser` and
/// `MacroExpressionParser`) reads them. Whatever Xcode would read differently
/// from what was meant, such as a continued line or a reference to a setting
/// the file does not assign, fails the test.
Map<String, String> _xcconfigSettings(String text) {
  final raw = <String, String>{};
  for (final line in text.split(RegExp('\r\n|[\r\n  ]'))) {
    final statement = line.trimLeft();
    if (statement.isEmpty ||
        statement.startsWith('//') ||
        statement.startsWith('#')) {
      continue;
    }
    final assignment = RegExp(
      r'^([A-Za-z_][A-Za-z0-9_]*(?:\[[a-z]+=[A-Za-z0-9_*-]+\])*)\s*=\s*(.*)$',
    ).firstMatch(statement);
    if (assignment == null) {
      fail('Xcode cannot read the line "$line"');
    }
    var value = assignment[2]!.split('//').first.trimRight();
    if (value.endsWith(';')) {
      value = value.substring(0, value.length - 1).trimRight();
    }
    if (value.endsWith(r'\')) {
      fail('Xcode continues the line "$line" onto the next one');
    }
    raw[assignment[1]!] = value;
  }

  String evaluate(String value) {
    final result = StringBuffer();
    for (var i = 0; i < value.length; i++) {
      final c = value[i];
      final next = i + 1 < value.length ? value[i + 1] : null;
      if (c == r'\') {
        // Kept in the string form, and the next character is taken literally.
        result.write(c);
        if (next != null) {
          result.write(next);
          i++;
        }
      } else if (c == r'$' && next == '(') {
        final close = value.indexOf(')', i);
        final name = value.substring(i + 2, close);
        if (!raw.containsKey(name)) {
          fail('"$value" refers to "$name", which the file does not assign');
        }
        result.write(evaluate(raw[name]!));
        i = close;
      } else if (c == r'$' && next == r'$') {
        result.write(c);
        i++;
      } else if (c == r'$' &&
          (next == null || RegExp('[A-Za-z0-9_{]').hasMatch(next))) {
        fail('"$value" holds a "\$" Xcode reads as a reference');
      } else {
        result.write(c);
      }
    }
    return result.toString();
  }

  return {for (final name in raw.keys) name: evaluate(raw[name]!)};
}

void main() {
  group('the checked-in manifests', () {
    test('Publira defaults to its own identity', () async {
      final manifest = await AppManifest.load(File('config/app.default.yaml'));

      expect(manifest.appName, 'Publira');
      expect(manifest.tenantHost, 'localhost');
      expect(manifest.androidApplicationId, 'dev.publira.app');
      expect(manifest.iosBundleIdentifier, 'dev.publira.app');
    });

    test('the example is a valid manifest for another tenant', () async {
      final manifest = await AppManifest.load(File('config/app.example.yaml'));

      expect(manifest.tenantHost, 'reader.example.com');
      expect(manifest.androidApplicationId, isNot('dev.publira.app'));
    });

    test('the schema carries the rules the validator applies', () async {
      final schema =
          jsonDecode(await File('config/app.schema.v1.json').readAsString())
              as Map<String, Object?>;
      Map<String, Object?> field(String section, String key) {
        final sections = schema['properties']! as Map<String, Object?>;
        final object = sections[section]! as Map<String, Object?>;
        expect(object['required'], [key]);
        expect(object['additionalProperties'], false);
        final properties = object['properties']! as Map<String, Object?>;
        return properties[key]! as Map<String, Object?>;
      }

      expect(schema['required'], [
        'schemaVersion',
        'app',
        'tenant',
        'android',
        'ios',
      ]);
      expect(
        (schema['properties']! as Map<String, Object?>)['schemaVersion'],
        containsPair('const', appManifestSchemaVersion),
      );
      expect(field('app', 'name')['pattern'], appNamePattern);
      expect(field('tenant', 'host')['pattern'], tenantHostPattern);
      expect(
        field('android', 'applicationId')['pattern'],
        androidApplicationIdPattern,
      );
      expect(
        field('ios', 'bundleIdentifier')['pattern'],
        iosBundleIdentifierPattern,
      );
      final ios =
          (schema['properties']! as Map<String, Object?>)['ios']!
              as Map<String, Object?>;
      expect(
        ((ios['properties']! as Map<String, Object?>)['googleSignInClientId']!
            as Map<String, Object?>)['pattern'],
        googleClientIdPattern,
      );
    });
  });

  group('a valid manifest', () {
    test('yields every field', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      expect(manifest.appName, 'Example Reader');
      expect(manifest.tenantHost, 'reader.example.com');
      expect(manifest.androidApplicationId, 'com.example.reader');
      expect(manifest.iosBundleIdentifier, 'com.example.reader');
    });

    test('keeps the Android and iOS identifiers apart', () {
      final manifest = AppManifest.parse(
        _with('ios.bundleIdentifier', 'com.example.Reader-iOS'),
        source: 'app.yaml',
      );

      expect(manifest.androidApplicationId, 'com.example.reader');
      expect(manifest.iosBundleIdentifier, 'com.example.Reader-iOS');
    });

    test('leaves the Google iOS client out unless it is named', () {
      expect(
        AppManifest.parse(_valid, source: 'app.yaml').iosGoogleSignInClientId,
        isNull,
      );
      expect(
        AppManifest.parse(
          '$_valid  googleSignInClientId: 1234-abc.apps.googleusercontent.com\n',
          source: 'app.yaml',
        ).iosGoogleSignInClientId,
        '1234-abc.apps.googleusercontent.com',
      );
    });

    test('takes a name in any script', () {
      final manifest = AppManifest.parse(
        _with('app.name', 'Café Reader'),
        source: 'app.yaml',
      );

      expect(manifest.appName, 'Café Reader');
    });
  });

  group('the document', () {
    test('names the file and every problem at once', () {
      try {
        AppManifest.parse('''
schemaVersion: 1
app:
  name: " "
tenant:
  host: https://reader.example.com
android:
  applicationId: reader
''', source: 'path/to/app.yaml');
        fail('the manifest was accepted');
      } on AppManifestException catch (error) {
        expect(error.source, 'path/to/app.yaml');
        expect(error.issues.map((issue) => issue.path), [
          'app.name',
          'tenant.host',
          'android.applicationId',
          'ios',
        ]);
        expect(
          error.toString(),
          startsWith('path/to/app.yaml is not a valid app manifest:\n'),
        );
      }
    });

    test('reports where malformed YAML breaks', () {
      expect(_issuesOf('schemaVersion: 1\napp: [\n'), [
        matches(RegExp(r'^the manifest is not valid YAML \(line \d+, column')),
      ]);
    });

    test('must be a mapping', () {
      expect(_issuesOf('- schemaVersion: 1\n'), [
        'the manifest must be a mapping of fields',
      ]);
    });

    test('an unreadable file is reported against its path', () async {
      final missing = File('config/does-not-exist.yaml');

      await expectLater(
        AppManifest.load(missing),
        throwsA(
          isA<AppManifestException>()
              .having((error) => error.source, 'source', missing.path)
              .having(
                (error) => error.issues.single.message,
                'message',
                startsWith('cannot be read'),
              ),
        ),
      );
    });

    test('requires a schema version', () {
      expect(_issuesOf(_valid.replaceFirst('schemaVersion: 1\n', '')), [
        'schemaVersion is required; write `schemaVersion: 1`',
      ]);
    });

    test('an unsupported version is the only problem reported', () {
      expect(
        _issuesOf(_valid.replaceFirst('schemaVersion: 1', 'schemaVersion: 2')),
        ['schemaVersion 2 is not supported; this tool reads version 1'],
      );
      expect(_issuesOf('schemaVersion: "1"\n'), [
        'schemaVersion "1" is not supported; this tool reads version 1',
      ]);
    });

    test('requires each section and field', () {
      expect(_issuesOf('schemaVersion: 1\napp: {}\n'), [
        'app.name is required',
        'tenant is required, with `host`',
        'android is required, with `applicationId`',
        'ios is required, with `bundleIdentifier`',
      ]);
    });

    test('rejects a field it does not know, such as a misspelling', () {
      expect(_issuesOf('${_valid}andriod:\n  applicationId: a.b\n'), [
        'andriod is not a known field; expected `app`, `tenant`, `android` '
            'and `ios`',
      ]);
      expect(_issuesOf(_valid.replaceFirst('  name:', '  label: X\n  name:')), [
        'app.label is not a known field; expected `name`',
      ]);
    });

    test('rejects a Google iOS client that is not a client ID', () {
      expect(
        _issuesOf(
          '$_valid  googleSignInClientId: com.googleusercontent.apps.1234-abc\n',
        ),
        [
          'ios.googleSignInClientId "com.googleusercontent.apps.1234-abc" is '
              'not a Google OAuth client ID: copy the client ID of the iOS '
              'client from the Google Cloud console '
              '(e.g. 123456789012-abc123.apps.googleusercontent.com)',
        ],
      );
    });

    test('rejects a section that is not a mapping', () {
      expect(
        _issuesOf(_valid.replaceFirst(RegExp(r'app:\n  name: .*'), 'app: X')),
        ['app must be a mapping of fields'],
      );
    });

    test('rejects a value YAML reads as something other than a string', () {
      expect(_issuesOf(_with('app.name', '2024')), [
        'app.name must be a string, not 2024; quote it',
      ]);
      expect(_issuesOf(_with('tenant.host', 'true')), [
        'tenant.host must be a string, not true; quote it',
      ]);
    });
  });

  group('app.name', () {
    for (final (name, value, problem) in [
      ('empty', '""', 'must not be empty'),
      ('blank', '"   "', 'must not be empty'),
      ('padded', '" Reader"', 'must not start or end with whitespace'),
      ('multi-line', r'"Example\nReader"', 'must not contain control'),
      ('holding a tab', r'"Example\tReader"', 'must not contain control'),
      (
        'holding a line separator',
        r'"Example\u2028Reader"',
        'must not contain control',
      ),
      (
        'ending in a backslash',
        r'"Reader \\"',
        'must not end with a backslash',
      ),
    ]) {
      test('rejects a name that is $name', () {
        expect(_issuesOf(_with('app.name', value)), [
          allOf(startsWith('app.name '), contains(problem)),
        ]);
      });
    }
  });

  group('tenant.host', () {
    for (final host in [
      'localhost',
      'reader.example.com',
      'my-reader.apps.example.com',
      'xn--eckwd4c7c.xn--zckzah',
      '${'a' * 63}.example.com',
      'reader2.example.com',
    ]) {
      test('accepts $host', () {
        final manifest = AppManifest.parse(
          _with('tenant.host', host),
          source: 'app.yaml',
        );

        expect(manifest.tenantHost, host);
      });
    }

    for (final (name, value, problem) in [
      ('with a scheme', 'https://reader.example.com', 'without a scheme'),
      ('with a port', '"reader.example.com:443"', 'without a port'),
      ('with a path', 'reader.example.com/app', 'without a port, path'),
      ('in uppercase', 'Reader.Example.com', '("reader.example.com")'),
      ('ending in a dot', 'reader.example.com.', 'must not end with a dot'),
      ('that is an IPv4 address', '"192.0.2.1"', 'not an IP address'),
      ('with an underscore', 'my_reader.example.com', 'not a valid host name'),
      ('with a leading hyphen', '-reader.example.com', 'not a valid host name'),
      (
        'with a trailing hyphen',
        'reader-.example.com',
        'not a valid host name',
      ),
      ('with an empty label', 'reader..example.com', 'not a valid host name'),
      ('with a label too long', '${'a' * 64}.example.com', 'not a valid host'),
      ('too long', '${'a.' * 127}jp', 'not a valid host name'),
      ('with a numeric TLD', 'reader.example.123', 'not a valid host name'),
      ('in Unicode', 'リーダー.example.com', 'xn-- form'),
      ('with a wildcard', '"*.example.com"', 'not a valid host name'),
    ]) {
      test('rejects a host $name', () {
        expect(_issuesOf(_with('tenant.host', value)), [
          allOf(startsWith('tenant.host '), contains(problem)),
        ]);
      });
    }
  });

  group('android.applicationId', () {
    for (final id in ['com.example.reader', 'com.Example.reader_app', 'a.b']) {
      test('accepts $id', () {
        final manifest = AppManifest.parse(
          _with('android.applicationId', id),
          source: 'app.yaml',
        );

        expect(manifest.androidApplicationId, id);
      });
    }

    for (final id in [
      'reader',
      'com.example.1reader',
      'com.example-reader.app',
      'jp..reader',
      'com.example.reader.',
      '_com.example',
    ]) {
      test('rejects $id', () {
        expect(_issuesOf(_with('android.applicationId', '"$id"')), [
          allOf(
            startsWith('android.applicationId '),
            contains('is not a valid Android application ID'),
          ),
        ]);
      });
    }
  });

  group('ios.bundleIdentifier', () {
    for (final id in ['com.example.reader', 'com.example-reader.1app', 'a.b']) {
      test('accepts $id', () {
        final manifest = AppManifest.parse(
          _with('ios.bundleIdentifier', id),
          source: 'app.yaml',
        );

        expect(manifest.iosBundleIdentifier, id);
      });
    }

    for (final id in [
      'reader',
      'com.example.reader_app',
      'jp..reader',
      'com.example.reader.',
      'com.example.reader app',
    ]) {
      test('rejects $id', () {
        expect(_issuesOf(_with('ios.bundleIdentifier', '"$id"')), [
          allOf(
            startsWith('ios.bundleIdentifier '),
            contains('is not a valid iOS bundle identifier'),
          ),
        ]);
      });
    }
  });

  group('generated files', () {
    late Directory temporary;

    setUp(() async {
      temporary = await Directory.systemTemp.createTemp('app_generated_');
    });

    tearDown(() async {
      await temporary.delete(recursive: true);
    });

    test('are written into a directory that is created on demand', () async {
      final directory = Directory('${temporary.path}/build/a');

      await writeGeneratedFiles(directory, {'app.properties': 'a=1\n'});
      await writeGeneratedFiles(directory, {'app.properties': 'a=2\n'});

      expect(
        await File('${directory.path}/app.properties').readAsString(),
        'a=2\n',
      );
      expect(directory.listSync().map((entry) => entry.uri.pathSegments.last), [
        'app.properties',
      ]);
    });

    test('written concurrently leave one complete file', () async {
      final contents = [for (var i = 0; i < 20; i++) '${'$i' * 10000}\n'];

      await Future.wait([
        for (final text in contents)
          writeGeneratedFiles(temporary, {'App.xcconfig': text}),
      ]);

      expect(
        contents,
        contains(await File('${temporary.path}/App.xcconfig').readAsString()),
      );
      expect(temporary.listSync(), hasLength(1));
    });

    test('are named plainly, never by a path', () async {
      for (final name in [
        '',
        '../escape',
        r'..\escape',
        'C:escape',
        '.hidden',
      ]) {
        await expectLater(
          writeGeneratedFiles(temporary, {name: ''}),
          throwsArgumentError,
        );
      }
    });

    test('go where PUBLIRA_MOBILE_GENERATED_DIR names', () {
      final mobile = Directory('${temporary.path}/mobile');

      expect(
        generatedDirectory(mobile, {}).path,
        defaultGeneratedDirectory(mobile).path,
      );
      expect(
        generatedDirectory(mobile, {generatedDirectoryVariable: ''}).path,
        defaultGeneratedDirectory(mobile).path,
      );
      expect(
        generatedDirectory(mobile, {
          generatedDirectoryVariable: '${temporary.path}/tenant-a',
        }).uri,
        Directory('${temporary.path}/tenant-a').uri,
      );
      // Relative to the app, as Gradle resolves it, rather than to wherever
      // the command happens to run.
      expect(
        generatedDirectory(mobile, {
          generatedDirectoryVariable: 'build/tenant-b',
        }).uri,
        Directory('${temporary.path}/mobile/build/tenant-b').absolute.uri,
      );
    });

    test('default to the ignored directory beside the app', () async {
      final directory = defaultGeneratedDirectory(Directory('.'));
      for (final name in [androidAppProperties, iosAppXcconfig]) {
        final ignored = await Process.run('git', [
          'check-ignore',
          '--quiet',
          '${directory.path}/$name',
        ]);

        expect(ignored.exitCode, 0, reason: name);
      }
    });
  });

  group('the Android build configuration', () {
    /// The properties [manifest] generates, as `java.util.Properties` reads
    /// them: comments dropped, and each backslash escape undone.
    Map<String, String> propertiesOf(AppManifest manifest) {
      final text = androidGeneratedFiles(
        manifest,
        source: 'app.yaml',
      )[androidAppProperties]!;
      return {
        for (final line in const LineSplitter().convert(text))
          if (line.isNotEmpty && !line.startsWith('#'))
            line.substring(0, line.indexOf('=')): line
                .substring(line.indexOf('=') + 1)
                .replaceAllMapped(RegExp(r'\\(.)'), (m) => m[1]!),
      };
    }

    test('carries the tenant identity Gradle reads', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      expect(propertiesOf(manifest), {
        'publira.applicationId': 'com.example.reader',
        'publira.tenantHost': 'reader.example.com',
        'publira.appName': 'Example Reader',
      });
    });

    test('is the one file Gradle reads', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      expect(androidGeneratedFiles(manifest, source: 'app.yaml').keys, [
        'app.properties',
      ]);
    });

    test('keeps whatever characters the name is written in', () {
      for (final name in [
        r'Reader \ Club',
        '漫画リーダー',
        'Reader = #1',
        "Reader's",
      ]) {
        final manifest = AppManifest.parse(
          _with('app.name', jsonEncode(name)),
          source: 'app.yaml',
        );

        expect(propertiesOf(manifest)['publira.appName'], name);
      }
    });

    test('keeps the path it was generated from inside its comment', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      for (final source in [
        'app.yaml\npublira.applicationId=injected',
        'app.yaml\rpublira.applicationId=injected',
      ]) {
        final text = androidGeneratedFiles(
          manifest,
          source: source,
        )[androidAppProperties]!;

        expect(
          text.split(RegExp('[\r\n]')).where((l) => l.contains('injected')),
          everyElement(startsWith('#')),
        );
      }
    });

    test('is generated from a manifest file into a directory', () async {
      final temporary = await Directory.systemTemp.createTemp('app_android_');
      addTearDown(() => temporary.delete(recursive: true));
      final directory = Directory('${temporary.path}/out');

      final manifest = await generateBuildConfiguration(
        File('config/app.example.yaml'),
        directory,
      );

      expect(manifest.androidApplicationId, 'com.example.reader');
      expect(
        await File('${directory.path}/app.properties').readAsString(),
        allOf(
          startsWith('# Generated from config/app.example.yaml'),
          contains('publira.applicationId=com.example.reader\n'),
        ),
      );
    });

    test('is not generated from a manifest that is not valid', () async {
      final temporary = await Directory.systemTemp.createTemp('app_android_');
      addTearDown(() => temporary.delete(recursive: true));
      final file = File('${temporary.path}/app.yaml');
      await file.writeAsString(_with('android.applicationId', 'reader'));
      final directory = Directory('${temporary.path}/out');

      await expectLater(
        generateBuildConfiguration(file, directory),
        throwsA(isA<AppManifestException>()),
      );
      expect(directory.existsSync(), isFalse);
    });
  });

  group('the iOS build configuration', () {
    Map<String, String> settingsOf(
      AppManifest manifest, {
      String? source,
      String? developmentTeam,
    }) => _xcconfigSettings(
      iosGeneratedFiles(
        manifest,
        source: source ?? 'app.yaml',
        developmentTeam: developmentTeam,
      )[iosAppXcconfig]!,
    );

    test('carries the tenant identity Xcode reads', () {
      final manifest = AppManifest.parse(
        _with('ios.bundleIdentifier', 'com.example.reader-ios'),
        source: 'app.yaml',
      );

      expect(settingsOf(manifest), {
        'PUBLIRA_EMPTY': '',
        'PUBLIRA_BUNDLE_IDENTIFIER': 'com.example.reader-ios',
        'PUBLIRA_ASSOCIATED_DOMAIN': 'reader.example.com',
        'PUBLIRA_APP_NAME': 'Example Reader',
        'PUBLIRA_GOOGLE_URL_SCHEME': 'com.example.reader-ios',
        'PUBLIRA_DEVELOPMENT_TEAM': '',
        'DEVELOPMENT_TEAM[config=Release-production]': '',
      });
    });

    test('registers the Google iOS client as a URL scheme', () {
      final manifest = AppManifest.parse(
        '$_valid  googleSignInClientId: 1234-abc.apps.googleusercontent.com\n',
        source: 'app.yaml',
      );

      expect(
        settingsOf(manifest),
        containsPair(
          'PUBLIRA_GOOGLE_URL_SCHEME',
          'com.googleusercontent.apps.1234-abc',
        ),
      );
    });

    test('signs the store build alone under the team it is given', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      final settings = settingsOf(manifest, developmentTeam: 'ABCDE12345');

      expect(settings, containsPair('PUBLIRA_DEVELOPMENT_TEAM', 'ABCDE12345'));
      expect(
        settings.keys.where((name) => name.startsWith('DEVELOPMENT_TEAM')),
        ['DEVELOPMENT_TEAM[config=Release-production]'],
      );
      expect(
        settings['DEVELOPMENT_TEAM[config=Release-production]'],
        'ABCDE12345',
      );
    });

    test('keeps whatever characters the name is written in', () {
      for (final name in [
        'Reader // Club',
        'https://reader.example.com/',
        'Reader;',
        'Reader ;',
        r'$(HOME) Reader',
        r'${HOME}',
        r'$HOME',
        r'Reader $',
        r'$$',
        r'Reader \ "Club"',
        r'\Reader',
        r'a\$b',
        r'a\\$b',
        r'a\//b',
        r'a\;',
        "Reader's",
        'Say "Hi"',
        'Two  spaces',
        '漫画リーダー 😀',
      ]) {
        final manifest = AppManifest.parse(
          _with('app.name', jsonEncode(name)),
          source: 'app.yaml',
        );

        expect(settingsOf(manifest)['PUBLIRA_APP_NAME'], name, reason: name);
      }
    });

    test('keeps the path it was generated from inside its comment', () {
      final manifest = AppManifest.parse(_valid, source: 'app.yaml');

      for (final source in [
        'app.yaml\nPUBLIRA_INJECTED = 1',
        'app.yaml\rPUBLIRA_INJECTED = 1',
        'app.yaml\u2028PUBLIRA_INJECTED = 1',
      ]) {
        expect(
          settingsOf(manifest, source: source).keys,
          isNot(contains('PUBLIRA_INJECTED')),
        );
      }
    });

    test('is read by every Xcode configuration from the default directory', () {
      final generated = defaultGeneratedDirectory(Directory('.')).absolute.uri;

      for (final name in ['Debug', 'Release']) {
        final file = File('ios/Flutter/$name.xcconfig');
        final included = [
          for (final m in RegExp(
            r'^#include "(.+)"$',
            multiLine: true,
          ).allMatches(file.readAsStringSync()))
            file.absolute.uri.resolve(m[1]!),
        ];

        expect(included, contains(generated.resolve(iosAppXcconfig)));
      }
    });

    test('is generated from a manifest file into a directory', () async {
      final temporary = await Directory.systemTemp.createTemp('app_ios_');
      addTearDown(() => temporary.delete(recursive: true));
      final directory = Directory('${temporary.path}/out');

      await generateBuildConfiguration(
        File('config/app.example.yaml'),
        directory,
      );

      expect(
        await File('${directory.path}/App.xcconfig').readAsString(),
        allOf(
          startsWith('// Generated from config/app.example.yaml'),
          contains('PUBLIRA_BUNDLE_IDENTIFIER = com.example.reader\n'),
        ),
      );
    });

    test('is generated with the team the environment names', () async {
      final temporary = await Directory.systemTemp.createTemp('app_ios_');
      addTearDown(() => temporary.delete(recursive: true));
      final directory = Directory('${temporary.path}/out');

      await generateBuildConfiguration(
        File('config/app.example.yaml'),
        directory,
        iosDevelopmentTeam: iosDevelopmentTeam(const {
          iosDevelopmentTeamVariable: 'ABCDE12345',
        }),
      );

      expect(
        await File('${directory.path}/App.xcconfig').readAsString(),
        contains('PUBLIRA_DEVELOPMENT_TEAM = ABCDE12345\n'),
      );
    });
  });

  group('the iOS development team', () {
    test('is none when the environment names none', () {
      expect(iosDevelopmentTeam(const {}), isNull);
      expect(
        iosDevelopmentTeam(const {iosDevelopmentTeamVariable: ''}),
        isNull,
      );
    });

    for (final team in [
      'abcde12345',
      'ABCDE1234',
      'ABCDE123456',
      'ABCDE 1234',
    ]) {
      test('rejects $team', () {
        expect(
          () => iosDevelopmentTeam({iosDevelopmentTeamVariable: team}),
          throwsA(
            isA<SigningException>().having(
              (error) => error.message,
              'message',
              startsWith(
                'PUBLIRA_IOS_DEVELOPMENT_TEAM must be the ten-character',
              ),
            ),
          ),
        );
      });
    }
  });

  group('the Xcode build check', () {
    late Directory mobile;

    setUp(() async {
      mobile = await Directory.systemTemp.createTemp('app_xcode_');
      await Directory('${mobile.path}/ios').create();
      await Directory('${mobile.path}/.generated').create();
    });

    tearDown(() async {
      await mobile.delete(recursive: true);
    });

    /// Runs the check as Xcode does, with the build settings in [settings].
    ///
    /// The shell running the tests may export the variables the check reads, so
    /// only the PATH it finds its commands on is passed down.
    Future<ProcessResult> check(Map<String, String> settings) => Process.run(
      'sh',
      ['scripts/ios-check-app-config.sh'],
      includeParentEnvironment: false,
      environment: {
        'PATH': ?Platform.environment['PATH'],
        'SRCROOT': '${mobile.path}/ios',
        'CONFIGURATION': 'Debug-dev',
        'PUBLIRA_BUNDLE_IDENTIFIER': 'com.example.reader',
        'PUBLIRA_ASSOCIATED_DOMAIN': 'reader.example.com',
        ...settings,
      },
    );

    /// Flutter's DART_DEFINES build setting for [defines].
    String dartDefines(List<String> defines) =>
        defines.map((d) => base64.encode(utf8.encode(d))).join(',');

    test('lets a generated development build through', () async {
      final result = await check({});

      expect(result.exitCode, 0, reason: '${result.stderr}');
    });

    test('stops a build that was not generated', () async {
      final result = await check({'PUBLIRA_BUNDLE_IDENTIFIER': ''});

      expect(result.exitCode, isNot(0));
      expect(
        result.stderr,
        allOf(
          startsWith('error: '),
          contains('.generated/App.xcconfig does not exist'),
          contains('dart run scripts/app_manifest.dart --generate'),
        ),
      );
    });

    test('stops a build generated into a directory Xcode does not read', () {
      return Future.wait([
        for (final (named, passes) in [
          ('.generated', true),
          ('${mobile.path}/.generated', true),
          ('build/tenant-a', false),
          ('/nonexistent', false),
        ])
          check({generatedDirectoryVariable: named}).then((result) {
            expect(result.exitCode == 0, passes, reason: named);
            if (!passes) {
              expect(result.stderr, contains('Unset the variable'));
            }
          }),
      ]);
    });

    /// The defines a production build passes the check with.
    const productionDefines = [
      'PUBLIRA_BASE_URL=https://reader.example.com',
      'PUBLIRA_TENANT_HOST=reader.example.com',
    ];

    test('pins a production build to the manifest tenant', () async {
      for (final (defines, passes) in [
        (productionDefines, true),
        (['PUBLIRA_BASE_URL=https://reader.example.com'], false),
        (
          [
            'PUBLIRA_BASE_URL=https://reader.example.com',
            'PUBLIRA_TENANT_HOST=localhost',
          ],
          false,
        ),
        // A define file's entry comes first, and the --dart-define after it
        // wins.
        (['PUBLIRA_TENANT_HOST=localhost', ...productionDefines], true),
      ]) {
        for (final configuration in [
          'Debug-production',
          'Release-production',
          'Profile-production',
        ]) {
          final result = await check({
            'CONFIGURATION': configuration,
            'DART_DEFINES': dartDefines(defines),
          });

          expect(result.exitCode == 0, passes, reason: '$defines');
          if (!passes) {
            expect(
              result.stderr,
              contains(
                'error: Production builds require '
                '--dart-define=PUBLIRA_TENANT_HOST=reader.example.com',
              ),
            );
          }
        }
      }
    });

    test('signs a production release under the generated team', () async {
      final production = {
        'CONFIGURATION': 'Release-production',
        'PLATFORM_NAME': 'iphoneos',
        'DART_DEFINES': dartDefines(productionDefines),
      };
      for (final (settings, passes) in [
        ({'PUBLIRA_DEVELOPMENT_TEAM': 'ABCDE12345'}, true),
        (<String, String>{}, false),
        // The team Flutter picks from the keychain for a project naming none.
        ({'DEVELOPMENT_TEAM': 'ZYXWV98765'}, false),
        ({'CODE_SIGNING_ALLOWED': 'NO'}, true),
        ({'PLATFORM_NAME': 'iphonesimulator'}, true),
        ({'CONFIGURATION': 'Profile-production'}, true),
        ({'CONFIGURATION': 'Release-dev'}, true),
      ]) {
        final result = await check({...production, ...settings});

        expect(result.exitCode == 0, passes, reason: '$settings');
        if (!passes) {
          expect(
            result.stderr,
            contains(
              "error: Production release builds are signed under the tenant's "
              'Apple Developer team; export PUBLIRA_IOS_DEVELOPMENT_TEAM',
            ),
          );
        }
      }
    });

    test('connects a production build to an https:// origin', () async {
      for (final (url, passes) in [
        ('https://reader.example.com', true),
        ('https://reader.example.com/', true),
        ('https://reader.example.com:8443', true),
        (null, false),
        ('', false),
        ('http://reader.example.com', false),
        ('reader.example.com', false),
        ('https://', false),
        ('https://reader.example.com/api', false),
        ('https://user@reader.example.com', false),
        ('https://reader.example.com?tenant=1', false),
        ('https://reader.example.com#top', false),
      ]) {
        final result = await check({
          'CONFIGURATION': 'Release-production',
          'DART_DEFINES': dartDefines([
            'PUBLIRA_TENANT_HOST=reader.example.com',
            if (url != null) 'PUBLIRA_BASE_URL=$url',
          ]),
        });

        expect(result.exitCode == 0, passes, reason: '$url');
        if (!passes) {
          expect(
            result.stderr,
            contains(
              'error: Production builds require '
              '--dart-define=PUBLIRA_BASE_URL=https://<host>',
            ),
          );
        }
      }
    });

    test('refuses a session in a production build', () async {
      for (final define in [
        'PUBLIRA_SESSION_TOKEN=token',
        'PUBLIRA_SESSION_TOKEN=',
        'PUBLIRA_SESSION_TOKEN',
      ]) {
        for (final configuration in [
          'Debug-production',
          'Release-production',
          'Profile-production',
        ]) {
          final result = await check({
            'CONFIGURATION': configuration,
            'DART_DEFINES': dartDefines([...productionDefines, define]),
          });

          expect(result.exitCode, isNot(0), reason: define);
          expect(
            result.stderr,
            contains('error: Production builds refuse PUBLIRA_SESSION_TOKEN'),
          );
        }
      }
    });

    test('leaves the development build free to use any tenant', () async {
      final result = await check({
        'DART_DEFINES': dartDefines(['PUBLIRA_TENANT_HOST=localhost']),
      });

      expect(result.exitCode, 0, reason: '${result.stderr}');
    });

    test('leaves a development build its session and local stack', () async {
      final result = await check({
        'CONFIGURATION': 'Debug-dev',
        'DART_DEFINES': dartDefines([
          'PUBLIRA_BASE_URL=http://127.0.0.1:8000',
          'PUBLIRA_SESSION_TOKEN=token',
        ]),
      });

      expect(result.exitCode, 0, reason: '${result.stderr}');
    });
  });
}
