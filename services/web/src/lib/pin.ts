export function isValidPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export const PIN_HINT = "От 4 до 8 цифр";
export const PIN_ERROR = "Введите PIN-код из 4–8 цифр";
