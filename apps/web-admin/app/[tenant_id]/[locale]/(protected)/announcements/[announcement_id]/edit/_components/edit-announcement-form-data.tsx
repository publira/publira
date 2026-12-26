import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Message } from "#components/message";
import { getAnnouncement } from "#lib/announcement";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

import { AnnouncementDeleteButton } from "../../../_components/announcement-delete-button";
import { AnnouncementFormData } from "../../../_components/announcement-form-data";
import { updateAnnouncementAction } from "../../../_lib/actions";

const editAnnouncementParamsSchema = z.object({
  announcement_id: routeParamString().pipe(z.guid()),
});

interface EditAnnouncementFormDataProps {
  params: Promise<{ announcement_id: string }>;
}

export const EditAnnouncementFormData = async ({
  params,
}: EditAnnouncementFormDataProps) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(
    editAnnouncementParamsSchema,
    rawParams
  );

  if (!parsedParams) {
    notFound();
  }

  const result = await getAnnouncement(
    { announcementId: parsedParams.announcement_id, tenantId },
    locale
  );

  if (!result.ok) {
    await redirectToLoginIfSessionRejected(result);

    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.announcements.detail_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
        <SectionError.Actions>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <LinkButton
              render={<Link href="/announcements" />}
              variant="outline"
            >
              <Message message="admin.announcements.back_to_list" />
            </LinkButton>
          </Suspense>
        </SectionError.Actions>
      </SectionError.Root>
    );
  }

  // One that has gone out is what its readers were pointed at, and is edited
  // no more: it has no screen of its own, as one that does not exist has none.
  if (!result.announcement || result.announcement.deliveredAt) {
    notFound();
  }

  return (
    <div className="grid gap-8" key={result.announcement.id}>
      <AnnouncementFormData
        action={updateAnnouncementAction}
        announcement={result.announcement}
        tenantId={tenantId}
      />
      <div className="border-t border-border pt-5">
        <AnnouncementDeleteButton
          announcement={result.announcement}
          tenantId={tenantId}
        />
      </div>
    </div>
  );
};
