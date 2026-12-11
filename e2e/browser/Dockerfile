# The browser that renders the screenshot baseline.
#
# Two screenshots of one screen compare only when the same font files, the same
# FreeType, and the same Chromium rasterized them, so the browser a baseline
# comes out of is pinned here instead of being whatever the machine taking it
# happens to have. `e2e/playwright.config.ts` points only the screenshot
# projects at it; every other project keeps using the Playwright Chromium
# installed on the host.
#
# The version has to match `@playwright/test` in `e2e/package.json` exactly:
# `browserType.connect()` refuses a server built from a different release.
FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5

# The font stacks the apps ship end in the Noto CJK faces a Linux desktop
# carries, and the base image has none of them, so text would fall through to
# whatever fontconfig calls `serif` and `sans-serif` — a different face on
# every distribution. Installing them is what makes a stack resolve to the same
# face on the machine that took the baseline and on the runner comparing
# against it.
#
# Which is only true while the face is the same one, so the version is pinned
# and the source is the `noble` release pocket alone. That pocket is frozen at
# release: the index and the pool files it names never change afterwards, so
# the pin resolves to the same bytes on every rebuild without a snapshot
# service in between. `noble-updates` is deliberately absent, since it does
# move and would give the pin a second place to resolve from. Moving the
# version means retaking every baseline in the same commit.
RUN printf '%s\n' \
      'Types: deb' \
      'URIs: http://archive.ubuntu.com/ubuntu' \
      'Suites: noble' \
      'Components: main universe' \
      'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg' \
      > /etc/apt/sources.list.d/ubuntu.sources \
  && apt-get update \
  && apt-get install --yes --no-install-recommends \
      fonts-noto-cjk=1:20230817+repack1-3 \
  && rm -rf /var/lib/apt/lists/*

# `run-server` is a command of the `playwright` CLI, and the image ships the
# browsers without the package that drives them. It is installed at build time
# rather than fetched by `npx` when the container starts, which keeps the
# server off the network, and each registry tarball is checked against the
# integrity recorded with its version below before anything in it is unpacked,
# so a tarball replaced after its version was chosen fails the build instead of
# running. `playwright` requires the `playwright-core` of its own release and
# nothing else, so the two are laid out as the node_modules tree npm would
# have made of them. The `# renovate:` lines are what moves each
# `<version>@<integrity>` pin, on the branch that moves the image above.
# renovate: datasource=npm depName=playwright
ARG PLAYWRIGHT=1.65.2@sha512-Bfg9lfUnqknFzjWrvz2GMckl656TWYwDHiR+T8MQK1V+Sp1D+ODuxpcsnMQ31BYH+LBiKs6kXRMInesqO8F41w==
# renovate: datasource=npm depName=playwright-core
ARG PLAYWRIGHT_CORE=1.65.2@sha512-aHu9F46Mx5ha9iiB+VLZMUUtex3PBw4am9MHptc0IXaJhz++6YXsH96eEyThwCwMkIUiB8TdZcwXqnb3xKDzmA==

# fetch <package> <version>@<integrity> downloads the package's registry
# tarball, checks it, and unpacks it into /opt/playwright/node_modules.
RUN set -eu; \
  if [ "${PLAYWRIGHT%%@*}" != "${PLAYWRIGHT_CORE%%@*}" ]; then \
    echo "ERROR: playwright ${PLAYWRIGHT%%@*} needs playwright-core ${PLAYWRIGHT%%@*}, not ${PLAYWRIGHT_CORE%%@*}" >&2; \
    exit 1; \
  fi; \
  fetch() { \
    version="${2%%@*}"; \
    sha512="$(printf '%s' "${2#*@sha512-}" | base64 -d | od -An -vtx1 | tr -d ' \n')"; \
    curl -fsSL --retry 5 -o /tmp/package.tgz \
      "https://registry.npmjs.org/$1/-/$1-${version}.tgz"; \
    echo "${sha512}  /tmp/package.tgz" | sha512sum -c -; \
    mkdir -p "/opt/playwright/node_modules/$1"; \
    tar -xzf /tmp/package.tgz -C "/opt/playwright/node_modules/$1" --strip-components=1 --no-same-owner; \
    rm /tmp/package.tgz; \
  }; \
  fetch playwright "${PLAYWRIGHT}"; \
  fetch playwright-core "${PLAYWRIGHT_CORE}"; \
  node /opt/playwright/node_modules/playwright/cli.js --version

# A connected client opens its own contexts; the server itself only has to be
# reachable. Port and host come from the compose command.
ENTRYPOINT ["node", "/opt/playwright/node_modules/playwright/cli.js", "run-server"]
