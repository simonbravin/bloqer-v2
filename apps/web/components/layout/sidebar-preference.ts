const STORAGE_KEY = "bloqer:sidebar-open";
const STORE_CHANGE_EVENT = "bloqer:sidebar-store-change";
let unsavedOpen: boolean | undefined;

export function readSidebarOpen(): boolean {
  if (unsavedOpen !== undefined) return unsavedOpen;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeSidebarOpen(open: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(open));
    unsavedOpen = undefined;
  } catch {
    // Keep the control operable in this tab if the browser rejects preference writes.
    unsavedOpen = open;
  }
  window.dispatchEvent(new Event(STORE_CHANGE_EVENT));
}

export function subscribeSidebarOpen(onStoreChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    unsavedOpen = undefined;
    onStoreChange();
  };
  window.addEventListener(STORE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STORE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}
