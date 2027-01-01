import type {
  ButtonHTMLAttributes,
  ComponentProps,
} from "react";
import { useScratchpadAdapter } from "./adapter.tsx";

export interface SpButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive";
  size?: "default" | "sm" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<SpButtonProps["variant"]>, string> = {
  default: "sp-btn sp-btn-primary font-semibold",
  secondary: "sp-btn sp-btn-tonal",
  outline: "sp-btn sp-btn-tonal",
  ghost: "sp-btn sp-btn-ghost hover:text-foreground",
  destructive: "sp-btn sp-btn-danger",
};

const SIZE_CLASSES: Record<NonNullable<SpButtonProps["size"]>, string> = {
  default: "h-9 px-4 py-2 text-sm",
  sm: "h-7 px-2.5 text-xs",
  icon: "size-7",
};

export function Button({
  variant = "default",
  size = "default",
  className = "",
  ...rest
}: SpButtonProps) {
  return (
    <button
      {...rest}
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium focus-visible:outline-none disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
    />
  );
}

export function Input({
  className = "",
  ...rest
}: ComponentProps<"input">) {
  return (
    <input
      {...rest}
      className={`flex h-8 w-full rounded-md border border-input bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    />
  );
}

export function Icon({
  name,
  fallback,
  className,
}: {
  name: string;
  fallback?: string;
  className?: string;
}) {
  const { renderers } = useScratchpadAdapter();
  const HostIcon = renderers.Icon;
  return <HostIcon name={name} fallback={fallback} className={className} />;
}

export function DragGripSvg({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx="5.5" cy="3.5" r="1.2" />
      <circle cx="10.5" cy="3.5" r="1.2" />
      <circle cx="5.5" cy="8" r="1.2" />
      <circle cx="10.5" cy="8" r="1.2" />
      <circle cx="5.5" cy="12.5" r="1.2" />
      <circle cx="10.5" cy="12.5" r="1.2" />
    </svg>
  );
}
