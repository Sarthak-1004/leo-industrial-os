import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Icon } from "./icon";

type Variant = "primary" | "secondary" | "ghost";

const base =
  "inline-flex items-center justify-center gap-xs rounded-md px-md py-sm text-label-lg transition-colors duration-100 ease-out disabled:cursor-not-allowed disabled:opacity-50";

const variants: Record<Variant, string> = {
  primary: "bg-kesarix-orange font-semibold text-on-kesarix-orange hover:bg-kesarix-orange-hover",
  secondary: "border border-border bg-surface text-on-surface hover:bg-surface-subtle",
  ghost: "text-on-surface hover:bg-surface-subtle",
};

type CommonProps = { variant?: Variant; icon?: string; children: ReactNode; className?: string };

export function Button({
  variant = "secondary",
  icon,
  children,
  className = "",
  type = "button",
  ...rest
}: CommonProps & ComponentProps<"button">) {
  return (
    <button type={type} className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {icon && <Icon name={icon} className="text-[18px]" />}
      {children}
    </button>
  );
}

export function ButtonLink({
  variant = "secondary",
  icon,
  children,
  className = "",
  ...rest
}: CommonProps & ComponentProps<typeof Link>) {
  return (
    <Link className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {icon && <Icon name={icon} className="text-[18px]" />}
      {children}
    </Link>
  );
}

/** A plain link styled as a button, for file downloads that must not go through client navigation. */
export function ButtonAnchor({
  variant = "secondary",
  icon,
  children,
  className = "",
  ...rest
}: CommonProps & ComponentProps<"a">) {
  return (
    <a className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {icon && <Icon name={icon} className="text-[18px]" />}
      {children}
    </a>
  );
}
