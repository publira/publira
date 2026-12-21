import {
  ActivityIcon,
  BellIcon,
  BookOpenIcon,
  CalendarIcon,
  ChartIcon,
  CoinsIcon,
  CollectionIcon,
  CommentIcon,
  CreditCardIcon,
  DashboardIcon,
  FileTextIcon,
  HeartIcon,
  IdCardIcon,
  ImageIcon,
  KeyRoundIcon,
  LinkIcon,
  MailIcon,
  MegaphoneIcon,
  PaletteIcon,
  PenLineIcon,
  ReceiptIcon,
  RepeatIcon,
  ScaleIcon,
  ScrollTextIcon,
  SendIcon,
  SettingsIcon,
  ShapesIcon,
  TagIcon,
  TicketIcon,
  TicketPercentIcon,
  TrendingUpIcon,
  UserIcon,
  UsersIcon,
  WebhookIcon,
} from "@publira/icons";
import * as ConsoleSidebar from "@publira/layouts/admin/console-sidebar";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { CoinsNavigationItem } from "./coins-navigation-item";
import { Message } from "./message";
import { PendingCommentBadge } from "./pending-comment-badge";
import { PendingCommentBadgeErrorCatch } from "./pending-comment-badge-error-catch";
import { TenantAdminOnly } from "./tenant-role-gate";

/**
 * Every href rendered below, in the order it appears.
 *
 * The navigation needs the whole set to decide which of two matching items is
 * the current page — a broader entry leaves the mark to a more specific one —
 * and an item added below has to be added here too, or it will share the mark
 * with the entry whose path it sits under.
 */
const hrefs = [
  "/",
  "/series",
  "/calendar",
  "/labels",
  "/creators",
  "/creator-roles",
  "/genres",
  "/pages",
  "/announcements",
  "/campaign-banners",
  "/readers",
  "/comments",
  "/contact-messages",
  "/access-tickets",
  "/analytics/revenue",
  "/analytics/audience",
  "/analytics/episodes",
  "/analytics/cohorts",
  "/royalties",
  "/purchases",
  "/reconciliation",
  "/promotion-codes",
  "/subscription-plans",
  "/integrations/payment",
  "/coins",
  "/integrations/email",
  "/integrations/mobile-push",
  "/integrations/app-links",
  "/integrations/sign-in",
  "/integrations/google-tag",
  "/integrations/api-keys-and-webhooks",
  "/members",
  "/branding",
  "/audit-logs",
  "/settings",
];

export const AdminNavigation = () => (
  <ConsoleSidebar.Navigation hrefs={hrefs}>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationItems>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-24" />}
        >
          <ConsoleSidebar.NavigationItem href="/">
            <ConsoleSidebar.NavigationItemIcon>
              <DashboardIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.dashboard_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
          <Message message="admin.nav.catalog" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-20" />}
        >
          <ConsoleSidebar.NavigationItem href="/series">
            <ConsoleSidebar.NavigationItemIcon>
              <CollectionIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.series_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/calendar">
            <ConsoleSidebar.NavigationItemIcon>
              <CalendarIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.calendar_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/labels">
            <ConsoleSidebar.NavigationItemIcon>
              <TagIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.labels_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-12" />}
        >
          <ConsoleSidebar.NavigationItem href="/creators">
            <ConsoleSidebar.NavigationItemIcon>
              <PenLineIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.creators_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-24" />}
        >
          <ConsoleSidebar.NavigationItem href="/creator-roles">
            <ConsoleSidebar.NavigationItemIcon>
              <IdCardIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.creator_roles_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-14" />}
        >
          <ConsoleSidebar.NavigationItem href="/genres">
            <ConsoleSidebar.NavigationItemIcon>
              <ShapesIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.genres_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-10" />}>
          <Message message="admin.nav.site" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/pages">
            <ConsoleSidebar.NavigationItemIcon>
              <FileTextIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.pages_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-20" />}
        >
          <ConsoleSidebar.NavigationItem href="/announcements">
            <ConsoleSidebar.NavigationItemIcon>
              <MegaphoneIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.announcements_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-28" />}
        >
          <ConsoleSidebar.NavigationItem href="/campaign-banners">
            <ConsoleSidebar.NavigationItemIcon>
              <ImageIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.campaign_banners_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
          <Message message="admin.nav.readers" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/readers">
                <ConsoleSidebar.NavigationItemIcon>
                  <UserIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.readers_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-20" />}
        >
          <ConsoleSidebar.NavigationItem href="/comments">
            <ConsoleSidebar.NavigationItemIcon>
              <CommentIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.comments_label" />
              </ConsoleSidebar.NavigationItemLabel>
              {/* The queue size rides on the entry itself so a backlog is
                visible from whichever screen the operator happens to be on. */}
              <PendingCommentBadgeErrorCatch>
                <Suspense fallback={null}>
                  <PendingCommentBadge />
                </Suspense>
              </PendingCommentBadgeErrorCatch>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-28" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/contact-messages">
                <ConsoleSidebar.NavigationItemIcon>
                  <MailIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.contact_messages_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-28" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/access-tickets">
                <ConsoleSidebar.NavigationItemIcon>
                  <TicketIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.access_tickets_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-16" />}>
          <Message message="admin.nav.analytics" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/analytics/revenue">
                <ConsoleSidebar.NavigationItemIcon>
                  <TrendingUpIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.revenue_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/analytics/audience">
            <ConsoleSidebar.NavigationItemIcon>
              <HeartIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.audience_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/analytics/episodes">
            <ConsoleSidebar.NavigationItemIcon>
              <BookOpenIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.episodes_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-16" />}
        >
          <ConsoleSidebar.NavigationItem href="/analytics/cohorts">
            <ConsoleSidebar.NavigationItemIcon>
              <ChartIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.cohorts_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    {/* Royalties is a tenant admin's alone, so the section title goes with it
        rather than heading an empty list for anyone else. */}
    <Suspense fallback={null}>
      <TenantAdminOnly>
        <ConsoleSidebar.NavigationSection>
          <ConsoleSidebar.NavigationTitle>
            <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
              <Message message="admin.nav.reports" />
            </Suspense>
          </ConsoleSidebar.NavigationTitle>
          <ConsoleSidebar.NavigationItems>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-20" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/royalties">
                <ConsoleSidebar.NavigationItemIcon>
                  <CoinsIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.royalties_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </ConsoleSidebar.NavigationItems>
        </ConsoleSidebar.NavigationSection>
      </TenantAdminOnly>
    </Suspense>
    {/* Every entry here is a tenant admin's, so the section title goes with
        them rather than heading an empty list for anyone else. */}
    <Suspense fallback={null}>
      <TenantAdminOnly>
        <ConsoleSidebar.NavigationSection>
          <ConsoleSidebar.NavigationTitle>
            <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
              <Message message="admin.nav.payments" />
            </Suspense>
          </ConsoleSidebar.NavigationTitle>
          <ConsoleSidebar.NavigationItems>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-20" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/purchases">
                <ConsoleSidebar.NavigationItemIcon>
                  <ReceiptIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.purchases_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-24" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/reconciliation">
                <ConsoleSidebar.NavigationItemIcon>
                  <ScaleIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.reconciliation_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-28" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/promotion-codes">
                <ConsoleSidebar.NavigationItemIcon>
                  <TicketPercentIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.promotion_codes_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-28" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/subscription-plans">
                <ConsoleSidebar.NavigationItemIcon>
                  <RepeatIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.subscription_plans_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-24" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/payment">
                <ConsoleSidebar.NavigationItemIcon>
                  <CreditCardIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.payment_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense fallback={null}>
              <CoinsNavigationItem />
            </Suspense>
          </ConsoleSidebar.NavigationItems>
        </ConsoleSidebar.NavigationSection>
      </TenantAdminOnly>
    </Suspense>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-16" />}>
          <Message message="admin.nav.integrations" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/email">
                <ConsoleSidebar.NavigationItemIcon>
                  <SendIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.email_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-24" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/mobile-push">
                <ConsoleSidebar.NavigationItemIcon>
                  <BellIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.mobile_push_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-20" />}
        >
          <ConsoleSidebar.NavigationItem href="/integrations/app-links">
            <ConsoleSidebar.NavigationItemIcon>
              <LinkIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.app_links_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/sign-in">
                <ConsoleSidebar.NavigationItemIcon>
                  <KeyRoundIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.sign_in_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-20" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/google-tag">
                <ConsoleSidebar.NavigationItemIcon>
                  <ActivityIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.google_tag_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-32" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/integrations/api-keys-and-webhooks">
                <ConsoleSidebar.NavigationItemIcon>
                  <WebhookIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.api_keys_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
    <ConsoleSidebar.NavigationSection>
      <ConsoleSidebar.NavigationTitle>
        <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
          <Message message="admin.nav.administration" />
        </Suspense>
      </ConsoleSidebar.NavigationTitle>
      <ConsoleSidebar.NavigationItems>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/members">
                <ConsoleSidebar.NavigationItemIcon>
                  <UsersIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.members_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-20" />}
        >
          <ConsoleSidebar.NavigationItem href="/branding">
            <ConsoleSidebar.NavigationItemIcon>
              <PaletteIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.branding_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
        <Suspense fallback={null}>
          <TenantAdminOnly>
            <Suspense
              fallback={
                <ConsoleSidebar.NavigationItemSkeleton className="w-16" />
              }
            >
              <ConsoleSidebar.NavigationItem href="/audit-logs">
                <ConsoleSidebar.NavigationItemIcon>
                  <ScrollTextIcon className="size-4" />
                </ConsoleSidebar.NavigationItemIcon>
                <ConsoleSidebar.NavigationItemHeading>
                  <ConsoleSidebar.NavigationItemLabel>
                    <Message message="admin.nav.audit_label" />
                  </ConsoleSidebar.NavigationItemLabel>
                </ConsoleSidebar.NavigationItemHeading>
              </ConsoleSidebar.NavigationItem>
            </Suspense>
          </TenantAdminOnly>
        </Suspense>
        <Suspense
          fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-12" />}
        >
          <ConsoleSidebar.NavigationItem href="/settings">
            <ConsoleSidebar.NavigationItemIcon>
              <SettingsIcon className="size-4" />
            </ConsoleSidebar.NavigationItemIcon>
            <ConsoleSidebar.NavigationItemHeading>
              <ConsoleSidebar.NavigationItemLabel>
                <Message message="admin.nav.settings_label" />
              </ConsoleSidebar.NavigationItemLabel>
            </ConsoleSidebar.NavigationItemHeading>
          </ConsoleSidebar.NavigationItem>
        </Suspense>
      </ConsoleSidebar.NavigationItems>
    </ConsoleSidebar.NavigationSection>
  </ConsoleSidebar.Navigation>
);
