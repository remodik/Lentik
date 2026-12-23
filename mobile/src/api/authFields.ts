export function isValidPin(value: string) {
  return /^\d{4,8}$/.test(value);
}

// Дата без времени. Преобразование в UTC здесь могло бы изменить день рождения.
export function birthdayToISO(value: string, today = new Date()): string | null {
  const match = /^(\d{2})(\.?)(\d{2})\2(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const [, day, , month, year] = match;
  const date = new Date(+year, +month - 1, +day);
  if (+year < 1900 || date > today || date.getMonth() !== +month - 1 || date.getDate() !== +day) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

export function registrationBody(username: string, display_name: string, pin: string, birthday: string) {
  // API различает регистр логина при регистрации и входе.
  return { username: username.trim(), display_name: display_name.trim(), pin, birthday };
}
