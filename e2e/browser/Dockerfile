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
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199

# The font stacks the apps ship end in the Noto CJK faces a Linux desktop
# carries, and the base image has none of them, so text would fall through to
# whatever fontconfig calls `serif` and `sans-serif` — a different face on
# every distribution. Installing them is what makes a stack resolve to the same
# face on the machine that took the baseline and on the runner comparing
# against it.
#
# Which is only true while the face is the same one, so `fonts/fetch.sh` pins
# the package by its SHA-256. It is installed from the file rather than through
# apt, which would fetch the archive's index first; the package depends on
# nothing. The mount is writable so that the script can download into it when
# the build context does not carry the package, and what it writes there is
# discarded with the mount.
RUN --mount=type=bind,source=fonts,target=/tmp/fonts,rw \
  /tmp/fonts/fetch.sh \
  && dpkg --install /tmp/fonts/fonts-noto-cjk.deb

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
ARG PLAYWRIGHT=1.66.1@sha512-dc9JMi1mUPTn0lNKkxLZQBFbFV3pU2xJjjCKx6mNi20ipII36WjWGsf+Yh/J7HrL5dxl4QtR3G892K/FLabMPw==
# renovate: datasource=npm depName=playwright-core
ARG PLAYWRIGHT_CORE=1.66.1@sha512-lP5efAl+gYWinAxY57w9Nmrx84KG5xTxwNkMp+wygEFVXHLLjSIoVqRqW0DgJlLcTdr4qOKjyiyMb3tLHxJBAg==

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
