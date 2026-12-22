type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  id: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

export default function SecondFactorInput({ label, onChange, ...props }: Props) {
  return (
    <div>
      <label htmlFor={props.id} className="block font-semibold mb-2">{label}</label>
      <input
        {...props}
        type="text"
        onChange={(event) => onChange(event.target.value)}
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus
        required
        maxLength={64}
        className="glass-input"
      />
    </div>
  );
}
