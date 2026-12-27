/**
 * The value `table` gives `member`, or `undefined` for a member no value
 * stands for: an unspecified one, or one a newer server added. What that means
 * is the caller's to decide.
 *
 * A mapper keeps one `Record<value, enum>` per field, indexes it to write the
 * enum, and calls this to read it back, so that a value added to the union
 * does not compile until both directions have it.
 */
export const findEnumValue = <Value extends string, Member extends number>(
  table: Readonly<Record<Value, Member>>,
  member: NoInfer<Member> | undefined
): Value | undefined => {
  for (const value in table) {
    if (table[value] === member) {
      return value;
    }
  }

  return undefined;
};
