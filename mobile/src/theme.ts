// Тёплая палитра — удобно для пожилых пользователей
export const colors = {
  background: "#FFF8F0", // Тёплый белый / бежевый фон
  surface: "#FFFFFF",
  surfaceWarm: "#FEF0E0",
  primary: "#845437",
  primaryLight: "#F5D5B8",
  primaryDark: "#8B4520",
  text: "#2D1B0E", // Тёмно-коричневый (хороший контраст)
  textSecondary: "#7A5C4A",
  textMuted: "#735948",
  border: "#E8D5C0",
  inputBg: "#FDF4EC",
  error: "#C0392B",
  success: "#186C3D",
  white: "#FFFFFF",
  online: "#186C3D",
  offline: "#BDC3C7",
  bubbleMine: "#845437", // Мои сообщения — насыщенный терракот
  bubbleTheirs: "#f0e8da", // Чужие сообщения — тёплый светлый
} as const;

// Основной текст — 18, вспомогательные подписи — 14–16
export const fontSize = {
  xs: 14,
  sm: 16,
  base: 18,
  lg: 20,
  xl: 24,
  "2xl": 28,
  "3xl": 34,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  "2xl": 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 20,
  full: 9999,
} as const;

// Размер основных кнопок
export const buttonH = 58;
export const touchMin = 56;
