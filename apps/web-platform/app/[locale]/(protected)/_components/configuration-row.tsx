import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import type { ReactNode } from "react";

const ConfigurationRow = ({ children }: { children: ReactNode }) => (
  <Table.Row>{children}</Table.Row>
);

/** The first cell, which holds the setting's name above its necessity. */
const ConfigurationRowSetting = ({ children }: { children: ReactNode }) => (
  <Table.Cell className="align-top">
    <div className="grid gap-0.5">{children}</div>
  </Table.Cell>
);

const ConfigurationRowName = ({ children }: { children: ReactNode }) => (
  <span className="font-medium text-foreground">{children}</span>
);

const ConfigurationRowNecessity = ({ children }: { children: ReactNode }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
);

const ConfigurationRowStatus = ({ children }: { children: ReactNode }) => (
  <Table.Cell className="align-top whitespace-nowrap">{children}</Table.Cell>
);

const ConfigurationRowDetails = ({ children }: { children: ReactNode }) => (
  <Table.Cell className="align-top text-muted-foreground">
    {children}
  </Table.Cell>
);

const ConfigurationRowAction = ({ children }: { children: ReactNode }) => (
  <Table.Cell className="text-right align-top">{children}</Table.Cell>
);

/** The same four cells, while the read behind a row is in flight. */
const ConfigurationRowSkeleton = () => (
  <Table.Row>
    <Table.Cell>
      <div className="grid gap-1">
        <SkeletonLine className="h-4 w-32" />
        <SkeletonLine className="h-3 w-16" />
      </div>
    </Table.Cell>
    <Table.Cell>
      <SkeletonLine className="h-4 w-20" />
    </Table.Cell>
    <Table.Cell>
      <SkeletonLine className="h-4 w-full" />
    </Table.Cell>
    <Table.Cell>
      <SkeletonLine className="ml-auto h-8 w-20" />
    </Table.Cell>
  </Table.Row>
);

export {
  ConfigurationRow as Root,
  ConfigurationRowAction as Action,
  ConfigurationRowDetails as Details,
  ConfigurationRowName as Name,
  ConfigurationRowNecessity as Necessity,
  ConfigurationRowSetting as Setting,
  ConfigurationRowSkeleton as Skeleton,
  ConfigurationRowStatus as Status,
};
