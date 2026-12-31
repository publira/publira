# emulators

The processes that stand in for the outside services publira calls, one workspace package each. The [E2E stack](../e2e/README.md) runs them in place of the services, and nothing here is part of a release.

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

Node.js runs `src/server.ts` as it is, without a build. The process listens on `127.0.0.1`, on the port its `PUBLIRA_E2E_*_PORT` variable names, and exits at startup when the variable is unset. `GET /readyz` answers `{"status":"ok"}` once it serves.

`E2E_STAND_INS` in [`e2e/scripts/lib.sh`](../e2e/scripts/lib.sh) is the one table of the emulators the stack starts and of their default ports. Each README below gives the command that starts one on its own. With a stack running, `bash e2e/scripts/stand-in.sh <name> <start|start-wait|stop>` operates one on the stack's ports.

## Working rules

- An emulator answers the calls publira makes and the ones a spec makes, and nothing else.
- What it answers comes from the provider's documentation, not from how the code under test reads it: a misreading both sides share passes every spec.
- Import nothing but Node.js built-in modules and `@publira/emulator-shared`.
- Tests are `node --test` suites, named `*.test.ts`, which start the process and call it over HTTP. They cover the behaviour specs rely on: signatures, refusals, and amounts.
- A new emulator is a package here for one outside service, and a row of `E2E_STAND_INS` under the package's directory name.
