# Third-party marks: uploaded by the tenant, never committed

No third-party logo or mark — a service's logo, a store badge, a sign-in or payment provider's mark — is committed anywhere in this repository: not in code, not as a static file, and not in a fixture, a seed row, or a test asset, whichever directory it would sit in. Everything here is redistributed under the repository's license, and a mark is not ours to license: each owner hands its mark out under its own guidelines to the party that displays it, which is the tenant. A tenant administrator who has agreed to the owner's terms uploads the mark on the branding screen, and a screen draws the upload when there is one and the service's name as text when there is not.

A third-party SDK that renders the owner's official button is not used to show the mark either. It brings the mark in at runtime rather than from the repository, which takes the choice away from the tenant all the same, and it loads the owner's script and sends the reader's browser to the owner before the reader has chosen that provider. The button is one of ours, drawn with the tenant's upload or with the service's name as text, and a flow that needs the owner's SDK starts it from that button's handler.

No lint covers this: an image or a path in an SVG does not say whose mark it is.
