#!/usr/bin/env bash
# Where the Android SDK and the emulator live in the Dev Container, the image
# they boot, and the JDK that builds the app, shared by the scripts that install
# and boot the emulator here and in CI.
# shellcheck shell=bash disable=SC2034 # read by the scripts that source this file

# Flutter looks here on Linux when neither ANDROID_HOME nor its own config names
# an SDK, so an install in this place needs no `flutter config`.
ANDROID_HOME="${ANDROID_HOME:-${HOME}/Android/Sdk}"
export ANDROID_HOME

# The Amazon Corretto release that builds the app, installed by
# android-install.sh here and by actions/setup-java in CI. Corretto stands in
# for Temurin, whose publisher took its API offline over a security incident
# (adoptium/infrastructure#4634); an API that answers again is no reason to go
# back before Adoptium has published that its builds are cleared.
#
# The first field is the Java major, which the repository's name fixes, and the
# last two are Corretto's own, which semver has no place for.
# renovate: datasource=github-releases depName=corretto/corretto-25 versioning=regex:^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)\.(?<build>\d+)\.(?<revision>\d+)$
readonly ANDROID_JDK_VERSION='25.0.5.1.2'

# The image `Test / Mobile E2E` boots, which android-packages.sh hands to the
# emulator runner in ci.yml.
readonly ANDROID_SYSTEM_IMAGE='system-images;android-34;default;x86_64'
# The hardware profile the AVD is created with. The default is the phone
# `pnpm screenshot:mobile` photographs as when it falls back to a browser, so
# both paths draw the same screen size; a tablet profile such as pixel_tablet,
# under an AVD name of its own, is how the app is tried at a tablet's width.
ANDROID_DEVICE_PROFILE="${PUBLIRA_MOBILE_AVD_DEVICE:-pixel_7}"
ANDROID_AVD_NAME="${PUBLIRA_MOBILE_AVD_NAME:-publira-pixel-7}"

android_log() {
  printf 'android: %s\n' "$*"
}

android_die() {
  printf 'android: %s\n' "$*" >&2
  exit 1
}
