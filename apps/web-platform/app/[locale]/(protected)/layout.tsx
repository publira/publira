import { PlatformLayout } from "#components/platform-layout";
import * as Reauthentication from "#components/reauthentication";

const ProtectedLayout = ({ children }: LayoutProps<"/[locale]">) => (
  <PlatformLayout>
    <Reauthentication.Root>{children}</Reauthentication.Root>
  </PlatformLayout>
);

export default ProtectedLayout;
