import { type VariantProps, cva } from "class-variance-authority";
import {
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Sun,
} from "lucide-react";
import { type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn, useDraggableOffset } from "../lib/utils.js";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-medium transition-colors cursor-pointer select-none min-h-8 min-w-8 aria-disabled:opacity-50 aria-disabled:pointer-events-none disabled:opacity-50 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-sm hover:brightness-110 border border-transparent",
        secondary:
          "bg-secondary text-secondary-foreground border border-border hover:bg-accent hover:text-accent-foreground aria-[pressed=true]:border-primary aria-[pressed=true]:bg-accent aria-[pressed=true]:text-accent-foreground aria-[pressed=true]:shadow-[0_0_0_1px_var(--primary)]",
        outline:
          "bg-card/85 text-foreground border border-border hover:bg-accent hover:text-accent-foreground aria-[pressed=true]:border-primary aria-[pressed=true]:bg-accent aria-[pressed=true]:text-accent-foreground aria-[pressed=true]:shadow-[0_0_0_1px_var(--primary)]",
        ghost:
          "bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary/80 border border-transparent aria-[pressed=true]:bg-accent aria-[pressed=true]:text-accent-foreground aria-[pressed=true]:border-primary/60",
        destructive:
          "bg-destructive text-destructive-foreground border border-transparent hover:brightness-110",
      },
      size: {
        default: "h-9 px-3.5 py-1.5",
        sm: "h-7.5 px-2.5 text-xs rounded-md",
        lg: "h-10 px-5 text-sm rounded-xl",
        icon: "h-8 w-8 p-0",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-tight tracking-tight whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-primary/15 text-primary border-primary/30",
        secondary: "bg-secondary text-secondary-foreground border-border",
        outline: "bg-transparent text-muted-foreground border-border",
        success: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
        warning: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
        destructive: "bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30",
      },
    },
    defaultVariants: {
      variant: "outline",
    },
  },
);

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card text-card-foreground shadow-sm",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-4 pb-2", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-sm font-semibold tracking-tight", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-xs text-muted-foreground leading-relaxed", className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4 pt-2", className)} {...props} />;
}

export interface FloatingPanelProps {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  icon?: ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  dockSide?: "left" | "right";
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onFloatingChange?: (floating: boolean) => void;
  collapsedTabLabel?: string;
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}

/**
 * Shadcn-styled frosted-glass floating studio panel supporting:
 * 1) Edge-docked horizontal slide-in / slide-out drawer mode (`dockSide="left" | "right"`), and
 * 2) Free header drag-out anywhere on screen (double-click header or click Pin to snap back).
 */
export function FloatingPanel({
  title,
  subtitle,
  badge,
  icon,
  collapsible = true,
  defaultCollapsed = false,
  dockSide,
  open: controlledOpen,
  defaultOpen = true,
  onOpenChange,
  onFloatingChange,
  collapsedTabLabel,
  className,
  children,
  ariaLabel,
}: FloatingPanelProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const { offset, resetOffset, dragHandleProps } = useDraggableOffset();
  const isFloating = offset.x !== 0 || offset.y !== 0;

  useEffect(() => {
    onFloatingChange?.(isFloating);
  }, [isFloating, onFloatingChange]);

  const edgeHidden = Boolean(dockSide && !isFloating && !isOpen);
  const slideTransform = dockSide && !isFloating && !isOpen
    ? dockSide === "left"
      ? "translate3d(calc(-100% - 22px), 0, 0)"
      : "translate3d(calc(100% + 22px), 0, 0)"
    : `translate3d(${offset.x}px, ${offset.y}px, 0)`;

  const handleToggleCollapseOrSlide = () => {
    if (dockSide && !isFloating) {
      setOpen(!isOpen);
      return;
    }
    setCollapsed((v) => !v);
  };

  const edgeHandleText = collapsedTabLabel ?? title.replace(/^\d+\.\s*/, "");

  return (
    <>
      {dockSide && !isFloating && !isOpen && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setOpen(true)}
          aria-label={`展开${title}`}
          title={`展开${title}`}
          data-testid={`btn-expand-${dockSide}-panel`}
          className={cn(
            "pointer-events-auto absolute top-0 z-20 studio-glass-panel h-9 rounded-xl px-2.5 text-xs shadow-lg",
            dockSide === "left" ? "left-0" : "right-0",
          )}
        >
          {dockSide === "left" ? (
            <>
              <PanelLeftOpen className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
              <span>{edgeHandleText}</span>
            </>
          ) : (
            <>
              <span>{edgeHandleText}</span>
              <PanelRightOpen className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
            </>
          )}
        </Button>
      )}
      <section
        aria-label={ariaLabel ?? title}
        aria-hidden={edgeHidden}
        inert={edgeHidden || undefined}
        style={{ transform: slideTransform }}
        className={cn(
          "studio-glass-panel rounded-2xl text-card-foreground flex flex-col overflow-hidden",
          !isFloating && dockSide
            ? "transition-transform duration-200 ease-out motion-reduce:transition-none"
            : "transition-shadow duration-200",
          edgeHidden && "pointer-events-none opacity-0 invisible",
          isFloating && "ring-1 ring-primary/35 shadow-2xl",
          className,
        )}
      >
        <header
          {...dragHandleProps}
          title={dockSide ? "按住拖出自由浮动（双击标题栏贴边复位）" : "按住拖动面板位置（双击复位）"}
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border/70 bg-card/35 shrink-0 cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <GripHorizontal className="h-3.5 w-3.5 text-muted-foreground/70 shrink-0" aria-hidden="true" />
            {icon}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold tracking-tight truncate">{title}</span>
                {badge}
              </div>
              {subtitle && !collapsed && (
                <p className="text-[11px] text-muted-foreground truncate m-0">{subtitle}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isFloating && (
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-md shrink-0 text-primary"
                aria-label={`复位${title}到侧边`}
                title="贴边复位"
                onClick={() => {
                  resetOffset();
                  if (dockSide) setOpen(true);
                }}
              >
                <Pin className="h-3 w-3" aria-hidden="true" />
              </Button>
            )}
            {collapsible && (
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 rounded-md shrink-0"
                data-testid={dockSide ? `btn-collapse-${dockSide}-panel` : undefined}
                aria-label={dockSide && !isFloating ? `滑出收起${title}` : collapsed ? `展开${title}` : `收起${title}`}
                aria-expanded={dockSide && !isFloating ? isOpen : !collapsed}
                onClick={handleToggleCollapseOrSlide}
              >
                {dockSide && !isFloating ? (
                  dockSide === "left" ? (
                    <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                ) : collapsed ? (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </Button>
            )}
          </div>
        </header>
        {!collapsed && (
          <div className="p-3.5 overflow-y-auto overscroll-contain flex-1 min-h-0">{children}</div>
        )}
      </section>
    </>
  );
}

export interface StudioDockToolbarProps extends HTMLAttributes<HTMLDivElement> {
  label: string;
  children: ReactNode;
}

/**
 * Single-row vertically centered frosted-glass icon toolbar dock with
 * focusgroup navigation and arrow-key roving tabindex fallback.
 */
export function StudioDockToolbar({ label, className, children, ...props }: StudioDockToolbarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar || "focusGroup" in HTMLElement.prototype) return;
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    if (buttons.length === 0) return;
    if (!buttons.some((b) => b.tabIndex === 0)) {
      buttons.forEach((b, i) => {
        b.tabIndex = i === 0 ? 0 : -1;
      });
    }
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLButtonElement;
      if (buttons.includes(target)) {
        buttons.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        buttons[(idx + 1) % buttons.length]?.focus();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        buttons[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        buttons[buttons.length - 1]?.focus();
      }
    };
    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [children]);

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={label}
      {...({ focusgroup: "toolbar nowrap" } as Record<string, string>)}
      className={cn(
        "studio-glass-panel inline-flex flex-nowrap items-center justify-center gap-1 rounded-full px-2.5 py-1.5",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface DockIconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  icon: ReactNode;
  variant?: ButtonProps["variant"];
  pressed?: boolean;
  indicatorClassName?: string;
}

/**
 * Icon-only toolbar button with vertical centering and accessible hover/focus tooltip.
 */
export function DockIconButton({
  label,
  icon,
  variant,
  pressed,
  indicatorClassName,
  className,
  ...props
}: DockIconButtonProps) {
  const tooltipId = useId();
  const resolvedVariant = variant ?? (pressed ? "default" : "ghost");

  return (
    <Button
      size="icon"
      variant={resolvedVariant}
      aria-label={label}
      aria-describedby={tooltipId}
      aria-pressed={pressed}
      title={label}
      className={cn("group relative h-9 w-9 rounded-full p-0 shrink-0", className)}
      {...props}
    >
      {icon}
      {indicatorClassName && (
        <span
          aria-hidden="true"
          className={cn("absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full", indicatorClassName)}
        />
      )}
      <span
        id={tooltipId}
        role="tooltip"
        className="studio-dock-tooltip rounded-md border border-border bg-popover px-2 py-1 text-[11px] font-medium text-popover-foreground shadow-lg"
      >
        {label}
      </span>
    </Button>
  );
}

export function DockSeparator() {
  return <span role="separator" aria-orientation="vertical" className="h-5 w-px bg-border mx-0.5" />;
}

export interface RangeControlProps {
  label: string;
  value: number;
  displayValue?: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  className?: string;
}

export function RangeControl({
  label,
  value,
  displayValue,
  min,
  max,
  step = 1,
  onChange,
  className,
}: RangeControlProps) {
  return (
    <label className={cn("grid gap-1.5 text-xs", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground font-medium">{label}</span>
        <span className="font-mono text-[11px] text-foreground tabular-nums bg-secondary/80 px-1.5 py-0.5 rounded">
          {displayValue ?? value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 rounded-full cursor-pointer accent-primary"
      />
    </label>
  );
}

export function ThemeToggle({
  resolvedScheme,
  onToggle,
}: {
  resolvedScheme: "light" | "dark";
  onToggle: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onToggle}
      aria-label={resolvedScheme === "dark" ? "切换浅色创作台主题" : "切换深色创作台主题"}
      title={resolvedScheme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
    >
      {resolvedScheme === "dark" ? (
        <>
          <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          <span className="hidden sm:inline">浅色</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
          <span className="hidden sm:inline">深色</span>
        </>
      )}
    </Button>
  );
}
