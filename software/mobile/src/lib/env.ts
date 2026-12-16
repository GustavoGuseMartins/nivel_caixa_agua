/** EXPO_PUBLIC_* é embutido no bundle em tempo de build. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000').replace(/\/$/, '');
