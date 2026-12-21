// The `flutter build` command line a tenant build runs, composed from the app
// manifest it was generated from and the arguments the builder gave.

import 'dart:convert';
import 'dart:io';

import 'manifest.dart';

/// The `flutter build` subcommands that produce an app a store takes.
const buildTargets = {'apk', 'appbundle', 'ios', 'ipa'};

/// The targets whose build Xcode runs, which reads the generated
/// configuration from the default directory only.
const xcodeBuildTargets = {'ios', 'ipa'};

/// The flavor a build names none for: a tenant build is the one it publishes.
const defaultBuildFlavor = 'production';

/// The defines the command sets itself. The tenant host is the manifest's,
/// and the address comes from the environment variable of the same name.
const tenantHostDefine = 'PUBLIRA_TENANT_HOST';
const baseUrlDefine = 'PUBLIRA_BASE_URL';

/// The Google iOS client the manifest names, which the app compares with the
/// one the tenant answers before it offers Google sign-in on iOS.
const googleIosClientIdDefine = 'PUBLIRA_GOOGLE_IOS_CLIENT_ID';

/// The Publira release the checkout carries, which the app compares with the
/// releases the install says it serves.
const releaseDefine = 'PUBLIRA_RELEASE';

/// The define a screenshot build starts signed in with, which would sign
/// every reader of a tenant's app in as the account the token belongs to.
const sessionTokenDefine = 'PUBLIRA_SESSION_TOKEN';

/// What `scripts/build.dart` was asked to build.
class BuildRequest {
  const BuildRequest({
    required this.manifestPath,
    required this.target,
    required this.flutterArguments,
  });

  factory BuildRequest.parse(
    List<String> arguments,
    Map<String, String> environment,
  ) {
    final manifestPath = environment['PUBLIRA_MOBILE_MANIFEST'];
    final target = environment['PUBLIRA_MOBILE_BUILD_TARGET'];
    if (manifestPath == null || manifestPath.trim().isEmpty) {
      throw const BuildException([
        'Set PUBLIRA_MOBILE_MANIFEST to the app manifest path.',
      ]);
    }
    if (target == null || !buildTargets.contains(target)) {
      throw const BuildException([
        'Set PUBLIRA_MOBILE_BUILD_TARGET to apk, appbundle, ios, or ipa.',
      ]);
    }
    return BuildRequest(
      manifestPath: manifestPath,
      target: target,
      flutterArguments: arguments,
    );
  }

  final String manifestPath;
  final String target;
  final List<String> flutterArguments;

  /// The flavor the arguments name, else [defaultBuildFlavor].
  String get flavor =>
      _optionValues(flutterArguments, 'flavor').lastOrNull ??
      defaultBuildFlavor;
}

/// Thrown for a build that is refused before Flutter is started.
class BuildException implements Exception {
  const BuildException(this.problems);

  final List<String> problems;

  @override
  String toString() => problems.join('\n');
}

/// The arguments after `flutter` that build [request] for [manifest] from the
/// checkout of [release], with the address the app connects to read from
/// [environment] and every file given as `--dart-define-from-file` read
/// through [readDefineFile].
///
/// A production build is refused without the address, since the app's default
/// is a loopback stack no reader's device has. Every problem is reported at
/// once.
List<String> flutterBuildArguments(
  BuildRequest request,
  AppManifest manifest,
  Map<String, String> environment, {
  required String release,
  required String Function(String path) readDefineFile,
}) {
  final problems = <String>[];

  // Where each define was given, as the problems name it: Flutter adds the
  // entries of a define file to the same defines a `--dart-define` sets, so a
  // name refused on the command line is refused in a file as well.
  final given = <String, Set<String>>{};
  for (final define in _optionValues(request.flutterArguments, 'dart-define')) {
    final name = define.split('=').first;
    (given[name] ??= {}).add('--dart-define=$name');
  }
  for (final path in _optionValues(
    request.flutterArguments,
    'dart-define-from-file',
  )) {
    final Iterable<String> names;
    try {
      names = defineFileNames(readDefineFile(path));
    } on FileSystemException catch (error) {
      problems.add(
        '--dart-define-from-file=$path cannot be read: ${error.message}',
      );
      continue;
    } on FormatException catch (error) {
      problems.add(
        '--dart-define-from-file=$path cannot be parsed: ${error.message}',
      );
      continue;
    }
    for (final name in names) {
      (given[name] ??= {}).add('$name in $path');
    }
  }

  for (final name in [
    tenantHostDefine,
    baseUrlDefine,
    googleIosClientIdDefine,
    releaseDefine,
    sessionTokenDefine,
  ]) {
    for (final source in given[name] ?? const <String>{}) {
      problems.add(switch (name) {
        tenantHostDefine =>
          '$source is the manifest\'s tenant.host; leave it out',
        googleIosClientIdDefine =>
          '$source is the manifest\'s ios.googleSignInClientId; leave it out',
        releaseDefine => '$source is the checkout\'s release; leave it out',
        sessionTokenDefine =>
          '$source signs every reader in as one account; leave it out',
        _ => '$source is read from the environment; export $name instead',
      });
    }
  }

  final production = request.flavor == defaultBuildFlavor;
  final baseUrl = environment[baseUrlDefine] ?? '';
  if (baseUrl.isEmpty) {
    if (production) {
      problems.add(
        '$baseUrlDefine is required for a production build; export the '
        'origin the deployment serves the tenant site on',
      );
    }
  } else {
    // A release Android build refuses cleartext traffic, so a store build
    // reaching its API over http:// would fail only on the reader's device.
    // The app puts `/rpc` and `/images` on the origin alone, so anything
    // after it would be dropped without a word.
    final uri = Uri.tryParse(baseUrl);
    final schemes = production ? const ['https'] : const ['http', 'https'];
    if (uri == null ||
        uri.host.isEmpty ||
        !schemes.contains(uri.scheme) ||
        uri.userInfo.isNotEmpty ||
        (uri.path.isNotEmpty && uri.path != '/') ||
        uri.hasQuery ||
        uri.hasFragment) {
      problems.add(
        production
            ? '$baseUrlDefine must be an https:// origin for a production '
                  'build, not $baseUrl'
            : '$baseUrlDefine must be an http:// or https:// origin, '
                  'not $baseUrl',
      );
    }
  }
  if (problems.isNotEmpty) {
    throw BuildException(problems);
  }

  return [
    'build',
    request.target,
    if (_optionValues(request.flutterArguments, 'flavor').isEmpty) ...[
      '--flavor',
      defaultBuildFlavor,
    ],
    '--dart-define=$tenantHostDefine=${manifest.tenantHost}',
    if (release.isNotEmpty) '--dart-define=$releaseDefine=$release',
    if (baseUrl.isNotEmpty) '--dart-define=$baseUrlDefine=$baseUrl',
    if (manifest.iosGoogleSignInClientId case final clientId?)
      '--dart-define=$googleIosClientIdDefine=$clientId',
    ...request.flutterArguments,
  ];
}

/// The release the checkout at [repository] carries: the `version` of its
/// root `package.json`, which a release commit sets. Empty where there is
/// none to read.
String checkoutRelease(Directory repository) {
  final Object? manifest;
  try {
    manifest = jsonDecode(
      File('${repository.path}/package.json').readAsStringSync(),
    );
  } on FileSystemException {
    return '';
  } on FormatException {
    return '';
  }
  return switch (manifest) {
    {'version': final String version} => version.trim(),
    _ => '',
  };
}

/// The names the define file [contents] sets, read as Flutter reads a
/// `--dart-define-from-file`: a JSON object when it starts with `{`, else
/// `.env` lines of `NAME=value`.
///
/// A line Flutter would refuse to parse names nothing here, since Flutter
/// stops the build on it anyway.
Iterable<String> defineFileNames(String contents) {
  if (contents.trim().startsWith('{')) {
    final decoded = jsonDecode(contents);
    if (decoded is! Map<String, Object?>) {
      throw const FormatException('not a JSON object');
    }
    return decoded.keys;
  }
  return [
    for (final line in const LineSplitter().convert(contents))
      if (_envName.firstMatch(line) case final match?) match.group(1)!,
  ];
}

final _envName = RegExp(r'^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=');

/// Every value [arguments] give the option [name], written either as
/// `--name=value` or as `--name value`.
List<String> _optionValues(List<String> arguments, String name) {
  final values = <String>[];
  for (var i = 0; i < arguments.length; i++) {
    final argument = arguments[i];
    if (argument.startsWith('--$name=')) {
      values.add(argument.substring(name.length + 3));
    } else if (argument == '--$name' && i + 1 < arguments.length) {
      values.add(arguments[++i]);
    }
  }
  return values;
}
