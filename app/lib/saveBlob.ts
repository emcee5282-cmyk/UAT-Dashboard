// Browser-only at call time (no 'use client': newAccountTemplate.ts, which
// is also loaded on the server, imports it). Saves a file built in the browser (an export, a template, a chat photo).
// - Inside the Notes Android app: hands the bytes to the app's JavaScript
//   bridge (window.NotesAppBridge, android/…/MainActivity.java), which saves
//   them to Downloads and shows a notification. A WebView can't download a
//   blob: URL by itself, and Android's DownloadManager can't fetch one.
// - Everywhere else: the usual <a download> on an object URL.
// Never touches the server, so it can't count as session activity.

type NotesAppBridge = { saveFile(base64: string, fileName: string, mimeType: string): void };

function bridge(): NotesAppBridge | null {
  const b = (window as unknown as { NotesAppBridge?: NotesAppBridge }).NotesAppBridge;
  return b && typeof b.saveFile === 'function' ? b : null;
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function saveBlob(blob: Blob, fileName: string): Promise<void> {
  const app = bridge();
  if (app) {
    app.saveFile(await toBase64(blob), fileName, blob.type || 'application/octet-stream');
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
