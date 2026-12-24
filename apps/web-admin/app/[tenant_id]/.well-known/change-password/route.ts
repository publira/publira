/**
 * The change-password URL a password manager opens for this console
 * (https://www.w3.org/TR/change-password-url/), answered with a temporary
 * redirect to the password form of the account settings as that spec asks.
 *
 * The `Location` is relative, so the member stays on the console domain they
 * asked, and the proxy sends one who is signed out through `/login` first, as
 * it does for any other link to `/settings/account`.
 */
export const GET = () =>
  new Response(null, {
    headers: { Location: "/settings/account#password" },
    status: 302,
  });
