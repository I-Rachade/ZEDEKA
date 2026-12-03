// Firefox (navigation privée, cookies bloqués) lève « SecurityError: The operation is insecure »
// dès qu'on lit navigator.serviceWorker. On renvoie alors null, comme sur un navigateur sans service worker.
export function serviceWorkers(): ServiceWorkerContainer | null {
  try {
    return typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
  } catch {
    return null;
  }
}
