import { sortSearchParams } from "../_lib/sort";
import type { SortState } from "../_lib/sort";

/** The hidden fields that keep `sort` when a GET form is submitted. */
export const SortFields = <C extends string>({
  sort,
}: {
  sort: SortState<C>;
}) => {
  const params = sortSearchParams(sort);

  return (
    <>
      <input name="sort" type="hidden" value={params.sort} />
      <input name="order" type="hidden" value={params.order} />
    </>
  );
};
