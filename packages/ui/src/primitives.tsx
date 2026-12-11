import type { ButtonHTMLAttributes, InputHTMLAttributes } from "react";
import { useScratchpadAdapter } from "./adapter.tsx";

export interface SpButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive";
  size?: "default" | "sm" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<SpButtonProps["variant"]>, string> = {
  default:
    "bg-foreground text-background hover:bg-foreground/90",
  secondary:
    "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  outline:
    "border border-input bg-transparent hover:bg-muted hover:text-foreground",
  ghost:
    "hover:bg-muted hover:text-foreground",
  destructive:
    "bg-destructive text-destructive-foreground hover:bg-destructive/90",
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
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
    />
  );
}

export function Input({
  className = "",
  ...rest
}: InputHTMLAttributes<HTMLInputElement>) {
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
