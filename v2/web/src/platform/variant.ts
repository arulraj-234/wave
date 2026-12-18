export type AppVariant = 'player' | 'full';

export const APP_VARIANT: AppVariant =
  import.meta.env.VITE_APP_VARIANT === 'full' ? 'full' : 'player';

export const IS_FULL_EDITION = APP_VARIANT === 'full';
