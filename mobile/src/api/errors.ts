import axios from "axios";

// Старые маршруты FastAPI возвращают строки вместо кодов. Пользователю
// показываем только известные сообщения, без трассировок и ответов прокси.
const legacyMessages = new Map([
  ["Логин уже занят", "Логин уже занят. Выберите другой."],
  ["Инвайт истёк", "Срок приглашения истёк. Попросите родных прислать новое."],
  ["Инвайт не найден", "Приглашение не найдено. Проверьте ссылку или код."],
  ["Лимит использований инвайта исчерпан", "Приглашение уже использовано. Попросите родных прислать новое."],
  ["Ты уже в этой семье", "Вы уже в этой семье."],
  ["Неверный текущий PIN", "Проверьте текущий PIN-код."],
  ["Неверный код подтверждения", "Проверьте код подтверждения."],
  ["Неверный или использованный код", "Неверный или использованный код. Введите новый код."],
  ["Начните настройку двухфакторной защиты заново", "Начните настройку двухфакторной защиты заново."],
  ["Конец события должен быть позже начала", "Укажите время окончания позже начала события."],
  ["Дата открытия должна быть в будущем", "Выберите будущую дату открытия."],
  ["Капсула ещё не открыта", "Капсула ещё не открыта."],
  ["Капсула открыта — записи нельзя удалять", "Из открытой капсулы нельзя удалять записи."],
  ["Капсула уже открыта — добавлять записи нельзя", "В открытую капсулу нельзя добавлять записи."],
  ["Сообщение для ответа больше недоступно.", "Сообщение для ответа больше недоступно."],
  ["Неподдерживаемый формат файла", "Выберите файл другого формата."],
  ["Нельзя связать человека с самим собой", "Выберите двух разных людей."],
  ["Связь уже существует", "Такая связь уже есть в семейном древе."],
  ["Связь приведёт к циклу в родословной", "Проверьте родственные связи в семейном древе."],
  ["Этот пользователь уже привязан к другой карточке", "У этого человека уже есть карточка."],
  ["Not a family member", "У вас нет доступа к этой семье."],
  ["Splits sum must equal amount", "Сумма долей должна совпадать с общей суммой."],
  ["All split users must be family members", "Обновите список участников и выберите доли заново."],
  ["Payer must be a family member", "Выберите плательщика из этой семьи."],
  ["Transfer ownership before leaving", "Сначала передайте права владельца другому участнику."],
]);

// Retry-After приходит в секундах или в виде HTTP-даты.
export function retryAfterSeconds(err: unknown, now = Date.now()): number | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 429) return null;
  const headers = err.response.headers;
  const value = String(headers?.["retry-after"] ?? headers?.["Retry-After"] ?? "").trim();
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds * 1000) ? Math.max(1, seconds) : null;
  }
  if (!value.endsWith(" GMT")) return null;
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return null;
  const serverTime = Date.parse(String(headers?.date ?? headers?.Date ?? ""));
  return Math.max(1, Math.ceil((date - (Number.isFinite(serverTime) ? serverTime : now)) / 1000));
}

export function apiErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) {
      return err.code === "ECONNABORTED" || err.code === "ETIMEDOUT"
        ? "Сервер не успел ответить. Попробуйте ещё раз через минуту."
        : "Нет связи с сервером. Проверьте подключение к интернету.";
    }
    const { status, data } = err.response;
    if (status >= 500) return "Сервис временно недоступен. Попробуйте позже.";
    if (status === 429) return "Слишком много попыток. Подождите немного.";
    const detail = data?.detail;
    if (status === 403 && detail?.code === "account_banned") return "Аккаунт заблокирован.";
    const message = legacyMessages.get(detail);
    if (message) return message;
    if (status === 401) return "Сеанс завершён. Войдите заново.";
    if (status === 403) return "Для этого действия нет доступа.";
    if (status === 413) return "Файл слишком большой. Выберите файл поменьше.";
    if (status === 415) return "Выберите файл другого формата.";
    if (status === 422) return "Проверьте введённые данные и попробуйте ещё раз.";
  }
  return fallback;
}
