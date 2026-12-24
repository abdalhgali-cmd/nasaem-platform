import * as React from "react";
import { cn } from "@/lib/utils";

// Content is there from the first paint: nothing waits for scrolling or for
// scripts to become readable. Kept as components so pages need no rewriting.
type FadeInProps = { children: React.ReactNode; className?: string; delay?: number; direction?: "up" | "none"; as?: "div" | "li" };

export function FadeIn({ children, className, as: Component = "div" }: FadeInProps) {
  return <Component className={cn(className)}>{children}</Component>;
}

export function Stagger({ children, className }: { children: React.ReactNode; className?: string; staggerDelay?: number }) {
  return <div className={cn(className)}>{children}</div>;
}
