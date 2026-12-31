# emulators

The processes that stand in for the outside services publira calls, one workspace package each. The [E2E stack](../e2e/README.md) runs them in place of the services, and nothing here is part of a release.

## Packages

- [`google-tag-gateway/`](./google-tag-gateway/README.md): Google's tag gateway
- [`paidy/`](./paidy/README.md): Paidy, and a fake of Paidy Checkout
- [`payjp/`](./payjp/README.md): PAY.JP
- [`paypay/`](./paypay/README.md): PayPay
- [`sign-in-provider/`](./sign-in-provider/README.md): Apple's, Google's, and Microsoft's signing keys, and a disposable-domain list
- [`stores/`](./stores/README.md): the App Store and Google Play
- [`stripe/`](./stripe/README.md): Stripe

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
- A new emulator is a package here and a row of `E2E_STAND_INS`, under the package's directory name.
