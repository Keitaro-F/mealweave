'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function ConnectionCopyField({ label, value }: { label: string; value: string }) {
  const id = useId();
  const textRef = useRef<HTMLElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef(0);
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');

  useEffect(() => () => {
    requestRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  async function copy() {
    const request = ++requestRef.current;
    if (timerRef.current) clearTimeout(timerRef.current);
    setStatus('copying');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      if (request !== requestRef.current) return;
      setStatus('copied');
      timerRef.current = setTimeout(() => setStatus('idle'), 2400);
    } catch {
      if (request !== requestRef.current) return;
      setStatus('error');
      const element = textRef.current;
      if (element) {
        element.focus();
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
  }

  return <div className="connection-copy-field">
    <div className="connection-copy-heading">
      <span id={`${id}-label`}>{label}</span>
      <button className="connection-copy-button" type="button" onClick={copy} disabled={status === 'copying'} aria-label={`${label}をコピー`}>
        {status === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
        {status === 'copied' ? 'コピーしました' : status === 'copying' ? 'コピー中…' : 'コピー'}
      </button>
    </div>
    <code ref={textRef} tabIndex={0} className="connection-copy-value" aria-labelledby={`${id}-label`} aria-describedby={`${id}-status`}>{value}</code>
    <p className="connection-copy-status" id={`${id}-status`} role="status" aria-live="polite" aria-atomic="true">
      {status === 'copied' ? 'コピーしました' : status === 'error' ? 'コピーできませんでした。上の文字を選択して、手動でコピーしてください。' : status === 'copying' ? 'コピーしています…' : ''}
    </p>
  </div>;
}
