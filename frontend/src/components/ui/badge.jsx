import * as React from "react";
import { cn } from "../../lib/utils";

const badgeVariants = {
  default: "bg-zinc-100 text-zinc-900 hover:bg-zinc-100/80 border-transparent",
  secondary: "bg-zinc-800 text-zinc-300 hover:bg-zinc-800/80 border-transparent",
  destructive: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  success: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  warning: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  info: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  purple: "bg-purple-500/10 text-purple-400 border-purple-500/20",
  outline: "text-zinc-400 border-zinc-800",
};

function Badge({ className, variant = "default", ...props }) {
  const variantClass = badgeVariants[variant] || badgeVariants.default;
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-400 focus:ring-offset-2",
        variantClass,
        className
      )}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
