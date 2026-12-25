// Тёплая палитра — удобно для пожилых пользователей
const warm = {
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
  inputBorder: "#937762",
  error: "#C0392B",
  success: "#186C3D",
  white: "#FFFFFF",
  onPrimary: "#FFFFFF",
  online: "#186C3D",
  offline: "#BDC3C7",
  bubbleMine: "#845437", // Мои сообщения — насыщенный терракот
  bubbleTheirs: "#f0e8da", // Чужие сообщения — тёплый светлый
};

// Основной текст — 18, вспомогательные подписи — 14–16
const normal = {
  xs: 14,
  sm: 16,
  base: 18,
  lg: 20,
  xl: 24,
  "2xl": 28,
  "3xl": 34,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  "2xl": 48,
} as const;

// Переходами экранов и диалогов управляют системные механизмы.
export const motion = {
  reveal: 220,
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

export const themeNames = {
  warm: "Тёплый", dark: "Тёмный", retro: "Ретро", sakura: "Сакура", cyberpunk: "Киберпанк",
};
export type ThemeId = keyof typeof themeNames;
type Appearance = { theme: ThemeId; large: boolean };

const dark = {
  ...warm, background: "#211D1A", surface: "#302925", surfaceWarm: "#4D372A",
  primary: "#FFBD8F", primaryLight: "#6F5442", primaryDark: "#FFD1AC", onPrimary: "#28190F",
  text: "#FFF7EE", textSecondary: "#E6CFBF", textMuted: "#D4B9A6",
  border: "#806B5D", inputBg: "#241E1A", inputBorder: "#AB9383", error: "#FFABA0", success: "#86DCA6",
  online: "#86DCA6", offline: "#AD9F98", bubbleMine: "#FFBD8F", bubbleTheirs: "#463B33",
};

const palettes: Record<ThemeId, typeof warm> = {
  warm, dark,
  retro: {
    ...warm, background: "#FAF4D6", surface: "#FFFDF1", surfaceWarm: "#FCE6BE",
    inputBg: "#FFF7E4", primary: "#8F4300", primaryDark: "#783900", border: "#C9B493",
    bubbleMine: "#844208", bubbleTheirs: "#F6E6C7",
  },
  sakura: {
    ...warm, background: "#FFF5FA", surfaceWarm: "#FDE3EF", primary: "#993563", primaryDark: "#873157",
    primaryLight: "#F4CDDE", inputBg: "#FFF8FA", inputBorder: "#A26382", text: "#371928", textSecondary: "#734557",
    border: "#E3C6D1", bubbleMine: "#973760", bubbleTheirs: "#FAE1EC",
  },
  cyberpunk: {
    ...dark, background: "#101421", surface: "#1C2135", surfaceWarm: "#25394C",
    primary: "#61F1D4", primaryDark: "#86FBE4", primaryLight: "#45778A", onPrimary: "#08171E",
    text: "#FAF9FF", textSecondary: "#D9D9F3", textMuted: "#BEC8E7", border: "#586181",
    inputBg: "#141C2D", inputBorder: "#8292BB", bubbleMine: "#61F1D4", bubbleTheirs: "#303450",
  },
};

export const colors = { ...warm };
export const fontSize = { ...normal };
export const appearanceKey = "lentik_appearance";
let appearance: Appearance = { theme: "warm", large: false };
const listeners = new Set<() => void>();
const rebuild = new Set<() => void>();

// Создаём новые объекты стилей только при смене темы. Экраны и черновики остаются смонтированными.
export function themedStyles<T extends object>(createStyles: () => T): T {
  const styles = { ...createStyles() };
  rebuild.add(() => { Object.assign(styles, createStyles()); });
  return styles;
}

export function watchAppearance(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function readAppearance() { return appearance; }

export function applyAppearance(next: Appearance) {
  if (!Object.prototype.hasOwnProperty.call(themeNames, next?.theme) || typeof next.large !== "boolean") return;
  if (next.theme === appearance.theme && next.large === appearance.large) return;
  appearance = next;
  Object.assign(colors, palettes[next.theme]);
  for (const key of Object.keys(normal) as (keyof typeof normal)[]) {
    fontSize[key] = Math.round(normal[key] * (next.large ? 1.18 : 1));
  }
  rebuild.forEach(update => update());
  listeners.forEach(listener => listener());
}
