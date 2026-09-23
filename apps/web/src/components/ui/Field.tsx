import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { forwardRef, useId } from "react";

/** Contrôles de formulaire : un vrai libellé, une zone d'erreur annoncée, un anneau de focus visible. */

interface FieldWrapperProps {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}

export function FieldWrapper({ label, error, hint, required, htmlFor, children, className = "" }: FieldWrapperProps) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="field-label">
        {label}
        {required ? <span className="ms-0.5 text-bad-500">*</span> : null}
      </label>
      {children}
      {hint && !error ? <p className="mt-1.5 text-xs text-ink-500">{hint}</p> : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const CONTROL =
  "w-full rounded-lg border bg-surface px-3 py-2.5 text-sm text-ink-900 transition-colors placeholder:text-ink-400 hover:border-ink-300 focus:border-brand-400 disabled:bg-ink-50 disabled:text-ink-500 disabled:hover:border-ink-200";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  wrapperClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, id, required, className = "", wrapperClassName = "", ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <FieldWrapper label={label} error={error} hint={hint} required={required} htmlFor={inputId} className={wrapperClassName}>
      <input
        {...props}
        id={inputId}
        ref={ref}
        required={required}
        aria-invalid={error ? true : undefined}
        className={`${CONTROL} ${error ? "border-bad-500 bg-bad-50/40" : "border-ink-200"} ${className}`}
      />
    </FieldWrapper>
  );
});

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  wrapperClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, id, required, className = "", wrapperClassName = "", ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <FieldWrapper label={label} error={error} hint={hint} required={required} htmlFor={inputId} className={wrapperClassName}>
      <textarea
        {...props}
        id={inputId}
        ref={ref}
        required={required}
        rows={props.rows ?? 3}
        aria-invalid={error ? true : undefined}
        className={`${CONTROL} ${error ? "border-bad-500 bg-bad-50/40" : "border-ink-200"} ${className}`}
      />
    </FieldWrapper>
  );
});

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
  wrapperClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, id, required, children, className = "", wrapperClassName = "", ...props },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  return (
    <FieldWrapper label={label} error={error} hint={hint} required={required} htmlFor={selectId} className={wrapperClassName}>
      <select
        {...props}
        id={selectId}
        ref={ref}
        required={required}
        aria-invalid={error ? true : undefined}
        className={`${CONTROL} ${error ? "border-bad-500 bg-bad-50/40" : "border-ink-200"} ${className}`}
      >
        {children}
      </select>
    </FieldWrapper>
  );
});

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
  description?: string;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, description, id, className = "", ...props }, ref) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <div className="flex items-start gap-2.5">
      <input {...props} ref={ref} id={inputId} type="checkbox" className={`border-ink-300 text-brand-600 focus:ring-brand-500 mt-0.5 size-4 rounded ${className}`} />
      <label htmlFor={inputId} className="text-sm text-ink-700">
        {label}
        {description ? <span className="block text-xs text-ink-500">{description}</span> : null}
      </label>
    </div>
  );
});

/** Un interrupteur : la même chose qu'une case, en plus lisible pour un réglage. */
export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-4 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <span>
        <span className="block text-sm font-medium text-ink-800">{label}</span>
        {description ? <span className="block text-xs text-ink-500">{description}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-brand-600" : "bg-ink-300"}`}
      >
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? "start-[1.375rem]" : "start-0.5"}`} />
      </button>
    </label>
  );
}
