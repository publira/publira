# @publira/emulator-shared

What the [emulators](../../emulators/README.md) and their unit tests share. It is not a process of its own.

- `@publira/emulator-shared/stand-in`: reading a request, answering one, drawing a page, and posting a notification to a tenant's storefront the way a provider would
- `@publira/emulator-shared/jws`: signing a compact JWS as a service does, and verifying the token of a request
- `@publira/emulator-shared/signing-key`: `signingKeyFromEnv()` reads the RSA key an emulator signs with from the file a variable names, making it on the first start
- `@publira/emulator-shared/sign-in`: `serveSignInProvider()` is the process of a sign-in provider's emulator, given the variables of its port and its key
- `@publira/emulator-shared/testing`: `startEmulator()` starts an emulator's process on a free port for a test file, `callText()` and `callJSON()` call it, `signJWT()` and `verifiedJWS()` sign what it is sent and verify what it signed, and `startStorefront()` receives the notifications it sends, answering them as the test says
- `@publira/emulator-shared/sign-in-testing`: `testSignInProvider()` registers the tests every sign-in provider's emulator has to pass
