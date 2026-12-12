type IconProps = {
  /** Material Symbols name, e.g. "account_balance_wallet" */
  name: string;
  className?: string;
  filled?: boolean;
  /** Provide only when the icon stands alone and conveys meaning. */
  label?: string;
};

export function Icon({ name, className = "", filled = false, label }: IconProps) {
  return (
    <span
      className={`material-symbols-outlined ${filled ? "icon-filled" : ""} ${className}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    >
      {name}
    </span>
  );
}
