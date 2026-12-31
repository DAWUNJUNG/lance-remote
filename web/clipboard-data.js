export const hasHtmlMedia = (html) => /<(?:img|svg|picture|canvas|video|object)\b|data:image\//i.test(html);

export function mimeToExt(type) {
  const sub = String(type || '').toLowerCase().split('/')[1]?.split(';')[0]?.split('+')[0] || '';
  if (sub === 'jpeg') return 'jpg';
  if (/^[a-z0-9]+$/.test(sub)) return sub;
  return 'png';
}

export function extractClipboardData(dt) {
  if (!dt) return { kind: 'empty' };
  const rawFiles = Array.from(dt.files || []);
  if (!rawFiles.length && dt.items) {
    for (const item of dt.items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) rawFiles.push(f);
      }
    }
  }
  if (rawFiles.length) {
    const ts = Date.now();
    const files = rawFiles.map((file, i) => {
      if (file.name && file.name.trim()) return file;
      const ext = mimeToExt(file.type);
      const suffix = rawFiles.length > 1 ? `-${i + 1}` : '';
      return new File([file], `clipboard-${ts}${suffix}.${ext}`, {
        type: file.type,
        lastModified: file.lastModified,
      });
    });
    return { kind: 'files', files };
  }
  const html = dt.getData('text/html');
  const text = dt.getData('text/plain');
  if (html && (hasHtmlMedia(html) || !text)) return { kind: 'html', html, text };
  if (text) return { kind: 'text', text };
  return { kind: 'empty' };
}

/** Files and pictures copied on a remote computer stay there. This, on the clipboard here, says so to the page of another one. */
const LEFT_THERE = 'web application/x-tailremote-left-there';
const mayReadUnasked = async () =>
  (await navigator.permissions?.query({ name: 'clipboard-read' }).catch(() => null))?.state === 'granted';

export async function noteLeftThere(note) {
  if (!globalThis.ClipboardItem?.supports?.(LEFT_THERE) || !await mayReadUnasked()) return false;
  const blob = new Blob([JSON.stringify(note)], { type: LEFT_THERE });
  return navigator.clipboard.write([new ClipboardItem({ [LEFT_THERE]: blob })]).then(() => true, () => false);
}

/** A paste event does not show the note. */
export async function readLeftThere() {
  if (!await mayReadUnasked()) return null;
  const payload = await readWebClipboard(navigator.clipboard);
  return payload?.kind === 'left-there' ? payload : null;
}

async function parseLeftThere(blob) {
  const note = JSON.parse(await blob.text());
  const text = (v) => (typeof v === 'string' ? v.slice(0, 300) : '');
  return { kind: 'left-there', id: text(note.id), from: text(note.from), name: text(note.name), file: text(note.file), count: Number(note.count) || 0 };
}

export async function readClipboardPayload(clipboard) {
  const payload = await readWebClipboard(clipboard);
  if (payload && payload.kind !== 'empty') return payload;
  // The shell can always read text; the page may lack focus or permission.
  const text = await globalThis.trNative?.clipboardRead?.().catch(() => '');
  return text ? { kind: 'text', text } : payload;
}

export const canWriteClipboard = () =>
  Boolean(globalThis.trNative?.clipboardWrite || navigator.clipboard?.writeText);

export const writeClipboardText = (text) =>
  (globalThis.trNative?.clipboardWrite ? globalThis.trNative.clipboardWrite(text) : navigator.clipboard.writeText(text));

async function readWebClipboard(clipboard) {
  if (!clipboard) return null;
  try {
    if (typeof clipboard.read === 'function') {
      const items = await clipboard.read();
      const note = items.find((item) => item.types.includes(LEFT_THERE));
      if (note) return await parseLeftThere(await note.getType(LEFT_THERE));
      for (const item of items) {
        const imgType =
          item.types.find((type) => type === 'image/png') ||
          item.types.find((type) => type === 'image/jpeg') ||
          item.types.find((type) => type.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = mimeToExt(imgType);
          const file = new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imgType });
          return { kind: 'files', files: [file] };
        }
      }
      let cachedPlainText;
      const getPlainText = async (preferredItem) => {
        if (preferredItem?.types.includes('text/plain')) {
          return await (await preferredItem.getType('text/plain')).text();
        }
        if (cachedPlainText === undefined) {
          const textItem = items.find((i) => i.types.includes('text/plain'));
          cachedPlainText = textItem ? await (await textItem.getType('text/plain')).text() : '';
        }
        return cachedPlainText;
      };
      let firstText = '';
      for (const item of items) {
        if (item.types.includes('text/html')) {
          const html = await (await item.getType('text/html')).text();
          const text = await getPlainText(item);
          if (html && (hasHtmlMedia(html) || !text)) {
            return { kind: 'html', html, text };
          }
          if (!firstText && text) firstText = text;
        }
      }
      const text = firstText || await getPlainText();
      if (text) return { kind: 'text', text };
      if (typeof clipboard.readText === 'function') {
        try {
          const fallbackText = await clipboard.readText();
          if (fallbackText) return { kind: 'text', text: fallbackText };
        } catch {}
      }
      return { kind: 'empty' };
    }
    if (typeof clipboard.readText !== 'function') return null;
    const text = await clipboard.readText();
    if (text) return { kind: 'text', text };
    return { kind: 'empty' };
  } catch {
    return null;
  }
}

export function copyTextViaExecCommand(text) {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function' || typeof document.createElement !== 'function') {
    return false;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute?.('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;font-size:16px';
  document.body.append(ta);
  ta.focus?.({ preventScroll: true });
  ta.select?.();
  ta.setSelectionRange?.(0, text.length);
  let ok = false;
  try {
    ok = Boolean(document.execCommand('copy'));
  } catch {}
  ta.value = '';
  ta.remove?.();
  return ok;
}

export async function copyTextToClipboard(text) {
  if (canWriteClipboard()) {
    try {
      await writeClipboardText(text);
      return true;
    } catch {}
  }
  return copyTextViaExecCommand(text);
}
