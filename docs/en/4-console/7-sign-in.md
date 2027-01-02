---
title: Sign-in with Apple, Google, and Microsoft
description: Let readers sign in to the site and the app with an Apple, Google, or Microsoft account, and staff to the console with Google or Microsoft, and create what each provider needs for it.
published: 2026-10-06
updated: 2027-01-02
---

Readers sign in to a tenant's site with an email address and a password. **Integrations** › **Sign-in** adds up to three buttons beside that form, **Continue with Apple**, **Continue with Google**, and **Continue with Microsoft**, so a reader can sign up and sign in with an account they already have. This page takes a Tenant admin through each provider for the site, and says what readers see once they are on. You can turn on any of them without the others. The app shares the same setup; what only the app needs is on [In-app purchase and sign-in](../5-mobile-app/5-purchases-and-sign-in.md#sign-in-with-apple-google-and-microsoft).

The Google and Microsoft setup also lets the tenant's staff sign in to the console, as [Signing in to the console](#signing-in-to-the-console) describes.

Only a Tenant admin sees **Sign-in**. Every save is recorded in **Audit logs**, as **Sign-in providers updated** for what readers use, as **Console sign-in providers updated** for the clients only the console uses, as **Multi-factor authentication for the console left to Google and Microsoft** or **Multi-factor authentication for the console no longer left to Google and Microsoft** for whether a sign-in through those clients is asked for a second factor, and as **Password sign-in to the console turned off** or **Password sign-in to the console turned on** for whether the console takes a password.

## Before you start

- **The site is served on its own domain, over HTTPS.** The providers send a reader back only to an HTTPS address registered with them, and that address is on the domain of the tenant's public site, not on the console host.
- **For Apple, a membership of the Apple Developer Program**, under the organisation the reader should see they are signing in to. The same membership the app is published under, if the tenant has an app.
- **For Google, a Google Cloud project**, again owned by the publisher. A Firebase project created for [push notifications](../5-mobile-app/3-push-notifications.md) is a Google Cloud project and can be used.
- **For Microsoft, a Microsoft Entra directory** the publisher owns, and an account in it that may register applications.
- **If the tenant has an app**, fill in **Integrations** › **App links** first, as [App links](../5-mobile-app/4-app-links.md) describes. Sign in with Apple trusts the apps named there.

Open **Integrations** › **Sign-in** and keep it open: each provider's section shows a **Callback URL** with a button to copy it, which you register with the provider in the steps below. It is built on the site's domain:

| Provider | Callback URL                                             |
| -------- | -------------------------------------------------------- |
| Apple    | `https://comics.example.com/api/v1/auth/apple/callback`  |
| Google   | `https://comics.example.com/api/v1/auth/google/callback` |

The Apple section shows a second address, the **Android app callback URL**, which only the Android app uses.

If the operator later moves the tenant to another domain, these addresses move with it, and the new ones have to be registered with each provider, as [Tenants](../3-operations/2-tenants.md) notes.

## Sign in with Apple

Everything on Apple's side is created in the Apple Developer account, under **Certificates, Identifiers & Profiles**.

### What to create in the Apple Developer account

1. **An App ID with Sign in with Apple.** Under **Identifiers**, open the App ID of the tenant's iOS app, or register one if the tenant has no app, and turn on the **Sign in with Apple** capability. The other two identifiers are grouped under this one, which Apple calls the primary App ID.
2. **A Services ID.** Under **Identifiers**, register a Services ID, with a description readers may see, such as the site's name, and an identifier such as `com.example.comics.web`. Turn on **Sign in with Apple** for it and choose **Configure**:
   - **Primary App ID**: the App ID of step 1.
   - **Domains and Subdomains**: the site's domain alone, such as `comics.example.com`.
   - **Return URLs**: the Apple **Callback URL** from the console. If the tenant has an Android app, add the **Android app callback URL** here as well.
3. **A key.** Under **Keys**, register a key with **Sign in with Apple** turned on, configured with the same primary App ID. Download the `.p8` file it offers. Apple offers it once, so keep it somewhere safe; a lost key is replaced by registering a new one. The **Key ID** is shown beside the key.
4. **The Team ID**, shown in the account's membership details.

### Entering it in the console

In the **Apple** section of **Integrations** › **Sign-in**:

- **Services ID**: the identifier of the Services ID, such as `com.example.comics.web`. The site shows the Apple button only when this is filled in. Leave it empty only when the iOS app alone is to offer Apple.
- **Team ID** and **Key ID**: the ten-character IDs of step 4 and step 3.
- **Private key (.p8)**: choose the downloaded file, or paste its contents.
- **iOS bundle ID** is not entered here: it shows the iOS app named under **App links**.

Turn on **Offer Sign in with Apple** and choose **Save the sign-in providers**.

![The Apple section once saved: Offered, Where readers see its button for the site, the iOS app, and the Android app, the Callback URL and the Android app callback URL with buttons to copy them, the Email sender with a button to copy it, Offer Sign in with Apple, Services ID, Team ID, Key ID, the stored private key, covered over in this picture, with Replace and Remove, and the iOS bundle ID named under App links.](./sign-in-apple.png)

The key cannot be read back: on a later visit the console shows only that one is stored. **Replace** swaps it for a new one, and **Remove** deletes it when you save.

## Sign in with Google

Everything on Google's side is created in the Google Cloud console, in the publisher's project, under **Google Auth Platform**.

### What to create in the Google Cloud console

1. **The consent screen.** Under **Branding**, enter the name readers see when they choose an account, a support email, and the site's domain under **Authorized domains**. Under **Audience**, choose **External**, so any Google account can sign in, and publish the app to production. Until it is published, only the test users listed there can sign in. Publira asks Google only for a reader's identity, email address, and name, which Google classes as non-sensitive, so publishing does not wait for a review of them.
2. **A Web application client.** Under **Clients**, create an OAuth client of type **Web application**, and add the Google **Callback URL** from the console under **Authorized redirect URIs**. Nothing goes under **Authorized JavaScript origins**.

Google shows a client secret for the new client. Publira does not use it, and the console has nowhere to enter it.

### Entering it in the console

In the **Google** section of **Integrations** › **Sign-in**:

- **Web client ID**: the client ID of the Web application client, ending in `.apps.googleusercontent.com`. The site shows the Google button only when this is filled in, and the Android app signs in with the same client.
- **iOS client ID**: the client ID of an iOS client, which only the iOS app uses. Leave it empty if the tenant has no iOS app.

Turn on **Offer Sign in with Google** and choose **Save the sign-in providers**.

![The Google section once saved: Offered, Where readers see its button, the Callback URL with a button to copy it, Offer Sign in with Google, Web client ID, and iOS client ID.](./sign-in-google.png)

## Sign in with Microsoft

Everything on Microsoft's side is created in the Microsoft Entra admin center, in the publisher's directory, under **Entra ID** › **App registrations**.

### What to create in the Microsoft Entra admin center

1. **An app registration.** Choose **New registration** and enter the name readers see when they sign in. Under **Supported account types**, choose who can sign in: **Any Entra ID Tenant + Personal Microsoft accounts** takes any Microsoft account. The site sends every reader to the sign-in page Microsoft keeps for all accounts, which refuses a registration made for a single directory or for personal accounts only. Choose **Register**. The **Application (client) ID** is then on the registration's **Overview**.
2. **The callback URL.** Under **Authentication**, choose **Add Redirect URI**, then **Web**, and enter the Microsoft **Callback URL** from the console. Then, under **Implicit grant and hybrid flows**, select **ID tokens (used for implicit and hybrid flows)**. Without it, Microsoft answers every sign-in on the site with an error. If the tenant has an app, also choose **Add Redirect URI**, then **Mobile and desktop applications**, and enter each address the console shows under **App redirect URIs** as a custom redirect URI. The console shows one for each app named under **App links**, and [Microsoft on iOS and Android](../5-mobile-app/5-purchases-and-sign-in.md#microsoft-on-ios-and-android) says what they are for.
3. **The claims that confirm an email address.** Under **Manifest**, name `email` and `xms_edov` in the `idToken` list of `optionalClaims`, and save:

   ```json
   "optionalClaims": {
     "idToken": [{ "name": "email" }, { "name": "xms_edov" }]
   }
   ```

   `xms_edov` is how Microsoft says that the owner of the address's domain has been verified. Without it, a Microsoft account can carry an address nobody checked, so the site does not create an account from it or sign it in to the account that has the address.

### Entering it in the console

In the **Microsoft** section of **Integrations** › **Sign-in**:

- **Application (client) ID**: the ID of step 1.
- **Client secret** is optional, and signing readers in does not use it. Leave it empty unless you want to keep one here. A stored secret cannot be read back: the console shows only a mask, with **Change** and **Remove**.

Turn on **Offer Sign in with Microsoft** and choose **Save the sign-in providers**.

![The Microsoft section once saved: Offered, Where readers see its button for the site, the iOS app, and the Android app, the Callback URL with a button to copy it, App redirect URIs with the iOS app's address and a button to copy it, Offer Sign in with Microsoft, Application (client) ID, and an empty Client secret.](./sign-in-microsoft.png)

## Checking that it works

Each provider's section shows its state:

| State | Meaning |
| --- | --- |
| **Offered** | On and complete: readers can sign in with it |
| **Incomplete** | On, but something it needs is missing, so readers are not offered it |
| **Off** | Saved, but turned off |
| **Not set** | Nothing is saved for it |

An **Offered** provider also lists, under **Where readers see its button**, each place a reader can meet it: **Site**, **iOS app**, and **Android app**. Each says **Shown**, or what that place still needs before it shows the button:

|  | Apple | Google | Microsoft |
| --- | --- | --- | --- |
| Site | A **Services ID** | A **Web client ID** | An **Application (client) ID** |
| iOS app | The iOS app named under **App links** | An **iOS client ID**, and Apple shown in the iOS app, since the app offers Google only beside Apple | An **Application (client) ID**, and Apple shown in the iOS app, since the app offers Microsoft only beside Apple |
| Android app | A **Services ID**, and the Android app named under **App links** | A **Web client ID** | An **Application (client) ID** |

A provider can therefore be **Offered** and still say the site does not show it: Apple without a **Services ID**, or Google without a **Web client ID**, is set up for the apps alone. **Shown** for an app means the setup covers it; the app itself also has to be built for it, as the [app's page](../5-mobile-app/5-purchases-and-sign-in.md#sign-in-with-apple-google-and-microsoft) describes. Google in the iOS app depends on the build more than the rest, since the app shows it only when built with the same **iOS client ID**, so that row says **Shown in an iOS app built with this iOS client ID** instead.

The site picks up a change moments after it is saved. Open the site's sign-in page in a private window, choose the provider's button, and sign in. A provider that sends you back to an error page of its own usually has an address that does not match: compare the address it reports with the **Callback URL**, or in the app with Microsoft's **App redirect URIs**, character for character.

## What readers see

The site's **Sign in** and sign-up pages show **Continue with Apple**, **Continue with Google**, and **Continue with Microsoft**, those of them that are offered, below the email form, separated by **or**. A reader signing up this way does not choose a password and does not confirm their email address: the provider has already confirmed it. If the site asks readers to agree to its terms of service or privacy policy, a first sign-in stops on **Finish signing up** for them to agree before the account is created.

The site's **Sign in** page also offers **Sign in with a passkey** beside them, in every browser that can use a passkey, and needs nothing set up under **Sign-in** for it. A reader who holds a passkey for the site signs in with it alone, without typing an email address or a password: they choose the button, or pick the passkey where the browser offers it in the email field's suggestions. A passkey made for the tenant's console is a different one and does not sign in to the site. If the reader closes the prompt, or the site does not accept the passkey, the page says so and the email form stays as it was. A reader whose account is suspended, or whose email address was never confirmed, cannot sign in with a passkey either.

The app shows the same buttons, on each phone where the setup covers it, as the [app's page](../5-mobile-app/5-purchases-and-sign-in.md#sign-in-with-apple-google-and-microsoft) describes, and **Sign in with a passkey** where the app is the one named under **App links**, as [Sign in with a passkey](../5-mobile-app/5-purchases-and-sign-in.md#sign-in-with-a-passkey) there describes. An account works in both: a reader who signed up on the site with Apple signs in to the app with Apple, a passkey added on the site signs in to the app, and the other way round.

### An existing account and a provider sign-in

An Apple, Google, or Microsoft account is linked to one reader's account on the tenant. Which one is decided the first time the reader uses it:

- **The reader already has an account with the same email address.** The provider account is linked to it, and the reader is signed in to their existing account, with their purchases and history. There is no confirmation step: the provider has confirmed the address, which is the same proof the site's own confirmation mail asks for.
- **The reader has an account with that address, but never confirmed it.** The provider account takes it over: the account is linked, its address counts as confirmed, and the password it was created with is removed. Whoever created it without being able to confirm the address loses it to the address's owner.
- **No account has the address.** A new account is created, with the address the provider gave and no password.

A reader who chose **Hide My Email** with Apple gives the site an address at `privaterelay.appleid.com` instead of their own. It matches no existing account, so it creates a new one, and so does a Google or Microsoft account under another address than the reader's account. A reader who already has an account and wants to keep it signs in with their email address and links the provider account to it from **Linked accounts**, as described below.

A Microsoft account whose address Microsoft does not confirm, or that carries none, cannot sign in this way the first time: the site says **This account cannot sign in here. Sign in with your email address instead.** A reader who has an account on the site links it from **Linked accounts** instead, and signs in with it from then on.

The tenant's refused email addresses under **Settings** do not apply to these sign-ins, since the provider supplies the address. A reader whose account is suspended cannot sign in with a provider either.

### What a reader can manage

Under **Settings** › **Security** on the site, and from the app's account screen, **Linked accounts** lists the provider accounts the reader can sign in with, each with **Unlink**, and offers **Link** for each provider the site or the app offers that the account has none of yet. **Link** sends the reader to sign in with that provider and links the account they sign in to, whatever address it carries, so a **Hide My Email** address links as well as the reader's own. From then on, signing in with it opens the same account, on the site and in the app.

A link is refused, with the reason on the screen, when the provider account already signs in to another account on the site, which has to unlink it first, and when the reader's account already has an account of that provider linked, which they unlink before linking another.

The same screen on the site lists the reader's **Passkeys**, each with when it was added and when it last signed them in, and **Remove**. **Add a passkey** asks the browser for a new one, kept by the device's screen lock, a password manager, or a security key, and then for a name to tell it apart by, which the reader may skip. From then on, **Sign in with a passkey** signs them in with it. The section is there in every browser that can use a passkey, whatever is set up under **Sign-in**, and a reader can hold up to 20 passkeys. **Passkeys** on the app's account screen lists the same passkeys, adds one, and renames and removes each.

On the site and in the app, **Add a passkey**, **Remove**, and **Unlink** each open a dialog that asks for the reader's **Current password** before anything changes, so a session left signed in on a shared computer or an unlocked phone cannot add a way into the account or take one away. A wrong password is refused in the dialog, and counts against the same limits as the password typed to change the email address. Each passkey added or removed, and each account unlinked, is also reported by email to the account's address, with a link back to **Security**.

An account created through a provider has no password. The same screen offers **Set a password**, which mails a link to set one, after which the reader can sign in with their email address as well. Until then:

- The account keeps one way to sign in: its last linked account cannot be unlinked while it holds no passkey, and its last passkey cannot be removed while it has no linked account.
- Deleting the account and changing the email address are confirmed by signing in with a linked provider again, through **Confirm with Apple**, **Confirm with Google**, or **Confirm with Microsoft**, or with one of the reader's passkeys, through **Confirm with a passkey**, in place of the password, on the site and in the app alike.
- Adding or removing a passkey and unlinking an account are confirmed the same way, in their dialogs, on the site and in the app. Adding a passkey with one the reader already holds asks the browser for that one first, and adding one on the site after signing in with a provider again brings the reader back to **Security**, where **Create the passkey** finishes it.

### Mail to a Hide My Email address

Apple forwards mail sent to a `privaterelay.appleid.com` address only from senders the publisher has registered with it. Mail from any other sender, the site's own password reset mail included, never reaches the reader.

The **Apple** section of **Integrations** › **Sign-in** shows the address the tenant's mail is sent from as **Email sender**, with a button to copy it: the **Sender email address** under **Integrations** › **Email** while the tenant sends through its own server, and the platform's sending address otherwise. Register it in the Apple Developer account, under **Certificates, Identifiers & Profiles** › **Services** › **Sign in with Apple for Email Communication**. Apple also checks that the sending domain passes SPF, as described there. If the sender changes later, because the tenant starts or stops sending through its own server or changes its address, register the new one as well.

## Turning a provider off

Turning **Offer Sign in with Apple**, **Offer Sign in with Google**, or **Offer Sign in with Microsoft** off removes its button wherever it is shown, and keeps everything saved for it, so it can be turned on again as it was. The readers' links stay as well. The button for Google or Microsoft leaves the console's sign-in screen too, unless the console has [a client of its own](#registering-clients-for-the-console-alone). While [password sign-in to the console is off](#turning-password-sign-in-off), the last provider the console signs in with cannot be turned off.

A reader who has a password goes on signing in with their email address. A reader who signed up with the provider has none, and cannot sign in until they set one: **Forgot your password?** on the sign-in page mails them a link. Tell such readers before you turn a provider off, for instance with an announcement. A reader with a Hide My Email address receives that mail only if the sender is registered with Apple, as described above.

## Signing in to the console

The tenant's staff can sign in to the console with Google and Microsoft, as well as with a password. **Sign-in to this console**, below the readers' providers on **Integrations** › **Sign-in**, says which client the console uses for each:

- **Readers' client**: the client set for readers above. The console uses it as soon as the site offers the provider, and its sign-in screen shows the button. Register the **Callback URL** shown here with that client too, beside the site's. Until you do, the provider refuses to sign staff in.
- **Console's own client**: a client registered here, which only the console uses.
- **Not offered**: there is no client, and the sign-in screen shows no button for the provider.

![Sign-in to this console: Google with Readers' client, its Callback URL, and an empty Client ID, and Microsoft with Console's own client, its Callback URL, Application (client) ID, Directory (tenant) ID, Save the client, and Remove.](./sign-in-console-clients.png)

Neither button creates an account or gives anyone a role. A member signs in only with an account linked for the console, by [accepting their invitation](./3-setup/6-members.md#inviting-a-member) with it or from their [account settings](./3-setup/9-your-account.md#linked-accounts).

Signing in this way asks for the member's second factor as a password does, and for a Tenant admin to set one up where the operator [requires it](../3-operations/12-security/2-multi-factor-authentication.md#tenant-staff), unless you [leave multi-factor authentication to Google and Microsoft](#leaving-multi-factor-authentication-to-google-and-microsoft).

### Registering clients for the console alone

With a client of its own, the console can take only your organization's accounts while the site takes any reader's. Its **Callback URL** is built from the address you opened the console on, so open it on the one your staff use. Both providers accept only an `https` address there, `localhost` aside.

For Google, in the Google Cloud console, under **Google Auth Platform**:

1. Use a project other than the one readers sign in through, since the audience is set for a whole project. Under **Audience**, choose **Internal** if every member of the staff has an account in your Google Workspace organization. Otherwise choose **External** and publish the app.
2. Under **Clients**, create an OAuth client of type **Web application**, and add the **Callback URL** under **Authorized redirect URIs**.
3. Copy the client ID into **Client ID** under **Sign-in to this console**, and choose **Save the client**.

For Microsoft, in the Microsoft Entra admin center, under **Entra ID** › **App registrations**:

1. Register an app for the accounts of your own directory only, with a redirect URI of the **Web** platform set to the **Callback URL**.
2. Under **Authentication**, select **ID tokens** under **Implicit grant and hybrid flows**.
3. Copy **Application (client) ID** and **Directory (tenant) ID** from the app's **Overview** into the fields of the same names under **Sign-in to this console**, and choose **Save the client**.

Only accounts of that directory can sign in. Neither client needs a client secret, so the console asks for none.

### Replacing and removing a client

Enter the new values and choose **Save the client** to replace a client. Linked Google accounts stay linked. A Microsoft account of another directory stops signing in when **Directory (tenant) ID** changes, so its owner links an account of the new one.

**Remove** takes the console back to the readers' client. If there is none, the button leaves the console's sign-in screen, and nobody can sign in to the console with that provider. A member who has no password then sets one, by choosing **Forgot your password?** on the sign-in screen. While [password sign-in is off](#turning-password-sign-in-off), they need an account of the other provider linked instead, and the console's last client cannot be removed.

### Leaving multi-factor authentication to Google and Microsoft

**Leave multi-factor authentication to Google and Microsoft**, below **Sign-in to this console**, decides whether a member who signs in through one of the console's own clients is still asked for the console's own second factor. It is off until a Tenant admin turns it on. While it is on, such a sign-in goes straight to the console, for a member who has set up an authenticator app or a passkey and where the operator [requires it of Tenant admins](../3-operations/12-security/2-multi-factor-authentication.md#tenant-staff) alike. A sign-in with a password, or through the readers' client, asks for the second factor as before.

![Leave multi-factor authentication to Google and Microsoft while it is off: the status, what it relies on, and Turn on.](./sign-in-provider-mfa.png)

Google and Microsoft do not tell the console whether they asked for a second factor, so the setting relies on your organization's own rule. Before you choose **Turn on**, require a second factor at Google or Microsoft of every account the console's own clients let in. A Google client whose audience is **External** lets in accounts your organization does not manage, and cannot require anything of.

**Turn on** cannot be chosen until the console has [a client of its own](#registering-clients-for-the-console-alone), and the last such client cannot be removed while the setting is on. A change applies from each member's next sign-in, and signs nobody out.

### Turning password sign-in off

**Password sign-in to this console**, at the end of **Integrations** › **Sign-in**, decides whether a member can sign in to the console with an email address and a password, or with [a passkey alone](./3-setup/9-your-account.md#signing-in-with-a-passkey). Once every member signs in with Google or Microsoft, turn it off, and a stolen password no longer lets anyone in to the console. Signing in to the tenant's site stays as it is.

![Password sign-in to this console while it is on: the status, what it decides, and Turn off.](./sign-in-password-sign-in.png)

Before you choose **Turn off**:

- Make sure the console has a client for Google or Microsoft, its own or the readers'. Until then the button cannot be chosen, since nobody could sign in. For the same reason, the last client cannot be taken away while password sign-in is off.
- Check that you can sign in with your own linked account, and have every other member link one from their [account settings](./3-setup/9-your-account.md#linked-accounts). A member who has linked none for the console cannot sign in until password sign-in is turned on again. An account linked only on the site does not count.

While it is off:

- The sign-in screen shows only **Continue with Google** and **Continue with Microsoft**, each if the console has a client for it, without the password form, **Forgot your password?**, and **Sign in with a passkey**.
- Nobody who is signed in is signed out, and a password still answers [Confirm it's you](./3-setup/9-your-account.md#confirming-its-you).
- A new member accepts their invitation with Google or Microsoft, not with a password. A member who has linked no account gets one linked the same way, as [Inviting while password sign-in is off](./3-setup/6-members.md#inviting-while-password-sign-in-is-off) describes.

**Turn on** lets passwords sign members in again. If nobody can sign in with Google or Microsoft to choose it, for example because the client was deleted at the provider, ask the operator of the install, who can turn it on as [A tenant's staff](../3-operations/3-tenant-staff.md#turning-password-sign-in-back-on) describes.
