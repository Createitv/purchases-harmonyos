# Contributing

This is an unofficial community preview. Keep native code in `purchases/`, bridge code in `server/`, and runnable examples in `example/`.

Run `npm ci` and `npm test`; use `npm run build:example` on a DevEco machine to validate the packaged HAR in a consumer app. Add behavioral tests for purchase ownership, receipt verification, delivery ordering and lifecycle changes. Never replace real provider verification with client claims or put provider secrets in the client.

Before proposing official RevenueCat support, discuss the external-provider contract with their SDK team. Do not describe an unaccepted community contribution as an official SDK. Record actual sandbox/device results separately from automated and compile results.

No Co-Authored-By trailers in commit messages. Do not commit certificates with private keys, customer receipts, session tokens, signing profiles or generated database files. Tests generate their own temporary keys.
