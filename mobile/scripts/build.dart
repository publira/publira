// Builds the app a tenant publishes: checks the app manifest, generates the
// build configuration from it, and runs `flutter build` with the tenant host
// the manifest names.
//
// Set PUBLIRA_MOBILE_MANIFEST and PUBLIRA_MOBILE_BUILD_TARGET, then run
// pnpm build:mobile [flutter build arguments].
//
// The flavor is production unless the arguments name another. A production
// build reads the origin it connects to from $PUBLIRA_BASE_URL, and signs
// with the keys the environment names. The build fails when it changed the
// working tree.

import 'dart:io';

import 'app_manifest/flutter_build.dart';
import 'app_manifest/generate.dart';
import 'app_manifest/generated_files.dart';
import 'app_manifest/manifest.dart';
import 'app_manifest/signing.dart';
import 'app_manifest/working_tree.dart';

Future<void> main(List<String> arguments) async {
  final mobileDirectory = File.fromUri(Platform.script).parent.parent;
  if (Platform.isLinux) {
    final attach = await Process.start(
      'bash',
      ['scripts/android-install.sh', '--attach'],
      workingDirectory: mobileDirectory.path,
      mode: ProcessStartMode.inheritStdio,
    );
    final code = await attach.exitCode;
    if (code != 0) {
      exit(code);
    }
  }

  // pnpm runs from the package root, while manifest and keystore paths are
  // relative to the caller's directory.
  if (Platform.environment['INIT_CWD'] case final callerDirectory?) {
    Directory.current = callerDirectory;
  }

  final BuildRequest request;
  try {
    request = BuildRequest.parse(arguments, Platform.environment);
  } on BuildException catch (error) {
    stderr.writeln(error);
    exit(2);
  }
  final manifestFile = File(request.manifestPath);
  final directory = generatedDirectory(mobileDirectory, Platform.environment);

  final List<String> flutterArguments;
  final String? developmentTeam;
  try {
    final manifest = await AppManifest.load(manifestFile);
    if (xcodeBuildTargets.contains(request.target) &&
        directory.absolute.path !=
            defaultGeneratedDirectory(mobileDirectory).absolute.path) {
      throw BuildException([
        'Xcode reads the build configuration from .generated/ only; unset '
            '$generatedDirectoryVariable for an ${request.target} build',
      ]);
    }
    flutterArguments = flutterBuildArguments(
      request,
      manifest,
      Platform.environment,
      release: checkoutRelease(mobileDirectory.parent),
      // Flutter runs in mobile/, so that is where it reads a relative path.
      readDefineFile: (path) => File(
        File(path).isAbsolute ? path : '${mobileDirectory.path}/$path',
      ).readAsStringSync(),
    );
    developmentTeam = iosDevelopmentTeam(Platform.environment);
  } on AppManifestException catch (error) {
    stderr.writeln(error);
    exit(1);
  } on BuildException catch (error) {
    stderr.writeln(error);
    exit(1);
  } on SigningException catch (error) {
    stderr.writeln(error);
    exit(1);
  }

  final before = await WorkingTreeSnapshot.take(mobileDirectory);
  await generateBuildConfiguration(
    manifestFile,
    directory,
    iosDevelopmentTeam: developmentTeam,
  );
  stdout.writeln('flutter ${flutterArguments.join(' ')}');
  final flutter = await Process.start(
    'flutter',
    flutterArguments,
    workingDirectory: mobileDirectory.path,
    // Gradle reads a relative keystore path from mobile/; the one given here
    // was named from where pnpm was invoked, as the manifest was.
    environment: {
      if (Platform.environment[androidKeystoreVariable] case final keystore?
          when keystore.isNotEmpty)
        androidKeystoreVariable: File(keystore).absolute.path,
    },
    mode: ProcessStartMode.inheritStdio,
  );
  final code = await flutter.exitCode;
  if (code != 0) {
    exit(code);
  }

  // Tenant identity lives in ignored, generated files only; a build that
  // leaves a change to a tracked file behind would be committed by whoever
  // builds next.
  final after = await WorkingTreeSnapshot.take(mobileDirectory);
  if (before == null || after == null) {
    return;
  }
  final changed = after.changedSince(before);
  if (changed.isNotEmpty) {
    stderr.writeln('the build changed files Git tracks or does not ignore:');
    for (final entry in changed) {
      stderr.writeln('  $entry');
    }
    exit(1);
  }
}
