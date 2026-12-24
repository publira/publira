// Package credentialflow is the email change, the password reset, and the
// password change that the site, the tenant console, and the Platform Console
// share: asking for a new address and confirming it from both mailboxes,
// setting a password from a mailed link, and replacing one while signed in.
//
// The flows are written once over [Store], which each API implements for its
// own principal: readers and tenant staff over the tenant's users rows, which
// [TenantAccounts] reaches, and operators over platform_users, which
// [PlatformAccounts] reaches. What differs between the APIs — the mail each
// one queues, the audit action names, the transaction a tenant-scoped
// connection opens, how the site proves a reader besides a password — stays in
// the API and meets the flow only where a Store method or a [Proof] names it.
// The order of the steps, the locks they take, the answers a client gets, and
// the reasons the audit trail records are the flow's, so the three cannot
// drift apart.
//
// # Changing the address
//
// A request names the current address and the new one, and proves the
// session's owner is at the keyboard: a password on every side, and on the
// site an identity provider's or a passkey's confirmation instead. The new
// address is refused when the tenant's email rejection settings refuse it, and
// when another account already holds its inbox: on a tenant, any address that
// reaches the same mailbox under another sub-address tag, which is what
// emailaddress.Canonical compares. Each new request replaces the account's
// pending one, and queues a link to each address.
//
// The change is made once both links are followed, in the transaction that
// confirms the second. That transaction takes the inbox lock a sign-up takes,
// then the account, then the request, and checks again what it checked
// before: another account may have taken the inbox, and the request may have
// expired, since the request was read. The reset links already mailed to the
// address being replaced go with it, and the notice to the old address is
// queued in the same transaction.
//
// # Resetting the password
//
// A reset link is spent in the transaction that sets the password, after the
// account row is locked, so of two requests carrying the same link the second
// finds nothing left to claim and is answered as a replay. Setting the
// password bumps the credentials version, which ends every session the
// account held, and queues the notice of the change in the same transaction:
// someone who read the mailbox long enough to follow a link would otherwise
// leave nothing behind once they deleted the mail.
//
// # Changing the password
//
// A signed-in account replaces its password by giving the current one, which
// stands in for the mailed link. The change ends every session the account
// held and queues the same notice a reset does, in one transaction, and
// withdraws the reset links mailed before it. The session the request was made
// on ends with the others, so the answer carries one that replaces it: whoever
// made the change stays signed in, and every other device signs in again.
//
// # The audit log
//
// A new password, set from a link or while signed in, and a moved address are
// written to the audit log of the console whose API made the change, in the
// same transaction, so a change that cannot be recorded does not happen. No
// session stands behind a link, so the entry names the changed account as the
// actor, under the role that account holds then. The first of the two links
// of an email change moves nothing and writes no entry. The site keeps no
// audit log of its accounts.
//
// # The answers
//
// A link nobody issued, or one withdrawn since, is not_found; an expired one
// is failed_precondition; a link already used is answered as a success, so a
// second click on the same mail does not read as an error.
package credentialflow
