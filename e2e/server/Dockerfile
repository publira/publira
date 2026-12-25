# What `publira server` links in the E2E stack.
#
# The server links libvips for the installs that give it no image processing
# service. This stack gives it one, so nothing here is converted through the
# library; it only has to be there for the binary to start. `scripts/server.sh`
# runs the server binary built on the host inside this image.
#
# The binary is linked against the host's libvips and runs against this one,
# which works while the host's glibc is no newer than this image's: the Dev
# Container's Debian 13 and the `ubuntu-26.04` runners both qualify. Move the
# base image to a newer release when the runners move to one.
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd

# The libraries come from the `resolute` release pocket alone. That pocket is
# frozen at release: the index and the pool files it names never change
# afterwards, so the image resolves to the same bytes on every rebuild without
# a snapshot service in between. `resolute-updates` and `resolute-security`
# are deliberately absent, since they move and would give the libraries a
# second place to resolve from. The runtime packages depend on the base
# image's own libraries with lower bounds only, so the newer copies a rebuilt
# base image carries still satisfy them.
RUN printf '%s\n' \
      'Types: deb' \
      'URIs: http://archive.ubuntu.com/ubuntu' \
      'Suites: resolute' \
      'Components: main universe' \
      'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg' \
      > /etc/apt/sources.list.d/ubuntu.sources \
  && apt-get update \
  && apt-get install --yes --no-install-recommends \
      libvips42t64 \
  && rm -rf /var/lib/apt/lists/*

ENTRYPOINT ["/usr/local/bin/publira"]
