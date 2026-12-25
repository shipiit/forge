import { useId, type InputHTMLAttributes } from 'react';

export const INPUT =
  'h-9 w-full rounded-lg border border-line/[0.14] bg-canvas px-3 text-[13.5px] text-text placeholder:text-faint hover:border-line/25 disabled:opacity-50 aria-[invalid=true]:border-bad';

/** A labelled input that says what is wrong with it. */
export function Field({ label, error, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | undefined; hint?: string }) {
  const id = useId();
  const about = error || hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">
        {label}
      </label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={about ? `${id}-about` : undefined} className={INPUT} {...input} />
      {about && (
        <p id={`${id}-about`} className={`mt-1.5 text-[12.5px] ${error ? 'text-bad' : 'text-muted'}`}>
          {about}
        </p>
      )}
    </div>
  );
}
