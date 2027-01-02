import type { Locale } from "@publira/i18n";
import { formatListToParts } from "@publira/utils";

import { LocaleLink } from "#components/locale-link";
import type { CreatorCredit } from "#lib/catalog";

/** One run of neighbouring credits that name the same role. */
interface CreditGroup {
  credits: CreatorCredit[];
  /**
   * The run's first credit as `<creator>:<role>`, the pair that is the
   * identity of a credit, so no two runs of one work can share it.
   */
  id: string;
  roleName: string;
}

/**
 * Collect the credits into the runs a reader reads as one line of a colophon.
 * The runs are formed from neighbours rather than by gathering every credit
 * naming a role, so the sequence the API sent survives.
 */
const toCreditGroups = (credits: CreatorCredit[]): CreditGroup[] => {
  const groups: CreditGroup[] = [];

  for (const credit of credits) {
    const current = groups.at(-1);

    if (current && current.roleName === credit.roleName) {
      current.credits.push(credit);
      continue;
    }

    groups.push({
      credits: [credit],
      id: `${credit.publicId}:${credit.roleName}`,
      roleName: credit.roleName,
    });
  }

  return groups;
};

/** The names of one run as a list, each in `linkedCreatorIds` a link. */
const CreditNames = ({
  credits,
  linkedCreatorIds,
  locale,
}: {
  credits: CreatorCredit[];
  linkedCreatorIds: ReadonlySet<string> | undefined;
  locale: Locale;
}) =>
  formatListToParts(
    credits.map((credit) => credit.name),
    { locale }
  ).map((part) => {
    const publicId =
      part.type === "element" ? credits[part.index]?.publicId : undefined;

    return publicId && linkedCreatorIds?.has(publicId) ? (
      <LocaleLink
        className="text-primary underline underline-offset-4"
        href={`/creators/${publicId}`}
        key={publicId}
      >
        {part.value}
      </LocaleLink>
    ) : (
      part.value
    );
  });

/**
 * Who a work is credited to: the role, the people who hold it, and the next
 * role after that, in the order the tenant's role priority put them.
 *
 * It renders inline text and sets no size or spacing of its own, so the same
 * credits read as one truncated line under a cover and as a paragraph under a
 * title. The two tones are its own: the role in the muted colour and the names
 * in the reading one is what tells them apart at a glance.
 *
 * `linkedCreatorIds` names the creators whose own page their name opens. It is
 * left out inside a card, which is a link itself and cannot hold another.
 */
export const CreatorCredits = ({
  credits,
  linkedCreatorIds,
  locale,
}: {
  credits: CreatorCredit[];
  linkedCreatorIds?: ReadonlySet<string>;
  locale: Locale;
}) => (
  <>
    {toCreditGroups(credits).map((group, index) => (
      <span key={group.id}>
        {index > 0 ? (
          <span className="px-1.5 text-muted-foreground">/</span>
        ) : null}
        {/* Empty on a credit written before the tenant curated any role, which
          is then the name on its own. */}
        {group.roleName ? (
          <span className="text-muted-foreground">{group.roleName} </span>
        ) : null}
        <span className="text-foreground">
          <CreditNames
            credits={group.credits}
            linkedCreatorIds={linkedCreatorIds}
            locale={locale}
          />
        </span>
      </span>
    ))}
  </>
);
