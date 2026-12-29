// Icône d'un service de zone : un emoji, ou l'image envoyée par le gérant (adresse d'une photo Zedeka).
export const DEFAULT_SERVICE_ICON = "🛎️";

export const isImageIcon = (icon: string | null | undefined): icon is string => !!icon && /^https?:\/\//.test(icon);

// size : dimensions, arrondi et taille de l'emoji (ex. « h-10 w-10 rounded-xl text-xl »).
export function ServiceIcon({ icon, size }: { icon: string | null | undefined; size: string }) {
  if (isImageIcon(icon)) {
    // eslint-disable-next-line @next/next/no-img-element -- image envoyée par le restaurant
    return <img src={icon} alt="" decoding="async" className={`shrink-0 bg-white object-contain ${size}`} />;
  }
  return <span className={`grid shrink-0 place-items-center bg-sun-soft ${size}`}>{icon || DEFAULT_SERVICE_ICON}</span>;
}
