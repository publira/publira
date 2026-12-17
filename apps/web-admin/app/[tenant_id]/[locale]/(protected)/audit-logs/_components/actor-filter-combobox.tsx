"use client";

import { FormMessage } from "@publira/ui-components/form-message";
import * as MultiCombobox from "@publira/ui-components/multi-combobox";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";

import { useAdminLocale } from "#components/admin-locale-context";
import { ClientMessage, useClientMessages } from "#components/client-message";
import type { AuditActorCandidate } from "#lib/audit";
import { useTenantId } from "#lib/use-tenant-id";

import { searchAuditActorsAction } from "../_lib/actor-candidates-action";

/** How long typing pauses before the members are searched. */
const ACTOR_SEARCH_DELAY_MS = 300;

/**
 * What the filter names an actor by: the primary key, or the `public_id` when
 * the previous release's server, which sends no key, listed the members.
 */
const actorValue = (actor: AuditActorCandidate): string =>
  actor.id || actor.publicId;

interface ActorFilterComboboxProps {
  /** The newest members, offered before anything is typed. */
  candidates: AuditActorCandidate[];
  /** The actor the applied filter names, offered first whoever it is. */
  defaultActor: AuditActorCandidate | undefined;
  /** Why `candidates` could not be read, when it could not. */
  loadErrorMessage: string | undefined;
}

/**
 * Picks the one actor the audit log is narrowed to. Before anything is typed
 * it offers the newest members; typing searches every member of the tenant by
 * public ID, name, or email address, so a tenant with more members than one
 * read returns can still reach each of them.
 *
 * The chosen actor is submitted as `actor` by primary key, and as
 * `actor_public_id` by `public_id` beside it, for the previous release's
 * server, which reads the filter by the `public_id` alone.
 */
export const ActorFilterCombobox = ({
  candidates,
  defaultActor,
  loadErrorMessage,
}: ActorFilterComboboxProps) => {
  const locale = useAdminLocale();
  const t = useClientMessages();
  const tenantId = useTenantId();
  const [isPending, startTransition] = useTransition();
  const [selectedActor, setSelectedActor] = useState(defaultActor);
  // `undefined` while nothing is typed, so the newest members are offered.
  const [searchResults, setSearchResults] = useState<AuditActorCandidate[]>();
  const [searchErrorMessage, setSearchErrorMessage] = useState<string>();
  const requestIdRef = useRef(0);
  const searchTimerRef = useRef(0);

  // The chosen actor stays an option while a search returns others, so its
  // chip keeps showing who the filter names.
  const items = useMemo<MultiCombobox.Item[]>(() => {
    const found = searchResults ?? candidates;

    const options =
      selectedActor &&
      !found.some((actor) => actorValue(actor) === actorValue(selectedActor))
        ? [selectedActor, ...found]
        : found;

    return options.map((actor) => ({
      label: actor.name
        ? t("admin.audit.actor_option", {
            id: actor.publicId,
            name: actor.name,
          })
        : actor.publicId,
      value: actorValue(actor),
    }));
  }, [candidates, searchResults, selectedActor, t]);

  // A pending search is abandoned when the picker goes away, so it cannot set
  // state on a picker nobody sees.
  useEffect(() => () => window.clearTimeout(searchTimerRef.current), []);

  const cancelSearch = useCallback(() => {
    requestIdRef.current += 1;
    window.clearTimeout(searchTimerRef.current);
    setSearchResults(undefined);
    setSearchErrorMessage(undefined);
  }, []);

  const handleSearch = useCallback(
    (query: string) => {
      if (query.trim() === "") {
        cancelSearch();

        return;
      }

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      window.clearTimeout(searchTimerRef.current);

      // Typing a name would otherwise search every prefix of it.
      searchTimerRef.current = window.setTimeout(() => {
        startTransition(async () => {
          const result = await searchAuditActorsAction(tenantId, query, locale);

          if (requestId !== requestIdRef.current) {
            return;
          }

          setSearchResults(result.actors);
          setSearchErrorMessage(result.ok ? undefined : result.message);
        });
      }, ACTOR_SEARCH_DELAY_MS);
    },
    [cancelSearch, locale, tenantId]
  );

  // The filter names one actor, so picking another replaces the chip rather
  // than adding a second one.
  const handleValueChange = useCallback(
    (nextValues: string[]) => {
      const selectedValue = selectedActor
        ? actorValue(selectedActor)
        : undefined;

      const nextValue =
        nextValues.find((value) => value !== selectedValue) ?? nextValues.at(0);

      setSelectedActor(
        [
          ...(searchResults ?? []),
          ...candidates,
          ...(selectedActor ? [selectedActor] : []),
        ].find((actor) => actorValue(actor) === nextValue)
      );
      cancelSearch();
    },
    [cancelSearch, candidates, searchResults, selectedActor]
  );

  const errorMessage =
    searchResults === undefined ? loadErrorMessage : searchErrorMessage;

  return (
    <>
      <MultiCombobox.Root
        items={items}
        onSearch={handleSearch}
        onValueChange={handleValueChange}
        value={selectedActor ? [actorValue(selectedActor)] : []}
      >
        <MultiCombobox.InputGroup>
          <MultiCombobox.Chips>
            {(selected) => (
              <>
                {selected.map((item) => (
                  <MultiCombobox.Chip item={item} key={item.value}>
                    {item.label}
                    <MultiCombobox.ChipRemove
                      aria-label={t("admin.audit.filter.actor_remove")}
                    />
                  </MultiCombobox.Chip>
                ))}
                <MultiCombobox.Input
                  placeholder={
                    selected.length > 0
                      ? ""
                      : t("admin.audit.filter.actor_placeholder")
                  }
                />
              </>
            )}
          </MultiCombobox.Chips>
        </MultiCombobox.InputGroup>
        <MultiCombobox.Popup>
          {/* A list that could not be read is not an empty one: the message
              beside the control says why, so nothing here claims no match. */}
          {isPending ? (
            <MultiCombobox.Empty>
              <ClientMessage message="admin.audit.filter.actor_searching" />
            </MultiCombobox.Empty>
          ) : null}
          {!isPending && errorMessage === undefined ? (
            <MultiCombobox.Empty>
              <ClientMessage message="admin.audit.filter.actor_empty" />
            </MultiCombobox.Empty>
          ) : null}
          <MultiCombobox.Items />
        </MultiCombobox.Popup>
      </MultiCombobox.Root>
      <input
        name="actor"
        type="hidden"
        value={selectedActor ? actorValue(selectedActor) : ""}
      />
      {selectedActor?.id && selectedActor.publicId ? (
        <input
          name="actor_public_id"
          type="hidden"
          value={selectedActor.publicId}
        />
      ) : null}
      {errorMessage ? (
        <FormMessage variant="destructive">{errorMessage}</FormMessage>
      ) : null}
    </>
  );
};
