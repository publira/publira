# emulators

What stands in for the outside services publira calls, one workspace package each. The [E2E stack](../e2e/README.md) runs each in a container of its own in place of the service, and nothing here is part of a release.

## Packages

- [`app-store/`](./app-store/README.md): the App Store
- [`apple-sign-in/`](./apple-sign-in/README.md): the keys Apple signs ID tokens with
- [`disposable-email-domains/`](./disposable-email-domains/README.md): a maintained list of disposable email domains
- [`google-play/`](./google-play/README.md): Google Play
- [`google-sign-in/`](./google-sign-in/README.md): the keys Google signs ID tokens with
- [`google-tag-gateway/`](./google-tag-gateway/README.md): Google's tag gateway
- [`microsoft-sign-in/`](./microsoft-sign-in/README.md): the keys Microsoft signs ID tokens with
- [`paidy/`](./paidy/README.md): Paidy, and a fake of Paidy Checkout
- [`payjp/`](./payjp/README.md): PAY.JP
- [`paypay/`](./paypay/README.md): PayPay
- [`stripe/`](./stripe/README.md): Stripe

A package stands in for one outside service, and a service is told apart by its API and by what publira trusts it with: the keys, credentials, or addresses it holds for that service alone. Neither the part it plays in publira nor the company behind it makes two services one, so the App Store and Sign in with Apple are two packages, and so are the App Store and Google Play. Two emulators that work alike share their implementation, never a process, a port, or a key.

What the emulators and their tests share is [`@publira/emulator-shared`](../packages/emulator-shared/README.md).

The system a tenant runs behind a webhook endpoint is not an outside service, so what stands in for it stays in [`e2e/scripts/webhook-receiver.ts`](../e2e/scripts/webhook-receiver.ts).

## How an emulator runs

`src/app.ts` is the emulator: its `createApp()` answers a [Hono](https://hono.dev/) application that holds its own state, so each call of it starts an emulator that has seen nothing. `src/server.ts` reads the variables and serves one on a port. The sign-in providers' emulators have no `src/app.ts`, since [`@publira/emulator-shared`](../packages/emulator-shared/README.md) holds the one application they share.

tsdown compiles `src/server.ts` into `dist/index.mjs`, which `start` runs. The process listens on `127.0.0.1`, on the port `PORT` names, and exits at startup when it is empty. `GET /readyz` answers `{"status":"ok"}` once it serves.

In the stack, each emulator is a service of [`e2e/compose.yaml`](../e2e/compose.yaml) named as its directory is, on the host's network, from an image of its own that [`infra/docker/node/Dockerfile`](../infra/docker/node/Dockerfile) builds. An image carries the compiled output and its runtime dependencies, so a change here reaches the stack when `pnpm up:e2e` builds the image again. `E2E_EMULATORS` in [`e2e/scripts/lib.sh`](../e2e/scripts/lib.sh) is the one table of the emulators and of their default ports. [Operating one emulator](../e2e/README.md#operating-one-emulator) is how to start, stop, and read one of a running stack, and each README above gives the commands that run one on its own, without Docker.

## Working rules

- An emulator answers the calls publira makes and the ones a spec makes, and nothing else.
- What it answers comes from the provider's documentation, not from how the code under test reads it: a misreading both sides share passes every spec.
- Import nothing but Node.js built-in modules, Hono, its Node.js adapter, and `@publira/emulator-shared`.
- Route, read a request, and answer it with Hono. A page is drawn with `hono/html`, which escapes what it quotes; the tests run the sources as they are, which JSX does not allow.
- An application starts from `standIn()`, which answers `/readyz`, and keeps its state inside `createApp()`.
- A signature is checked and a body is parsed from `c.req.text()`, the body as it was sent.
- Tests are `node --test` suites. `src/app.test.ts` calls the application without a port, and covers the behaviour specs rely on: signatures, refusals, and amounts. `src/server.test.ts` starts the process and calls it over HTTP, and covers what only the process shows: the origin it names in its answers, the files its variables name, a restart, and headers and bodies as they cross the wire.
- What the process imports at runtime is in `dependencies`: the image installs nothing else.
- A new emulator is a package here for one outside service, with a row of `E2E_EMULATORS` and a service of `e2e/compose.yaml` under the package's directory name. `pnpm test:e2e:lib` fails when the three differ.
