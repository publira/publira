"use client";

import { useRender } from "@base-ui/react/use-render";
import { cn } from "@publira/utils";
import type { VariantProps } from "class-variance-authority";
import type { ReactElement } from "react";

import { buttonVariants } from "./button";

export type LinkButtonProps = useRender.ComponentProps<"a"> &
  VariantProps<typeof buttonVariants>;

export const LinkButton = ({
  className,
  size,
  variant = "default",
  render,
  ref,
  ...props
}: LinkButtonProps): ReactElement =>
  useRender({
    ref,
    defaultTagName: "a",
    props: {
      ...props,
      className: cn(buttonVariants({ size, variant }), className),
      "data-variant": variant,
    },
    // oxlint-disable-next-line jsx-a11y/anchor-has-content, jsx-a11y/anchor-is-valid
    render: render ?? <a />,
  });
