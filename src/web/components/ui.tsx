import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Check, ChevronDown, Copy, X } from 'lucide-react';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

// -------------------------------------------------------------------- button

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type ButtonSize = 'sm' | 'md' | 'icon' | 'xs';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-brand-ink hover:brightness-105 border border-transparent shadow-[0_0_0_1px_rgba(52,211,180,0.25)]',
  secondary: 'bg-raised text-ink border border-line hover:border-line-strong hover:bg-elevated',
  ghost: 'bg-transparent text-muted hover:text-ink hover:bg-raised border border-transparent',
  danger: 'bg-danger/10 text-danger border border-danger/30 hover:bg-danger/15',
  outline: 'bg-transparent text-ink border border-line hover:bg-raised',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-[11px] rounded-md gap-1',
  sm: 'h-7 px-2.5 text-xs rounded-lg gap-1.5',
  md: 'h-9 px-3.5 text-[13px] rounded-lg gap-2',
  icon: 'h-8 w-8 rounded-lg justify-center',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }>(
  ({ className, variant = 'secondary', size = 'sm', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 select-none',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

export function IconButton({
  className,
  variant = 'ghost',
  size = 'icon',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <Button variant={variant} size={size} className={cn('shrink-0', className)} {...props}>
      {children}
    </Button>
  );
}

// --------------------------------------------------------------------- badge

type Tone = 'neutral' | 'brand' | 'waiting' | 'danger' | 'success' | 'review' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-raised text-muted border-line',
  brand: 'bg-brand/10 text-brand border-brand/25',
  waiting: 'bg-waiting/10 text-waiting border-waiting/25',
  danger: 'bg-danger/10 text-danger border-danger/25',
  success: 'bg-success/10 text-success border-success/25',
  review: 'bg-review/10 text-review border-review/25',
  info: 'bg-info/10 text-info border-info/25',
};

export function Badge({ tone = 'neutral', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-[1px] text-[10.5px] font-medium leading-4', TONES[tone], className)}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line bg-raised px-1.5 py-[1px] font-mono text-[10px] text-muted">{children}</kbd>
  );
}

// -------------------------------------------------------------------- avatar

export function Avatar({
  name,
  emoji,
  color = '#34D3B4',
  size = 24,
  className,
}: {
  name?: string;
  emoji?: string;
  color?: string;
  size?: number;
  className?: string;
}) {
  const label = emoji ?? name?.slice(0, 1)?.toUpperCase() ?? '?';
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full border font-medium', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.46),
        background: `${color}1f`,
        borderColor: `${color}59`,
        color,
      }}
      title={name}
    >
      {label}
    </span>
  );
}

// -------------------------------------------------------------------- inputs

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-[13px] text-ink placeholder:text-faint focus:border-brand/50 focus:outline-none',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'w-full resize-none rounded-lg border border-line bg-canvas px-3 py-2 text-[13px] leading-relaxed text-ink placeholder:text-faint focus:border-brand/50 focus:outline-none',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <div className="relative">
    <select
      ref={ref}
      className={cn(
        'h-8 w-full appearance-none rounded-lg border border-line bg-canvas pl-2.5 pr-7 text-[13px] text-ink focus:border-brand/50 focus:outline-none',
        className,
      )}
      {...props}
    >
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
  </div>
));
Select.displayName = 'Select';

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-[11.5px] font-medium text-muted">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-4 text-faint">{hint}</span> : null}
    </label>
  );
}

export function Switch({ checked, onCheckedChange, disabled }: { checked: boolean; onCheckedChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      className={cn(
        'relative h-[18px] w-8 shrink-0 rounded-full border border-line transition-colors',
        checked ? 'bg-brand/80' : 'bg-raised',
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[15px]' : 'translate-x-[1px]',
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label?: ReactNode }) {
  return (
    <button type="button" className="flex items-center gap-2 text-left text-[12.5px] text-ink" onClick={() => onChange(!checked)}>
      <span
        className={cn(
          'flex h-4 w-4 items-center justify-center rounded border',
          checked ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong bg-canvas text-transparent',
        )}
      >
        <Check className="h-3 w-3" />
      </span>
      {label}
    </button>
  );
}

// ------------------------------------------------------------------ tooltip

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tip({ label, children, side = 'right' }: { label: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={8}
          className="z-[80] max-w-[260px] rounded-md border border-line bg-elevated px-2 py-1 text-[11.5px] text-ink shadow-xl animate-in"
        >
          {label}
          <TooltipPrimitive.Arrow className="fill-elevated" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

// -------------------------------------------------------------------- dialog

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  children,
  className,
  title,
  description,
  footer,
  width = 'w-[560px]',
}: {
  children?: ReactNode;
  className?: string;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] animate-in" />
      <DialogPrimitive.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-[71] flex max-h-[86vh] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-2xl animate-rise',
          width,
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-[14px] font-semibold text-ink">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-[12px] text-muted">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close className="rounded-md p-1 text-muted hover:bg-raised hover:text-ink">
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scroll-thin">{children}</div>
        {footer ? <div className="flex items-center justify-end gap-2 border-t border-line bg-raised/40 px-5 py-3">{footer}</div> : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

// --------------------------------------------------------------- dropdown

export const Dropdown = DropdownMenuPrimitive.Root;
export const DropdownTrigger = DropdownMenuPrimitive.Trigger;

export function DropdownContent({ children, align = 'end' }: { children: ReactNode; align?: 'start' | 'center' | 'end' }) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        align={align}
        sideOffset={6}
        className="z-[75] min-w-[180px] overflow-hidden rounded-lg border border-line bg-elevated p-1 shadow-xl animate-in"
      >
        {children}
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownItem({
  children,
  onSelect,
  danger,
  disabled,
}: {
  children: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Item
      disabled={disabled}
      onSelect={(event) => {
        event.preventDefault();
        onSelect?.();
      }}
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] outline-none',
        danger ? 'text-danger focus:bg-danger/10' : 'text-ink focus:bg-raised',
        disabled && 'cursor-not-allowed opacity-40',
      )}
    >
      {children}
    </DropdownMenuPrimitive.Item>
  );
}

export function DropdownSeparator() {
  return <DropdownMenuPrimitive.Separator className="my-1 h-px bg-line" />;
}

export function DropdownLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-faint">{children}</div>;
}

// --------------------------------------------------------------------- tabs

export const Tabs = TabsPrimitive.Root;

export function TabsList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <TabsPrimitive.List className={cn('flex items-center gap-1 border-b border-line px-1', className)}>{children}</TabsPrimitive.List>
  );
}

export function TabsTrigger({ value, children }: { value: string; children: ReactNode }) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="relative -mb-px border-b-2 border-transparent px-2.5 py-2 text-[12.5px] text-muted outline-none transition-colors hover:text-ink data-[state=active]:border-brand data-[state=active]:text-ink"
    >
      {children}
    </TabsPrimitive.Trigger>
  );
}

export function TabsContent({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  return (
    <TabsPrimitive.Content value={value} className={cn('outline-none', className)}>
      {children}
    </TabsPrimitive.Content>
  );
}

// ------------------------------------------------------------------ feedback

export function Spinner({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn('inline-block animate-spin rounded-full border-2 border-current border-t-transparent opacity-70', className)}
      style={{ width: size, height: size }}
    />
  );
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ? <div className="text-faint">{icon}</div> : null}
      <div className="text-[12.5px] text-muted">{title}</div>
      {hint ? <div className="max-w-[260px] text-[11.5px] leading-5 text-faint">{hint}</div> : null}
      {action}
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={() => {
        void navigator.clipboard.writeText(value);
      }}
      title={label ?? 'Copy'}
    >
      <Copy className="h-3 w-3" />
    </Button>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-line', className)} />;
}
