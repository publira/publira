# @publira/emulator-shared

What the [emulators](../../emulators/README.md) and their unit tests share. It is not a process of its own.

- `@publira/emulator-shared/stand-in`: reading a request, answering one, drawing a page, and posting a notification to a tenant's storefront the way a provider would
- `@publira/emulator-shared/testing`: `startEmulator()` starts an emulator's process on a free port for a test file, `callText()` and `callJSON()` call it, and `startStorefront()` receives the notifications it sends, answering them as the test says
