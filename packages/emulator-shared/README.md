# @publira/emulator-shared

What the [emulators](../../emulators/README.md) and their unit tests share. It is not a process of its own.

- `@publira/emulator-shared/stand-in`: `standIn()` is the [Hono](https://hono.dev/) application an emulator adds its calls to, and the rest checks what a request carries, draws a page, and posts a notification to a tenant's storefront the way a provider would
- `@publira/emulator-shared/jws`: signing a compact JWS as a service does, and verifying the token of a request
- `@publira/emulator-shared/signing-key`: `signingKeyFromEnv()` reads the RSA key an emulator signs with from the file a variable names, making it on the first start, and `signingKeyOf()` takes a key a test made
- `@publira/emulator-shared/sign-in`: `createSignInApp()` is the application of a sign-in provider's emulator, and `serveSignInProvider()` its process, given the variables of its port and its key
- `@publira/emulator-shared/testing`: `callsThrough()` calls an emulator's application without a port, `startEmulator()` starts an emulator's process on a free port for a test file, which `callText()` and `callJSON()` call, `signJWT()` and `verifiedJWS()` sign what it is sent and verify what it signed, and `startStorefront()` receives the notifications it sends, answering them as the test says
- `@publira/emulator-shared/sign-in-testing`: `testSignInProvider()` registers the tests the process of every sign-in provider's emulator has to pass
