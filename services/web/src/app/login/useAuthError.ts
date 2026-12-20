import { useId, useState } from "react";

// Сохраняем связь ошибки с полем и после повторной отправки формы.
export function useAuthError() {
  const errorId = useId();
  const [error, update] = useState("");
  const [field, setField] = useState("");

  function setError(message: string, id = "") {
    update(message);
    setField(id);
    if (id) document.getElementById(id)?.focus();
  }

  function fieldProps(id: string) {
    return {
      id,
      "aria-invalid": field === id || undefined,
      "aria-describedby": field === id ? errorId : undefined,
    };
  }

  return { error, setError, errorId, fieldProps };
}
