import * as React from "react";
import { cn } from "../../lib/utils";

const buttonVariants = {
  default: "bg-zinc-100 text-zinc-900 hover:bg-zinc-200 shadow-sm",
  destructive: "bg-rose-600 text-white hover:bg-rose-700 shadow-sm",
  outline: "border border-zinc-800 bg-transparent hover:bg-zinc-900 text-zinc-200",
  secondary: "bg-zinc-800 text-zinc-100 hover:bg-zinc-700",
  ghost: "hover:bg-zinc-900 text-zinc-300 hover:text-zinc-100",
  link: "text-zinc-100 underline-offset-4 hover:underline",
  gradient: "bg-gradient-to-r from-rose-500 via-purple-600 to-indigo-600 text-white hover:opacity-95 shadow-md shadow-rose-500/20",
  success: "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
};

const buttonSizes = {
  default: "h-9 px-4 py-2 text-sm",
  sm: "h-8 rounded-md px-3 text-xs",
  lg: "h-11 rounded-lg px-8 text-base",
  icon: "h-9 w-9 p-0",
};

const Button = React.forwardRef(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400 disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none",
          buttonVariants[variant] || buttonVariants.default,
          buttonSizes[size] || buttonSizes.default,
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
