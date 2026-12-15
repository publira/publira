"use client";

import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import { useCallback, useRef, useState, useTransition } from "react";

import { useAdminLocale } from "#components/admin-locale-context";
import { useClientMessages } from "#components/client-message";
import { useTenantId } from "#lib/use-tenant-id";

import {
  bulkEditEpisodeCreditsAction,
  listEpisodeCreditRangeOptionsAction,
} from "../_lib/actions";
import type { ListEpisodeCreditRangeCatalogResult } from "../episode-types";
import { EpisodeCreditsRangeForm } from "./episode-credits-range-form";

interface EpisodeCreditsRangeDialogProps {
  /**
   * Whether the credits of a published episode may be changed: not by an
   * Editor while the tenant requires review.
   */
  canChangePublished: boolean;
  /** Whether Set share is offered: to a tenant admin alone. */
  canSetShare: boolean;
  seriesId: string;
}

const emptyCatalog: ListEpisodeCreditRangeCatalogResult = {
  creatorRoles: [],
  creators: [],
  episodes: [],
};

/**
 * The Credits action on the series episode list. The list itself is cursor
 * paged, so the checklist walks `ListEpisodes` when the dialog opens rather
 * than depending on the page that happens to be on screen. Authors and roles
 * are loaded then too, so opening the list does not wait on the catalogs the
 * dialog needs.
 *
 * Checks on the list and checks in this dialog are the same set: the list
 * seeds a sparse selection, and the dialog is where episodes from other
 * pages can be added. Series-form credits stay the template for new
 * episodes; this writes on the ones that already exist.
 */
export const EpisodeCreditsRangeDialog = ({
  canChangePublished,
  canSetShare,
  seriesId,
}: EpisodeCreditsRangeDialogProps) => {
  const locale = useAdminLocale();
  const t = useClientMessages();
  const tenantId = useTenantId();
  const [open, setOpen] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);

  const [catalog, setCatalog] =
    useState<ListEpisodeCreditRangeCatalogResult>(emptyCatalog);

  const [hasLoaded, setHasLoaded] = useState(false);
  const [isCatalogPending, startCatalogTransition] = useTransition();
  const catalogRequestIdRef = useRef(0);

  const loadCatalog = useCallback(() => {
    const requestId = catalogRequestIdRef.current + 1;
    catalogRequestIdRef.current = requestId;

    startCatalogTransition(async () => {
      const result = await listEpisodeCreditRangeOptionsAction(
        tenantId,
        seriesId,
        locale
      );

      if (requestId !== catalogRequestIdRef.current) {
        return;
      }

      setCatalog(result);
      setHasLoaded(true);
    });
  }, [locale, seriesId, tenantId]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);

      if (!nextOpen) {
        return;
      }

      // Remount the form so a previous result or half-filled credit does not
      // survive from the last time the dialog was open. The checked episodes
      // live on the list provider and are left as they are.
      setSessionKey((current) => current + 1);
      setCatalog(emptyCatalog);
      setHasLoaded(false);
      loadCatalog();
    },
    [loadCatalog]
  );

  return (
    <Dialog.Root onOpenChange={handleOpenChange} open={open}>
      <Dialog.Trigger
        render={
          <Button type="button" variant="outline">
            {t("admin.series.episodes.credits_action")}
          </Button>
        }
      />
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Viewport>
          {/*
           * The body scrolls between the header and the footer. A viewport
           * shorter than 30rem, a phone held sideways or a page zoomed to
           * 400%, leaves the body little or no room between them, so there
           * the popup lays its parts out at their full height instead and
           * scrolls them as one, the footer last.
           */}
          <Dialog.Popup className="flex max-h-[min(90vh,44rem)] w-[min(92vw,40rem)] flex-col overflow-y-auto [@media(max-height:30rem)]:block">
            <Dialog.Header>
              <Dialog.Title className="text-lg font-semibold">
                {t("admin.series.episodes.credits.dialog_title")}
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                {t("admin.series.episodes.credits.dialog_description")}
              </Dialog.Description>
            </Dialog.Header>
            {hasLoaded ? (
              <EpisodeCreditsRangeForm
                action={bulkEditEpisodeCreditsAction}
                canChangePublished={canChangePublished}
                canSetShare={canSetShare}
                creatorRoles={catalog.creatorRoles}
                creatorRolesErrorMessage={catalog.creatorRolesErrorMessage}
                creators={catalog.creators}
                creatorsErrorMessage={catalog.creatorsErrorMessage}
                episodes={catalog.episodes}
                episodesErrorMessage={catalog.episodesErrorMessage}
                isEpisodePending={isCatalogPending}
                key={sessionKey}
                onRetryEpisodes={loadCatalog}
                seriesId={seriesId}
              />
            ) : (
              <p className="mt-4 text-xs text-muted-foreground">
                {t("admin.series.episodes.credits.episodes_loading")}
              </p>
            )}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
