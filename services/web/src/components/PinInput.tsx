"use client";

import { PIN_HINT } from "@/lib/pin";

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  current?: boolean;
  readOnly?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

// Не задаём maxLength. Длинный вставленный код должен вызвать ошибку,
// а не превратиться в другой, внешне допустимый PIN.
export default function PinInput({ label, value, onChange, current, ...props }: Props) {
  return (
    <div>
      <label htmlFor={props.id} className="block text-base font-semibold text-ink-800">
        {label}
      </label>
      <p className="text-sm text-ink-600 mb-2" id={props.id + "-hint"}>{PIN_HINT}</p>
      <input
        {...props}
        aria-describedby={[props.id + "-hint", props["aria-describedby"]].filter(Boolean).join(" ")}
        type="password"
        inputMode="numeric"
        autoComplete={current ? "current-password" : "new-password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="glass-input w-full text-lg tracking-widest"
      />
    </div>
  );
}
