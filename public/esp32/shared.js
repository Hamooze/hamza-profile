// Used by the main page and the Controls page.
export function forgetEverything() { localStorage.removeItem('keychain'); localStorage.removeItem('keychain.state'); globalThis.caches?.delete('keychain'); }

// Two taps for things that cannot be undone.
export function sure(el, question, run) {
  const label = el.textContent;
  el.onclick = () => {
    if (el.classList.contains('sure')) return run();
    el.classList.add('sure'); el.textContent = question;
    setTimeout(() => { el.classList.remove('sure'); el.textContent = label; }, 3000);
  };
}
