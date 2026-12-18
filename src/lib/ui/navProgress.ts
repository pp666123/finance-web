/**
 * 換頁進度條的開關（瀏覽器端）。
 * 點連結會自動開始；用 router.push 換頁的地方呼叫 startNav()。網址變了就自動結束。
 */
type Listener = (on: boolean) => void;
const listeners = new Set<Listener>();
let on = false;

export function startNav() {
  if (on) return;
  on = true;
  listeners.forEach((l) => l(true));
}

export function doneNav() {
  if (!on) return;
  on = false;
  listeners.forEach((l) => l(false));
}

export function subscribeNav(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
