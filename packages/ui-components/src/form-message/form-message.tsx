import { cn } from "@publira/utils";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef, JSX, ReactNode } from "react";

/** The variants {@link formMessageVariants} chooses between. */
interface FormMessageVariants {
  variant?: "destructive" | "info" | "success" | "warning" | null;
}

const formMessageVariants: (props?: FormMessageVariants) => string = cva(
  "flex items-start gap-2 rounded-control border px-3 py-2 text-xs",
  {
    defaultVariants: {
      variant: "info",
    },
    variants: {
      variant: {
        destructive: "border-destructive/30 bg-destructive/10 text-destructive",
        info: "border-info/30 bg-info/10 text-info",
        success: "border-success/30 bg-success/10 text-success",
        warning: "border-warning/30 bg-warning/10 text-warning",
      },
    },
  }
);

export type FormMessageProps = Omit<ComponentPropsWithoutRef<"p">, "role"> &
  VariantProps<typeof formMessageVariants>;

const iconByVariant = {
  destructive: "!",
  info: "i",
  success: "✓",
  warning: "!",
} as const;

/** The message's box and icon, without a role of its own. */
const FormMessageBox = ({
  className,
  variant,
  children,
  ...props
}: ComponentPropsWithoutRef<"p"> &
  VariantProps<typeof formMessageVariants>): JSX.Element => {
  const tone = variant ?? "info";

  return (
    <p
      {...props}
      className={cn(formMessageVariants({ variant: tone }), className)}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold"
      >
        {iconByVariant[tone]}
      </span>
      <span className="leading-5">{children}</span>
    </p>
  );
};

// The live regions are a <p> or a <div> with role="status", not an <output>.
// React resets a form once its Action settles, and resetting an <output>
// replaces its children with a single text node holding the default value.
// React's fiber keeps pointing at the detached nodes, so every later message is
// written to a <span> the document no longer contains.

export const FormMessage = (props: FormMessageProps): JSX.Element => (
  <FormMessageBox {...props} role="status" />
);

export interface FormMessageRegionProps {
  /** The message. Nothing — `null`, `false`, `undefined`, `""` — leaves the region empty. */
  children?: ReactNode;
  /** Classes for the message's box, not for the region around it. */
  className?: string;
  variant?: FormMessageVariants["variant"];
}

/**
 * A live region for a message that arrives later, such as the answer to a
 * submission. Screen readers announce a change to a live region already in the
 * document, and often stay silent about one inserted with its text in it, so
 * the region is rendered empty from the start and only its contents come and
 * go. Empty, it is taken out of the flow, so it takes no space and adds no grid
 * or flex gap.
 */
export const FormMessageRegion = ({
  children,
  className,
  variant,
}: FormMessageRegionProps): JSX.Element => (
  <div className="empty:sr-only" role="status">
    {children === null ||
    children === undefined ||
    children === false ||
    children === "" ? null : (
      <FormMessageBox className={className} variant={variant}>
        {children}
      </FormMessageBox>
    )}
  </div>
);
