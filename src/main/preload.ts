import { contextBridge, ipcRenderer, webUtils } from "electron";

// a save dropped on the window: the path is read here (the page cannot see paths)
let dropCb: ((p: string) => void) | null = null;
window.addEventListener("dragover", (e) => { e.preventDefault(); });
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  try { const p = webUtils ? webUtils.getPathForFile(f) : (f as any).path as string;   // Electron 22 (the Windows 7 build) has no webUtils
    if (p && dropCb) dropCb(p); } catch { /* ignore */ }
});

contextBridge.exposeInMainWorld("cm", {
  pickPls: (title: string) => ipcRenderer.invoke("dialog:openPls", title),
  pickOpen: (title: string) => ipcRenderer.invoke("dialog:open", title),
  pickSave: (title: string, defaultPath: string, csv?: boolean | "pls") => ipcRenderer.invoke("dialog:save", title, defaultPath, csv),
  call: (fn: string, ...args: unknown[]) => ipcRenderer.invoke("core:call", fn, args),
  show: (p: string) => ipcRenderer.invoke("shell:show", p),
  url: (u: string) => ipcRenderer.invoke("shell:url", u),
  version: () => ipcRenderer.invoke("app:version"),
  onDrop: (fn: (p: string) => void) => { dropCb = fn; },
  onOpenFile: (fn: (p: string) => void) => { ipcRenderer.on("open:file", (_e, p) => fn(p)); },
  onMenu: (fn: (action: string) => void) => { ipcRenderer.removeAllListeners("menu"); ipcRenderer.on("menu", (_e, a) => fn(a)); },
  onAsk: (fn: (q: any) => void) => { ipcRenderer.removeAllListeners("ask"); ipcRenderer.on("ask", (_e, q) => fn(q)); },
  answer: (id: number, r: number) => ipcRenderer.send("ask:answer:" + id, r),
});
