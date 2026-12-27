import { Skeleton } from "@publira/ui-components/skeleton";

/** Stands in for the rows of names the labels and the Authors are listed as. */
export const NameListSkeleton = ({ count = 6 }: { count?: number }) => (
  <div className="divide-y divide-border">
    {Array.from({ length: count }, (_, index) => (
      <div
        className="flex items-baseline justify-between gap-4 py-3"
        key={index}
      >
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-20" />
      </div>
    ))}
  </div>
);
