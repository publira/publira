import * as AuthScreen from "@publira/layouts/auth-screen";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";

import { SignInPanel } from "./_components/sign-in-panel";

/**
 * 404 for the screens under `(auth)`, such as a checkout `/pay/…` cannot find.
 * The copy and the way back are those of `(site)/not-found.tsx`, set in the
 * frame the other `(auth)` screens use, because `(auth)` has no site header or
 * footer to keep.
 *
 * A `notFound()` raised by `(auth)/layout.tsx` itself is above this boundary.
 */
const AuthNotFound = () => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.Title>
          <Suspense fallback={<SkeletonLine className="h-8 w-48" />}>
            <Message message="storefront.errors.not_found_title" />
          </Suspense>
        </AuthScreen.Title>
      </AuthScreen.Header>

      <AuthScreen.Body>
        <AuthScreen.Text>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.errors.not_found_description" />
          </Suspense>
        </AuthScreen.Text>
      </AuthScreen.Body>

      <AuthScreen.Footer>
        <p>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-32" />}
          >
            <LocaleLink
              className="text-primary underline underline-offset-4"
              href="/"
            >
              <Message message="storefront.common.back_to_top" />
            </LocaleLink>
          </Suspense>
        </p>
      </AuthScreen.Footer>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default AuthNotFound;
