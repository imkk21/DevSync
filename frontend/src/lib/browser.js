import { toast } from '../store/toastStore';

// Save text or a Blob to this device
export function saveAs(name, data, type = 'text/plain') {
  const href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href, download: name.replace(/[^\w. -]+/g, '-') || 'file' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export async function copyText(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(done, { tone: 'success' });
  } catch {
    toast(text.length < 200 ? `Couldn't copy. Here it is: ${text}` : "Couldn't copy. Your browser blocked it.", { duration: 10000 });
  }
}

// The phone's own share sheet where there is one, else copy
export async function shareLink(title, url) {
  if (!navigator.share) return copyText(url, 'Link copied');
  try {
    await navigator.share({ title, url });
  } catch (err) {
    if (err.name !== 'AbortError') await copyText(url, 'Link copied'); // AbortError: they closed the sheet
  }
}
