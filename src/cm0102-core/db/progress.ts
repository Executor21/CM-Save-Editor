export interface Progress { stage: string; done: number; total: number }
let sink: ((p: Progress) => void) | null = null;
export const setProgressSink = (f: ((p: Progress) => void) | null) => { sink = f; };
let last = 0;
let traceSink: ((msg: string) => void) | null = null;
export const setTraceSink = (f: ((msg: string) => void) | null) => { traceSink = f; };
/** a line for the program's log file (what a write is doing, with the time): to find where time goes on a user's PC */
export function trace(msg: string) { if (traceSink) try { traceSink(msg); } catch { /* ignore */ } }
/** reports progress (throttled); `force` always reports */
export function progress(stage: string, done: number, total: number, force = false) {
  if (!sink) return;
  const now = Date.now();
  if (!force && now - last < 120) return;
  last = now; sink({ stage, done, total });
}
