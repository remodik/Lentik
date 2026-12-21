// Dev build можно направить на локальный API через EXPO_PUBLIC_API_BASE_URL.
const defaultApiBaseUrl = __DEV__ ? "http://192.168.1.100:8000" : "https://lentik.onrender.com";

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL || defaultApiBaseUrl).replace(/\/+$/, "");
